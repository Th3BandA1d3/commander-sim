// Turns Scryfall card data into a simulator card definition, and parses Oracle text into
// automated effects. Anything the parser does not understand is kept as "unhandled" text,
// which the game shows to the player so they can resolve it with the manual tools.
import { fixFor, cardOverride } from './devfixes.js';
import { wordToNum } from './util.js';
import { countable, filterOk, singular, isSubtype } from './counts.js';
import { CREATURE_TYPES } from './data/creature-types.js';
import { whenPart, whenFits, ifPart, amountPart } from './parts.js'; // v1.158: the sentence-parts reader
const singularW = (t) => t.split(/\s+/).map(singular).join(' ');
import { trim } from './scryfall.js';

const COLORS = ['W', 'U', 'B', 'R', 'G'];
const MAIN_TYPES = ['land', 'creature', 'artifact', 'enchantment', 'planeswalker', 'instant', 'sorcery', 'battle', 'kindred', 'tribal'];
const PREDEF_KINDS = ['treasure', 'food', 'clue', 'map', 'blood', 'gold', 'powerstone', 'junk', 'lander', 'mutagen', 'shard', 'vibranium'];
const NUM = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|x|\\d+)';
const KEYWORDS = ['gravestorm', 'storied', 'nonbasic landwalk', 'swampwalk', 'islandwalk', 'forestwalk', 'mountainwalk', 'plainswalk', 'flying', 'reach', 'trample', 'deathtouch', 'lifelink', 'vigilance', 'haste', 'first strike', 'double strike', 'menace', 'defender', 'hexproof', 'indestructible', 'flash', 'shroud', 'ward', 'infect', 'protection', 'prowess', 'unblockable', 'fear', 'intimidate', 'skulk', 'wither', 'undying', 'persist', 'exalted', 'changeling', 'devoid', 'partner', 'cascade', 'convoke', 'improvise', 'storm', 'rebound', 'split second', 'horsemanship', 'shadow', 'flanking', 'banding', 'living weapon', 'myriad', 'melee', 'battle cry', 'extort', 'training', 'riot', 'unleash', 'ascend', 'evolve', 'mentor', 'dethrone', 'decayed', 'ravenous', 'backup', 'offspring', 'gift', 'umbra armor', 'totem armor', 'for mirrodin!', 'job select', 'delve', 'undaunted', 'demonstrate'];
// Keyword abilities with a cost or number ("Cycling {2}", "Crew 3", "Flashback {1}{R}", "Toxic 2").
const COST_KW = /^(replicate|transmute|cycling|basic landcycling|(?:plains|island|swamp|mountain|forest|wastes)cycling|landcycling|typecycling|[a-z]+cycling|flashback|crew|kicker|multikicker|evoke|encore|morph|megamorph|disguise|mutate|squad|toxic|annihilator|afflict|bushido|rampage|ninjutsu|unearth|embalm|eternalize|escape|foretell|blitz|dash|madness|miracle|emerge|bestow|level up|reconfigure|equip|station|hideaway|bloodthirst|fabricate|modular|graft|amplify|tribute|outlast|scavenge|adapt|craft|plot|spree|bargain|casualty|ward|affinity for artifacts|affinity for [a-z]+s|partner with [^,]+|choose a background|friends forever|doctor's companion|companion|saddle|exhaust|harmonize|warp|impending|buyback|offspring|surge|spectacle|prowl|freerunning)\b ?(.*)$/;

export function parseCost(str) {
  const c = { generic: 0, W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, X: 0, hybrid: [], phyrexian: [] };
  for (const m of String(str || '').matchAll(/\{([^}]+)\}/g)) {
    const s = m[1].toUpperCase().replace(/^([WUBRGC2])([WUBRGP])$/, '$1/$2'); // v1.173: some card data writes {GU} for {G/U}, {2W} for {2/W}
    if (/^\d+$/.test(s)) c.generic += parseInt(s, 10);
    else if (s === 'X') c.X++;
    else if (COLORS.includes(s) || s === 'C') c[s]++;
    else if (/^[WUBRG]\/P$/.test(s)) c.phyrexian.push(s[0]);
    else if (/^2\/[WUBRG]$/.test(s)) c.hybrid.push(['2', s[2]]);
    else if (/^[WUBRGC]\/[WUBRG]$/.test(s)) c.hybrid.push([s[0], s[2]]);
    else if (s === 'S') c.generic += 1;
  }
  return c;
}
export const costTotal = (c, x = 0) => c.generic + c.W + c.U + c.B + c.R + c.G + c.C + c.X * x + c.hybrid.length + c.phyrexian.length;

function stripReminder(t) { return t.replace(/\([^)]*\)/g, '').replace(/\s+\./g, '.').trim(); }

export function selfRefText(text, name) {
  let t = text;
  let short = /^([A-ZÀ-Ý][A-Za-zÀ-ÿ'-]{3,}(?: [A-ZÀ-Ý][A-Za-zÀ-ÿ'-]{3,}(?= of ))?) (?:of|the|and) /.exec(name || '')?.[1]; if (short && CREATURE_TYPES.includes(short.toLowerCase())) short = null; /* v1.173: "Detective of the Month" — Detectives are creatures, not this card */ // "Ureni of the Unwritten" → "Ureni", "Shang-Chi and the Ten Rings" → "Shang-Chi"
  const w3 = (name || '').split(',')[0].split(' '); // "Captain Kathryn Janeway" → "Captain Janeway"; "Gríma" → "Grima"
  const names = [name, name.split(',')[0], name.replace(/^A-/, ''), name.split(',')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, ''), w3.length === 3 && /^[A-Z][a-z]+$/.test(w3[2]) && !/^(?:Of|The|And)$/i.test(w3[1]) ? `${w3[0]} ${w3[2]}` : null, name.split(' // ')[0], short].filter((n) => n && n.length > 2);
  for (const n of [...new Set(names)].sort((a, b) => b.length - a.length)) t = t.split(n).join('~');
  { const f1 = /^([A-Z][a-z]{2,}) /.exec(name || '')?.[1]; if (f1 && !isSubtype(f1.toLowerCase())) t = t.replace(new RegExp(`\\bother than ${f1}\\b`, 'g'), 'other than ~'); } // v1.173: "other than Rosie"
  // Two-letter short names ("Ao, the Dawn Sky" → "When Ao dies"): whole words only.
  const tiny = (name || '').split(',')[0];
  if (/,/.test(name || '') && /^[A-Z][a-z]$/.test(tiny)) t = t.replace(new RegExp(`\\b${tiny}\\b`, 'g'), '~');
  return t.replace(/\bthis (creature|artifact|enchantment|permanent|land|planeswalker|equipment|vehicle|aura|card|spell|token|role|class|saga|battle|spacecraft|room)\b/gi, '~');
}

// ---------- Target phrases ----------
const TARGET_WORDS = new Set(['creature', 'artifact', 'enchantment', 'planeswalker', 'land', 'battle', 'permanent', 'token', 'or', 'and', 'and/or', 'white', 'blue', 'black', 'red', 'green', 'colorless', 'multicolored', 'monocolored', 'tapped', 'untapped', 'attacking', 'blocking',
  'legendary', 'nonlegendary', 'basic', 'nonbasic', 'snow', 'modified', 'equipped', 'enchanted', 'commander', 'player', 'opponent', 'other', 'unblocked', 'blocked', 'historic', 'noncreature', 'nonland', 'nontoken']);
const TARGET_SUBS = { has: isSubtype }; // counts.js: every creature type (custom ones too) and the land, artifact, enchantment and planeswalker types
// v1.164: limits on what a target or a group may be, read in one place ("nonartifact", "that dealt damage this turn", "that aren't of
// the chosen type"). Each one found goes into `f.lim` (checked by Game.limitFits) and is taken out of the text; what is left over is
// returned, so a limit nobody understands can make the whole sentence a Manual step instead of being ignored.
const LIMITS = [
  [/\bnon(white|blue|black|red|green),? (?:and )?non(white|blue|black|red|green)\b/, (m) => ({ k: 'notColors', of: [COLOR_WORDS[m[1]], COLOR_WORDS[m[2]]] })], [/\bnoncommander\b/, (m, f) => { f.notCommander = true; }],
  [/ with (power|toughness|mana value) x or (less|greater)\b/, (m) => ({ k: 'capX', stat: m[1], less: m[2] === 'less' })],
  [/\bnon-?(enchantment|planeswalker|snow)\b/, (m) => ({ k: 'non', t: m[1] })], [/\bnon-?artifact\b/, (m, f) => { f.nonartifact = true; }], [/\bnon-?basic\b/, (m, f) => { f.nonbasic = true; }],
  [/\bbasic\b(?= lands?\b)/, () => ({ k: 'is', t: 'basic' })], [/\bhistoric\b/, () => ({ k: 'historic' })],
  [/\bnon-?attacking\b/, () => ({ k: 'notAttacking' })], [/\bnon-?blocking\b/, () => ({ k: 'notBlocking' })], [/\bblocking or blocked\b(?= creatures?)/, () => ({ k: 'blockPair' })], [/\bblocked\b(?= (?:attacking )?creatures?)/, () => ({ k: 'blocked' })], [/\bunblocked\b/, (m, f) => { f.unblocked = true; }],
  [/ (?:that are |that's |that is )?attacking alone\b/, () => ({ k: 'alone' })],
  [/ that (?:isn't|aren't) (enchanted|legendary|colorless|all colou?rs|exactly two colou?rs)\b/, (m) => ({ k: 'isnt', what: m[1].replace(/colou?rs/, 'colors') })],
  [/ (?:that (?:isn't|aren't) )of the chosen type\b/, () => ({ k: 'chosenType', not: true })], [/ (?:of|with) the chosen type\b/, () => ({ k: 'chosenType' })], [/ of the chosen colou?r\b/, (m, f) => { f.chosenColor = true; }],
  [/ that dealt damage to you this turn\b/, () => ({ k: 'dealt', you: true })], [/ that dealt damage this turn\b/, () => ({ k: 'dealt' })], [/ that (?:was|were) dealt damage this turn\b/, (m, f) => { f.wasDamaged = true; }],
  [/ that attacked this turn\b/, () => ({ k: 'attacked' })], [/ that didn't attack this turn\b/, () => ({ k: 'attacked', not: true })],
  [/ that blocked or (?:was|were) blocked this turn\b/, () => ({ k: 'fought' })], [/ that blocked this turn\b/, () => ({ k: 'fought', block: true })],
  [/ blocking or blocked by (?:~|it)\b/, () => ({ k: 'withSelf' })], [/ (?:that (?:was|were) )?blocked by (?:~|it)\b(?! this)/, () => ({ k: 'withSelf', as: 'blocked' })], [/ (?:that's )?blocking (?:~|it)\b/, () => ({ k: 'withSelf', as: 'blocking' })], [/ it's blocking\b/, () => ({ k: 'withSelf', as: 'blocked' })],
  [/ with that spell's mana value\b/, () => ({ k: 'spellMv' })], [/ attached to that creature\b/, () => ({ k: 'attachedPrev' })], [/ you own or control\b/, () => ({ k: 'ownOrControl' })], [/ that's an? ((?:artifact|creature|enchantment|land|planeswalker)(?:, (?:or )?(?:artifact|creature|enchantment|land|planeswalker))+)\b/, (m) => ({ k: 'types', of: m[1].match(/[a-z]+/g).filter((w) => w !== 'or') })],
  [/ with power or toughness (\d+) or (less|greater)\b/, (m) => ({ k: 'powOrTough', n: +m[1], less: m[2] === 'less' })], [/ with total power and toughness (\d+) or (less|greater)\b/, (m) => ({ k: 'powPlusTough', n: +m[1], less: m[2] === 'less' })],
  [/ with (power|toughness|mana value) (\d+)(?! or)\b/, (m) => ({ k: 'exactly', stat: m[1], n: +m[2] })], [/ with (power|mana value) ([1-9]) or ([1-9])\b/, (m) => ({ k: 'exactly', stat: m[1], n: +m[2], n2: +m[3] })],
  [/ with (?:the )?greatest (power|toughness|mana value) among (?:creatures|permanents) (your opponents control|on the battlefield|you control|an opponent controls)\b/, (m) => ({ k: 'greatest', stat: m[1], among: /opponent/.test(m[2]) ? 'opponent' : /you/.test(m[2]) ? 'you' : null })],
  [/ with (power|toughness|mana value) x(?! or)\b/, (m) => ({ k: 'exactly', stat: m[1], n: 'x' })],
  [/ with (power|toughness|mana value) (equal to|less than or equal to|greater than or equal to|less than|greater than) (the number of [^,]+|your life total)$/, (m) => (m[3] === 'your life total' || countable(m[3]) ? { k: 'vsCount', stat: m[1], op: m[2], text: m[3] } : null), 'must'],
  [/ that's (white|blue|black|red|green) or (white|blue|black|red|green)\b/, (m, f) => { f.colorsAny = [COLOR_WORDS[m[1]], COLOR_WORDS[m[2]]]; }], [/ that isn't an? ([a-z]+)\b/, (m) => (isSubtype(m[1]) ? { k: 'notSub', sub: m[1] } : null), 'must'],
  [/,? except for (lands|tokens|basic lands|artifacts|commanders|~)(?: and (lands|tokens|basic lands|artifacts|~))?$/, (m) => ({ k: 'except', what: [m[1], m[2]].filter(Boolean) })], [/ with no counters on (?:it|them)\b/, () => ({ k: 'noCounters' })], [/ that have -1\/-1 counters on them\b/, (m, f) => { f.counters = 'm1m1'; }], [/ (?:that's |that are )?attacking you\b(?: or a planeswalker you control)?/, () => ({ k: 'attackingYou' })],
  [/ with toxic\b/, () => ({ k: 'kw', kw: 'toxic' })], [/ with power greater than its base power\b/, () => ({ k: 'pumped' })],
];
const KW_ONE = '(?:flying|trample|deathtouch|lifelink|haste|vigilance|reach|menace|first strike|double strike|defender|indestructible|islandwalk|shadow|horsemanship|hexproof|prowess|flash|infect)';
// What may follow the noun of a target ("… you control with power 3 or less"): all of it is read above.
const TAIL_OK = [/ (?:an opponent|your opponents?|defending player|that player|you) controls?\b/g, / you don't control\b/g, / you own\b/g, / other than ~/g, / (?:that's |that is |that are )?(?:attacking or blocking|attacking|blocking|tapped|untapped|equipped|enchanted|modified|legendary)\b/g,
  / with(?:out)? (?:power|toughness|mana value) (?:\d+|x) or (?:less|greater)\b/g, new RegExp(` with(?:out)? ${KW_ONE}(?:(?:,? or|,) ${KW_ONE})*`, 'g'), / (?:with|that has) (?:an? |one or more )?(?:counters?|[a-z+\/1-]+ counters?) on (?:it|them)\b/g,
  / that's one or more colou?rs\b/g, / that entered (?:the battlefield )?this turn\b/g, / on the battlefield\b/g, / (?:until end of turn|this turn|each)\b/g, / of (?:your|their) choice\b/g, / that player or that planeswalker's controller controls\b/g];
export function takeLimits(p, f) {
  for (const [re, fn, must] of LIMITS) for (let m = re.exec(p); m; m = re.exec(p)) { const one = fn(m, f); if (must && !one) break; if (one) (f.lim ||= []).push(one); p = p.slice(0, m.index) + ' ' + p.slice(m.index + m[0].length); }
  return p.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim();
}
export function parseTarget(phrase) {
  let p = phrase.toLowerCase().trim();
  const spec = { types: [], controller: null, count: 1, upTo: false };
  let m;
  if ((m = /^up to (one|two|three|four|five|six|seven|eight|nine|ten|\d+) /.exec(p))) { spec.upTo = true; spec.count = wordToNum(m[1]); p = p.slice(m[0].length); }
  else if ((m = /^(two|three|four|five|six|seven|eight|nine|ten|\d+) /.exec(p))) { spec.count = wordToNum(m[1]); p = p.slice(m[0].length); }
  // v1.112: "up to X target …", "X target …", "any number of target …" (Pest Infestation, Distorting Wake, Consign to Dust)
  else if ((m = /^(up to x|x|any number of) (?=(?:other )?targets? )/.exec(p))) { spec.count = m[1] === 'any number of' ? 99 : 'x'; spec.upTo = m[1] !== 'x'; p = p.slice(m[0].length); }
  p = p.replace(/^another target /, 'other target ');
  if (/^any (?:other )?target and (?:you|~|it|target|each)\b/.test(p)) return null; // v1.130: "any target and you gain 3 life" (Lightning Helix) is two effects
  if (/^any (?:other )?target (?:if|unless|that|chosen|of an opponent|previously)\b/.test(p)) return null; // v1.164: a limit this reader can't check
  if (p.startsWith('any target') || p.startsWith('any other target')) return { ...spec, any: true, types: ['creature', 'planeswalker', 'battle'], players: true };
  if (!/^(other )?targets? /.test(p) && !/^target/.test(p)) return null;
  // v1.158: "target creature card … from your graveyard" is a card, not a permanent (these used to exile something on the
  // battlefield), and "target X and put …" is two effects (the second one used to be dropped). Other rules read them.
  if (/^(?:other )?targets? (?:[^,]*? )?cards?\b(?! named)/.test(p) || / and (?:put|create|draw|scry|investigate|discard|mill|sacrifice|you|~|it|its|that|each|target|proliferate|tap|untap|exile|destroy|return|gain control|gain \d|gain x|lose|loses|goad|attach|transform|copy|regenerate|remove|prevent|surveil|amass|search|shuffle|add|this|then) /.test(p) || / (?:for as long as|until (?:the end of )?your next turn)\b|, (?:untap|tap|put|then|and it) /.test(p)) return null;
  p = p.replace(/^(other )?targets? /, '');
  if (/^(?:player|opponent)s? (?:who|previously|chosen|if|unless)\b/.test(p)) return null; // v1.164
  if (/^player or planeswalker$/.test(p)) return { ...spec, types: ['planeswalker'], players: true }; // v1.174: Skullcrack
  if ((m = /^(player|opponent)s? or planeswalkers?$/.exec(p))) return { ...spec, types: ['planeswalker'], players: true, ...(m[1] === 'opponent' ? { opponentOnly: true } : {}) }; // v1.174 (fixer C): the planeswalker is a legal target too
  if (/^(player|opponent)s?\b/.test(p)) return { ...spec, playersOnly: true, opponentOnly: p.startsWith('opponent') };
  // v1.158: "with power less than or equal to the number of creatures you control" — read the limit, then the rest without it.
  { const lm = /^(.+?)( (?:you control|an opponent controls|you don't control))? with (power|toughness|mana value) less than( or equal to)? (.+?)(?: until end of turn)?$/.exec(p);
    if (lm) { const txt = lm[5]; if (txt !== "~'s power" && txt !== "that spell's mana value" && !(/^the number of /.test(txt) && countable(txt))) return null; spec.cap = { stat: lm[3], strict: !lm[4], text: txt }; p = lm[1] + (lm[2] || ''); } }
  { const hm = /^(.+?) controlled by a player who was dealt combat damage by (one|two|three|four|five) or more ([a-z]+) this turn$/.exec(p); // v1.159: Admiral Beckett Brass
    if (hm) { const sub = singular(hm[3]); if (!isSubtype(sub)) return null; spec.hitBy = { n: wordToNum(hm[2], 1), sub }; p = hm[1]; } }
  p = takeLimits(p, spec); // v1.164
  if (/ other than ~/.test(p)) spec.other = true;
  if ((m = /^(\d+)\/(\d+) (?=creature)/.exec(p))) { spec.pt = [+m[1], +m[2]]; p = p.slice(m[0].length); } // Pendelhaven: "target 1/1 creature"
  if (/an opponent controls|you don't control|your opponents control/.test(p)) spec.controller = 'opponent';
  if (/(?:that|defending) player controls|that player or that planeswalker's controller controls/.test(p)) spec.controller = 'that';
  if (/you control/.test(p) && !/don't/.test(p)) spec.controller = 'you';
  if (/\bnonland\b/.test(p)) spec.nonland = true;
  if (/\bnoncreature\b/.test(p)) spec.noncreature = true;
  if (/\bnontoken\b/.test(p)) spec.nontoken = true;
  if (/\btapped\b/.test(p)) spec.tapped = true;
  if (/\battacking or blocking\b/.test(p)) spec.inCombat = true;
  else if (/\battacking\b/.test(p)) spec.attacking = true;
  if (/\blegendary\b/.test(p)) spec.legendary = true;
  if (/ you own\b/.test(p)) spec.own = true; // v1.164: "target permanent you own" (it could be anyone's before)
  if (/\bmodified\b/.test(p)) spec.modified = true;
  if (/\bequipped\b/.test(p)) spec.equipped = true;
  if (/\benchanted\b/.test(p)) spec.enchanted = true;
  if (/\buntapped\b/.test(p)) { spec.untapped = true; delete spec.tapped; }
  if (/\bblocking\b/.test(p) && !spec.inCombat) spec.blocking = true;
  if (/\btoken\b/.test(p) && !/\bnontoken\b/.test(p)) spec.token = true;
  if (/with (?:a |one or more )?\+1\/\+1 counters? on/.test(p)) spec.counters = 'p1p1';
  else if (/with (?:a counter|counters|one or more counters) on/.test(p)) spec.counters = 'any';
  else { const cm = /\b(?:with|that has) an? (-1\/-1|[a-z]+) counter on it\b/.exec(p); if (cm) spec.counters = cm[1] === '-1/-1' ? 'm1m1' : cm[1]; } // v1.163: "target creature with a bounty counter on it" (it could be any creature before)
  const col = /\bnon(white|blue|black|red|green)\b/.exec(p);
  if (col) spec.notColor = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[col[1]];
  // "non-Human creature", "non-Angel, non-Demon, non-Devil, non-Dragon creature" (v1.110)
  const nsubs = [...p.matchAll(/\bnon-([a-z]+)\b/g)].map((z) => z[1]).filter((w) => !['white', 'blue', 'black', 'red', 'green', 'token', 'legendary', 'artifact', 'land', 'creature', 'basic'].includes(w));
  if (nsubs.length === 1) spec.notSubtype = nsubs[0]; else if (nsubs.length > 1) spec.notSubtypes = nsubs;
  if ((m = /\bcreatures?(?: (?:you control|an opponent controls|you don't control|defending player controls))? (with|without) (flying|trample|deathtouch|lifelink|haste|vigilance|reach|menace|first strike|defender|indestructible|islandwalk|shadow|horsemanship)(?: or (flying|reach|horsemanship))?\b/.exec(p.split(/ (?:and|gets?|gains?|to|until|then) /)[0]))) { if (m[1] === 'with') spec.kwAny = [m[2], m[3]].filter(Boolean); else spec.kwNone = [m[2]]; } // v1.154: Plummet could hit any creature
  // v1.155: words that used to be skipped, so the spell could hit anything: colours, nonlegendary, nonbasic, snow, toughness, mana value N or greater, "dealt damage this turn".
  { const hd = /^((?:[a-z-]+,? )*?)(?:creature|permanent|planeswalker|enchantment|artifact|land|spell)/.exec(p); const cs = hd ? [...hd[1].matchAll(/(?:^|[ ,])(white|blue|black|red|green)(?=[ ,])/g)].map((z) => COLOR_WORDS[z[1]]) : []; if (cs.length) spec.colorsAny = cs; }
  if (/\bnonlegendary\b/.test(p)) spec.nonlegendary = true;
  if (/\bnonbasic\b/.test(p)) spec.nonbasic = true;
  if (/^snow\b/.test(p)) spec.snow = true;
  if (/\bmonocolored\b/.test(p)) spec.monocolored = true;
  if (/\bmulticolored\b/.test(p)) spec.multicolored = true;
  { const q = p.split(/ (?:and|gets?|gains?|to|until|then) /)[0]; if ((m = /\bwith toughness (\d+) or (less|greater)/.exec(q))) spec[m[2] === 'less' ? 'maxTough' : 'minTough'] = +m[1]; if ((m = /\bwith mana value (\d+) or greater/.exec(q))) spec.minCmc = +m[1]; if (/that was dealt damage this turn/.test(q)) spec.wasDamaged = true; }
  if ((m = /mana value (\d+) or less/.exec(p))) spec.maxCmc = +m[1];
  if (/\bcolorless\b/.test(p)) spec.colorless = true;
  if (/that's one or more colou?rs/.test(p)) spec.colored = true;
  if (/\bcommander\b/.test(p)) { spec.commander = true; if (!/creature|planeswalker/.test(p)) spec.types = ['creature', 'planeswalker']; }
  if (/that entered (?:the battlefield )?this turn/.test(p)) spec.enteredThisTurn = true;
  if (/\btarget god\b/.test(phrase.toLowerCase())) spec.subtype = 'god';
  if ((m = /power (\d+) or greater/.exec(p))) spec.minPower = +m[1];
  if ((m = /power (\d+) or less/.exec(p))) spec.maxPower = +m[1];
  if ((m = /^(.*?)(card )?(spell|ability)\b/.exec(p)) && !/permanent|creature you/.test(p.split(' ')[0])) { /* handled by counter */ }
  const head = p.split(/ (an opponent|your opponents?|defending player|you|that|with|without|of|from|it|card|each|gets?|gains?|on the battlefield)\b| other than ~/)[0].replace(/ (?:until end of turn|this turn)$/, '');
  if (/\bspell\b/.test(head)) return null;
  for (const t of ['creature', 'artifact', 'enchantment', 'planeswalker', 'land', 'battle']) if (new RegExp(`\\b${t}s?\\b`).test(head) && !spec.types.includes(t)) spec.types.push(t);
  if (/\bpermanents?\b/.test(head) || !spec.types.length) spec.types = spec.types.length ? spec.types : ['permanent'];
  if (/\bor player\b|or planeswalker or player/.test(p)) spec.players = true;
  // v1.158: every describing word has to mean something. "target Dragon" used to be any permanent; a word nobody knows is now a Manual step.
  if (/ less than | shares? a | with the same | not named | attached to | unless | if | whose | where x | is blocking | all (?:other|auras|equipment|tokens|white) | of an opponent's choice /.test(` ${p} `)) return null;
  { const list = head.replace(/^(?:(?:attacking|blocking|tapped|untapped|legendary|nontoken) )+/, ''); const left = head.split(/[ ,]+/).filter((w) => w && !TARGET_WORDS.has(w.replace(/s$/, '')) && !TARGET_WORDS.has(w) && !/^non-?[a-z]+$/.test(w));
    if (left.length) { const subs = left.map(singular);
      if (globalThis.TW) for (const w of subs) if (!TARGET_SUBS.has(w)) globalThis.TW[w] = (globalThis.TW[w] || 0) + 1;
      if (!subs.every((w) => TARGET_SUBS.has(w)) || (subs.length > 1 && !/^[a-z'-]+(?:, [a-z'-]+)*,? (?:or|and\/or) [a-z'-]+(?: (?:creature|permanent|token)s?)?$/.test(list))) return null;
      const orM = /^(?:creature|permanent)s? or (vehicle|spacecraft)s?$/.exec(head); if (orM) { spec.orSub = orM[1]; return spec; } // "target creature or Vehicle": either one
      if (/\b(?:creature|artifact|enchantment|land|planeswalker)s?,? or /.test(head)) return null;
      spec.subtype = subs.join('|'); } }
  { // v1.164: the words after the noun have to mean something too
    let tail = p.slice(head.length); if (/^ or (?:player|planeswalker)/.test(tail)) return spec;
    for (const re of TAIL_OK) tail = tail.replace(re, ' ');
    tail = tail.replace(/[.,]/g, ' ').trim(); if (tail && globalThis.TL) (globalThis.TL[tail] ||= new Set()).add(phrase); if (tail && !globalThis.TLoff) return null; }
  return spec;
}

function filterAll(p) {
  p = p.toLowerCase();
  const f = { types: [] };
  p = takeLimits(` ${p}`, f); // v1.164
  if (/\bnonland\b/.test(p)) f.nonland = true;
  if (/\bnoncreature\b/.test(p)) f.noncreature = true;
  if (/\bnontoken\b/.test(p)) f.nontoken = true;
  // v1.128: "nonartifact creatures", "non-Dinosaur creatures" (these were dropped, so "destroy all non-Dinosaur creatures" hit everything).
  if (/\bnon-?artifact\b/.test(p)) f.nonartifact = true;
  { const ns = [...p.matchAll(/\bnon-?([a-z]+)\b/g)].map((x) => x[1]).filter((w) => !/^(land|creature|token|artifact|enchantment|planeswalker|basic|legendary|white|blue|black|red|green|combat|mana)$/.test(w));
    if (ns.length === 1) f.notSubtype = ns[0].replace(/s$/, ''); else if (ns.length > 1) f.notSubtypes = ns.map((w) => w.replace(/s$/, '')); }
  const nc = /\bnon(white|blue|black|red|green)\b/.exec(p); if (nc) f.notColor = COLOR_WORDS[nc[1]];
  { const q = p.replace(/\bnon-(?=[a-z])/g, 'non'); const cs = [...q.matchAll(/\b(white|blue|black|red|green)\b(?=[a-z ,]* (?:creatures?|permanents?|enchantments?|artifacts?|planeswalkers?)\b)/g)].map((z) => COLOR_WORDS[z[1]]); if (cs.length) f.colorsAny = cs; // v1.155: "destroy all black creatures"
    for (const w of ['tapped', 'untapped', 'legendary', 'nonlegendary', 'multicolored', 'monocolored', 'colorless', 'enchanted', 'equipped']) if (new RegExp(`\\b${w} (?:[a-z]+ )*(?:creature|permanent|artifact|enchantment|land|planeswalker)s?\\b`).test(q)) f[w] = true;
    const tm = /with toughness (\d+) or (less|greater)/.exec(q); if (tm) f[tm[2] === 'less' ? 'maxTough' : 'minTough'] = +tm[1]; const pm = /with power (\d+) or less/.exec(q); if (pm && f.maxPower == null) f.maxPower = +pm[1]; }
  if (/\bother\b/.test(p)) f.other = true;
  if (/you don't control|your opponents control|an opponent controls/.test(p)) f.controller = 'opponent';
  else if (/you control/.test(p)) f.controller = 'you';
  let m; if ((m = /power (\d+) or greater/.exec(p))) f.minPower = +m[1];
  if ((m = /mana value (\d+) or less/.exec(p))) f.maxCmc = +m[1];
  if ((m = /mana value (\d+) or greater/.exec(p))) f.minCmc = +m[1];
  if ((m = /\b(with|without) (flying|trample|deathtouch|lifelink|haste|vigilance|reach|menace|first strike|defender|indestructible|islandwalk|horsemanship|shadow)$/.exec(p.trim()))) f[m[1] === 'with' ? 'hasKw' : 'noKw'] = m[2]; // v1.154: "destroy all creatures with flying" used to hit every creature
  for (const t of ['creature', 'artifact', 'enchantment', 'planeswalker', 'land']) if (new RegExp(`\\b(non)?${t}s?\\b`).test(p) && !new RegExp(`\\bnon${t}`).test(p)) f.types.push(t);
  if (/\bpermanents?\b/.test(p) && !f.types.length) f.types = ['permanent'];
  // v1.164: named counters, attacking and blocking; and every other word has to mean something.
  const cm = / with (?:an? |one or more )?(\+1\/\+1|-1\/-1|[a-z]+ )?counters? on (?:it|them)\b/.exec(p); if (cm) f.counters = !cm[1] ? 'any' : { '+1/+1': 'p1p1', '-1/-1': 'm1m1' }[cm[1].trim()] || cm[1].trim();
  if (/ other than ~/.test(p)) f.other = true; if (/ that entered (?:the battlefield )?this turn\b/.test(p)) f.enteredThisTurn = true;
  if (/\battacking (?:[a-z]+ )*creatures?\b/.test(p)) f.attacking = true; if (/\bblocking (?:[a-z]+ )*creatures?\b/.test(p)) f.blocking = true;
  const left0 = []; let rest = ` ${p} `.replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  for (const re of [/ (?:an opponent|your opponents?) controls?\b/g, / you (?:don't )?control\b/g, / with (?:power|toughness|mana value) (?:\d+|x) or (?:less|greater)\b/g, new RegExp(` with(?:out)? ${KW_ONE}`, 'g'), / with (?:an? |one or more )?(?:[a-z+\/1-]+ )?counters? on (?:it|them)\b/g, / that(?:'s| is| are) (?=tapped|untapped|legendary|enchanted|equipped)/g, / on the battlefield\b/g, / other than ~/g, / that entered (?:the battlefield )?this turn\b/g]) rest = rest.replace(re, ' ');
  const left = rest.split(' ').filter((w) => w && !TARGET_WORDS.has(w) && !TARGET_WORDS.has(w.replace(/s$/, '')) && !/^(?:other|another|all|each|a|an|nonlegendary|snow)$/.test(w) && !/^non-?[a-z]+$/.test(w) && !isSubtype(singular(w)) && !isSubtype(w.replace(/s$/, '')) && !isSubtype(w));
  { // v1.164: "all Dragon creatures" (Crux of Fate), "all Walls", "all Auras attached to that creature": the creature type counts
    const subs = rest.split(' ').filter((w) => w && !TARGET_WORDS.has(w)).map((w) => (isSubtype(w) ? w : isSubtype(singular(w)) ? singular(w) : null)).filter(Boolean);
    if (subs.length) { if (f.types.length && / (?:and|or) /.test(rest.replace(/^ | $/g, ' '))) left0.push('and'); else f.subtypeAny = subs; } if (/\btokens?\b/.test(rest) && !f.nontoken) f.token = true; }
  left.push(...left0); if (left.length) { Object.defineProperty(f, 'bad', { value: left.join(' '), configurable: true, enumerable: false }); if (globalThis.TL) (globalThis.TL['ALL ' + f.bad] ||= new Set()).add(p); }
  return f;
}
// "… target opponent controls" / "… that player controls": whose permanents a "destroy all" is about.
function groupOf(text) {
  const m = /^(.+?) (?:(target (?:player|opponent))|(?:that|defending) player) controls$/.exec(text); const f = filterAllSafe(m ? m[1] : text); if (!f) return null;
  return { filter: f, ...(m ? m[2] ? { of: 'target', target: { playersOnly: true, count: 1, ...(/opponent/.test(m[2]) ? { opponentOnly: true } : {}) } } : { of: 'that' } : {}) };
}

// v1.133: "Destroy all Islands", "Exile all Zombies", "Destroy all Djinns and Efreets", "Exile all Serf tokens": a subtype (or token)
// filter. Before, these had no type and matched every permanent (Acid Rain destroyed the whole board). A wording that names
// nothing readable gives null (a Manual step) instead of a filter that matches everything.
function filterAllSafe(p) {
  const f = filterAll(p); if (f.bad) { if (!/^(?:tokens|[a-z]+(?: and [a-z]+)?(?: tokens)?)$/.test(p.toLowerCase().trim())) return null; delete f.bad; } if (f.types.length || Object.keys(f).length > 1) return f;
  const s = p.toLowerCase().trim(); if (/^tokens$/.test(s)) return { ...f, token: true };
  const m = /^([a-z]+)(?: and ([a-z]+))?( tokens)?$/.exec(s); if (!m || /^(cards|spells|players|permanents|things)$/.test(m[1])) return null;
  const forms = (w) => [w, w.replace(/s$/, ''), w.replace(/ies$/, 'y'), w.replace(/es$/, '')];
  return { ...f, subtypeAny: [...new Set([...forms(m[1]), ...(m[2] ? forms(m[2]) : [])])], ...(m[3] ? { token: true } : {}) };
}

function kwList(s) {
  // v1.154: "protection from black and from green" (the Swords of X and Y) was dropped here without a word.
  s = String(s || '').toLowerCase().replace(/protection from (white|blue|black|red|green)((?:,? and from (?:white|blue|black|red|green))*)/g, (z, a, more) => [a, ...[...more.matchAll(/from (\w+)/g)].map((x) => x[1])].map((c) => 'prot:' + COLOR_WORDS[c].toLowerCase()).join(', '));
  return s.replace(/ and /g, ', ').split(/,\s*/).map((k) => k.trim()).filter((k) => KEYWORDS.includes(k) || /^prot:[wubrg]$/.test(k)).map((k) => (/^prot:/.test(k) ? 'prot:' + k.slice(5).toUpperCase() : k));
}

// ---------- Effect sentences ----------
// Each rule: [regex, (match) => effect]. Sentences are lower-cased with the card's own name as "~".
const R = [];
const rule = (re, fn) => R.push([re, fn]);

// ---- common precon wordings (v27) ----
// v1.121: Erebos's Intervention — "up to twice X target cards from graveyards" (also "up to X").
// v1.164: "Create a token that's a copy of target creature, except it's a 4/4 Hero in addition to its other types and has haste."
function copyExcept(text) {
  const x = {}; const parts = text.replace(/ if (?:that [a-z]+|equipped creature|it) is legendary/g, '').split(/,? and (?=it|the token|its|has|is|isn't)|, (?=it|the token|its|has|is)/).map((z) => z.trim()).filter(Boolean);
  for (let c of parts) { let m; c = c.replace(/^(?:it|the token|the copy) (has|is|isn't|enters)\b/, '$1').replace(/^it's\b/, 'is');
    if (/^(?:isn't|is not) legendary$/.test(c)) x.nonLegendary = true; else if (c === 'is legendary') x.legendary = true;
    else if ((m = /^its name is ([a-z' ~-]+)$/.exec(c))) x.name = m[1];
    else if (/^enters with an additional \+1\/\+1 counter on it$/.test(c)) x.counter = 1;
    else if ((m = /^has ([a-z, ]+)$/.exec(c)) && kwList(m[1]).length) x.kws = [...(x.kws || []), ...kwList(m[1])];
    else if ((m = /^has (?:([a-z, ]+?) and )?"at the beginning of the end step, (sacrifice|exile) (?:~|this (?:permanent|creature|token))\.?"$/.exec(c)) && (!m[1] || kwList(m[1]).length)) { if (m[1]) x.kws = kwList(m[1]); x.endAct = m[2]; }
    else if ((m = /^is an? (?:(\d+)\/(\d+) )?([a-z ]+?)(?: token)?(?: in addition to its other (?:creature |colou?rs and )?types)$/.exec(c))) {
      if (m[1]) x.pt = [m[1], m[2]];
      for (const w of m[3].split(' ')) { if (['artifact', 'creature', 'enchantment'].includes(w)) (x.types ||= []).push(w[0].toUpperCase() + w.slice(1)); else if (COLOR_WORDS[w]) (x.colors ||= []).push(COLOR_WORDS[w]); else if (isSubtype(w)) (x.subs ||= []).push(w[0].toUpperCase() + w.slice(1)); else return null; }
    } else return null; }
  return Object.keys(x).length ? x : null;
}
rule(/^(?:you )?create a token that's a copy of (.*?target .+?),? except (.+?)\.?$/, (m) => { const x = copyExcept(m[2]); const t = x && parseTarget(m[1]); if (!t) return null; const { endAct, ...rest } = x; return [{ type: 'copyToken', target: t, except: rest }, ...(endAct ? [{ type: 'atEnd', act: endAct, onCreated: true }] : [])]; });
rule(/^(destroy|exile) all creatures with power greater than target creature's power$/, (m) => ({ type: m[1] + 'All', filter: { types: ['creature'], lim: [{ k: 'overTarget' }] }, target: { types: ['creature'], controller: null, count: 1, upTo: false } })); // Fell the Mighty
rule(/^destroy each nonland permanent with mana value x whose controller was dealt combat damage by ~ this turn$/, () => ({ type: 'destroyAll', filter: { types: ['permanent'], nonland: true, lim: [{ k: 'exactly', stat: 'mana value', n: 'x' }, { k: 'ctlHit' }] } })); // Steel Hellkite
rule(/^destroy all creatures and all permanents attached to creatures$/, () => ({ type: 'destroyAll', filter: { types: ['permanent'], lim: [{ k: 'creatureOrOn' }] } })); // End Hostilities
rule(/^exile all creatures except those that share a creature type with a creature that convoked ~, all artifacts, and all enchantments$/, () => ({ type: 'exileAll', filter: { types: ['permanent'], lim: [{ k: 'dust' }] } })); // Everything Comes to Dust
rule(/^(destroy|exile|return) all ([a-z ]+?) of the colou?r of your choice(?: to their owners' hands)?$/, (m) => { const f = filterAllSafe(m[2]); return f ? { type: { destroy: 'destroyAll', exile: 'exileAll', return: 'bounceAll' }[m[1]], filter: f, pickColor: true } : null; }); // Wash Out
rule(/^(destroy|exile|return) all creatures of the creature type of your choice(?: to their owners' hands)?$/, (m) => [{ type: 'chooseType' }, { type: { destroy: 'destroyAll', exile: 'exileAll', return: 'bounceAll' }[m[1]], filter: { types: ['creature'], lim: [{ k: 'chosenType' }] } }]); // Extinction
rule(/^exile all (.+?) until ~ leaves the battlefield$/, (m) => { const g = groupOf(m[1]); return g && !g.of ? { type: 'exileAll', ...g, untilLeaves: true } : null; }); // Consulate Crackdown
rule(/^exile (target .+?) until an opponent becomes the monarch$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'exile', target: t, untilMonarch: true } : null; }); // Palace Jailer
// v1.163: sentences whose second half used to be skipped without a word (found by tools/dropped.mjs). Both halves are read, or neither.
const both = (a, b) => { const x = parseOne(a); const y = x && parseOne(b); return x && y ? [...[x].flat(), ...[y].flat()] : null; };
rule(/^(create an? \d+\/\d+ [a-z ]+? tokens?(?: with [a-z, ]+?)?), then (populate|mill \w+ cards?|copy that spell)$/, (m) => both(m[1], m[2]));
rule(/^(search your library .+?, then shuffle) and you gain (\d+) life$/, (m) => both(m[1], `you gain ${m[2]} life`)); // Brokers Hideout and the other New Capenna lands
rule(/^(search your library for .+?), shuffle, then discard a card at random$/, (m) => both(`${m[1]}, then shuffle`, 'discard a card at random'));
rule(/^destroy each nonland permanent without an? ([a-z]+) counter on it, then remove all \1 counters from all permanents$/, (m) => [{ type: 'destroyAll', filter: { types: ['permanent'], nonland: true, noCounter: m[1] } }, { type: 'clearCounters', kind: m[1] }]); // Oblivion Stone
rule(/^exile (?:up to (one|two|three|four|five|x|twice x) )?target (.*?)cards? from (?:(?:a|any|an opponent's|your) )?graveyards?( that (?:was|were) put there from the battlefield this turn)?$/, (m) => ({ type: 'exileGy', n: m[1] === 'x' ? 'x' : m[1] === 'twice x' ? '2x' : m[1] ? wordToNum(m[1]) : 1, upTo: !!m[1], filter: m[2].trim(), opp: /opponent/.test(m[0]), ...(/from your graveyard/.test(m[0]) ? { yours: true } : {}), ...(m[3] ? { fromBfTurn: true } : {}) })); // v1.115: Lobelia
rule(/^if it was (?:an? )?([a-z ]+?)(?: card)?, (.+)$/, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1) + '.', 2); if (r.unhandled.length || !r.effects.length) return null; return r.effects.map((e) => ({ ...e, cond: { k: 'lastExiledType', what: m[1] } })); });
// Soul-Guide Lantern / Bojuka Bog / Tormod's Crypt: exile whole graveyards.
rule(/^exile (each opponent's graveyard|all graveyards|each player's graveyard|target player's graveyard|target opponent's graveyard)$/, (m) => (/^target/.test(m[1]) ? { type: 'exileWholeGy', who: 'target', target: { playersOnly: true, count: 1, ...(/opponent/.test(m[1]) ? { opponentOnly: true } : {}) } } : { type: 'exileWholeGy', who: /opponent/.test(m[1]) ? 'eachOpponent' : 'each' }));
rule(/^sacrifice it$/, () => ({ type: 'sacIt' }));
rule(/^sacrifice (?:it|~) unless you exile another (.+?) you control$/, (m) => ({ type: 'champion', filter: m[1] }));
rule(/^return (?:a|an) ([a-z ]+?) you control to its owner's hand$/, (m) => ({ type: 'bounceOwn', filter: m[1] }));
rule(/^you gain life equal to (?:that creature's|its) (toughness|power)$/, (m) => ({ type: 'gainLife', n: m[1] === 'toughness' ? '@subjectToughness' : '@subjectPower' }));
rule(/^(?:then )?discard (\w+) cards? unless you discard (?:a|an) ([a-z ]+?) card$/, (m) => ({ type: 'discardUnless', n: wordToNum(m[1]), filter: m[2] }));
rule(/^shuffle (?:~|it) into its owner's library$/, () => ({ type: 'shuffleSelfIntoLibrary' }));

// ---- v1.71: Acererak deck (#39) ----
// Acererak: "for each opponent, you create a 2/2 black Zombie creature token unless that player sacrifices a creature (of their choice)"
rule(/^for each opponent, (?:you )?(create .+? tokens?) unless that player sacrifices (?:a|an) ([a-z ]+?)(?: of their choice)?$/, (m) => { const tk = parseOne(m[1]); return tk?.length === 1 && tk[0].type === 'token' ? { type: 'tokenUnlessSac', token: tk[0], filter: m[2] } : null; });
// Hand of Vecna: "equipped creature or a creature you control named Vecna gets +X/+X until end of turn"
rule(/^equipped creature or a creature you control named (~|[a-z ,'-]+?) gets ([+-]\w+)\/([+-]\w+) until end of turn$/, (m) => ({ type: 'pumpEquippedOrNamed', name: m[1], p: m[2], t: m[3] }));
// Murderous Rider: "put it on the bottom of its owner's library" (from the graveyard, after it died).
rule(/^put (?:it|~) on the bottom of its owner's library$/, () => ({ type: 'selfToBottom' }));
// Imp's Mischief
rule(/^change the target of target spell with a single target$/, () => ({ type: 'redirect' }));
// v1.153 Deflecting Swat: "You may choose new targets for target spell or ability." (here: a spell with one target, like Imp's Mischief)
rule(/^(?:you may )?choose new targets for target spell or ability$/, () => ({ type: 'redirect' }));
rule(/^(?:you )?lose life equal to that spell's mana value$/, () => ({ type: 'loseLife', n: 'x', who: 'you', xCount: '@targetSpellMv' }));
// Bubbling Muck: "Until end of turn, whenever a player taps a Swamp for mana, that player adds an additional {B}."
rule(/^until end of turn, whenever a player taps an? (swamp|forest|island|mountain|plains) for mana, that player adds an additional \{([wubrg])\}$/, (m) => ({ type: 'extraLandManaEot', sub: m[1], color: m[2].toUpperCase() }));
// The Darkness Crystal: "Put target creature card exiled with ~ onto the battlefield tapped under your control with two additional +1/+1 counters on it."
rule(/^put target creature card exiled with ~ onto the battlefield( tapped)? under your control(?: with (a|an|one|two|three) additional \+1\/\+1 counters? on it)?$/, (m) => ({ type: 'returnExiledWith', filter: 'creature', tapped: !!m[1], counters: m[2] ? wordToNum(m[2], 1) : 0 }));
// Semblance Anvil (imprint): "You may exile a nonland card from your hand."
rule(/^(?:you may )?exile an? (nonland |artifact |creature )?card from your hand$/, (m) => ({ type: 'imprintHand', filter: (m[1] || '').trim(), may: true }));
// Tinybones Joins Up: "any number of target players each discard a card" / "… each mill a card and lose 1 life"
rule(/^any number of target players each discard (a|one|two|three) cards?$/, (m) => ({ type: 'discard', n: m[1], who: 'target', target: { playersOnly: true, opponentOnly: false, count: 8, upTo: true } }));
rule(/^any number of target players each mill (a|one|two|three) cards?(?: and lose (\d+) life)?$/, (m) => [{ type: 'mill', n: m[1], who: 'target', target: { playersOnly: true, count: 8, upTo: true } }, ...(m[2] ? [{ type: 'loseLife', n: m[2], who: 'sameTarget' }] : [])]);
// Liliana of the Dark Realms −3: "Target creature gets +X/+X or -X/-X until end of turn" (the controller chooses).
rule(/^(target .+?) gets \+(\w+)\/\+(\w+) or -\2\/-\3 until end of turn$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'pumpOrShrink', p: m[2], t: m[3], target: t } : null; });
// Emblems: 'You get an emblem with "Swamps you control have '{T}: Add {B}{B}{B}{B}.'"'
rule(/^you get an emblem with "(swamps|forests|islands|mountains|plains|lands) you control have '\{t\}: add ((?:\{[wubrgc]\})+)\.?'\.?"$/, (m) => ({ type: 'emblem', emblem: 'landMana', sub: m[1] === 'lands' ? 'land' : m[1] === 'plains' ? 'plains' : m[1].replace(/s$/, ''), symbols: m[2].match(/\{([wubrgc])\}/g).map((z) => z[1].toUpperCase()), text: `${m[1][0].toUpperCase() + m[1].slice(1)} you control have "{T}: Add ${m[2].toUpperCase()}."` }));
// The Book of Vile Darkness: "Create Vecna, a legendary 8/8 black Zombie God creature token with indestructible and all triggered abilities of the exiled cards."
rule(/^create ([a-z' ,-]+?), a legendary (\d+)\/(\d+) ((?:white|blue|black|red|green|colorless)(?: and (?:white|blue|black|red|green))?) ([a-z ]+?) creature token with ([a-z, ]+?) and all triggered abilities of the exiled cards$/, (m) => ({ type: 'mergeToken', name: m[1].replace(/\b[a-z]/g, (c) => c.toUpperCase()), p: m[2], t: m[3], colors: m[4].split(' and ').map((c) => COLOR_WORDS[c]).filter(Boolean), subtypes: m[5].split(' '), keywords: kwList(m[6]) }));
rule(/^target creature can't attack until your next turn$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['noattack'], dur: 'next', target: { types: ['creature'], controller: null, count: 1, upTo: false } }));

// ---- v1.73: Mutagen Man deck (#40) ----
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on (target artifact or creature(?: you control)?|target creature or artifact(?: you control)?)$`), (m) => ({ type: 'counters', n: m[1], target: parseTarget(m[2]) }));
// Transmutation Font: "Create your choice of a Blood token, a Clue token, or a Food token."
rule(/^create your choice of (an? [a-z]+ token(?:, an? [a-z]+ token)*,? or an? [a-z]+ token)$/, (m) => parseOne(`create ${m[1]}`)?.[0] || null);
// Boseiju: "That player may search their library for a land card with a basic land type, put it onto the battlefield, then shuffle."
rule(/^that player may search their library for an? (land card with a basic land type|basic land card), put it onto the battlefield( tapped)?, then shuffle$/, (m) => ({ type: 'tutor', filter: /basic land card/.test(m[1]) ? 'basic land' : 'land', dest: 'battlefield', tapped: !!m[2], forPrevCtl: true }));
// Castle Garenbrig: "Add six {G}. Spend this mana only to cast creature spells or activate abilities of creatures."
rule(/^add (two|three|four|five|six|seven|eight|nine|ten) \{([wubrgc])\}$/, (m) => ({ type: 'addMana', symbols: Array.from({ length: wordToNum(m[1], 1) }, () => m[2].toUpperCase()) }));
rule(/^spend this mana only to cast creature spells(?: or activate abilities of creatures)?$/, () => ({ type: 'restrictLastMana', only: 'creature' }));
// Hideaway lands: "You may play the exiled card without paying its mana cost if <condition>."
rule(/^(?:you may )?play the exiled card without paying its mana cost(?: if (.+))?$/, (m) => { const c = m[1] ? parseCond(m[1]) : null; return m[1] && !c ? null : { type: 'playHideaway', ...(c ? { cond: c } : {}) }; });
// The Ozolith
rule(/^put those counters on ~$/, () => ({ type: 'subjectCountersToSelf' }));
rule(/^move all counters from ~ onto (target .+)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'moveCountersFromSelf', target: t } : null; });
// The Ooze: "create a Mutagen token for each +1/+1 counter on it" (it = the creature that left).
rule(/^create (a|an) ([a-z]+) token for each \+1\/\+1 counter on (?:it|that creature)$/, (m) => (PREDEF_KINDS.includes(m[2]) ? { type: 'token', n: 'x', xCount: '@subjectP1P1', kind: m[2], name: m[2][0].toUpperCase() + m[2].slice(1) } : null));
// Archdruid's Charm
rule(/^(?:then )?(?:that creature|it) deals damage equal to its power to ((?:up to one (?:other )?)?target .+)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'bite', prevMine: true, target: t } : null; });
// Second Harvest: "For each token you control, create a token that's a copy of that permanent."
rule(/^for each token you control, create a token that's a copy of that permanent$/, () => ({ type: 'copyEachTokenAll' }));
// For the Common Good: "Create X tokens that are copies of target token you control."
rule(new RegExp(`^create ${NUM} tokens that are copies of (target token you control|target creature token you control)$`), (m) => { const t = parseTarget(m[2]); return t ? { type: 'copyToken', n: m[1], target: { ...t, token: true } } : null; });

// ---------- Groups and grants ----------
// "each modified creature you control", "Elves you control", "creature tokens you control", "other attacking creatures"…
// Returns a filter, or null if any word isn't understood (so nothing is silently misread).
const COLOR_WORDS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const PLURALS = { plains: 'plains', elves: 'elf', dwarves: 'dwarf', wolves: 'wolf', werewolves: 'werewolf', faeries: 'faerie', mice: 'mouse', foxes: 'fox', sphinxes: 'sphinx', allies: 'ally', merfolk: 'merfolk', pegasi: 'pegasus', homunculi: 'homunculus', fungi: 'fungus', octopi: 'octopus', zombies: 'zombie', vampires: 'vampire', humans: 'human', knights: 'knight', heroes: 'hero' };
const GROUP_STOP = new Set(['a', 'an', 'the', 'it', 'its', 'that', 'this', 'they', 'them', 'those', 'target', 'and', 'or', 'of', 'to', 'player', "player's", 'players', 'card', 'cards', 'spell', 'spells', 'you', 'your', 'opponent', 'opponents', 'each', 'all', 'up', 'one', 'two', 'three', 'x', 'chosen', 'type', 'name', 'named', 'enters', 'dies', 'this', 'turn', 'combat', 'damage', 'creatures', 'creature']);
export function parseGroup(phrase) {
  phrase = String(phrase).replace(/\bnon-(?=[a-z])/g, 'non'); // "non-Human" = "nonhuman" (v1.73)
  let p = ` ${phrase.toLowerCase().trim().replace(/^(each|all) /, '')} `;
  const f = { types: [] };
  const take = (re, fn) => { const m = re.exec(p); if (!m) return; fn(m); p = p.slice(0, m.index) + ' ' + p.slice(m.index + m[0].length); };
  take(/ (you control|your opponents control|an opponent controls|you don't control|target player controls|target opponent controls|that player controls)\b/, (m) => { f.controller = m[1] === 'you control' ? 'you' : 'opponent'; });
  take(/ with power (\d+) or greater\b/, (m) => { f.minPower = +m[1]; });
  take(/ with power (\d+) or less\b/, (m) => { f.maxPower = +m[1]; });
  take(/ with mana value (\d+) or less\b/, (m) => { f.maxCmc = +m[1]; });
  take(/ with mana value (\d+) or greater\b/, (m) => { f.minCmc = +m[1]; });
  take(/ with (?:a |one or more )?\+1\/\+1 counters? on (?:it|them)\b/, () => { f.counters = 'p1p1'; });
  take(/ with (?:a counter|counters|one or more counters) on (?:it|them)\b/, () => { f.counters = 'any'; });
  take(/ with (flying|trample|deathtouch|lifelink|haste|vigilance|reach|menace|first strike|defender|indestructible)\b/, (m) => { f.hasKw = m[1]; });
  take(/ without (flying|defender)\b/, (m) => { f.noKw = m[1]; });
  take(/ that (?:are|is|'s) (attacking|blocking|tapped|untapped)\b/, (m) => { f[m[1]] = true; });
  take(/ (white|blue|black|red|green) (?:and\/or|or) (white|blue|black|red|green)\b/, (m) => { f.colorsAny = [COLOR_WORDS[m[1]], COLOR_WORDS[m[2]]]; }); // v1.165: Murkfiend Liege "green and/or blue creatures you control"
  take(/ that entered (?:the battlefield )?this turn\b/, () => { f.enteredThisTurn = true; }); // v1.115: Deathleaper "creatures you control that entered this turn"
  let sub = null;
  for (const w of p.trim().replace(/\bnon-([a-z])/g, 'non$1').split(/\s+/).filter(Boolean)) { // v1.128: "non-Dinosaur" (hyphen) like "nonhuman"
    if (w === 'other' || w === 'another') f.other = true;
    else if (['modified', 'equipped', 'enchanted', 'attacking', 'blocking', 'tapped', 'untapped', 'legendary', 'nontoken', 'unblocked'].includes(w)) f[w] = true;
    else if (w === 'token' || w === 'tokens') f.token = true;
    else if (w === 'commander' || w === 'commanders') f.commander = true;
    else if (COLOR_WORDS[w]) f.color = COLOR_WORDS[w];
    else if (/^non(white|blue|black|red|green)$/.test(w)) f.notColor = COLOR_WORDS[w.slice(3)];
    else if (w === 'colorless') f.colorless = true;
    else if (w === 'multicolored') f.multicolored = true;
    else if (/^(creature|artifact|enchantment|land|planeswalker|permanent)s?$/.test(w)) { const t = w.replace(/s$/, ''); if (t !== 'permanent' && !f.types.includes(t)) f.types.push(t); if (t === 'permanent') f.anyType = true; }
    else if (/^non(creature|land|artifact)$/.test(w)) f['non' + w.slice(3)] = true;
    else if (/^non[a-z]{3,}$/.test(w) && !/^non(enchantment|planeswalker|basic|legendary)$/.test(w)) f.notSubtype = PLURALS[w.slice(3)] || w.slice(3).replace(/s$/, ''); // "non-Human creatures" (v1.73)
    else if ((w === 'and' || w === 'or' || w === 'and/or') && sub) continue; // "Skeleton and Zombie creatures"
    else if (/^[a-z]+$/.test(w) && !GROUP_STOP.has(w)) { const one = PLURALS[w] || w.replace(/s$/, ''); if (!sub) sub = one; else { f.subtypeAny = [...(f.subtypeAny || [sub]), one]; } }
    else return null;
  }
  if (f.subtypeAny) { /* several types: any of them */ } else if (sub) f.subtype = sub;
  const NONCREATURE_SUB = { food: 'artifact', treasure: 'artifact', clue: 'artifact', blood: 'artifact', equipment: 'artifact', vehicle: 'artifact', aura: 'enchantment', saga: 'enchantment', shrine: 'enchantment' };
  if (!f.types.length && !f.anyType && NONCREATURE_SUB[f.subtype]) f.types = [NONCREATURE_SUB[f.subtype]];
  if (!f.types.length && !f.anyType) f.types = ['creature'];
  // v1.102: "artifact creatures" / "enchantment creatures" (type words side by side, no "or") means BOTH types.
  if (f.types.length > 1 && /\b(artifact|enchantment|land|legendary) (creature|land|artifact|enchantment)s?\b/.test(phrase.toLowerCase()) && !/\b(artifact|creature|enchantment|land|planeswalker)s?,? (or|and\/or) /.test(phrase.toLowerCase())) f.allTypes = true;
  delete f.anyType;
  if (f.nonland) delete f.nonland, f.nonland = true;
  if (!f.subtype && !f.controller && f.types.length === 1 && f.types[0] === 'creature' && !Object.keys(f).some((k) => !['types', 'other'].includes(k)) && !/creature/.test(phrase)) return null;
  return f;
}

// "+2/+2 and gains flying", "flying and trample", "your choice of flying or lifelink", "protection from red".
const PROT_RE = /^protection from (white|blue|black|red|green|the color of your choice|the chosen color|everything|each color|all colors|creatures|artifacts)$/;
export function parseGrant(body) {
  let b = body.trim(); const g = { p: '+0', t: '+0', keywords: [] }; let m;
  b = b.replace(/ until end of turn and /, ' and ');
  if ((m = /^([+-](?:\d+|x))\/([+-](?:\d+|x)) and (can't be blocked|can't block)$/.exec(b))) return { ...g, p: m[1], t: m[2], keywords: [m[3] === "can't block" ? 'cantblock' : 'unblockable'] };
  if (b === 'all creature types') return { ...g, keywords: ['changeling'] };
  if ((m = /^([+-](?:\d+|x))\/([+-](?:\d+|x))(?:,? and (?:gains?|has|have) (.+))?$/.exec(b))) { g.p = m[1]; g.t = m[2]; if (!m[3]) return g; b = m[3]; }
  if ((m = /^your choice of (.+)$/.exec(b))) {
    const opts = m[1].replace(/,? or /g, ', ').split(/,\s*/).map((x) => x.trim()).filter(Boolean);
    if (!opts.every((k) => KEYWORDS.includes(k))) return null;
    g.choice = opts; return g;
  }
  b = b.replace(/\bprotection from ([a-z ]+?) and from /g, 'protection from $1, protection from '); // v1.114: Pristine Angel
  const parts = b.replace(/,? and /g, ', ').split(/,\s*/).map((x) => x.trim()).filter(Boolean);
  for (const k of parts) {
    if (KEYWORDS.includes(k)) g.keywords.push(k);
    else if (/^hexproof from /.test(k)) g.keywords.push('hexproof');
    else if ((m = PROT_RE.exec(k))) {
      if (m[1] === 'the color of your choice') g.protChoice = true;
      else if (m[1] === 'the chosen color') { g.protChoice = true; g.protChosen = true; } // v1.150: after "Choose a color."
      else if (COLOR_WORDS[m[1]]) g.keywords.push('prot:' + COLOR_WORDS[m[1]]);
      else if (m[1] === 'creatures') g.keywords.push('prot:creatures');
      else if (m[1] === 'artifacts') g.keywords.push('prot:artifacts');
      else if (m[1] === 'each color' || m[1] === 'all colors') g.keywords.push(...['W', 'U', 'B', 'R', 'G'].map((c) => 'prot:' + c)); // v1.114: not colorless sources
      else g.keywords.push('prot:all');
    } else if (k === "can't block" || k === "can't be blocked") g.keywords.push(k === "can't block" ? 'cantblock' : 'unblockable');
    else if ((m = /^annihilator (\d+)$/.exec(k))) g.keywords.push('annihilator:' + m[1]); // v1.126: Eldrazi Conscription
    else return null;
  }
  return g;
}

// One rule for "X gains/gets … until end of turn" with any group, target or attached creature. Runs first; returns null
// (letting older, narrower rules try) when it doesn't fully understand the sentence.
rule(/^(?:until end of turn, |this turn, )?(.+?) (gains?|gets?|gain|get|has|have|can't block|can't be blocked|loses? all abilities)(?: (.+?))?(?: (until end of turn|until your next turn|until end of combat|this turn|for as long as ~ remains tapped))?$/, (m) => {
  let [, who, verb, rest, dur] = m;
  if (/^ha(?:s|ve)$/.test(verb) && dur !== 'for as long as ~ remains tapped') return null; // v1.125: "has shroud for as long as ~ remains tapped" only
  if (/^ha(?:s|ve)$/.test(verb)) verb = 'gains';
  if (rest) rest = rest.replace(/ and has /, ' and gains ');
  // "gains trample and gets +X/+X" → "gets +X/+X and gains trample"
  { const ro = /^gains?$/.test(verb) && rest && /^(.+?) and gets? ([+-](?:\d+|x)\/[+-](?:\d+|x))$/.exec(rest); if (ro) { verb = 'gets'; rest = `${ro[2]} and gains ${ro[1]}`; } }
  if (rest && !dur && /^(until end of turn|until your next turn|until end of combat|this turn)$/.test(rest)) { dur = rest; rest = undefined; }
  if (!dur && !/^(until end of turn|this turn), /.test(m[0])) return null;
  let g;
  if (/^can't/.test(verb)) { if (rest) return null; g = { p: '+0', t: '+0', keywords: [verb === "can't block" ? 'cantblock' : 'unblockable'] }; }
  else if (/^loses? all abilities$/.test(verb)) { if (rest) return null; g = { p: '+0', t: '+0', keywords: ['noabilities'] }; }
  else { if (!rest) return null; g = parseGrant(/^gets?$|^get$/.test(verb) ? rest : rest.replace(/^(.+)$/, (x) => (/^[+-]/.test(x) ? x : x))); if (!g) return null; if (/^gain/.test(verb) && /^[+-]/.test(rest)) return null; }
  const eff = { type: 'pump', ...g };
  if (dur === 'until your next turn') eff.dur = 'next';
  if (dur === 'for as long as ~ remains tapped') eff.whileTapped = true; // v1.125: Amber Prison, Rubinia Soulsinger, the Rods
  if (/^(it|that creature|they|those creatures|that permanent|the creature)$/.test(who)) return { ...eff, onPrev: true };
  if (/^(~|this creature|he|she)$/.test(who)) return { ...eff, who: 'self' };
  if (/^(equipped|enchanted) creature$/.test(who)) return { ...eff, who: 'attached' };
  if (/\btarget\b/.test(who)) { const t = parseTarget(who); return t ? { ...eff, target: t } : null; }
  const f = parseGroup(who); if (!f) return null;
  return { ...eff, who: 'group', filter: f };
});

rule(new RegExp(`^(?:you )?draw ${NUM} cards?(?: and (?:you )?lose ${NUM} life)?$`), (m) => [{ type: 'draw', n: m[1], who: 'you' }, ...(m[2] ? [{ type: 'loseLife', n: m[2], who: 'you' }] : [])]);
rule(new RegExp(`^target player draws ${NUM} cards?$`), (m) => ({ type: 'draw', n: m[1], who: 'target', target: { playersOnly: true, count: 1 } }));
rule(new RegExp(`^target player draws ${NUM} cards? and loses ${NUM} life$`), (m) => [{ type: 'draw', n: m[1], who: 'target', target: { playersOnly: true, count: 1 } }, { type: 'loseLife', n: m[2], who: 'sameTarget' }]);
// v1.135: Rishadan Footpad / Brigand, Aether Barrier, Isolation Cell, Power Taint: "Each opponent sacrifices a permanent unless they pay {2}",
// "That player loses 2 life unless they pay {2}." Each player may pay to skip it.
// v1.135: Phelddagrif, Soldevi Heretic: "Target opponent may draw a card." (the AI always does)
rule(new RegExp(`^(target opponent|target player|each opponent|that player) may draw ${NUM} cards?$`), (m) => ({ type: 'draw', n: m[2], theyMay: true, who: m[1] === 'each opponent' ? 'eachOpponent' : m[1] === 'that player' ? 'that' : 'target', ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^(each opponent|each player|that player|target opponent|target player) sacrifices (?:a|an) (creature|artifact|enchantment|permanent|land|nonland permanent) unless (?:they|that player|he or she) pays? \{(\d+)\}$/, (m) => ({ type: 'edict', who: /^each/.test(m[1]) ? m[1].slice(5) : /^that/.test(m[1]) ? 'that' : 'target', filter: filterAll(m[2]), unlessPay: +m[3], ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^(each opponent|each player|that player|target opponent|target player) loses (\d+) life unless (?:they|that player|he or she) pays? \{(\d+)\}$/, (m) => ({ type: 'loseLife', n: +m[2], who: m[1] === 'each opponent' ? 'eachOpponent' : m[1] === 'each player' ? 'each' : /^that/.test(m[1]) ? 'that' : 'target', unlessPay: +m[3], ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^that player sacrifices (?:a|an) (creature|artifact|enchantment|permanent|nonland permanent)$/, (m) => ({ type: 'edict', who: 'that', filter: filterAll(m[1]) }));
rule(new RegExp(`^that player (?:loses ${NUM} life|draws ${NUM} cards?)$`), (m) => (m[1] ? { type: 'loseLife', n: m[1], who: 'that' } : { type: 'draw', n: m[2], who: 'that' }));
rule(new RegExp(`^each player draws ${NUM} cards?$`), (m) => ({ type: 'draw', n: m[1], who: 'each' }));
rule(new RegExp(`^(?:~ |it )?deals? ${NUM} damage to (.+?)(?: and ${NUM} damage to (.+))?$`), (m) => {
  const out = [];
  const one = (n, who) => {
    if (/^each opponent$/.test(who)) return { type: 'damage', n, who: 'eachOpponent' };
    if (/^each (other )?creature( and each player)?$/.test(who) || /^each creature (you don't control|your opponents control)/.test(who)) return { type: 'damage', n, who: 'all', filter: { ...filterAll(who), types: ['creature'] }, players: /each player/.test(who) };
    if (/^each player$/.test(who)) return { type: 'damage', n, who: 'eachPlayer' };
    if (/^each creature and (?:each )?planeswalker (your opponents control|you don't control|an opponent controls)$/.test(who)) return { type: 'damage', n, who: 'all', filter: { types: ['creature', 'planeswalker'], controller: 'opponent' } }; // v1.165: Volcanic Torrent
    if (/^each creature without flying and each planeswalker$/.test(who)) return { type: 'damage', n, who: 'all', filter: { types: ['creature', 'planeswalker'], noFlying: true } };
    if (/^each creature without flying( and each player)?$/.test(who)) return { type: 'damage', n, who: 'all', filter: { types: ['creature'], noFlying: true }, players: /each player/.test(who) };
    // v1.110: any group — "each creature with flying" (Silklash Spider), "each player and each other creature" (Exocrine).
    let gm;
    if ((gm = /^(each player and )?each (.+?)( and each player)?$/.exec(who)) && !/\b(opponents?|players?|of|that|target)\b/.test(gm[2])) { const f = parseGroup(gm[2]); if (f) return { type: 'damage', n, who: 'all', filter: f, players: !!(gm[1] || gm[3]) }; }
    if (/^you$/.test(who)) return { type: 'damage', n, who: 'you' };
    if (/^its controller$/.test(who)) return { type: 'damage', n, who: 'itsController' };
    const t = parseTarget(who);
    return t ? { type: 'damage', n, target: t } : null;
  };
  out.push(one(m[1], m[2]));
  if (m[3]) out.push(one(m[3], m[4]));
  return out.every(Boolean) ? out : null;
});
rule(/^destroy (target .+|up to .+)$/, (m) => { if (/, then [a-z]|, and (?!target\b|up to\b|all\b|\/or\b)[a-z]/.test(m[1])) return null; const t = parseTarget(m[1]); return t && { type: 'destroy', target: t }; });
rule(/^each other creature that's attacking one of your opponents gets ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpAttackingOpps', p: m[1], t: m[2] })); // v1.163: Martial Impetus
rule(new RegExp(`^shuffle your hand and graveyard into your library, then draw ${NUM} cards$`), (m) => ({ type: 'timetwister', who: 'you', n: m[1] })); // Midnight Clock
rule(/^creatures (your opponents control|target (?:player|opponent) controls) attack this turn if able$/, (m) => ({ type: 'forceAttack', ...(/^your/.test(m[1]) ? { who: 'eachOpponent' } : { who: 'target', target: { playersOnly: true, count: 1, ...(/opponent/.test(m[1]) ? { opponentOnly: true } : {}) } }) })); // Bident of Thassa
rule(/^(create an? .+? token) unless that creature's controller pays \{(\d+)\}$/, (m) => { const e = parseOne(m[1]); return e && e.length === 1 && e[0].type === 'token' ? { type: 'unlessCtlPays', n: +m[2], effects: e } : null; }); // Kazuul
rule(/^each creature that convoked (?:~|it) connives$/, () => ({ type: 'connive', who: 'convoked' })); // Lethal Scheme
rule(/^put an? (\+1\/\+1|flying) counter on each creature that convoked (?:~|it)$/, (m) => ({ type: 'countConvoked', kind: m[1] === 'flying' ? 'flying' : 'p1p1' })); // Venerated Loxodon, Zephyr Singer
rule(/^return up to x target (creature|artifact|land|permanent) cards from your graveyard to (the battlefield|your hand), where x is the number of times ~ was kicked$/, (m) => ({ type: 'reanimate', filter: m[1], dest: /hand/.test(m[2]) ? 'hand' : 'battlefield', from: 'you', count: 'x', xCount: '@kicks', n: 'x' })); // Marshal's Anthem
rule(/^that player returns a(?: ([a-z]+))? card from their graveyard to their hand$/, (m) => ({ type: 'reanimate', filter: m[1] || '', dest: 'hand', from: 'you', forThat: true })); // Skullwinder
rule(/^each player who controls a permanent named ~ draws (a|two) cards?$/, (m) => ({ type: 'draw', n: m[1], who: 'eachNamed' })); // Bonder's Ornament
rule(/^add \{([wubrg])\} or \{([wubrg])\} for each (permanent|creature) destroyed this way$/, (m) => ({ type: 'addMana', n: 'x', xCount: m[3] === 'creature' ? '@destroyed' : '@destroyedAll', combo: [m[1].toUpperCase(), m[2].toUpperCase()] })); // Culling Ritual
rule(/^(?:that creature|it's|it is|it)(?: is)? an? (white|blue|black|red|green) ([a-z]+) in addition to its other colou?rs and types$/, (m) => (isSubtype(m[2]) ? { type: 'alsoIs', color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]], sub: m[2] } : null)); // Rise from the Grave
rule(/^tap all other creatures you control$/, () => ({ type: 'tapAllWhat', what: 'creature', mine: true, other: true })); // Dread Cacodemon
rule(/^create an x\/x ([a-z ]+ creature token), where x is the number of creatures destroyed this way$/, (m) => { const e = parseOne(`create a 1/1 ${m[1]}`); return e && e.length === 1 && e[0].type === 'token' ? { ...e[0], p: 'x', t: 'x', xCount: '@destroyed' } : null; }); // Phyrexian Rebirth
rule(/^any number of target players each mill half their library, rounded down$/, () => ({ type: 'millHalf', up: false, who: 'target', target: { playersOnly: true, count: 9, upTo: true } })); // Singularity Rupture
rule(/^~ deals damage to each creature equal to the number of artifacts that were put into graveyards from the battlefield this turn$/, () => ({ type: 'damage', n: 'x', xCount: 'artifact put into a graveyard from the battlefield this turn', who: 'all', filter: { types: ['creature'] } })); // Structural Assault
rule(/^search target opponent's library for up to (\w+) creature cards and put them into their graveyard$/, (m) => ({ type: 'buryFromLib', n: wordToNum(m[1], 3), filter: 'creature', target: { playersOnly: true, opponentOnly: true, count: 1 } })); // Life's Finale
// ---- v1.167 ----
const quotedTrigger = (text) => { const t = parseTrigger(text.replace(/\bthis (?:creature|permanent|token)\b/gi, '~').replace(/\.?$/, '')); return t && t.on?.length && t.effects?.length && !t.unhandled?.length && !t.effects.some((e) => e.target) ? (t.effects.forEach((e) => { if (e.xCount === '@attackingSubtype') e.xCount = '@amount'; }), t) : null; };
// "Target creature gains flying and "Whenever this creature deals combat damage to a player, draw that many cards" until end of turn." (Subterfuge)
rule(/^(target creature(?: you control)?) gains ([a-z ,]+?) and "(whenever .+?)\.?" until end of turn$/, (m) => { const kw = kwList(m[2]); const target = parseTarget(m[1]); const trigger = quotedTrigger(m[3]); return kw.length && target && trigger ? [{ type: 'pump', p: '+0', t: '+0', keywords: kw, target }, { type: 'watchTrig', who: 'prev', trigger }] : null; });
// "Whenever that creature deals combat damage to a player this combat, ~ becomes prepared." (Stensian Sanguinist): the ability is this card's, the creature is watched
rule(/^whenever that creature deals combat damage to a player this combat, (~ [^".]+)$/, (m) => { const trigger = quotedTrigger(`whenever ~ deals combat damage to a player, ${m[1]}`); return trigger ? { type: 'watchTrig', who: 'prev', mine: true, combat: true, trigger } : null; });
rule(/^(target creature with haste) can't be blocked this turn except by creatures with haste$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['evadeOnly:haste'], target: parseTarget(m[1]) })); // Speed
rule(/^each opponent loses all counters$/, () => ({ type: 'loseCounters' })); // Final Act
rule(/^(?:you )?(?:may )?return (?:an?|up to one) (land|creature|artifact|enchantment|permanent|instant or sorcery) card from your graveyard to your hand$/, (m) => ({ type: 'gyPick', filter: m[1], may: /^(?:you )?may|up to one/.test(m[0]) })); // Witherbloom Command (not targeted)
rule(/^if you sacrificed a permanent this way, (?:you may )?return another permanent card from your graveyard to your hand$/, () => ({ type: 'gyPick', filter: 'permanent', may: true, ifSacd: true })); // Deadly Brew
R.unshift([/^(?:you may )?cast target (instant or sorcery|instant|sorcery) card from a graveyard without paying its mana cost$/, (m) => ({ type: 'castGyNow', filter: m[1], maxMv: null, free: true, anyGy: true })]); // Impulsivity
rule(/^(?:you may )?play target ([a-z]+) card from your graveyard without paying its mana cost$/, (m) => (isSubtype(m[1]) ? { type: 'castGyNow', filter: m[1], maxMv: null, free: true, play: true } : null)); // Horde of Notions
rule(/^put an? (shield|\+1\/\+1) counter on a creature you control$/, (m) => ({ type: 'counterMine', kind: m[1] === 'shield' ? 'shield' : 'p1p1' })); // Titan of Industry (not targeted)
rule(/^create an? ((?:white|blue|black|red|green)(?:(?: and |, | )(?:white|blue|black|red|green))*) ([a-z]+) creature token with "(?:~|this token|this creature)'s power and toughness are each equal to the number of creatures you control\.?"$/, (m) => { const nm = m[2][0].toUpperCase() + m[2].slice(1); const colors = m[1].match(/white|blue|black|red|green/g).map((c) => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[c]); return isSubtype(m[2]) ? { type: 'token', n: 1, name: nm, sf: { name: nm, type_line: `Token Creature — ${nm}`, oracle_text: "This creature's power and toughness are each equal to the number of creatures you control.", power: '*', toughness: '*', colors } } : null; }); // Vernal Sovereign, Voice of Resurgence
rule(/^each player who controls a creature with power (\d+) or greater draws a card$/, (m) => ({ type: 'drawIfPower', min: +m[1] })); // Shatter the Sky
rule(/^if it isn't a token, create (two|three) tokens that are copies of it$/, (m) => ({ type: 'copyToken', who: 'subject', n: m[1], cond: { k: 'subjectReal' } })); // Gruff Triplets
rule(/^put a number of \+1\/\+1 counters equal to its power on each creature you control named ~$/, () => ({ type: 'countersNamed', n: 'x', xCount: '@lastPower' }));
rule(/^(?:you may )?put that many \+1\/\+1 counters on each creature you control$/, () => ({ type: 'counters', n: 'x', xCount: '@amount', who: 'allYours', other: false })); // Nykthos Paragon
rule(/^create an x\/x ([a-z ]+? creature token), where x is the life paid as ~ entered$/, (m) => { const f = [parseOne(`create an x/x ${m[1]}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? { ...f[0], xCount: '@lifePaidIn' } : null; }); // Phyrexian Processor
rule(/^(?:you may )?gain 1 life for each of that spell's colors$/, () => ({ type: 'gainLife', n: 'x', xCount: '@spellColors' })); // Ancient Cornucopia
rule(/^station ~$/, () => ({ type: 'station' }));
// A first paragraph read as a whole, then the rest of the spell (null when the rest isn't understood).
const withRest = (rest, first) => { const t = (rest || '').trim(); if (!t) return first; const r = parseEffectText(t); return r.effects.length && !r.unhandled.length ? [...first, ...r.effects] : null; };
// ---- v1.175 (fixer B, batch 2) ----
rule(/^target player takes two extra turns after this one$/, () => ({ type: 'extraTurn', n: 2, target: { playersOnly: true, count: 1, types: [] } })); // Time Stretch
rule(/^~ target nonwhite attacking creature$/, () => ({ type: 'exile', target: parseTarget('target nonwhite attacking creature') })); // Exile (the card's own name is the verb)
rule(/^target opponent skips their next combat phase$/, () => ({ type: 'skipCombat', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } })); // Stonehorn Dignitary
rule(/^put a \+1\/\+1 counter and an? ([a-z ]+) counter on (target creature(?: you control)?)$/, (m) => (KEYWORDS.includes(m[1]) ? [parseOne(`put a +1/+1 counter on ${m[2]}`), { type: 'kwCounter', kw: m[1], onPrev: true }].flat() : null)); // Unexpected Fangs
rule(/^that player discards that many cards$/, () => ({ type: 'discard', n: 'x', who: 'that', xCount: '@amount' })); // Dreamstealer
rule(/^each player may scry (\d+)$/, (m) => ({ type: 'scryAll', n: +m[1] })); // Eager Construct
rule(/^(?:you may )?put a land card from your graveyard on top of your library$/, () => ({ type: 'gyToTop', filter: 'land' })); // Glowspore Shaman
rule(/^~ deals (\d+) damage to any target chosen at random$/, (m) => ({ type: 'randomHit', n: +m[1] })); // Goblin Test Pilot
rule(/^put the cards in your hand on the bottom of your library in any order, then draw that many cards$/, () => ({ type: 'handBottom' })); // Arjun, the Shifting Flame
rule(/^any number of target players each draw (\w+) cards$/, (m) => ({ type: 'manyDraw', n: wordToNum(m[1], 20) })); // Jace, Memory Adept
rule(/^put up to two creature cards from your hand onto the battlefield$/, () => [{ type: 'putFromHand', filter: 'creature' }, { type: 'putFromHand', filter: 'creature' }]); // Tooth and Nail
rule(/^(?:you may )?return target creature to its owner's hand if its power is less than ~'s power$/, () => ({ type: 'weakBounce', target: { types: ['creature'], count: 1, upTo: true } })); // Sage-Eye Avengers
rule(/^put a \+1\/\+1 counter on ~ for each creature that left the battlefield under your control this turn$/, () => ({ type: 'leftGrow' })); // Kutzil's Flanker
rule(/^(?:you may )?put ~ from your graveyard on top of your library$/, () => ({ type: 'gySelfTop' })); // Gate Colossus

// ---- v1.175 (fixer B, batch 1) ----
rule(/^~ explores, then it explores again$|^it explores, then it explores again$/, () => [{ type: 'explore', who: 'self' }, { type: 'explore', who: 'self' }]); // Jadelight Ranger
rule(/^detain (up to (?:one|two|three) target [a-z ]+)$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'pump', p: '+0', t: '+0', keywords: ['noattack', "cantblock", 'noactivate'], dur: 'next', target: t }; }); // Azorius Justiciar (701.35)
rule(/^target player mills x cards, where x is the number of cards in that player's graveyard$/, () => ({ type: 'stoneMill', target: { playersOnly: true, count: 1, types: [] } })); // Keening Stone
rule(/^it deals (\d+) damage to each creature that player controls$/, (m) => ({ type: 'hitSide', n: m[1], who: 'that' })); // Shockmaw Dragon
rule(/^at the beginning of the next end step, untap up to (\w+) (lands|creatures|permanents)$/, (m) => ({ type: 'laterUntap', n: wordToNum(m[1], 1), what: m[2].slice(0, -1) })); // Teferi, Hero of Dominaria
rule(/^draw a card for each creature it devoured$/, () => ({ type: 'draw', n: 'x', who: 'you', xCount: '@devoured' })); // Skullmulcher
rule(/^exile target nonland permanent not named ~ and all other permanents with the same name as that permanent$/, () => ({ type: 'sphere', target: { ...parseTarget('target nonland permanent'), notNamed: "self" } })); // Detention Sphere
rule(/^each player reveals the top card of their library, loses life equal to that card's mana value, then puts it into their hand$/, () => ({ type: 'seerAll' })); // Duskmantle Seer
rule(/^(?:you may )?cast a spell from among those cards without paying its mana cost$/, () => ({ type: 'castTheirs' })); // Silent-Blade Oni
rule(/^you get (a|two|three) poison counters?$/, (m) => ({ type: 'poison', n: m[1], who: 'you' }));
rule(/^destroy ~ at end of combat$/, () => ({ type: 'ownEoc' })); // Arrogant Bloodlord

// ---- v1.175 (fixer B, part 1: speed) ----
rule(/^creatures you control get \+1\/\+0 until end of turn for each creature you control with first strike or double strike$/, () => ({ type: 'strikePump' })); // Tsagan

// ---- v1.174 (fixer A, part 2: emblems, tokens, attached cards) ----
rule(/^whenever (.+?) this turn, (.+)$/, (m) => { if (/^you (?:next|cast your next)|copy the exiled card/.test(m[1] + m[2])) return null; const text = `Whenever ${/become the monarch/.test(m[2]) ? m[1].replace(/to one or more players$/, 'to a player') : m[1]}, ${m[2]}.`; return emblemDef(text) ? { type: 'turnEmblem', text } : null; }); // Forth Eorlingas!, Ondu Rising
rule(/^whenever a creature dies this turn, each creature other than ~ gets ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'massacre', p: +m[1], t: +m[2] })); // Massacre Girl
rule(/^you get an emblem with "you have no maximum hand size\.?" and "(whenever .+?)\.?"$/, (m) => { const text = `${m[1][0].toUpperCase()}${m[1].slice(1)}.`; return emblemDef(text) ? [{ type: 'emblem', emblem: 'noMaxHand', text: 'You have no maximum hand size.' }, { type: 'emblem', emblem: 'trig', text }] : null; }); // Tamiyo, the Moon Sage
rule(/^you get an emblem with "instant and sorcery cards in your graveyard have retrace\.?"$/, () => ({ type: 'emblem', emblem: 'retrace', text: 'Instant and sorcery cards in your graveyard have retrace.' })); // Wrenn and Six
rule(/^(?:you may )?return that card from your graveyard to your hand$/, () => ({ type: 'subjectGyToHand' }));
rule(/^that player loses the game$/, () => ({ type: 'thatLoses' })); // Vraska, Golgari Queen
rule(/^gain control of those permanents$/, () => ({ type: 'takeAimed' })); // Dack Fayden
rule(/^until your next turn, creatures you control get ([+-]\d+)\/([+-]\d+)(?: and gain ([a-z ,]+))?$/, (m) => { const e = [parseOne(`creatures you control get ${m[1]}/${m[2]}${m[3] ? ` and gain ${m[3]}` : ''} until end of turn`)].flat(); return e.length && e.every((x) => x?.type === 'pump') ? e.map((x) => ({ ...x, dur: 'next' })) : null; }); // Sorin, Solemn Visitor
rule(/^create x (\d+\/\d+ .+? creature tokens?(?: with [a-z ,]+)?(?: named [a-z' -]+)?),? where x is the (damage dealt to your opponents this turn|amount of mana spent to cast it)$/, (m) => { const e = [parseOne(`create x ${m[1]}`)].flat(); return e.length === 1 && e[0]?.type === 'token' ? { ...e[0], n: 'x', xCount: m[2].startsWith('damage') ? '@dmgOpps' : '@spentThis' } : null; }); // Notorious Throng, Prossh
rule(/^create a number of (\d+\/\d+ .+? creature) tokens equal to the amount of excess damage dealt this way$/, (m) => { const e = [parseOne(`create a number of ${m[1]} tokens equal to the amount of excess damage dealt to that creature this way`)].flat(); return e.length === 1 && e[0]?.type === 'token' ? { ...e[0], xCount: '@excessLast' } : null; }); // Windswift Slice
rule(/^that creature's controller gains life equal to its power$/, () => parseOne('its controller gains life equal to its power')); // Solitude
rule(/^that creature becomes an? ([a-z]+) in addition to its other types$/, (m) => (isSubtype(m[1]) ? { type: 'prevSub', sub: m[1] } : null)); // Olivia Voldaren
rule(/^its owner creates (an? .+? creature token(?: with [a-z ,]+)?)$/, (m) => { const e = [parseOne(`create ${m[1]}`)].flat(); return e.length === 1 && e[0]?.type === 'token' ? { type: 'ownerToken', token: e[0] } : null; }); // Pharika
rule(/^target (player|opponent) becomes the monarch$/, (m) => ({ type: 'crown', target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1, types: [] } })); // Eomer, King of Rohan
rule(/^(target creature(?: you don't control)?) gets ([+-]\d+)\/([+-]\d+) until end of turn and attacks this turn if able$/, (m) => ({ type: 'pump', p: m[2], t: m[3], keywords: ['mustattack'], target: parseTarget(m[1]) })); // Chemister's Trick
rule(/^~ gets \+(\d+)\/\+(\d+) and becomes the colou?r of your choice until end of turn$/, (m) => { const e = [parseOne(`~ gets +${m[1]}/+${m[2]} until end of turn`), parseOne('~ becomes the color of your choice until end of turn')]; return e.every((x) => x) ? e.flat() : null; }); // Wild Mongrel
rule(/^until end of turn, target artifact token you control becomes an? (\d+)\/(\d+) ([a-z]+) artifact creature with ([a-z ,]+)$/, (m) => { const k = kwList(m[4]); return k.length && isSubtype(m[3]) ? { type: 'becomeSub', target: parseTarget('target artifact token you control'), wake: true, p: +m[1], t: +m[2], sub: m[3], keywords: k } : null; }); // The Mechanist
rule(/^equipped creature phases out$/, () => ({ type: 'attachedPhase' })); // Robe of Stars
rule(/^copy target instant or sorcery spell twice$/, () => { const e = [parseOne('copy target instant or sorcery spell')].flat(); return e.length === 1 && e[0]?.type === 'copySpell' ? { ...e[0], n: 2 } : null; }); // Echo Mage
rule(/^target creature gets ([+-]\d+)\/([+-]\d+) and loses all creature types until end of turn$/, (m) => [{ type: 'pump', p: m[1], t: m[2], keywords: [], target: parseTarget('target creature') }, { type: 'noTypes' }]); // Nameless Inversion
rule(/^creatures you control with power less than ~'s power gain ([a-z ,]+?) until end of turn$/, (m) => (kwList(m[1]).length ? { type: 'lesserGain', keywords: kwList(m[1]) } : null)); // Lena
rule(/^(?:then )?if you have more life than an opponent, (create .+)$/, (m) => { const e = [parseOne(m[1])].flat(); return e.length && e.every((x) => x) ? e.map((x) => ({ ...x, cond: { k: 'richer' } })) : null; }); // Feudkiller's Verdict
rule(/^put a \+1\/\+1 counter on equipped creature if it's (white|blue|black|red|green)$/, (m) => ({ type: 'colorCounter', color: COLOR_WORDS[m[1]] })); // Ring of Thune
rule(/^((?:you may )?have )?enchanted creature fights? (up to one target creature you don't control|target creature an opponent controls|target creature you don't control)$/, (m) => { const t = parseTarget(m[2]); return t && { type: 'attachedFights', target: { ...t, ...(m[1] ? { upTo: true } : {}) } }; }); // Cartouche of Strength, Warbriar Blessing
rule(/^an opponent gains control of it$/, () => parseOne('an opponent gains control of ~')); // Akroan Horse
rule(/^(?:then )?if ~ has (\w+) or more ([a-z]+) counters on it, transform it$/, (m) => ({ type: 'mapFlip', keep: true, n: wordToNum(m[1], 3), kind: m[2] })); // Wedding Announcement
rule(/^gain control of enchanted permanent until end of turn$/, () => ({ type: 'takeAttached' })); // Frenzied Fugue
rule(/^target creature other than ~ has base power and toughness (\d+)\/(\d+) until end of turn$/, (m) => ({ type: 'setBase', p: +m[1], t: +m[2], target: { ...parseTarget('target creature'), other: true } })); // Serendib Sorcerer
rule(/^each opponent exiles cards from the top of their library until that player has exiled cards with total mana value (\d+) or more$/, (m) => ({ type: 'hideous', n: +m[1] })); // Tasha's Hideous Laughter
rule(/^it deals damage equal to its power to (target player or planeswalker)$/, (m) => ({ type: 'attachedBite', target: parseTarget(m[1]) })); // Fiendlash
rule(/^enchanted creature deals (\d+) damage to its owner$/, (m) => ({ type: 'attachedHitsOwner', n: +m[1] })); // Enslave
rule(/^target creature gets \+2\/-2 or -2\/\+2 until end of turn$/, () => ({ type: 'eitherPump', a: [2, -2], b: [-2, 2], target: parseTarget('target creature') })); // Shaper Parasite
rule(/^create (an?|two|three|x) ((?:tapped )?\d+\/\d+ (?!.*\bcreature\b)[a-z ]+?) tokens?( with (?:flying|vigilance|haste|trample|lifelink|menace|deathtouch|first strike))?$/, (m) => { const w = m[2].split(' ').pop(); return isSubtype(w) ? parseOne(`create ${m[1]} ${m[2]} creature token${/^an?$/.test(m[1]) ? '' : 's'}${m[3] || ''}`) : null; }); // Infestation Sage, Mischievous Mystic
rule(/^(?:you may )?attach any number of auras and equipment you control to it$/, () => ({ type: 'gearUp' })); // Heavenly Blademaster
rule(/^~ becomes a copy of target permanent card in your graveyard until end of turn$/, () => ({ type: 'woodland' })); // Shifting Woodland
rule(/^(?:then )?if there are no charge counters on ~, create a treasure token and a 1\/1 colorless pilot creature token with "~ crews vehicles as though its power were 2 greater\.?"$/, () => ({ type: 'bankbuster' })); // Reckoner Bankbuster
// ---- v1.174 (fixer A, part 1: becoming, copying, granting) ----
// "Until end of turn, [group/target] get(s) +N/+N and gain(s) [keywords and] "[ability]"" — one temporary effect that carries the quoted ability.
const giveEot = (p, t, kw, text) => { if (/activate only once/.test(text)) return null; /* Touch of Vitae: a limit this can't keep */ const x = (text[0].toUpperCase() + text.slice(1).replace(/\.?$/, '.')).replace(/\{[^}]+\}/g, (z) => z.toUpperCase()); const g = grantedAbilities(x); const k = kw ? kwList(kw) : []; if (!g || g.statics?.length || g.keywords?.length || (kw && !k.length)) return null; return { type: 'giveEot', p: +(p || 0), t: +(t || 0), keywords: k, text: x }; };
rule(/^(?:until end of turn, )?(target .+?|any number of target .+?|that creature|it|~) (?:each )?(?:gets? ([+-]\d+)\/([+-]\d+) and )?gains? (?:([a-z ,]+?),? and )?"(.+)"( until end of turn)?$/, (m) => { if (!/^until end of turn, /.test(m[0]) && !m[6]) return null; const e = giveEot(m[2], m[3], m[4], m[5]); if (!e) return null; if (m[1] === '~') return { ...e, who: 'self' }; if (m[1] === 'it' || m[1] === 'that creature') return { ...e, onPrev: true }; const t = parseTarget(m[1]); return t && { ...e, target: t }; }); // Supernatural Stamina, Launch the Fleet, Setessan Tactics, Evolution Vat, Retraction Helix, Simic Basilisk
rule(/^until end of turn, (?!target |any number |each |that )([a-z -]+? you control) (?:get ([+-]\d+)\/([+-]\d+) and )?gain (?:([a-z ,]+?),? and )?"(.+)"$/, (m) => { const e = giveEot(m[2], m[3], m[4], m[5]); const up = /^face-up /.test(m[1]); const f = e && parseGroup(m[1].replace(/^face-up /, '')); return f ? { ...e, filter: { ...f, ...(up ? { faceUp: true } : {}) } } : null; }); // Dragonrage, Showstopper, Whisperwood Elemental, Firja's Retribution
rule(/^you get an emblem with "artifacts, creatures, enchantments, and lands you control have ([a-z ,]+?)\.?"$/, (m) => { const k = kwList(m[1]); return k.length ? { type: 'emblem', emblem: 'permKw', keywords: k, types: ['artifact', 'creature', 'enchantment', 'land'], text: m[0].slice(22, -1).replace(/^./, (z) => z.toUpperCase()) } : null; }); // Elspeth, Knight-Errant
rule(/^(?:that creature|it) also gains ([a-z ,]+?) until end of turn if (.+)$/, (m) => { const k = kwList(m[1]); const c = parseCond(m[2]); return k.length && c ? { type: 'alsoGain', keywords: k, cond: c } : null; }); // Temur Battle Rage
rule(/^if (.+?), (?:that creature|it) also gains ([a-z ,]+?) until end of turn$/, (m) => { const k = kwList(m[2]); if (!k.length) return null; const w = /^(?:that creature|it)(?:'s| is) (?:an? )?([a-z]+)$/.exec(m[1]); if (w) return w[1] === 'legendary' || isSubtype(w[1]) ? { type: 'alsoGain', keywords: k, only: w[1] } : null; const c = parseCond(m[1]); return c ? { type: 'alsoGain', keywords: k, cond: c } : null; }); // Yip Yip!, Gimli's Fury, Toolcraft Exemplar
rule(/^(?:then )?if there are (\w+) or more ([a-z]+) counters on (?:it|~), remove those counters, transform ~, and (create .+)$/, (m) => { const e = [parseOne(m[3])].flat(); return e.length === 1 && e[0]?.type === 'token' ? { type: 'mapFlip', n: wordToNum(m[1], 3), kind: m[2], token: e[0] } : null; }); // Treasure Map
rule(/^(another )?target vehicle you control becomes an artifact creature until end of turn$/, (m) => ({ type: 'vehicleWakes', target: { ...parseTarget('target vehicle you control'), ...(m[1] ? { other: true } : {}) } })); // Peacewalker Colossus
rule(/^it becomes an artifact creature until end of turn$/, () => ({ type: 'vehicleWakes', self: true })); // Fleetwheel Cruiser
rule(/^return any number of target aura and\/or equipment cards that could be attached to enchanted creature from your graveyard to the battlefield attached to enchanted creature$/, () => ({ type: 'gearBack', n: 99, to: 'enchanted' })); // Mantle of the Ancients
rule(/^(?:then )?return up to two target aura and\/or equipment cards from your graveyard to the battlefield attached to that creature$/, () => ({ type: 'gearBack', n: 2 })); // Unfinished Business
rule(/^(?:you may )?attach (that equipment|it) to (target (?:legendary |non-?[a-z]+ )?creature you control)$/, (m) => { if (m[1] === 'it' && m[2] === 'target creature you control') return null; const t = parseTarget(m[2]); return t && { type: 'attachIt', which: m[1] === 'it' ? 'self' : 'subject', target: t }; }); // Hammer of Nazahn, Mithril Coat, Rosethorn Halberd
rule(/^it gets \+(\d+)\/\+(\d+) until end of turn for each other attacking ([a-z]+)$/, (m) => (isSubtype(m[3]) ? { type: 'attackMates', p: +m[1], t: +m[2], sub: m[3] } : null)); // Goblin Rabblemaster, Goblin Piledriver, Angelic Captain
rule(/^(your opponents|players) can't gain life this turn$/, (m) => ({ type: 'noGain', who: m[1] === 'players' ? 'each' : 'eachOpponent' })); // Skullcrack, Atarka's Command
rule(/^until end of turn, creatures you control get ([+-]\d+)\/([+-]\d+) and creatures your opponents control get ([+-]\d+)\/([+-]\d+)$/, (m) => { const a = [parseOne(`creatures you control get ${m[1]}/${m[2]} until end of turn`), parseOne(`creatures your opponents control get ${m[3]}/${m[4]} until end of turn`)]; return a.every((x) => x) ? a.flat() : null; }); // Zealous Persecution
rule(/^gain control of (each|all) (noncommander )?(creatures?|artifacts?|permanents?)(?: with mana value (\d+) or less)?( you own)?$/, (m) => ({ type: 'takeAll', ofType: m[3].replace(/s$/, ''), ...(m[2] ? { nonCmd: true } : {}), ...(m[4] ? { maxCmc: +m[4] } : {}), ...(m[5] ? { own: true } : {}) })); // Subjugate the Hobbits, Gruul Charm
rule(/^untap all creatures and gain control of them until end of turn$/, () => ({ type: 'takeAll', ofType: 'creature', eot: true, untap: true })); // Insurrection
rule(/^~ becomes a copy of target land, except it has this ability$/, () => ({ type: 'stageCopy', target: parseTarget('target land') })); // Thespian's Stage
rule(/^each unblocked creature has base power and toughness (\d+)\/(\d+) until end of turn$/, (m) => ({ type: 'unblockedBase', p: +m[1], t: +m[2] })); // Inkfathom Witch
rule(/^target opponent creates (an? .+? creature token)$/, (m) => { const e = [parseOne(`create ${m[1]}`)].flat(); return e.length === 1 && e[0]?.type === 'token' ? { ...e[0], forWho: 'target', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } } : null; }); // Forbidden Orchard
rule(/^if an opponent is the monarch, (create .+)$/, (m) => { const e = [parseOne(m[1])].flat(); return e.length && e.every((x) => x) ? e.map((x) => ({ ...x, cond: { k: 'oppMonarch' } })) : null; }); // Queen Marchesa
rule(/^(target (?:creature|artifact creature|artifact|artifact token you control)) becomes an? ([a-z]+)(?: with| artifact creature with| creature with)? base power and toughness (\d+)\/(\d+) until end of turn$/, (m) => { const t = parseTarget(m[1]); return t && isSubtype(m[2]) ? { type: 'becomeSub', target: t, p: +m[3], t: +m[4], sub: m[2] } : null; }); // Omnibian
rule(/^until end of turn, target creature you control becomes an? ((?:white|blue|black|red|green)(?: and (?:white|blue|black|red|green))?) ([a-z]+) with base power and toughness (\d+)\/(\d+), loses all abilities, and gains ([a-z ,]+)$/, (m) => { const k = kwList(m[5]); return k.length && isSubtype(m[2]) ? { type: 'becomeSub', target: parseTarget('target creature you control'), p: +m[3], t: +m[4], sub: m[2], only: true, colors: m[1].split(' and ').map((w) => COLOR_WORDS[w]), lose: true, keywords: k } : null; }); // Dragonshift
rule(/^until end of turn, ~ has base power and toughness (\d+)\/(\d+), gains ([a-z ,]+?), and is an? ([a-z]+)$/, (m) => { const k = kwList(m[3]); return k.length && isSubtype(m[4]) ? { type: 'becomeSub', self: true, p: +m[1], t: +m[2], sub: m[4], only: true, keywords: k } : null; }); // Werewolf Pack Leader
rule(/^(?:~|that creature|target artifact) becomes an artifact creature with base power and toughness (\d+)\/(\d+)$/, (m) => (/^target/.test(m[0]) ? { type: 'artCreature', p: +m[1], t: +m[2], fixed: true, target: parseTarget('target artifact') } : null)); // Tezzeret, Agent of Bolas
rule(/^create ~? ?a 1\/1 white cat soldier creature token with vigilance that's blocking that creature$/, () => ({ type: 'tokenBlocks', token: [parseOne('create a 1/1 white cat soldier creature token with vigilance')].flat()[0] })); // Brimaz
rule(/^exile any number of target creatures and all auras attached to them$/, () => ({ type: 'exileWithAuras', target: parseTarget('any number of target creatures') })); // Silence the Believers
rule(/^return target creature you control and all auras you control attached to it to their owner's hand$/, () => ({ type: 'bounceWithAuras', target: parseTarget('target creature you control') })); // Orzhov Charm
rule(/^for each creature target player controls, create a token that's a copy of that creature$/, () => ({ type: 'cloneLegion', target: { playersOnly: true, count: 1, types: [] } })); // Clone Legion

// ---- v1.174 (fixer B, part 1) ----
rule(/^your opponents can't cast (noncreature )?spells this turn$/, (m) => ({ type: 'lockCast', non: m[1] ? 'creature' : undefined })); // Silence, Ranger-Captain of Eos
rule(/^prevent all (combat )?damage that would be dealt (?:this turn )?to (you and creatures you control|creatures you control|you and permanents you control|[a-z]+ you control)(?: this turn)?$/, (m) => { const w = m[2]; const s = /^([a-z]+) you control$/.exec(w); const sb = s && s[1] !== 'creatures' ? singularSub(s[1]) : null; if (sb && !isSubtype(sb)) return null; return { type: 'turnShield', combat: !!m[1], you: /^you and/.test(w), to: sb ? 'sub' : /permanents/.test(w) ? 'perms' : 'creatures', sub: sb || undefined }; }); // Safe Passage, Loyal Unicorn, Pack Leader
rule(/^prevent all (combat )?damage that would be dealt this turn by creatures (your opponents control|target opponent controls|target player controls)$/, (m) => ({ type: 'turnShield', combat: !!m[1], to: 'all', by: /^your/.test(m[2]) ? 'opps' : 'target', ...(/^target/.test(m[2]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[2]), count: 1, types: [] } } : {}) })); // Obscuring Haze, Encircling Fissure
rule(/^prevent all damage that (white|blue|black|red|green)(?: and\/or (white|blue|black|red|green))? sources would deal to creatures you control this turn$/, (m) => ({ type: 'turnShield', to: 'creatures', colors: [m[1], m[2]].filter(Boolean).map((c) => COLOR_WORDS[c]) })); // Surge of Salvation
rule(/^prevent all damage that sources of the color of your choice would deal this turn$/, () => ({ type: 'turnShield', to: 'all', colors: 'choose' })); // Prismatic Strands
rule(/^prevent all damage (?:an? )?(?:(white|blue|black|red|green) )?source of your choice would deal this turn$/, (m) => ({ type: 'muteSource', color: m[1] ? COLOR_WORDS[m[1]] : undefined })); // Burrenton Forge-Tender
rule(/^prevent all damage that would be dealt to you this turn by a source of your choice$/, () => ({ type: 'muteSource', toYou: true })); // Consulate Surveillance

// ---- v1.174 (fixer B, part 3) ----
rule(/^~ can't be blocked this turn except by creatures with haste$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['evadeOnly:haste'], who: 'self' })); // Gingerbrute
rule(/^creatures you control with defender can attack this turn as though they didn't have defender$/, () => ({ type: 'wallsMarch' })); // Wakestone Gargoyle
rule(/^each opponent skips their next untap step$/, () => ({ type: 'oppsSkipUntap' })); // Brine Elemental
rule(/^(?:you may )?change ~'s base power and toughness to that creature's power and toughness until end of turn$/, () => ({ type: 'mimicBase' })); // Eldrazi Mimic
rule(/^(?:you may )?discard your hand and draw cards equal to the damage dealt to target opponent this turn$/, () => ({ type: 'hoardDraw', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } })); // Knollspine Dragon
rule(/^(?:you may )?add an amount of \{c\} equal to the number of creatures you control that share a creature type with it$/, () => ({ type: 'echoMana' })); // Mana Echoes
// ---- v1.174 (fixer B, part 2) ----
rule(/^each player may put an artifact, creature, enchantment, or land card from their hand onto the battlefield$/, () => ({ type: 'eachPut', what: ['artifact', 'creature', 'enchantment', 'land'], who: 'each' })); // Show and Tell
rule(/^each opponent may put a (legendary )?creature card from their hand onto the battlefield$/, (m) => ({ type: 'eachPut', what: ['creature'], legendary: !!m[1], who: 'eachOpponent' })); // Iwamori
rule(/^each player may search their library for up to (\w+) basic land cards, put them onto the battlefield( tapped)?, then shuffle$/, (m) => ({ type: 'eachRamp', n: m[1], tapped: !!m[2] })); // Veteran Explorer
rule(/^each player (shuffles the cards from their hand into their library|discards all the cards in their hand), then draws that many cards$/, (m) => ({ type: 'eachWheel', shuffle: /^shuffles/.test(m[1]) })); // Winds of Change, Incendiary Command
rule(/^search your library for up to (\w+) (creature|artifact|enchantment|instant|sorcery|land) cards(?: with mana value (\d+) or less)?, reveal (?:them|those cards), put them into your hand, then shuffle$/, (m) => ({ type: 'tutorUpTo', n: m[1], filter: m[2], ...(m[3] ? { mvMax: +m[3] } : {}) })); // Ranger of Eos
rule(/^each player gets (a|two|three) poison counters?$/, (m) => ({ type: 'poisonEach', n: m[1] })); // Ichor Rats
rule(/^each other player loses (\d+) life$/, (m) => ({ type: 'loseLife', n: m[1], who: 'eachOpponent' })); // Urborg Syphon-Mage
rule(/^each opponent loses two times x life$/, () => ({ type: 'loseLife', n: 'x', who: 'eachOpponent', xTimes: 2 })); // Debt to the Deathless
rule(/^(?:you )?draw a card for each creature card put into their graveyard this way$/, () => ({ type: 'draw', n: 'x', xCount: '@milledCreatures', who: 'you' })); // Coerced Confession
rule(/^each opponent who doesn't control an? ([a-z]+) loses (\d+) life$/, (m) => (isSubtype(m[1]) ? { type: 'lackLose', sub: m[1], n: +m[2] } : null)); // Thornbow Archer
rule(/^each opponent sacrifices an? ((?:creature|artifact|permanent)s? with [a-z ]+)$/, (m) => { const f = parseGroup(m[1].replace(/^(\w+?) with/, '$1s with')); return f ? { type: 'edict', who: 'opponent', filter: f } : null; }); // Pick Your Poison
rule(/^(?:you may )?put target creature card from that player's graveyard onto the battlefield under your control$/, () => ({ type: 'reanimate', filter: 'creature', dest: 'battlefield', from: 'that' })); // Ink-Eyes, Scion of Darkness
rule(/^(?:you may )?put a creature card with mana value equal to the number of ([a-z]+) counters on ~ from your hand onto the battlefield$/, (m) => ({ type: 'putFromHand', filter: 'creature', eqCounters: m[1] })); // Aether Vial
rule(/^(?:you may )?put a basic land card from your hand onto the battlefield tapped$/, () => ({ type: 'putLand', tapped: true, basic: true })); // Terrain Generator
rule(/^(?:you may )?put a historic permanent card from your hand onto the battlefield$/, () => ({ type: 'putFromHand', filter: 'historic', permOnly: true })); // Thran Temporal Gateway
rule(/^creatures and lands target opponent controls don't untap during their next untap step$/, () => ({ type: 'exhaust', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } })); // Exhaustion
rule(/^you gain x life, where x is the number of cards in your hand minus (\d+)$/, (m) => ({ type: 'handOver', k: +m[1], act: 'gain' })); // Ivory Tower

// ---- v1.174 (fixer C, part 1) ----
const withCond = (r, c) => { const l = r && [r].flat(); return l?.length && c ? l.map((e) => ({ ...e, cond: e.cond ? { k: 'all', of: [e.cond, c] } : c })) : null; };
const KWC = '(?:flying|first strike|double strike|deathtouch|haste|hexproof|indestructible|lifelink|menace|reach|trample|vigilance)';
rule(/^(?:you )?put an? (creature|artifact|enchantment|planeswalker|permanent) card from a graveyard onto the battlefield under your control$/, (m) => ({ type: 'reanimate', filter: m[1], dest: 'battlefield', from: 'any' })); // Extract from Darkness
rule(/^put target (creature|artifact|enchantment|planeswalker) card from a graveyard onto the battlefield under its owner's control$/, (m) => ({ type: 'reanimate', filter: m[1], dest: 'battlefield', from: 'any', ownerCtl: true })); // Kenrith
rule(/^put all (creature|artifact|enchantment|planeswalker) cards from all graveyards onto the battlefield under your control$/, (m) => ({ type: 'returnAllGy', filter: m[1], allGy: true, mine: true })); // Rise of the Dark Realms
rule(/^target opponent sacrifices an? (creature|artifact|enchantment|land|planeswalker), discards (\w+) cards?,? (?:then|and) loses (\d+) life$/, (m) => [{ type: 'edict', who: 'target', filter: { types: [m[1]] }, target: { playersOnly: true, opponentOnly: true, count: 1 } }, { type: 'discard', n: m[2], who: 'prevPlayer' }, { type: 'loseLife', n: m[3], who: 'prevPlayer' }]); // Cruel Ultimatum
rule(/^if (that|an artifact or creature) spell is countered this way, put (?:it|that card) (?:into its owner's (hand)|on (top) of its owner's library|on the (top or bottom) of its owner's library|onto the (battlefield) under your control) instead of into (?:that player's|its owner's) graveyard$/, (m) => ({ type: 'counterTo', to: m[2] || m[3] || (m[4] ? 'choose' : 'battlefield'), ifTypes: m[1] === 'that' ? undefined : ['artifact', 'creature'] })); // Remand, Memory Lapse, Hinder, Desertion
rule(/^counter target spell you don't control$/, () => ({ type: 'counter', filter: '' })); // Counterflux
rule(/^counter each spell you don't control$/, () => ({ type: 'counterEach' })); // Counterflux, overloaded
rule(/^counter target spell with mana value (\d+)$/, (m) => ({ type: 'counter', filter: '', minCmc: +m[1], maxCmc: +m[1] })); // Spell Snare, Mental Misstep
rule(/^its controller can't cast spells this turn$/, () => ({ type: 'muteCtl' })); // Render Silent
rule(/^if (x is (\d+) or more|~ was kicked|you have no cards in hand), ~ can't be countered and the damage can't be prevented$/, (m) => ({ type: 'noStop', ...(m[2] ? { minX: +m[2] } : m[1] === '~ was kicked' ? { kicked: true } : { hellbent: true }) })); // Banefire, Demonfire
rule(/^sacrifice (?:it|~) unless it escaped$/, () => ({ type: 'sacSelfNow', cond: { k: 'not', c: { k: 'escaped' } } })); // Uro, Kroxa
rule(/^(?:a|any) creature dealt damage this way can't be regenerated this turn$/, () => ({ type: 'noRegenPrev' })); // Incinerate
rule(/^~ deals damage to target creature equal to the discarded card's mana value$/, () => ({ type: 'damage', n: 'x', xCount: '@discardedMv', target: parseTarget('target creature') })); // Mercurial Chemister
rule(/^put x \+1\/\+1 counters on target creature you control, where x is the power of the creature that died$/, () => ({ type: 'counters', n: 'x', xCount: '@diedPower', target: parseTarget('target creature you control') })); // Death's Presence
rule(/^choose a land of each basic land type, then destroy those lands$/, () => ({ type: 'titan' })); // Sundering Titan
rule(/^that player or that planeswalker's controller discards (\w+) cards?$/, (m) => ({ type: 'discard', n: m[1].toLowerCase(), who: 'plOrPw' })); // Blightning, Rakdos's Return
rule(/^that player or that planeswalker's controller discards (\w+) cards?, then sacrifices (\w+) permanents$/, (m) => [{ type: 'discard', n: m[1], who: 'plOrPw' }, { type: 'edict', n: m[2], who: 'plOrPw', filter: { types: ['permanent'] } }]); // Nicol Bolas, Planeswalker
rule(/^put an? ([+-]1\/[+-]1) counter on target creature, two \1 counters on another target creature, and three \1 counters on a third target creature$/, (m) => ['a', 'two', 'three'].map((n, i) => ({ type: 'counters', n, ...(m[1] === '-1/-1' ? { kind: 'm1m1' } : {}), target: { ...parseTarget('target creature'), ...(i ? { notChosen: true } : {}) } }))); // Incremental Growth / Blight
rule(/^return target spell or (nonland )?permanent( an opponent controls)? to its owner's hand$/, (m) => ({ type: 'bounceAny', target: { types: ['permanent'], controller: m[2] ? 'opponent' : null, count: 1, ...(m[1] ? { nonland: true } : {}), orSpell: m[2] ? 'opp' : true } })); // Venser, Sink into Stupor
rule(/^put (target noncreature permanent) on top of its owner's library$/, (m) => ({ type: 'tuck', top: true, target: parseTarget(m[1]) })); // Primal Command
rule(/^target player shuffles their graveyard into their library$/, () => ({ type: 'gyShuffle', target: { playersOnly: true, count: 1 } }));
rule(/^each player shuffles their graveyard into their library$/, () => ({ type: 'gyShuffle', all: true }));
rule(/^until your next turn, whenever a creature deals combat damage to ~, destroy that creature$/, () => ({ type: 'thorns' })); // Vraska the Unseen
rule(/^~ deals damage to that player equal to the number of cards in their hand and you gain 1 life for each card in your hand$/, () => [{ type: 'damage', n: 'x', xCount: '@thatHand', who: 'that' }, { type: 'gainLife', n: 'x', xCount: '@hand' }]); // Sword of War and Peace
rule(/^if you control at least (\w+) other ([a-z]+), you may have ~ (deals? .+)$/, (m) => { const s = singularSub(m[2]); return isSubtype(s) ? withCond(parseOne(`~ ${m[3].replace(/^deal\b/, 'deals')}`), { k: 'othersThan', sub: s, min: wordToNum(m[1], 1) }) : null; }); // Valakut
rule(/^if you didn't lose life this turn, (?:you may )?(put an? [a-z]+ counter on ~)$/, (m) => withCond(parseOne(m[1]), { k: 'not', c: { k: 'lostLife', min: 1 } })); // Luminarch Ascension
rule(/^return all (nonland permanents|creatures|artifacts|enchantments|lands) target player (controls|owns) to their (?:owner's |owners' )?hands?$/, (m) => ({ type: 'bounceOf', filter: m[1] === 'nonland permanents' ? { types: ['permanent'], nonland: true } : { types: [m[1].slice(0, -1)] }, owns: m[2] === 'owns' || undefined, target: { playersOnly: true, count: 1 } })); // River's Rebuke, Hurkyl's Recall

// ---- v1.174 (fixer C, part 2) ----
rule(/^counter that spell unless its controller discards a card$/, () => ({ type: 'counterOrDiscard' })); // Reality Smasher
rule(/^discard all the cards in your hand, then draw that many cards plus one$/, () => ({ type: 'wheelPlus', plus: 1 })); // Chandra, Flamecaller
rule(/^~ deals (\d+) damage to that player unless they sacrifice a creature$/, (m) => ({ type: 'damageOrSac', n: +m[1], who: 'that' })); // Mogis
rule(/^it deals that much damage to each creature that player controls$/, () => ({ type: 'hitSide', n: 'x', xCount: '@amount', who: 'that' })); // Balefire Dragon
rule(/^~ deals (\d+) damage to (target (?:player|opponent)(?: or planeswalker)?) and (\d+) damage to each creature that player (?:or that planeswalker's controller )?controls$/, (m) => [{ type: 'damage', n: m[1], target: parseTarget(m[2]) }, { type: 'hitSide', n: +m[3], who: 'plOrPw' }]); // Radiating Lightning, Chandra's Fury
rule(/^(?:it|~) deals (\d+) damage to each opponent and each creature and planeswalker they control$/, (m) => ({ type: 'hitSide', n: +m[1], who: 'eachOpponent', pw: true, players: true })); // Goblin Chainwhirler
rule(/^search your library for up to x basic land cards, where x is (the number of lands you control|~'s power), put them onto the battlefield( tapped)?, then shuffle$/, (m) => ({ type: 'ramp', n: 'x', xCount: m[1] === "~'s power" ? '@selfPower' : 'land you control', filter: 'basic land', dest: 'battlefield', tapped: !!m[2], splitHand: false })); // Boundless Realms, Rampant Rejuvenator
rule(/^sacrifice (?:the|that) creature at the beginning of the next end step$/, () => ({ type: 'atEnd', act: 'sacrifice', onCreated: true })); // Sneak Attack
rule(/^remove up to (\w+) counters from (target .+)$/, (m) => { const t = /or opponent/.test(m[2]) ? null /* Price of Betrayal: a player's counters */ : parseTarget(m[2]); return t ? { type: 'removeAnyCounter', n: wordToNum(m[1], 3), upTo: true, target: t } : null; }); // Heartless Act, Glissa Sunslayer
rule(/^those creatures don't untap during that player's next untap step$/, () => ({ type: 'sleepThem' })); // Sleep
rule(/^put (\w+) \+1\/\+1 counters? on each creature you control and (\w+) loyalty counters? on each other planeswalker you control$/, (m) => [{ type: 'counters', n: m[1], who: 'allYours', other: false }, { type: 'loyalAll', n: wordToNum(m[2], 1) }]); // Ajani Unyielding
rule(/^sacrifice (?:it|~) unless you discard (two|three) cards$/, (m) => ({ type: 'sacUnlessDiscard', n: wordToNum(m[1], 2) })); // Avatar of Discord
rule(/^(?:mega flare — )?~ deals damage equal to the total mana value of other permanents you control to each opponent$/, () => ({ type: 'damage', n: 'x', xCount: '@otherMv', who: 'eachOpponent' })); // Summon: Bahamut
rule(/^that player discards their hand$/, () => ({ type: 'dumpHand' })); // Nicol Bolas
rule(/^if that land was nonbasic, ~ deals (\d+) damage to the land's controller$/, (m) => ({ type: 'damage', n: m[1], who: 'prevController', cond: { k: 'wasNonbasic' } })); // Molten Rain
rule(/^its controller loses life equal to its power plus its toughness$/, () => ({ type: 'loseLife', who: 'prevController', n: 'x', xCount: '@itsPT' })); // Phthisis
rule(/^return all (instant and sorcery|artifact and enchantment) cards from your graveyard to your hand$/, (m) => ({ type: 'gyAllToHand', filter: m[1].replace(' and ', ' or ') })); // Metallurgic Summonings
rule(/^~ deals damage equal to that spell's mana value to that player or a planeswalker that player controls$/, () => ({ type: 'vialHit' })); // Vial Smasher
rule(/^target player draws two cards, then ~ deals damage to that player equal to the number of cards they've drawn this turn$/, () => [{ type: 'draw', n: 'two', who: 'target', target: { playersOnly: true, count: 1 } }, { type: 'hitPl', who: 'prevPlayer', per: 'drawn' }]); // Cerebral Vortex
rule(/^~ deals damage to each player equal to twice the number of nonbasic lands that player controls$/, () => ({ type: 'hitPl', who: 'each', per: 'nonbasic', mul: 2 })); // Price of Progress
rule(/^~ deals damage equal to that spell's power to its controller$/, () => ({ type: 'hitPl', who: 'itsCtl', per: 'spellPower' })); // Essence Backlash
rule(/^that player mills x cards, where x is the number of cards in their hand$/, () => ({ type: 'mill', n: 'x', xCount: '@thatHand', who: 'that' })); // Dreamborn Muse
rule(/^that creature's controller mills (\w+) cards$/, (m) => ({ type: 'mill', n: m[1], who: 'you', forPlayer: 'subjectCtl' })); // Riddlekeeper
rule(/^those players each discard two cards at random$/, () => parseOne('each opponent discards two cards at random')); // Skull Rend
rule(/^target opponent exiles an? (creature|artifact|enchantment|permanent|land) they control$/, (m) => ({ type: 'edict', who: 'target', exile: true, filter: { types: [m[1]] }, target: { playersOnly: true, opponentOnly: true, count: 1 } })); // Doomfall
rule(/^double (your|its controller's) life total$/, (m) => ({ type: 'doubleLife', who: m[1] === 'your' ? 'you' : 'attachedCtl' })); // Celestial Mantle
rule(new RegExp(`^put an? (${KWC}) counter on it$`), (m) => ({ type: 'kwCounter', kw: m[1], onPrev: true })); // Fully Grown, Heightened Reflexes
rule(new RegExp(`^put an? (${KWC}) counter on a creature you control$`), (m) => ({ type: 'kwMine', kw: m[1] })); // Blood Curdle
rule(new RegExp(`^put an? (${KWC}) counter on ((?:another |up to (?:one|two) )?(?:other )?target .+)$`), (m) => { const t = parseTarget(m[2]); return t ? { type: 'kwCounter', kw: m[1], target: t } : null; }); // Avenging Huntbonder, Oath of Eorl
rule(/^put all commanders you own from the command zone and from your graveyard into your hand$/, () => ({ type: 'cmdHome' })); // Campfire
rule(/^remove target attacking creature you control from combat and untap it$/, () => ({ type: 'leaveCombat', untap: true, target: { types: ['creature'], controller: 'you', attacking: true, count: 1 } })); // Reconnaissance
rule(/^target creature with defender can attack this turn as though it didn't have defender$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['attacksDespiteDefender'], target: { ...parseTarget('target creature'), kwAny: ['defender'] } })); // Assault Formation
rule(/^that player draws (two|three) additional cards$/, (m) => ({ type: 'draw', n: m[1], who: 'that' })); // Font of Mythos
rule(/^that creature's controller may draw a card$/, () => ({ type: 'draw', n: 'a', who: 'you', theyMay: true, forPlayer: 'subjectCtl' })); // Fecundity
rule(/^that player reveals cards from the top of their library until they reveal (\w+) land cards, then puts (?:those cards|all cards revealed this way) into their graveyard$/, (m) => ({ type: 'millLands', n: wordToNum(m[1], 4), who: 'that' })); // Mirko Vosk
rule(/^its owner shuffles it into their library$/, () => ({ type: 'homeShuffle' })); // Lembas
rule(/^~ deals damage to any target equal to the power of the card returned this way$/, () => ({ type: 'damage', n: 'x', xCount: '@lastCardPower', target: parseTarget('any target') })); // Morgue Burst
rule(/^if you return a nonland card to your hand this way, ~ deals damage equal to that card's mana value to any target$/, () => ({ type: 'damage', n: 'x', xCount: '@exiledMv', target: parseTarget('any target') })); // Vengeful Rebirth (a land's mana value is 0)
rule(/^put up to four target cards from your graveyard on the bottom of your library in any order$/, () => ({ type: 'gyBottom', n: 4 })); // Bow of Nylea
rule(/^~ deals (\d+) damage to the player or planeswalker it's attacking$/, (m) => ({ type: 'hitAttacked', n: +m[1] })); // Hellrider
rule(/^it deals damage equal to its power to the player or planeswalker it's attacking$/, () => ({ type: 'hitAttacked', power: true })); // Mage Slayer
rule(/^it fights target creature an opponent controls chosen at random$/, () => ({ type: 'fightRandom' })); // Scab-Clan Giant
rule(/^distribute (\w+) -1\/-1 counters among one or two target creatures$/, (m) => ({ type: 'distribute', n: wordToNum(m[1], 2), kind: 'm1m1', target: { types: ['creature'], controller: null, count: 2, upTo: true, min: 1 } })); // Splendid Agony
rule(/^that creature's controller draws (x|\w+) cards$/, (m) => ({ type: 'draw', n: m[1], who: 'prevController' })); // Nin, the Pain Artist
rule(/^return (two|three) lands you control to their owner's hand$/, (m) => ({ type: 'bounceLands', n: wordToNum(m[1], 2) })); // Khalni Gem
rule(/^untap all ([a-z]+) you control$/, (m) => { const s = singularSub(m[1]); return isSubtype(s) ? { type: 'untapSubs', sub: s } : null; }); // Merrow Commerce
rule(/^target player sacrifices an attacking or blocking creature$/, () => ({ type: 'edict', who: 'target', filter: { types: ['creature'], inCombat: true }, target: { playersOnly: true, count: 1 } })); // Celestial Flare
rule(/^return each creature card with mana value x from your graveyard to the battlefield$/, () => ({ type: 'returnAllGy', filter: 'creature', mvX: true })); // Immortal Servitude
rule(/^return all legendary permanent cards from your graveyard to the battlefield$/, () => ({ type: 'returnAllGy', filter: 'permanent', legend: true })); // Primevals' Glorious Rebirth
rule(/^return each creature that dealt damage this turn to its owner's hand$/, () => ({ type: 'bounceDealers' })); // Restore the Peace
rule(/^target player who lost life this turn loses (\d+) life$/, (m) => ({ type: 'loseLife', n: m[1], who: 'target', target: { playersOnly: true, count: 1, lostLife: true } })); // Rix Maadi Guildmage
rule(/^look at that player's hand$/, () => ({ type: 'peekThat' })); // Walker of Secret Ways
rule(/^that player puts the cards in their hand on the bottom of their library in any order, then draws that many cards$/, () => ({ type: 'puzzle' })); // Teferi's Puzzle Box
rule(/^draw a card, then you may return a land you control to its owner's hand$/, () => [{ type: 'draw', n: 'a', who: 'you' }, { type: 'bounceLands', n: 1, may: true }]); // Kefnet
rule(/^put a \+1\/\+1 counter and a lifelink counter on that creature and a \+1\/\+1 counter and a lifelink counter on ~$/, () => ({ type: 'arwen' })); // Arwen, Mortal Queen
rule(/^return ~ to its owner's hand and you get ((?:\{e\})+)$/, (m) => [{ type: 'selfBounce' }, { type: 'energy', n: m[1].length / 3 }]);
rule(/^put an indestructible counter on each of them$/, () => ({ type: 'newCounters', kw: 'indestructible' })); // Summon: Knights of Round

// ---- v1.174 (fixer C, part 3) ----
rule(/^the next sorcery spell you cast this turn can be cast as though it had flash$/, () => ({ type: 'quicken' })); // Quicken
rule(/^search your library for any number of creature cards with total mana value (\d+) or less, put them onto the battlefield, then shuffle$/, (m) => ({ type: 'hulk', n: +m[1] })); // Protean Hulk
rule(/^manifest a card from your hand$/, () => ({ type: 'manifestHand' })); // Scroll of Fate
rule(/^if you had another creature enter the battlefield under your control last turn, draw a card$/, () => ({ type: 'draw', n: 'a', who: 'you', cond: { k: 'enteredLast' } })); // Ephara
rule(/^if tribute wasn't paid, you may have ~ fight another target creature$/, () => { const e = [parseOne('~ fights another target creature')].flat()[0]; return e ? { ...e, target: { ...e.target, count: 1, upTo: true }, cond: { k: 'not', c: { k: 'tributePaid' } } } : null; }); // Nessian Wilds Ravager
rule(/^if ~ was cast from your hand, (add (?:ten|\w+) mana of any one color)$/, (m) => withCond(parseOne(m[1]), { k: 'spellFromHand' })); // Apex of Power
rule(/^proliferate x times, where x is the number of nontoken creatures you control that entered this turn$/, () => ({ type: 'proliferTimes' })); // Tromell
rule(/^counter target spell that targets you or a permanent you control$/, () => ({ type: 'counter', filter: '', guards: true })); // Hindering Light
rule(/^return an? (creature|artifact|enchantment|permanent) card from your graveyard to the battlefield$/, (m) => ({ type: 'reanimate', filter: m[1], dest: 'battlefield', from: 'you' })); // Concoct
rule(/^~ deals damage to each creature your opponents control equal to the total mana value of other spells you've cast this turn$/, () => ({ type: 'hitSide', n: 'x', xCount: '@otherSpellsMv', who: 'eachOpponent' })); // Call Forth the Tempest

rule(/^that creature's owner can't cast spells with the same name as that creature until your next turn$/, () => ({ type: 'noName' })); // Reflector Mage
// ---- v1.173 (fixer A, part 1: Adventures) ----
rule(/^(?:you may )?reveal a noncreature card you own from outside the game and put it into your hand$/, () => ({ type: 'outsideGame' })); // Granted
rule(/^each creature that blocked this turn gets ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpAll', p: m[1], t: m[2], blocked: true })); // Demonic Stench
rule(/^tap one or two (target creatures)$/, (m) => ({ type: 'tap', target: { ...parseTarget(`up to two ${m[1]}`), min: 1 } })); // Gaze in Wonder
rule(/^distribute x \+1\/\+1 counters among any number of target creatures( you control)?$/, (m) => ({ type: 'distribute', n: 'x', target: { types: ['creature'], controller: m[1] ? 'you' : null, count: 9, upTo: true } })); // Grove's Bounty
rule(/^it can't be blocked by creatures with power (\d+) or greater this turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: [`evadeGE:${m[1]}`], onPrev: true })); // Squeak By
rule(/^return up to two target artifact and\/or enchantment cards from your graveyard to your hand$/, () => parseOne('return up to two target artifact or enchantment cards from your graveyard to your hand')); // Faith & Grief
rule(/^the owner of target attacking creature you don't control puts it on (?:their choice of )?the top or bottom of their library$/, () => { const r = [parseOne("the owner of target creature puts it on the top or bottom of their library")].flat()[0]; return r ? { ...r, target: parseTarget("target attacking creature you don't control") } : null; }); // Lagoon Breach

// ---- v1.173 (fixer A, part 2: Graveyard Overdrive) ----
rule(/^create a tarmogoyf token$/, () => ({ type: 'goyfToken' })); // Disa, Tarmogoyf Nest
rule(/^target opponent sacrifices a creature or planeswalker(?: they control)? with the highest mana value among creatures and planeswalkers they control$/, () => ({ type: 'edict', who: 'target', topMv: true, filter: { types: ['creature', 'planeswalker'] }, target: { playersOnly: true, opponentOnly: true, count: 1 } })); // Riveteers Charm

// ---- v1.173 (fixer B, part 3: Food and Fellowship) ----
rule(/^the player to your (right|left) gains control of ~$/, (m) => ({ type: 'passSide', side: m[1] })); // Hithlain Rope
rule(/^put a \+1\/\+1 counter on target creature you control other than ~$/, () => parseOne('put a +1/+1 counter on another target creature you control')); // Rosie Cotton
rule(/^put that many \+1\/\+1 counters on (target .+)$/, (m) => { const e = [parseOne(`put two +1/+1 counters on ${m[1]}`)].flat(); return e.length === 1 && e[0]?.type === 'counters' && e[0].target ? { ...e[0], n: 'x', xCount: '@amount' } : null; }); // Treebeard
rule(/^look at the top card of each opponent's library and exile those cards face down$/, () => ({ type: 'lobeliaExile' })); // Lobelia
rule(/^until end of turn, you may play a card exiled with ~ without paying its mana cost$/, () => ({ type: 'playOneExiled' })); // Lobelia
// ---- v1.173 (fixer B, part 2: Peace Offering) ----
rule(/^you and target opponent each ((?:create|draw|gain|lose|mill|discard) [^.]+)$/, (m) => { const a = parseOne(m[1]); const b = parseOne(`target opponent ${m[1].replace(/^\w+/, (v) => `${v}s`)}`); const c = [a, b].map((x) => x && [x].flat()); return c.every((x) => x?.length) ? c.flat() : null; }); // Bloodroot Apothecary
rule(/^that creature enters with x additional \+1\/\+1 counters on it, where x is (?:its mana value minus (\d+)|the number of colors of mana spent to cast it)$/, (m) => ({ type: 'enterMore', ...(m[1] ? { mvMinus: +m[1] } : { colors: true }) })); // Runadi, Wildgrowth Archaic
rule(/^you win the game if there are (\w+) or more counters on (?:it|~) or you have (\w+) or more cards in hand$/, (m) => ({ type: 'toadWin', n: wordToNum(m[1], 20), hand: wordToNum(m[2], 20) })); // Twenty-Toed Toad
rule(/^you get an emblem with "you may cast spells from your hand without paying their mana costs\.?"$/, () => ({ type: 'emblem', emblem: 'freeHand', text: 'You may cast spells from your hand without paying their mana costs.' })); // Tamiyo, Field Researcher
// ---- v1.173 (fixer B, part 1: Deep Clue Sea) ----
rule(/^for as long as that card remains exiled, its owner may cast it$/, () => ({ type: 'ownerMayCast' })); // Aerial Extortionist
rule(/^investigate an additional time$/, () => ({ type: 'token', n: 1, kind: 'clue', name: 'Clue', inv: true })); // Erdwal Illuminator
rule(/^(?:its|that permanent's) activated abilities can't be activated this turn$/, () => ({ type: 'lockPrev' })); // Koma
rule(/^other ([a-z]+) you control become (\d+)\/(\d+) ([a-z]+) creatures in addition to their other types until end of turn$/, (m) => { const s = singularSub(m[1]); return isSubtype(s) && isSubtype(m[4]) ? { type: 'subAnimate', of: s, p: +m[2], t: +m[3], sub: m[4] } : null; }); // Tangletrove Kelp
// ---- v1.172 (fixer A, part 1: Soulbond) ----
rule(/^each opponent mills cards equal to (?:its|~'s) (toughness|power)$/, (m) => ({ type: 'mill', n: 'x', xCount: m[1] === 'power' ? '@selfPower' : '@selfToughness', who: 'eachOpponent' })); // Imperious Mindbreaker
rule(/^(?:you may )?return it to the battlefield under its owner's control at the beginning of your next upkeep$/, () => ({ type: 'upkeepBack' })); // Breathkeeper Seraph
rule(/^create a token that's a copy of ~, except it has haste and loses soulbond$/, () => ({ type: 'phalanx' })); // Mirage Phalanx
// ---- v1.172 (fixer A, part 2: Forged in Stone) ----
rule(/^you and that player each ((?:create|draw|gain|lose|mill|discard) [^.]+)$/, (m) => { const a = parseOne(m[1]); const b = parseOne(`that player ${m[1].replace(/^\w+/, (v) => `${v}s`)}`); const c = [a, b].map((x) => x && [x].flat()); return c.every((x) => x?.length) ? c.flat() : null; }); // Benevolent / Intellectual Offering
rule(/^(you (?:gain|draw|lose|create|mill) [^.]+?) and (that player (?:gains|draws|loses|creates|mills) [^.]+)$/, (m) => { const c = [m[1], m[2]].map((x) => parseEffectText(`${x[0].toUpperCase()}${x.slice(1)}.`)); return c.every((x) => x.effects.length && !x.unhandled.length) ? c.flatMap((x) => x.effects) : null; });
rule(/^(?:you may )?put the exiled card into its owner's hand$/, () => ({ type: 'exiledToHand' })); // Hoarding Dragon
rule(/^untap all nonland permanents you control and all nonland permanents that player controls$/, () => ({ type: 'offerUntap' })); // Intellectual Offering
rule(/^when target creature other than ~ dies this turn, return that card to the battlefield under your control$/, () => ({ type: 'onDieAct', act: 'return', target: { types: ['creature'], controller: null, count: 1, upTo: false, other: true } })); // Adarkar Valkyrie
rule(/^sacrifice ~ unless you sacrifice an? ([a-z]+)$/, (m) => (isSubtype(m[1]) ? { type: 'sacUnless', filter: m[1], sub: true } : null)); // Sacred Mesa
rule(/^(?:you may )?search your library for an? (land|artifact|creature) card, exile it, then shuffle$/, (m) => ({ type: 'searchExile', what: m[1] })); // Strata Scythe, Hoarding Dragon
rule(/^return to your hand all cards in your graveyard that were put there from the battlefield this turn$/, () => ({ type: 'shepherd' })); // Twilight Shepherd
// ---- v1.172 (fixer A, part 4) ----
rule(/^the next ([a-z]+) spell you cast costs \{(\d+)\} less to cast$/, (m) => (isSubtype(m[1]) ? { type: 'nextSubLess', sub: m[1], n: +m[2] } : null)); // Stonehide Ancient // Warning Tremor
// ---- v1.172 (fixer A, part 3: Living Energy) ----
rule(/^(?:you may )?pay (one or more|any amount of) \{e\}$/, (m) => ({ type: 'payEnergy', n: 'any', min: m[1] === 'one or more' ? 1 : 0 })); // the amount paid is "that many", "that much" and X afterwards
rule(/^(?:you may )?pay an amount of \{e\} equal to the marked permanent's mana value$/, () => ({ type: 'payEnergy', n: 'markMv' })); // Confiscation Coup
rule(/^mark (target .+)$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'markTarget', target: t }; });
rule(/^gain control of the marked permanent$/, () => ({ type: 'markedAct', act: 'control' }));
rule(/^~ deals that much damage to the marked permanent$/, () => ({ type: 'markedAct', act: 'damage' })); // Harnessed Lightning, Galvanic Discharge
rule(/^the marked permanent gets -1\/-1 until end of turn for each \{e\} paid this way$/, () => ({ type: 'markedAct', act: 'shrink' })); // Die Young
rule(/^~ deals that much damage to each other creature$/, () => ({ type: 'damage', n: 'x', xCount: '@amount', who: 'all', filter: { types: ['creature'], other: true }, players: false })); // Territorial Aetherkite
rule(/^create an x\/x colorless vehicle artifact token named ([a-z' ]+?) with ([a-z ]+?) and crew (\d+), where x is the amount of \{e\} (?:spent|paid) this way$/, (m) => (KEYWORDS.includes(m[2]) ? { type: 'gearToken', name: m[1].replace(/\b[a-z]/g, (z) => z.toUpperCase()), text: `${m[2][0].toUpperCase()}${m[2].slice(1)}\nCrew ${m[3]}`, typeLine: 'Token Artifact — Vehicle', pt: true, n: 'x', xCount: '@amount' } : null)); // Pia Nalaar
rule(/^(create an x\/x [a-z]+ [a-z]+ creature token), where x is the amount of \{e\} (?:spent|paid) this way$/, (m) => { const e = [parseOne(m[1])].flat(); return e.length === 1 && e[0]?.type === 'token' ? { ...e[0], xCount: '@amount' } : null; }); // Aether Refinery
rule(/^(?:you )?get an amount of \{e\} +equal to the amount of mana spent to cast that spell$/, () => ({ type: 'energy', n: 'x', xCount: '@spentOnThat' })); // Aetherflux Conduit
rule(/^(?:you may )?cast any number of spells from your hand without paying their mana costs$/, () => ({ type: 'castHandFree' }));
rule(/^double the number of each kind of counter you have$/, () => ({ type: 'doubleMine' })); // Aetheric Amplifier
// ---- v1.172 (fixer B, part 2) ----
rule(/^return up to (two|three) permanent cards from among them to your hand$/, (m) => ({ type: 'milledBack', n: wordToNum(m[1], 2) })); // Rickety Gazebo
// ---- v1.172 (fixer B, part 1) ----
rule(/^if that spell's power is (\d+) or (greater|less), (.+)$/, (m) => { const r = parseEffectText(m[3] + '.'); return r.effects.length && !r.unhandled.length ? r.effects.map((e) => ({ ...e, cond: { k: 'spellPower', n: +m[1], less: m[2] === 'less' } })) : null; }); // Eshki
rule(/^(?:you may )?put a permanent card with mana value less than or equal to that damage from your hand onto the battlefield$/, () => ({ type: 'putFromHand', filter: 'permanent', land: true, maxAmt: true })); // Broodcaller Scourge
rule(/^(?:~|it) deals damage to each opponent equal to the number of cards in that player's hand$/, () => ({ type: 'handBurn' })); // Stormbreath Dragon
rule(/^create a token that's a copy of target permanent, except it's an? (\d+)\/(\d+) ([a-z]+) creature with ([a-z ,]+?) in addition to its other types$/, (m) => { const k = kwList(m[4]); return k.length && isSubtype(m[3]) ? { type: 'copyToken', target: parseTarget('target permanent'), except: { types: ['Creature'], subs: [m[3][0].toUpperCase() + m[3].slice(1)], pt: [+m[1], +m[2]], kws: k } } : null; }); // Will of the Temur
rule(/^(?:you may )?play them until the end of your next turn$/, () => ({ type: 'playItNextTurnMark' })); // Zenith Festival
rule(/^put any number of land cards from your hand onto the battlefield( tapped)?$/, (m) => ({ type: 'handLands', tapped: !!m[1] })); // Wrenn and Seven
rule(/^create an? (white|blue|black|red|green) ([a-z]+) creature token with ([a-z ,]+?) and "(?:~|this token|this creature)'s power and toughness are each equal to the number of ([a-z ]+?) you control\.?"$/, (m) => { const k = kwList(m[3]); return k.length ? { type: 'cdaToken', color: COLOR_WORDS[m[1]], sub: m[2], kws: k, of: m[4] } : null; });
rule(/^return all permanent cards from your graveyard to your hand$/, () => ({ type: 'gyAllToHand', filter: 'permanent' }));
rule(/^you get an emblem with "you have no maximum hand size\.?"$/, () => ({ type: 'emblem', emblem: 'noMaxHand', text: 'You have no maximum hand size.' }));
rule(/^(?:delirium — )?then if there are four or more card types among cards in your graveyard, create an x\/x ([a-z]+) ([a-z]+) (?:creature )?token, where x is the total mana value of permanents destroyed this way$/, (m) => { const f = [parseOne(`create an x/x ${m[1]} ${m[2]} creature token`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? { ...f[0], xCount: '@destroyedMv', cond: { k: 'gy', what: 'card types among cards', min: 4 } } : null; }); // Convert to Slime
rule(/^if two cards that share all their card types were milled this way, sacrifice ~$/, () => ({ type: 'covenant' })); // Demonic Covenant
// ---- v1.171 (eleventh part) ----
rule(/^discard all the cards in your hand$/, () => ({ type: 'discardHandOpt', must: true })); // Path of the Pyromancer
rule(/^add \{r\} for each card discarded this way, then draw that many cards plus one$/, () => ({ type: 'pyromancer' }));
rule(/^that creature can't be blocked by creatures with power (\d+) or less this turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: [`noblocklow:${m[1]}`], onPrev: true })); // Bright-Palm
rule(/^prevent all damage target instant or sorcery spell would deal this turn$/, () => ({ type: 'muteSpell' })); // Dromoka's Command
rule(/^prevent all combat damage that would be dealt this turn by creatures with no \+1\/\+1 counters on them$/, () => ({ type: 'hindervines' })); // Hindervines
rule(/^put a \+1\/\+1 counter on each creature you control that has a \+1\/\+1 counter on it$/, () => ({ type: 'slurrk' })); // Slurrk
// ---- v1.171 (tenth part) ----
rule(/^(?:if you do, )?its controller gains control of ~$/, () => ({ type: 'authority' })); // Act of Authority
rule(/^(?:if you do, )?put a \+1\/\+1 counter on target creature for each 1 life you gained$/, () => ({ type: 'counters', n: 'x', xCount: '@amount', kind: "p1p1", target: { types: ['creature'], controller: null, count: 1 } })); // Cradle of Vitality
rule(/^whenever you gain life this turn, each opponent loses that much life$/, () => ({ type: 'turnEmblem', text: 'Whenever you gain life, each opponent loses that much life.' })); // Vizkopa Guildmage
rule(/^(?:if you do, )?create a tapped token that's a copy of that card, except it's a 4\/4 black zombie$/, () => ({ type: 'zomCopy', from: 'subject', tapped: true })); // Hashaton
rule(/^create a 2\/2 black zombie token with decayed for each corpse counter on ~$/, () => ({ type: 'token', n: 'x', xCount: '@corpses', p: '2', t: '2', colors: ['B'], name: 'Zombie', subtypes: ['zombie'], keywords: ['decayed'], text: '' })); // Crowded Crypt
// ---- v1.171 (ninth part) ----
rule(/^you gain (\d+) life for each foretold card you own in exile$/, (m) => ({ type: 'gainLife', n: 'x', xCount: '@foretold', xTimes: +m[1] })); // Niko Defies Destiny
rule(/^return target card with foretell from your graveyard to your hand$/, () => ({ type: 'nikoBack' }));
rule(/^each player with fewer cards in hand than the player with the most cards in hand draws cards equal to the difference$/, () => ({ type: 'ancestors' })); // Tales of the Ancestors
rule(/^create a colorless artifact token named ([a-z]+)$/, (m) => ({ type: 'namedArt', name: m[1][0].toUpperCase() + m[1].slice(1) })); // Farid
rule(/^copy target activated or triggered ability you control$/, () => ({ type: 'copyAbility', artifact: true, anySource: true })); // Lithoform Engine
rule(/^copy target permanent spell you control$/, () => ({ type: 'copyPermSpell' }));
// ---- v1.171 (eighth part) ----
rule(/^target permanent you control gains protection from each of your opponents until end of turn$/, () => ({ type: 'protOpps', target: { types: ['permanent'], controller: 'you', count: 1 } })); // Cliffside Rescuer
rule(/^prevent all combat damage that would be dealt to you this turn$/, () => ({ type: 'fogMe' })); // Druid's Deliverance
rule(/^whenever a creature dealt damage this way dies this turn, populate$/, () => ({ type: 'onDieAct', act: 'populate' })); // Ghired's Belligerence
rule(/^when that creature dies this turn, you get an experience counter$/, () => ({ type: 'onDieAct', act: 'xp' })); // Kelsien
rule(/^each player who controls the most lands sacrifices two lands$/, () => ({ type: 'tectonic' })); // Tectonic Hellion
rule(/^counter target spell with \{x\} in its mana cost unless its controller pays \{(\d+)\}$/, (m) => ({ type: 'counter', filter: '', hasX: true, unlessPay: +m[1] })); // Frontline Medic
rule(/^you choose which creatures block this combat and how those creatures block$/, () => ({ type: 'odric' })); // Odric, Master Tactician
rule(/^(?:if you do, )?return target creature card with power (\d+) or less from your graveyard to the battlefield tapped and attacking$/, (m) => ({ type: 'alesha', n: +m[1] })); // Alesha
rule(/^return to your hand all creature cards in your graveyard that were put there from anywhere this turn$/, () => ({ type: 'garna' })); // Garna
// ---- v1.171 (seventh part) ----
rule(/^(?:you may )?remove an? ([a-z]+) counter from ~$/, (m) => ({ type: 'rmSelfMay', what: m[1] })); // Sun Droplet
rule(/^create (two|three) tapped tokens that are copies of ~$/, (m) => ({ type: 'copyToken', who: 'self', n: m[1], tapped: true })); // Skyclave Relic
// ---- v1.171 (sixth part) ----
rule(/^you gain (\d+) life for each (land|creature) card milled this way$/, (m) => ({ type: 'gainLife', n: 'x', xCount: '@milledType', what: m[2], xTimes: +m[1] })); // Dune Chanter
rule(/^for each mana from a desert spent to cast ~, create a tapped treasure token$/, () => ({ type: 'token', n: 'x', xCount: '@desertMana', tapped: true, kind: "treasure", name: 'Treasure' })); // Cataclysmic Prospecting
rule(/^you gain control of that creature for as long as it has a shield counter on it$/, () => ({ type: 'shieldSteal' })); // Shield Broker
rule(/^destroy target planeswalker that was activated this turn or tapped creature$/, () => ({ type: 'destroy', target: { types: ['creature', 'planeswalker'], controller: null, count: 1, cutShort: true } })); // Cut Short
rule(/^the next spell you cast this turn has convoke$/, () => ({ type: 'nextConvoke' })); // Flockchaser Phantom, Wand of the Worldsoul
rule(/^~ deals (\d+) damage to each opponent and each battle they protect$/, (m) => ({ type: 'damage', n: +m[1], who: 'eachOpponent' })); // Joyful Stormsculptor (no battles in these decks: only the players)
// ---- v1.171 (fifth part) ----
rule(/^each opponent loses life equal to the number of creatures attacking them$/, () => ({ type: 'withinRange' })); // Within Range
rule(/^until end of turn, if one or more tokens would be created under your control, twice that many of those tokens are created instead$/, () => ({ type: 'doubleTokensTurn' })); // Kaya, Geist Hunter
rule(/^(?:then )?you may return an? (land|creature|artifact|enchantment|permanent) card from your graveyard to the battlefield( tapped)?$/, (m) => ({ type: 'reanimate', filter: m[1], dest: 'battlefield', from: 'you', may: true, ...(m[2] ? { tapped: true } : {}) })); // Teval
rule(/^put one of them onto the battlefield$/, () => ({ type: 'graveReaver' })); // Colossal Grave-Reaver
// ---- v1.171 (fourth part) ----
rule(/^target nonland permanent becomes an artifact in addition to its other types until end of turn$/, () => ({ type: 'liquimetal', target: { types: ['permanent'], controller: null, count: 1, nonland: true } })); // Liquimetal Torque
rule(/^(?:you )?create a token that's a copy of up to one target artifact token you control$/, () => ({ type: 'copyToken', target: { types: ['artifact'], controller: 'you', count: 1, upTo: true, token: true } })); // Tawnos, Solemn Survivor
rule(/^x can't be 0$/, () => ({ type: 'noop', xNot0: true })); // Marath
rule(/^choose left or right$/, () => ({ type: 'chooseDirection' })); // Mystic Barrier
rule(/^this turn, creatures can't block unless their controller pays \{x\} for each blocking creature they control$/, () => ({ type: 'warCadence' })); // War Cadence
rule(/^target opponent chosen at random gains control of ~$/, () => ({ type: 'witchHunt' })); // Witch Hunt
// ---- v1.171 (third part) ----
rule(/^exile it with (\w+) time counters on it and it gains suspend$/, (m) => ({ type: 'dieSuspend', n: wordToNum(m[1], 3) })); // Epochrasite
rule(/^target permanent becomes an artifact in addition to its other types until end of turn$/, () => ({ type: 'liquimetal', target: { types: ['permanent'], controller: null, count: 1 } })); // Liquimetal Coating
rule(/^the next spell you cast this turn has affinity for artifacts$/, () => ({ type: 'nextAffinity' })); // Saheeli, the Gifted
rule(/^if ~ is untapped, that player adds \{c\} for each artifact they control$/, () => ({ type: 'urn' })); // Blinkmoth Urn
rule(/^(?:you )?create a token that's a copy of that artifact$/, () => parseOne("create a token that's a copy of that permanent")); // Mirrorworks
rule(/^copy target activated or triggered ability you control from an artifact source$/, () => ({ type: 'copyAbility', artifact: true })); // Tawnos
rule(/^creatures your opponents control lose all abilities and have base power and toughness (\d+)\/(\d+) until end of turn$/, (m) => ({ type: 'humiliate', p: +m[1], t: +m[2] })); // Vedalken Humiliator
rule(/^untap it and all ([a-z]+) you control$/, (m) => ({ type: 'untapSelfAnd', sub: m[1] })); // Godo
rule(/^return all creatures blocking or blocked by target creature to their owner's hand$/, () => ({ type: 'trialBounce', target: { types: ['creature'], controller: null, count: 1 } })); // Trial
rule(/^(?:you may )?attach any number of target equipment to it$/, () => ({ type: 'armory' })); // Armory Automaton
rule(/^(?:then )?exile all other tokens created with ~$/, () => ({ type: 'exileOtherMade' })); // Faerie Artisans
rule(/^you gain x life and draw x cards, where x is the number of spite counters on ~$/, () => [{ type: 'gainLife', n: 'x', xCount: '@spite' }, { type: 'draw', n: 'x', who: 'you', xCount: '@spite' }]); // Curse of Vengeance
rule(/^gain control of that artifact until the end of your next turn$/, () => ({ type: 'nab' })); // Treasure Nabber
// ---- v1.171 (second part) ----
rule(/^gain control of all creatures with power (\d+) or (greater|less) until end of turn$/, (m) => ({ type: 'mobRule', n: +m[1], less: m[2] === 'less' })); // Mob Rule
rule(/^(?:you may )?tap any number of untapped ([a-z]+) creatures you control$/, (m) => ({ type: 'tapSubAny', sub: m[1] })); // Urge to Feed
rule(/^(?:if you do, )?put a \+1\/\+1 counter on each of those vampires$/, () => ({ type: 'countersTapped' }));
// ---- v1.171 (first part) ----
rule(/^(?:you may )?copy ~( twice)?(?: and (?:you )?may choose (?:a new target|new targets) for the cop(?:y|ies))?$/, (m) => ({ type: 'copySpell', who: 'subject', n: m[1] ? 2 : 1 })); // Malicious Affliction, Bygone Marvels
rule(/^sacrifice those creatures at the beginning of the next end step$/, () => ({ type: 'atEnd', act: 'sacrifice', onCreated: true })); // Wake the Dead
rule(/^if that artifact is an equipment, attach it to ~$/, () => ({ type: 'equipPrevToSelf' })); // Thieving Skydiver
rule(/^you get an emblem with "((?:\{[^}]+\})+(?:, [^":]+)?: .+)"$/, (m) => { const text = m[1].replace(/\{[^}]+\}/g, (z) => z.toUpperCase()).replace(/(^|[:,] )([a-z])/g, (z, a, b, i) => (a === ', ' && i > m[1].indexOf(':') ? z : a + b.toUpperCase())); return emblemActDef(text) ? { type: 'emblem', emblem: 'act', text } : null; }); // Ob Nixilis of the Black Oath
// ---- v1.170 (ninth part) ----
rule(/^if ~ was kicked, untap all forests put onto the battlefield this way$/, () => ({ type: 'huntingWilds', cond: { k: 'kicked' } })); // Hunting Wilds
rule(/^they become 3\/3 green creatures with haste that are still lands$/, () => ({ type: 'noop' }));
// ---- v1.170 (eighth part) ----
rule(/^if that spell was all colors, (create .+)$/, (m) => { const f = parseOne(m[1]); return f ? [f].flat().map((e) => ({ ...e, cond: { k: 'spellAllColors' } })) : null; }); // Jenson Carthalion
// ---- v1.170 (seventh part) ----
rule(/^it gains bloodthirst (\d+)$/, (m) => ({ type: 'giveBloodthirst', n: +m[1] })); // Bloodlord of Vaasgoth
rule(/^~ deals (\d+) damage to that player unless they control a commander$/, (m) => ({ type: 'damage', n: m[1], who: 'that', cond: { k: 'thatNoCommander' } })); // Crimson Honor Guard
rule(/^that player exiles a card from their hand face down$/, () => ({ type: 'mindEater' })); // Kheru Mind-Eater
rule(/^that token gains haste until end of turn and attacks this combat if able$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['haste', 'mustattack'], onCreated: true })); // Legion Warboss
rule(/^if x is (\d+) or more, also (create x .+)$/, (m) => { const f = [parseOne(m[2])].flat(); return f.length === 1 && f[0]?.type === 'token' ? { ...f[0], cond: { k: 'x', min: +m[1] } } : null; }); // Finale of Glory
rule(/^for each of those tokens, you may attach an equipment you control to it$/, () => ({ type: 'armTokens' })); // Goldwardens' Gambit
rule(/^creatures attacking your opponents and\/or planeswalkers they control get \+(\d+)\/\+0 until end of turn$/, (m) => ({ type: 'roarPump', n: +m[1] })); // Roar of Resistance
// ---- v1.170 (sixth part) ----
rule(/^when you next cast an instant or sorcery spell this turn, copy it and you may choose new targets for the copy$/, () => ({ type: 'copyNextCast' })); // Adaptive Training Post
rule(/^copy target instant or sorcery spell with mana value (\d+) or less$/, (m) => ({ type: 'copySpell', filter: 'instant or sorcery', mine: false, maxCmc: +m[1] })); // Expansion
rule(/^(put an? [a-z]+ counter on target creature you control) of the chosen type$/, (m) => { const k = /^put an? ([a-z]+) counter/.exec(m[1])[1]; return { type: 'addCounter', kind: k, n: 1, target: { ...parseTarget('target creature you control'), chosenType: true } }; }); // Kindred Boon
// ---- v1.170 (fifth part) ----
rule(/^if a creature is dealt damage this way, it gets \+(\d+)\/\+(\d+) until end of turn$/, (m) => ({ type: 'pump', p: `+${m[1]}`, t: `+${m[2]}`, keywords: [], onPrev: true })); // Provoke the Trolls
rule(/^until end of turn, ~ becomes a legendary (\d+\/\d+ .+? creature with .+)$/, (m) => parseOne(`until end of turn, ~ becomes a ${m[1]}`)); // Sarkhan, the Dragonspeaker
rule(/^draw (one|two|three) additional cards?$/, (m) => ({ type: 'draw', n: m[1], who: 'you' }));
rule(/^target player draws x cards plus an additional card for each time they've cast a commander from the command zone this game$/, () => ({ type: 'commandersInsight', n: 'x', target: { playersOnly: true, count: 1, types: [] } }));
rule(/^each token that would be created under an opponent's control this turn is created under your control instead$/, () => ({ type: 'cutpurse' }));
rule(/^double the number of ([a-z]+) counters on ~$/, (m) => ({ type: 'multCounters', mult: 2, kind: m[1], who: 'self' })); // Paradox Zone
rule(/^return target creature card with no abilities from your graveyard to your hand$/, () => ({ type: 'plainToHand' })); // Ruxa
rule(/^whenever a nontoken creature enters under an opponent's control this turn, (create a token that's a copy of that creature)$/, () => ({ type: 'turnEmblem', text: "Whenever a nontoken creature an opponent controls enters, create a token that's a copy of that creature." })); // Theoretical Duplication
// ---- v1.170 (fourth part) ----
rule(/^if that creature is an? ([a-z]+), it gets \+(\d+)\/\+(\d+) until end of turn$/, (m) => (isSubtype(m[1]) ? { type: 'pump', p: `+${m[2]}`, t: `+${m[3]}`, keywords: [], onPrev: true, cond: { k: 'prevSub', sub: m[1] } } : null)); // Kaseto
rule(/^target player shuffles any number of target cards from their graveyard into their library$/, () => ({ type: 'loamShuffle', target: { playersOnly: true, count: 1, types: [] } })); // Loaming Shaman
rule(/^draw a card for each creature target player controls, then draw a card for each creature another target player controls$/, () => ({ type: 'drawPerTheirs', target: { playersOnly: true, count: 2, types: [] } })); // Biomantic Mastery
rule(/^(gain control of )up to one (target (?:artifact|creature|enchantment|permanent) for as long as you control ~)$/, (m) => { const f = [parseOne(m[1] + m[2])].flat(); return f.length === 1 && f[0]?.target ? { ...f[0], target: { ...f[0].target, upTo: true } } : null; }); // Pyreswipe Hawk
rule(/^add \{([wubrg])\} or \{([wubrg])\}$/, (m) => ({ type: 'addMana', n: 1, combo: [m[1].toUpperCase(), m[2].toUpperCase()] })); // Domri, Anarch of Bolas
rule(/^creature spells you cast this turn can't be countered$/, () => ({ type: 'creaturesUncounter' }));
rule(/^if there are cards exiled with (?:it|~), you may play one of them without paying its mana cost$/, () => ({ type: 'playHideaway', pick: true })); // Evercoat Ursine
rule(/^each player draws cards equal to the amount of damage dealt to ~ this turn by sources they controlled$/, () => ({ type: 'drawPerDamageToMe' })); // Grothama
// ---- v1.170 (third part) ----
rule(/^return all creatures to their owners' hands except for ([a-z, ]+)$/, (m) => { const subs = m[1].split(/,? and |, /).map((w) => w.trim().replace(/^octopuses$/, 'octopus').replace(/^merfolk$/, 'merfolk').replace(/(?<!u)s$/, '')).filter(Boolean); return subs.every((w) => isSubtype(w)) ? { type: 'bounceWhere', except: subs } : null; }); // Whelming Wave, Slinn Voda
rule(/^distribute x \+1\/\+1 counters among it and any number of commanders$/, () => ({ type: 'distributeAmong', n: 'x', commanders: true })); // Stumpsquall Hydra
rule(/^target creature an opponent controls attacks during its controller's next combat phase if able$/, () => ({ type: 'attackNextCombat', target: parseTarget('target creature an opponent controls') })); // Trench Behemoth
rule(/^target creature gets -1\/-1 until end of turn for each \+1\/\+1 counter removed this way$/, () => ({ type: 'pump', p: '-x', t: '-x', keywords: [], target: parseTarget('target creature') })); // Vish Kal
rule(/^any player may activate this ability$/, () => ({ type: 'anyPlayerMay' })); // Squallmonger
rule(/^remove all counters from target (permanent|creature)$/, (m) => ({ type: 'stripTarget', target: parseTarget(`target ${m[1]}`) })); // Vampire Hexmage
// ---- v1.170 (second part) ----
rule(/^that creature becomes an artifact in addition to its other types$/, () => ({ type: 'alsoArtifact', onPrev: true })); // Phyrexian Scriptures
rule(/^return to your hand target ([a-z]+) card in your graveyard with lesser mana value$/, (m) => ({ type: 'reanimate', filter: m[1], maxCmc: 'x', n: 'x', xCount: '@subjectMvLess', dest: 'hand', from: 'you' })); // Scrap Trawler
rule(/^put up to one (target .+? card from a graveyard onto the battlefield under your control)$/, (m) => { const f = [parseOne(`put ${m[1]}`)].flat(); return f.length === 1 && f[0]?.type === 'reanimate' ? { ...f[0], may: true } : null; }); // Yawgmoth's Vile Offering
rule(/^each player may discard their hand and draw (four|five|six|seven) cards$/, (m) => ({ type: 'wheelMay', n: wordToNum(m[1], 7) })); // Ruin Grinder
rule(/^counter target spell with mana value (\d+) or greater$/, (m) => ({ type: 'counter', filter: '', minCmc: +m[1] })); // Disdainful Stroke
rule(/^each other creature becomes a copy of target nonlegendary creature until end of turn$/, () => ({ type: 'mirrorweave', target: parseTarget('target nonlegendary creature') }));
rule(/^that player sacrifices an? non-([a-z]+) creature$/, (m) => (isSubtype(m[1]) ? { type: 'edict', who: 'that', filter: { types: ['creature'], notSubtype: m[1] } } : null)); // Ruthless Winnower
rule(/^until end of turn, you may cast a creature spell from among cards exiled with ~$/, () => ({ type: 'castOneExiled', filter: 'creature' })); // Serpent's Soul-Jar
rule(/^(each opponent loses|you gain) x life, where x is the greatest number of creatures you control that have a creature type in common$/, (m) => (m[1] === 'you gain' ? { type: 'gainLife', n: 'x', who: 'you', xCount: '@mostShared' } : { type: 'loseLife', n: 'x', who: 'eachOpponent', xCount: '@mostShared' })); // Skemfar Shadowsage
// ---- v1.170 ----
rule(/^(?:you may )?have (target land you control) become (a \d+\/\d+ [a-z]+ creature(?: with [a-z, ]+?)? until end of turn)$/, (m) => parseOne(`${m[1]} becomes ${m[2]}`)); // Embodiment of Insight
rule(/^(?:you may )?put a basic land card from your hand onto the battlefield$/, () => ({ type: 'putLand', basic: true })); // Murasa Rootgrazer
rule(/^exile target ([a-z]+) card with mana value (\d+) or less from your graveyard$/, (m) => ({ type: 'exileGy', n: 1, upTo: false, filter: m[1], opp: false, yours: true, maxMv: +m[2] })); // Trove Warden
rule(/^put each permanent card exiled with (?:it|~) onto the battlefield under the control of that card's owner$/, () => ({ type: 'exiledWithBack' }));
rule(/^that land becomes a 0\/0 ([a-z]+) creature with haste$/, (m) => (isSubtype(m[1]) ? { type: 'landCreature', sub: m[1], keywords: ['haste'], onPrev: true } : null)); // Waker of the Wilds
rule(/^put ~ onto the battlefield from the command zone$/, () => ({ type: 'cmdToBf' })); // Derevi
rule(/^exchange control of (two target (?:nonlegendary )?creatures)$/, (m) => ({ type: 'exchangeTwo', target: parseTarget(m[1]) })); // Djinn of Infinite Deceits
rule(/^you can't activate this ability during combat$/, () => ({ type: 'notInCombat' }));
rule(/^switch the power and toughness of (?:each of )?(any number of target creatures|target creature) until end of turn$/, (m) => ({ type: 'switchPT', target: m[1] === 'target creature' ? parseTarget(m[1]) : { types: ['creature'], controller: null, count: 99, upTo: true } })); // Inversion Behemoth
rule(/^remove all counters from up to one target permanent or opponent$/, () => ({ type: 'stripCounters' })); // Mutated Cultist
rule(/^the next spell you cast this turn costs \{1\} less to cast for each counter removed this way$/, () => ({ type: 'nextSpellLess' }));
rule(/^for each opponent, (create .+? tokens?) that's tapped and attacking that player or a planeswalker they control$/, (m) => parseOne(`for each opponent, ${m[1]} that's tapped and attacking that player`)); // Adeline
rule(/^(?:planeswalk|chaos ensues)$/, () => ({ type: 'planarNothing' })); // Path of the Enigma (this game has no planar deck)
rule(/^during target opponent's next turn, creatures that player controls attack ~ if able$/, () => ({ type: 'lureAttacks', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } })); // Gideon Jura
rule(/^until end of turn, (~ becomes a \d+\/\d+ [a-z ]+? creature) that's still a planeswalker$/, (m) => parseOne(`${m[1]} until end of turn`) || parseOne(`until end of turn, ${m[1]}`));
rule(/^draw a card if you've cast a spell from a graveyard or activated an ability of a card in a graveyard this turn$/, () => ({ type: 'draw', n: 'a', who: 'you', cond: { k: 'gyUsedTurn' } })); // Laboratory Drudge
rule(/^you and permanents you control gain hexproof until end of turn$/, () => [{ type: 'pump', p: '+0', t: '+0', keywords: ['hexproof'], who: 'group', filter: { types: [], controller: 'you' } }, { type: 'hexproofYou' }]); // Lazotep Plating
rule(/^(?:you may )?cast ([a-z]+) spells from your graveyard this turn$/, (m) => (isSubtype(m[1]) ? { type: 'gyManyTurn', filter: m[1] } : null)); // Liliana, Untouched by Death
rule(/^until end of turn, (target creature(?: you control)?) has base power and toughness (\d+)\/(\d+)(?: and gains ([a-z, ]+))?$/, (m) => ({ type: 'basePtEot', p: +m[2], t: +m[3], keywords: m[4] ? kwList(m[4]) : [], target: parseTarget(m[1]) })); // Creeperhulk
rule(/^(target creature(?: you control)?) has base power and toughness (\d+)\/(\d+) and gains ([a-z, ]+?) until end of turn$/, (m) => ({ type: 'basePtEot', p: +m[2], t: +m[3], keywords: m[4] ? kwList(m[4]) : [], target: parseTarget(m[1]) }));
rule(/^each player chooses a creature type and returns any number of cards of that type from their graveyard to their hand$/, () => ({ type: 'graveSifter' }));
rule(/^return all cards from your graveyard to your hand$/, () => ({ type: 'gyAllToHand', filter: '' })); // Praetor's Counsel
// ---- v1.169 ----
rule(/^(search your library for up to x basic land cards), where x is (the number of tapped creatures you control), (put those cards onto the battlefield tapped, then shuffle)$/, (m) => { const f = [parseOne(`${m[1]}, ${m[3]}`)].flat(); return f.length === 1 && f[0]?.type === 'ramp' ? { ...f[0], n: 'x', xCount: 'tapped creatures' } : null; }); // Harvest Season
rule(/^the next spell of the chosen type you cast this turn can be cast as though it had flash$/, () => ({ type: 'flashNextType' })); // Progenitor's Icon
rule(/^create an x\/x ([a-z ]+? creature token with trample), where x is the amount of damage those creatures dealt to that player$/, (m) => { const f = [parseOne(`create an x/x ${m[1]}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? { ...f[0], xCount: '@trampleHits' } : null; }); // Quartzwood Crasher
rule(/^this ability costs \{(\d+)\} less to activate if it targets two creatures you control$/, (m) => ({ type: 'abilityCostLess', n: +m[1], bothMine: true })); // Wayta
rule(/^put ~ on top of your library from your graveyard$/, () => ({ type: 'gySelfTop' })); // Champion of Stray Souls
rule(/^exile the creature put onto the battlefield with ~$/, () => ({ type: 'exilePutWith' })); // Diabolic Servitude
rule(/^exile it and return ~ to its owner's hand$/, () => ({ type: 'exileItSelfHand' }));
rule(/^return all (enchantment|artifact|creature|land|instant|sorcery) cards from your graveyard to your hand$/, (m) => ({ type: 'gyAllToHand', filter: m[1] })); // Crystal Chimes
rule(/^any number of other target creatures you control phase out$/, () => ({ type: 'phaseOut', target: { types: ['creature'], controller: 'you', count: 99, upTo: true, other: true } })); // Guardian of Faith
rule(/^(?:you may )?return target creature card with mana value x or less from your graveyard to the battlefield, where x is the amount of damage ~ dealt to that player$/, () => ({ type: 'reanimate', filter: 'creature', maxCmc: 'x', n: 'x', xCount: '@amount', dest: 'battlefield', from: 'you' })); // Venerable Warsinger
rule(/^when one or more nonland cards are exiled this way, put that many \+1\/\+1 counters on target attacking creature$/, () => ({ type: 'countersForExiled' })); // Augusta
rule(/^shuffle any number of target cards from your graveyard into your library$/, () => ({ type: 'gyShuffleChosen' })); // Perpetual Timepiece
rule(/^each creature deals damage to itself equal to its power$/, () => ({ type: 'allHitSelf' })); // Wave of Reckoning
// ---- v1.168 ----
rule(/^return target ([a-z]+) card with mana value (\d+) or less from your graveyard to the battlefield with a (finality) counter on it$/, (m) => { const e = [parseOne(`return target ${m[1]} card with mana value ${m[2]} or less from your graveyard to the battlefield`)].flat()[0]; return e?.type === 'reanimate' ? { ...e, withCounter: m[3] } : null; }); // Battle of Hoover Dam
rule(/^it deals that much damage to the chosen player$/, () => ({ type: 'damage', n: 'x', xCount: '@amount', who: 'chosenPlayer' })); // Stuffy Doll
rule(/^~ deals (\d+) damage to itself$/, (m) => ({ type: 'damageSelf', n: +m[1] }));
rule(/^if it's your combat phase, there is an additional combat phase after this phase$/, () => ({ type: 'extraCombat', cond: { k: 'myCombat' } })); // Great Train Heist
rule(/^put a ([a-z]+) permanent card from your hand onto the battlefield$/, (m) => (isSubtype(m[1]) ? { type: 'putFromHand', filter: m[1], perm: true } : null)); // Goblin Lackey
rule(/^(?:you may )?put an? ([a-z]+) card from your hand or graveyard onto the battlefield$/, (m) => (isSubtype(m[1]) ? { type: 'putFromHand', filter: m[1], perm: true, orGy: true } : null)); // Unification II
rule(/^create a number of (\d+\/\d+ .+? creature) tokens equal to the amount of excess damage dealt to that creature this way$/, (m) => { const f = [parseOne(`create x ${m[1]} tokens`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? { ...f[0], n: 'x', xCount: '@excess' } : null; }); // Goblin Negotiation
rule(/^that token attacks this combat if able$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['mustattack'], onCreated: true })); // Howlsquad Heavy
rule(/^the copy targets that token$/, () => ({ type: 'copyAtTokenMark', text0: 'The copy targets that token.' })); // Frontline Heroism
rule(/^put (two|three|four|five) ([a-z]+) counters on (up to one target .+|target .+)$/, (m) => { const t = parseTarget(m[3]); return t && !['time', 'loyalty'].includes(m[2]) ? { type: 'addCounter', kind: m[2], n: wordToNum(m[1], 2), target: t } : null; });
rule(/^put a \+1\/\+1 counter on (up to one other target creature) and (two charge counters on up to one target .+)$/, (m) => both(`put a +1/+1 counter on ${m[1]}`, `put ${m[2]}`)); // Jean-Luc Picard
rule(/^double the number of each kind of counter on target artifact or creature you control$/, () => ({ type: 'multCounters', mult: 2, kind: 'all', target: { types: ['artifact', 'creature'], controller: 'you', count: 1, upTo: false } })); // Chief Miles O'Brien
rule(/^if the player is your opponent and has (\w+) or more cards in hand, ~ deals (\d+) damage to that player$/, (m) => ({ type: 'damage', n: m[2], who: 'that', cond: { k: 'all', of: [{ k: 'thatOpp' }, { k: 'thatHand', min: wordToNum(m[1], 4) }] } })); // Fevered Visions
rule(/^until your next turn, creatures can't attack you$/, () => ({ type: 'noAttackMe' })); // Chronomantic Escape
rule(/^put your choice of a \+1\/\+1 counter or two charge counters on (up to one other target artifact)$/, (m) => ({ type: 'counterChoice', target: parseTarget(m[1]) })); // Inspirit
rule(/^each noncreature artifact you control becomes an? (\d+)\/(\d+) artifact creature until end of turn$/, (m) => ({ type: 'animateArtifacts', p: +m[1], t: +m[2] })); // Cyberdrive Awakener
rule(/^put those counters on target permanent you control$/, () => ({ type: 'giveLostCounters', target: parseTarget('target permanent you control') })); // Resourceful Defense
rule(/^move any number of counters from target permanent you control to another target permanent you control$/, () => ({ type: 'moveAllCounters', target: { ...parseTarget('target permanent you control'), count: 2 } }));
rule(/^~ becomes a copy of target nontoken artifact you control with mana value x$/, () => ({ type: 'copyArtifactX' })); // The Mycosynth Gardens
rule(/^if you gained life this turn, distribute up to that many \+1\/\+1 counters among any number of other target creatures$/, () => ({ type: 'distribute', n: 'x', xCount: '@gainedTurn', target: { types: ['creature'], controller: null, count: 9, upTo: true, other: true }, cond: { k: 'gainedLife', min: 1 } })); // Lathiel
rule(/^until your next turn, creatures you control gain "(\{t\}: add [^"]+?)\.?"$/, (m) => ({ type: 'giveUntilNext', text: m[1].replace('{t}', '{T}').replace(/add/, 'Add') + '.' })); // Song of Freyalise
rule(/^create a tapped token that's a copy of ~$/, () => ({ type: 'copyToken', who: 'self', nonLegendary: false, haste: false, tapped: true })); // Scouring Swarm
rule(/^(?:you may )?put a land card from a graveyard onto the battlefield( tapped)? under your control$/, (m) => ({ type: 'landFromAnyGy', tapped: !!m[1] })); // Soul of Windgrace
rule(/^each player chooses (\w+) lands they control, then sacrifices the rest$/, (m) => ({ type: 'keepLands', n: wordToNum(m[1], 6) })); // Planetary Annihilation
rule(/^put up to x land cards from your hand and\/or graveyard onto the battlefield( tapped)?$/, (m) => ({ type: 'landsHandGy', n: 'x', tapped: !!m[1] })); // Worldsoul's Rage
// ---- v1.166 ----
rule(/^(search your library for .+?), discard a card at random(, then shuffle)$/, (m) => both(m[1] + m[2], 'discard a card at random')); // Gamble
rule(/^if ~ was cast from a graveyard, create (\w+) of those tokens instead$/, (m) => ({ type: 'tokensInsteadMark', n: m[1], cond: { k: 'castFromGy' }, text0: m[0] }));
rule(/^if that spell is countered this way, put it on the bottom of its owner's library instead of into that player's graveyard$/, (m) => ({ type: 'counterBottomMark', text0: m[0] }));
rule(/^(?:threshold — )?return that card from your graveyard to the battlefield instead if there are seven or more cards in your graveyard$/, (m) => ({ type: 'threshBfMark', text0: m[0] }));
rule(/^target (opponent|player) gets an emblem with "(.+)"$/, (m) => { const e = parseOne(`you get an emblem with "${m[2]}"`); const f = e && [e].flat()[0]; return f?.type === 'emblem' && f.emblem === 'trig' ? { ...f, target: { playersOnly: true, count: 1, ...(m[1] === 'opponent' ? { opponentOnly: true } : {}) } } : null; }); // Ob Nixilis Reignited
rule(/^it deals damage equal to that permanent's mana value to (target .+)$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'damage', n: 'x', xCount: '@beforeCmc', target: t }; }); // Orim's Thunder
rule(/^it gets \+1\/\+0 until end of turn for each other attacking creature that shares a creature type with it$/, () => ({ type: 'pump', p: '+x', t: '+0', keywords: [], who: 'subject', xCount: '@attackersSharing' })); // Shared Animosity
rule(/^the exiled card's owner creates an x\/x (.+? creature token), where x is the mana value of the exiled card$/, (m) => { const e = parseOne(`create an x/x ${m[1]}`); const f = e && [e].flat(); return f?.length === 1 && f[0].type === 'token' ? { type: 'exiledOwnerToken', token: f[0] } : null; }); // Skyclave Apparition
rule(/^copy target triggered ability you control$/, () => ({ type: 'copyAbility', trig: true })); // Strionic Resonator
rule(/^prevent all damage that would be dealt to you this turn$/, () => ({ type: 'preventAllYou' })); // Selfless Squire
rule(/^secretly choose an opponent$/, () => ({ type: 'secretOpp' })); // Stalking Leonin
rule(/^you and that player each (create .+? tokens?)$/, (m) => { const e = parseOne(m[1]); const f = e && [e].flat(); return f?.length === 1 && f[0].type === 'token' ? [f[0], { ...f[0], forWho: 'that' }] : null; }); // Sylvan Offering
rule(/^create a token that's a copy of a card exiled with ~$/, () => ({ type: 'copyToken', who: 'imprinted' })); // Mimic Vat
// ---- v1.164 ----
rule(/^(sacrifice|exile) (?:it|that creature|them|those creatures) at the beginning of your next end step$/, (m) => ({ type: 'atEnd', act: m[1], onCreated: true, yours: true }));
rule(/^at the beginning of your next end step, (sacrifice|exile) (?:it|that creature|them|those creatures)$/, (m) => ({ type: 'atEnd', act: m[1], onCreated: true, yours: true })); // Puppeteer Clique
rule(/^if that player has more cards in hand than you, draw cards equal to the difference$/, () => ({ type: 'drawDiff' })); // Sandstone Oracle
rule(/^return the exiled cards? to (?:its owner's|their owners'|their owner's) hands?$/, () => ({ type: 'exiledToHand' })); // Angel of Serenity
rule(/^exile that many cards from the top of your library$/, () => ({ type: 'impulse', n: 'x', xCount: '@amount' })); // Dream Pillager
rule(/^(?:(until end of turn|until the end of your next turn), )?(?:you may )?(cast|play) (?:that card|it|the exiled card|those cards|spells from among (?:those (?:exiled )?cards|them)|(?:those )?cards exiled this way)( this turn| until the end of your next turn| for as long as (?:it|they) remains? exiled)?(?:,? and you may spend mana as though it were mana of any (type|colou?r) to cast (?:that spell|it|them|those spells|spells this way))?$/, (m) => {
  if (!m[1] && !m[3]) return null; const t = m[1] || m[3].trim();
  return { type: 'playExiled', until: /next/.test(t) ? 'next' : /^for as/.test(t) ? 'exiled' : 'eot', ...(m[2] === 'cast' ? { castOnly: true } : {}), ...(m[4] ? { anyMana: m[4] === 'type' ? 'type' : 'color' } : {}), text0: m[0] }; }); // Grenzo, Hostage Taker, Gonti
rule(/^(?:parley — )?each player reveals the top card of their library$/, () => ({ type: 'parley' }));
rule(/^(?:parley — )?each player reveals the top card of their library, then draws a card$/, () => [{ type: 'parley' }, { type: 'draw', n: 1, who: 'each' }]);
rule(/^for each (nonland|land) card revealed this way, (?:you )?(.+)$/, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1) + '.', 2); return r.effects.length && !r.unhandled.length && !r.effects.some((e) => e.target) ? { type: 'forEachParley', land: m[1] === 'land', effects: r.effects } : null; }); // Selvala and the other parley cards
rule(/^it has ([a-z, ]+?),? and "(.+)"$/, (m) => { const k = kwList(m[1]); return k.length && grantedAbilities(m[2]) ? { type: 'tokenHasMark', keywords: k, text: m[2][0].toUpperCase() + m[2].slice(1), text0: m[0] } : null; }); // Rite of the Raging Storm
rule(/^that player creates (an? .+? token named [a-z' -]+)$/, (m) => { const e = parseOne(`create ${m[1]}`); return e?.length === 1 && e[0].type === 'token' ? { ...e[0], forWho: 'that' } : null; }); // Rite of the Raging Storm
rule(/^if that enchantment is an aura, you may attach it to the token$/, () => ({ type: 'auraToToken' })); // Ajani's Chosen
rule(/^draw cards equal to the number of cards in your hand, then discard a card for each card drawn this way$/, () => ({ type: 'excavate' })); // Ancient Excavation
rule(/^each player chooses (?:from among the (nonland )?permanents they control )?((?:an? (?:artifact|creature|enchantment|planeswalker|land|battle),? (?:and )?)+)(?:from among the (nonland )?permanents they control)?,? ?then sacrifices the rest$/, (m) => ({ type: 'keepEachType', each: true, types: m[2].match(/artifact|creature|enchantment|planeswalker|land|battle/g), ...(m[1] || m[3] ? { nonland: true } : {}) })); // Cataclysmic Gearhulk, Cataclysm
rule(/^(each opponent|target player|target opponent|that player|each player) reveals cards from the top of their library until they reveal an? (land|nonland) card, then puts (?:those cards|all cards revealed this way|all revealed cards) into their graveyard$/, (m) => ({ type: 'millUntil', land: m[2] === 'land', who: { 'each opponent': 'eachOpponent', 'each player': 'each', 'that player': 'that' }[m[1]] || 'target', ...(/^target/.test(m[1]) ? { target: { playersOnly: true, count: 1, ...(/opponent/.test(m[1]) ? { opponentOnly: true } : {}) } } : {}) })); // Consuming Aberration
rule(/^put a card exiled with ~ into (?:your|its owner's) graveyard$/, () => ({ type: 'exiledOneToGy' })); // Currency Converter
rule(/^each player loses life equal to the number of creatures they controlled that were destroyed this way$/, () => ({ type: 'loseDiedOwn' })); // Deadly Tempest
rule(/^double the number of each kind of counter on (any number of target (?:permanents|creatures)|target permanent|target artifact, creature, or land|target artifact or creature|target creature or planeswalker)$/, (m) => ({ type: 'multCounters', mult: 2, kind: 'all', target: parseTarget(m[1]) })); // Deepglow Skate; v1.165: Vorel of the Hull Clade
rule(/^you and that player each draw that many cards$/, () => [{ type: 'draw', n: 'x', xCount: '@amount', who: 'you' }, { type: 'draw', n: 'x', xCount: '@amount', who: 'that' }]); // Diviner Spirit
rule(/^return that card to the battlefield( tapped)?(?: under your control)? at the beginning of the next end step$/, (m) => ({ type: 'delayedEnd', act: 'battlefield', tapped: !!m[1], yours: /your control/.test(m[0]) })); // Daretti's emblem
// Manlands and friends: "Until end of turn, ~ becomes a 3/3 red and green Elemental creature with "…"" / "… until end of turn".
{ const COLS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
  const becomes = (p, t, words, abil) => {
    const cols = []; const subs = []; for (const w of words.trim().split(/[ ,]+/).filter((z) => z && z !== 'and')) { if (COLS[w]) cols.push(COLS[w]); else if (w === 'artifact' || w === 'colorless') continue; else if (isSubtype(w) || w === 'assembly-worker') subs.push(w); else return null; }
    let kws = []; let gives = ''; let ward = 0; { const wm = /^ward \{(\d+)\}$/.exec(abil || ''); if (wm) { ward = +wm[1]; abil = ''; kws = ['ward']; } }
    if (abil) { const q = /^(?:(.+?),? and )?"(.+)"$/.exec(abil); const kt = q ? q[1] : abil; if (kt) { kws = kwList(kt); if (!kws.length || kt.replace(/,? and /g, ', ').split(/,\s*/).filter(Boolean).length !== kws.length) return null; } if (q) { if (!grantedAbilities(q[2].replace(/\.$/, '') + '.')) return null; gives = q[2].replace(/\.$/, '') + '.'; } }
    return { type: 'animateSelf', p, t, subtypes: subs, keywords: kws, ...(ward ? { ward } : {}), ...(cols.length ? { colors: cols } : /\bcolorless\b/.test(words) ? { colors: [] } : {}), ...(gives ? { gives: gives[0].toUpperCase() + gives.slice(1) } : {}) };
  };
  rule(/^until end of turn, ~ becomes an? (\d+)\/(\d+) ([a-z ,]*?)creature(?: with (.+?))?(?: that's still a land)?$/, (m) => becomes(+m[1], +m[2], m[3], m[4]));
  rule(/^~ becomes an? (\d+)\/(\d+) ([a-z ,]*?)creature(?: with (.+?))? until end of turn$/, (m) => becomes(+m[1], +m[2], m[3], m[4]));
  // v1.174 (fixer A): Assembly-Workers, planeswalkers, X/X, "and can't be blocked this turn", power and toughness from a count
  rule(/^~ becomes an? (\d+)\/(\d+) assembly-worker artifact creature until end of turn$/, (m) => becomes(+m[1], +m[2], 'assembly-worker artifact')); // Mishra's Factory, Mishra's Foundry
  rule(/^until end of turn, ~ becomes an? (\d+)\/(\d+) ([a-z ,]*?)creature with ([a-z ,]+?) that's still a planeswalker$/, (m) => becomes(+m[1], +m[2], m[3], m[4])); // Gideon, Ally of Zendikar
  rule(/^until end of turn, ~ becomes an x\/x ([a-z ,]*?)creature$/, (m) => becomes('x', 'x', m[1])); // Lair of the Hydra
  rule(/^~ becomes an? (\d+)\/(\d+) ([a-z ,]*?)creature until end of turn and can't be blocked this turn$/, (m) => { const e = becomes(+m[1], +m[2], m[3]); return e && { ...e, keywords: ['unblockable'] }; }); // Dimir Keyrune
  rule(/^until end of turn, ~ becomes an? ([a-z ,]*?)creature with "~'s power and toughness are each equal to (.+?)\.?"$/, (m) => { const e = countable(m[2]) && becomes(0, 0, m[1]); return e ? { ...e, count: m[2] } : null; }); } // Svogthos
rule(/^roll the planar die$/, () => ({ type: 'planarDie' })); // Fractured Powerstone
rule(/^this ability costs \{1\} more to activate for each (card in your hand|.+? you control)$/, (m) => ({ type: 'abilityCostMore', forEach: m[1] })); // Loreseeker's Stone
rule(/^attach ~ to (target creature an opponent controls)$/, (m) => ({ type: 'attachEquip', which: 'self', to: 'target', target: parseTarget(m[1]) })); // Bloodthirsty Blade
rule(/^destroy all (.+)$/, (m) => { const th = /^(.+?), then (.+)$/.exec(m[1]); if (th) { const a = parseOne(`destroy all ${th[1]}`); const b = parseOne(th[2]); return a && b ? [...[a].flat(), ...[b].flat()] : null; } const f = groupOf(m[1]); return f && { type: 'destroyAll', ...f }; });
// v1.115: the flicker family — "Exile target creature you control, then return that card / it / those cards to the battlefield [tapped]
// under its owner's / their owners' / your control [with a +1/+1 counter on it]" (Cloudshift, Ephemerate, Daydream, Spaceshift,
// Planar Incision, Ghostly Flicker, Eldrazi Displacer). The exiled cards come straight back as new objects (rule 400.7).
rule(/^exile ((?:another |any number of |up to \w+ (?:other )?|two |three |x )?target .+?), then return (?:it|that card|those cards|them|that creature) to the battlefield( tapped)? under ((?:its|their|his|her) owners?'s?|your) control( with an? \+1\/\+1 counter on (?:it|each of them))?$/, (m) => {
  const t = parseTarget(m[1]); if (!t) return null; delete t.counters;
  return { type: 'flicker', target: t, ...(m[2] ? { tapped: true } : {}), ...(m[3] === 'your' ? { yours: true } : {}), ...(m[4] ? { p1p1: 1 } : {}) };
});
// v1.115: "exile target creature, then populate / proliferate / investigate X times": two instructions, not one exile with a long target
// (the second half was silently dropped before); trySplit parses each half.
rule(/^exile (target .+|up to .+?)(?: until .+)?$/, (m) => { if (/, then [a-z]|, and (?!target\b|up to\b|all\b|\/or\b)[a-z]/.test(m[1])) return null; const t = parseTarget(m[1]); return t && { type: 'exile', target: t }; }); // v1.114: not "…, then roll a d20"
// v1.133: "Exile all [creature] cards from target player's graveyard / all graveyards" exiles from graveyards — it used to match the
// battlefield wipe below and exile every permanent (Bojuka Bog, Rakdos Charm, Honor the Fallen, Ravenous Trap).
rule(/^exile all ((?:[a-z, ]+? )?)cards (?:from|in) (target player's|target opponent's|all|all opponents'|each opponent's|your|that player's|their) graveyards?( that were put there from the battlefield this turn| other than basic land cards)?$/, (m) => ({
  type: 'exileGyAll', filter: m[1].trim(), who: /^target/.test(m[2]) ? 'target' : m[2] === 'all' ? 'all' : /opponent/.test(m[2]) ? 'opponents' : m[2] === 'your' ? 'you' : 'that',
  ...(/^target/.test(m[2]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[2]), count: 1 } } : {}), ...(/battlefield/.test(m[3] || '') ? { fromBfTurn: true } : {}), ...(/basic/.test(m[3] || '') ? { exceptBasic: true } : {}) }));
// Angel of Glory's Rise: "Exile all Zombies, then return all Human creature cards from your graveyard to the battlefield." — two effects.
rule(/^(exile all [a-z ]+), then (.+)$/, (m) => { const a = parseOne(m[1]); const b = parseOne(m[2]); return a && b ? [...a, ...b] : null; });
rule(/^exile all (?![^,]*\bcards? (?:from|in)\b)(?!.*, then )(?!.*\brevealed this way)(.+)$/, (m) => { const f = groupOf(m[1]); return f && { type: 'exileAll', ...f }; });
rule(/^return (target .+|up to .+) to (?:its|their) owner'?s'? hands?$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'bounce', target: t }; });
rule(/^return all (.+?) to their owners'? hands$/, (m) => { const f = groupOf(m[1]); return f && { type: 'bounceAll', ...f }; });
// ---- v1.43 (Ramos deck) ----
// Izzet / Temur Charm, Mana Leak: "Counter target noncreature spell unless its controller pays {2}."
rule(/^counter target (.*?)spell unless its controller pays \{(\d+)\}$/, (m) => ({ type: 'counter', filter: m[1].trim(), unlessPay: +m[2] }));
// v1.121 (Zaxara deck): Condescend / Syncopate "pays {X}", Thassa's Intervention "pays twice {X}",
// Repulsive Mutation "pays mana equal to the greatest power among creatures you control" (up to one target).
rule(/^(?:then )?counter (?:up to one )?target (.*?)spell unless its controller pays (\{x\}|twice \{x\}|mana equal to the greatest power among creatures you control)$/, (m) => ({ type: 'counter', filter: m[1].trim(), unlessPay: m[2] === '{x}' ? 'x' : m[2] === 'twice {x}' ? '2x' : '@greatestPower', ...(/up to one/.test(m[0]) ? { upTo: true } : {}) }));
rule(/^if that spell is countered this way, exile it instead of putting it into its owner's graveyard$/, () => ({ type: 'counterExileMark' }));
// Abzan Charm, Armament Dragon: "Distribute two +1/+1 counters among one or two target creatures (you control)."
// v1.121: Vastwood Hydra (dies) — "you may distribute a number of +1/+1 counters equal to the number of +1/+1 counters on ~ among any number of creatures you control".
rule(/^(?:you may )?distribute a number of \+1\/\+1 counters equal to the number of \+1\/\+1 counters on ~ among any number of creatures you control$/, () => ({ type: 'distributeSelfCounters' }));
rule(/^distribute (two|three|four|five|\d+) \+1\/\+1 counters among (one or two|one, two, or three|one, two, three, or four|any number of) target creatures?( you control)?$/, (m) => { const n = wordToNum(m[1]); const k = /four/.test(m[2]) ? 4 : /three/.test(m[2]) ? 3 : /two/.test(m[2]) ? 2 : n; return { type: 'distribute', n, target: { types: ['creature'], controller: m[3] ? 'you' : null, count: k, upTo: true, min: 1 } }; });
// Naya Charm: "Tap all creatures target player controls."
rule(/^tap all creatures target player controls$/, () => ({ type: 'tapAllOf', target: { playersOnly: true, count: 1, types: [] } }));
// Temur Charm: "Target creature you control gets +1/+1 until end of turn. It fights target creature you don't control."
rule(/^it fights ((?:up to one )?target creature(?: you don't control| an opponent controls)?)$/, (m) => ({ type: 'fight', prevMine: true, target: parseTarget(m[1]) }));
// Door to Nothingness: "Target player loses the game."
rule(/^target (player|opponent) loses the game$/, (m) => ({ type: 'loseGame', target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1, types: [] } }));
// Firdoch Core: "~ becomes a 4/4 artifact creature until end of turn."
// v1.135: Vivify, Kamahl Fist of Krosa, Soilshaper: "Target land becomes a 3/3 creature until end of turn. It's still a land."
// v1.135: Enlarge, Elemental Uprising: "It must be blocked this turn if able."
rule(/^(it|that creature) must be blocked this turn if able$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['mustbeblocked'], onPrev: true }));
rule(/^(?:until end of turn, )?(target land|target land you control|target forest|target noncreature artifact) becomes an? (\d+)\/(\d+) ([a-z ]*?)creature(?: with ([a-z, ]+?))?(?: until end of turn)?$/, (m) => { if (!/^until end of turn, | until end of turn$/.test(m[0])) return null; const kws = kwList(m[5]); if (m[5] && !kws.length) return null; const t = parseTarget(m[1]); return t && { type: 'animateTarget', target: t, p: +m[2], t: +m[3], keywords: kws }; });
rule(/^~ becomes an? (\d+)\/(\d+) ([a-z ]*?)creature(?: with ([a-z, ]+?))? until end of turn$/, (m) => ({ type: 'animateSelf', p: +m[1], t: +m[2], subtypes: m[3].trim().split(/\s+/).filter((w) => w && !['artifact', 'legendary', 'colorless', 'white', 'blue', 'black', 'red', 'green'].includes(w)), keywords: m[4] ? m[4].split(/,? and |, /).map((x) => x.trim()) : [] }));
// Maelstrom Archangel: "you may cast a spell from your hand without paying its mana cost."
rule(/^(?:you may )?cast a spell from your hand without paying its mana cost$/, () => ({ type: 'freeCast', filter: '', max: '99' }));
// West Coast Expansion (v1.110): "you may cast a Hero spell from your hand without paying its mana cost".
rule(/^(?:you may )?cast (?:a|an) ([a-z]+(?: [a-z]+)?) spell from your hand without paying its mana cost$/, (m) => ({ type: 'freeCast', filter: m[1], max: '99' }));
// Forgotten Ancient: "you may move any number of +1/+1 counters from ~ onto other creatures."
rule(/^(?:you may )?move any number of \+1\/\+1 counters from ~ onto other creatures$/, () => ({ type: 'moveCountersFromSelf' }));
// Moonveil Regent: "you may discard your hand. If you do, draw a card for each of that spell's colors."
rule(/^(you may )?discard your hand$/, (m) => ({ type: 'discardHandOpt', ...(m[1] ? {} : { must: true }) })); // v1.170: without "you may" it isn't a choice
rule(/^(?:if you do, )?draw a card for each of that spell's colou?rs$/, () => ({ type: 'drawSpellColors' }));
// Call the Spirit Dragons: one counter per color on a Dragon of that color; five different Dragons wins.
rule(/^for each colou?r, put a \+1\/\+1 counter on an? ([a-z]+) you control of that colou?r$/, (m) => ({ type: 'counterPerColor', subtype: m[1] }));
rule(/^if you put \+1\/\+1 counters on five ([a-z]+?)s? this way, you win the game$/, () => ({ type: 'winIfFive' }));
// Lux Artillery: "Whenever you cast an artifact creature spell, it gains sunburst."
// ---- v1.43 (The Ur King / Land Fall decks) ----
rule(/^the next spell you cast this turn can't be countered$/, () => ({ type: 'nextUncounterable' }));
rule(/^after this main phase, there is an additional combat phase followed by an additional main phase$/, () => ({ type: 'extraCombat', main: true }));
rule(/^search your library for (?:a|an) ([a-z ]+?) card, reveal it, then shuffle and put (?:the|that) card on top$/, (m) => ({ type: 'tutor', filter: m[1].trim(), dest: 'top' }));
// Master Transmuter: "put an artifact card from your hand onto the battlefield" (also enchantment).
rule(/^(?:you may )?put (?:a|an) ((?:[a-z]+ )?(?:creature|artifact|enchantment|equipment|aura)) card from your hand onto the battlefield$/, (m) => ({ type: 'putFromHand', filter: m[1] }));
// v1.140: "You may put a Zord card / a Soldier creature card from your hand onto the battlefield tapped and attacking" (Dragon Dagger, Preeminent Captain).
rule(/^(?:you may )?put (?:a|an) ((?:[a-z]+ )?creature|(?!land\b)[a-z]+) card from your hand onto the battlefield tapped and attacking$/, (m) => ({ type: 'putFromHand', filter: m[1], attacking: true }));
rule(/^~ deals damage equal to that creature's power to any target$/, () => ({ type: 'damage', n: 'x', xCount: '@subjectPower', target: parseTarget('any target') }));
rule(/^sacrifice a (creature or land|land or creature)$/, () => ({ type: 'sacOwn', filter: 'creature or land' }));
rule(/^sacrifice any number of lands$/, () => ({ type: 'sacAnyLands' }));
rule(/^search your library for up to that many land cards, put them onto the battlefield tapped, then shuffle$/, () => ({ type: 'searchLandsN' }));
rule(/^roll a d(\d+)$/, (m) => ({ type: 'rollDie', sides: +m[1] }));
// ---- v1.114: coin flips, dice and random choices (rule 705 coin flips, 706 dice; results use the game's seeded rng) ----
const DIE_SIDES = { four: 4, six: 6, eight: 8, ten: 10, twelve: 12, twenty: 20 };
rule(/^roll a (four|six|eight|ten|twelve|twenty)-sided die$/, (m) => ({ type: 'rollDie', sides: DIE_SIDES[m[1]] }));
// "Roll two d20 and ignore the lower roll" / "… and choose one result": the better roll counts.
rule(/^roll (two|three) d(\d+) and (?:ignore the lower roll|choose one result|ignore all but the highest roll)$/, (m) => ({ type: 'rollDie', sides: +m[2], n: wordToNum(m[1], 2), keep: 'high' }));
// "Roll two six-sided dice", "Roll X d6": the result is the total.
rule(/^roll (two|three|four|five|six|seven|x|\d+) (?:(four|six|eight|ten|twelve|twenty)-sided dice|d(\d+))$/, (m) => ({ type: 'rollDie', sides: m[2] ? DIE_SIDES[m[2]] : +m[3], n: m[1] === 'x' ? 'x' : wordToNum(m[1], 2) }));
rule(/^roll a d(\d+) and add (.+)$/, (m) => (countable(m[2]) ? { type: 'rollDie', sides: +m[1], addCount: m[2] } : null));
rule(/^flip a coin$/, () => ({ type: 'flipCoin', n: 1 }));
rule(/^~ becomes renowned$/, () => ({ type: 'becomeRenowned' }));
rule(/^flip a coin until you lose a flip$/, () => ({ type: 'flipCoin', until: 'lose' }));
rule(/^flip (two|three|four|five|six|seven|x|\d+) coins$/, (m) => ({ type: 'flipCoin', n: m[1] === 'x' ? 'x' : wordToNum(m[1], 2) }));
// Mutalith Vortex Beast: one flip per opponent, so "that player" is the opponent the lost flip belongs to.
rule(/^flip a coin for each opponent you have$/, () => ({ type: 'flipCoin', perOpp: true }));
rule(/^flip a coin for each (.+)$/, (m) => (countable(m[1]) ? { type: 'flipCoin', n: 'x', xCount: m[1] } : null));
rule(/^for each flip you (win|lose), ~ deals (\d+) damage to that player$/, (m) => ({ type: 'perOppFlip', won: m[1] === 'win', n: +m[2] }));
// Ancient Silver Dragon (v1.84): "Draw cards equal to the result. You have no maximum hand size for the rest of the game."
rule(/^draw cards equal to the result$/, () => ({ type: 'draw', n: 'x', who: 'you', xCount: '@dieRoll' }));
rule(/^you have no maximum hand size for the rest of the game$/, () => ({ type: 'noMaxHandGame' }));
rule(/^you create a number of (.+? tokens?(?: with [a-z, ]+)?) equal to the result$/, (m) => { const e = parseOne(`create a ${m[1].replace(/tokens$/, 'token')}`); return e?.length === 1 && e[0].type === 'token' ? { ...e[0], n: 'x', xCount: '@dieRoll' } : null; });
rule(/^(?:you may )?put a commander you own from the command zone onto the battlefield$/, () => ({ type: 'commanderToBf' }));
rule(/^return it to the command zone at the beginning of the next end step$/, () => ({ type: 'noop' })); // done by commanderToBf
// ---- v1.43 daily fixes ----
// Unnatural Growth, Devilish Valet: "Double the power (and toughness) of … until end of turn."
rule(/^double the power and toughness of each creature you control until end of turn$/, () => ({ type: 'doublePT', who: 'yours', both: true }));
// Thrakkus the Butcher (v1.84): "Double the power of each Dragon you control until end of turn."
rule(/^double the power(?: and toughness)? of each (?:([a-z]+) )?creature you control until end of turn$|^double the power(?: and toughness)? of each ([a-z]+) you control until end of turn$/, (m) => { const sub = m[1] || m[2]; if (sub && ['other', 'creature'].includes(sub)) return null; return { type: 'doublePT', who: 'yours', both: /toughness/.test(m[0]), ...(sub ? { subtype: sub } : {}) }; });
rule(/^double (~|target creature)'s power(?: and toughness)? until end of turn$/, (m) => ({ type: 'doublePT', who: m[1] === '~' ? 'self' : 'target', both: /toughness/.test(m[0]), ...(m[1] === '~' ? {} : { target: parseTarget('target creature') }) }));
rule(/^double the power of (target creature|~) until end of turn$/, (m) => ({ type: 'doublePT', who: m[1] === '~' ? 'self' : 'target', both: false, ...(m[1] === '~' ? {} : { target: parseTarget('target creature') }) }));
// Pantlaza: "You may discover X, where X is that creature's toughness."
rule(/^(?:you may )?discover x, where x is that creature's toughness$/, () => ({ type: 'discover', n: 'x', xCount: '@subjectToughness' }));
// Suture Priest: "you may have that player lose 1 life."
// Poisonous N / "that player gets N poison counters" (a player with 10 or more poison counters loses the game).
rule(new RegExp(`^(that player|each opponent|target (?:player|opponent)) gets? ${NUM} poison counters?$`), (m) => ({ type: 'poison', n: m[2], who: m[1] === 'that player' ? 'that' : m[1] === 'each opponent' ? 'eachOpponent' : 'target', ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^(?:you may )?have that player lose (\d+) life$/, (m) => ({ type: 'loseLife', n: m[1], who: 'that' }));
// Solidarity of Heroes: "Choose any number of target creatures. Double the number of +1/+1 counters on each of them."
rule(/^choose any number of target creatures$/, () => ({ type: 'noop', target: { types: ['creature'], controller: null, count: 10, upTo: true } }));
rule(/^double the number of \+1\/\+1 counters on each of them$/, () => ({ type: 'doubleCounters', fromPrev: true }));
rule(/^double the number of \+1\/\+1 counters on (target creature|each creature you control)$/, (m) => (m[1] === 'target creature' ? { type: 'doubleCounters', target: parseTarget('target creature') } : { type: 'doubleCountersAll' }));
// Ancient Cellarspawn: "if the amount of mana spent to cast it was less than its mana value, target opponent loses life equal to the difference"
rule(/^if the amount of mana spent to cast it was less than its mana value, target opponent loses life equal to the difference$/, () => ({ type: 'manaShortDrain', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }));
rule(/^it gains sunburst$/, () => ({ type: 'giveSunburst' }));
rule(/^put that many ([a-z]+) counters on ~$/, (m) => ({ type: 'addCounter', kind: m[1], n: 'x', xCount: '@amount', who: 'self' }));
rule(/^counter target (.*?)spell(?: with mana value (\d+) or less)?$/, (m) => ({ type: 'counter', filter: m[1].trim(), maxCmc: m[2] ? +m[2] : undefined }));
rule(/^counter target (?:activated or triggered )?ability.*$|^counter target (?:activated|triggered) ability$/, () => ({ type: 'noop' })); // abilities resolve at once here, so there is never one to counter (v1.132: also "activated ability")
// v1.126: Reprieve / Remand-style "Return target spell to its owner's hand." (uses the counter targeting, but isn't a counter)
rule(/^return target (.*?)spell to its owner's hand$/, (m) => ({ type: 'counter', filter: m[1].trim(), toHand: true }));
rule(new RegExp(`^(?:you )?gain ${NUM} life$`), (m) => ({ type: 'gainLife', n: m[1] }));
rule(new RegExp(`^each opponent loses ${NUM} life(?: and you gain ${NUM} life| and you gain life equal to the life lost this way)?$`), (m) => [{ type: 'loseLife', n: m[1], who: 'eachOpponent' }, ...(m[2] ? [{ type: 'gainLife', n: m[2] }] : /life lost/.test(m[0]) ? [{ type: 'gainLife', n: m[1], perOpponent: true }] : [])]);
rule(new RegExp(`^target (player|opponent) loses ${NUM} life(?: and you gain ${NUM} life)?$`), (m) => [{ type: 'loseLife', n: m[2], who: 'target', target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1 } }, ...(m[3] ? [{ type: 'gainLife', n: m[3] }] : [])]);
rule(/^(?:you )?lose that much life$/, () => ({ type: 'loseLife', n: 'x', xCount: '@amount', who: 'you' })); // v1.133: Filthy Cur, Emberwilde Caliph
rule(new RegExp(`^(?:you )?lose ${NUM} life$`), (m) => ({ type: 'loseLife', n: m[1], who: 'you' }));
rule(new RegExp(`^search your library for (?:up to ${NUM} |a |an )?(basic land|basic lands|land|lands|basic forest|forest|plains|island|swamp|mountain|basic plains, island, swamp, mountain, or forest)(?: cards?)?(?: that share a land type)?(?: and/or ([a-z ]+?) cards?)?(?:, reveal (?:it|them|those cards))?, (?:and )?put (?:it|them|one of them|one|that card|those cards) (onto the battlefield|into your hand)( tapped)?(?:(?:,| and) (?:the other|put the other|the rest) into your hand)?( under target player's control)?.*$`), (m) => ({ type: 'ramp', n: m[1] ? m[1] : 1, filter: m[2], dest: m[4].includes('battlefield') ? 'battlefield' : 'hand', tapped: !!m[5], splitHand: /the (?:other|rest) into your hand/.test(m[0]), ...(m[3] ? { orSub: m[3] } : {}), ...(m[6] ? { target: { playersOnly: true, count: 1 } } : {}) })); // v1.166: "and/or Gate cards", "under target player's control"
rule(/^search your library for an? (forest|plains|island|swamp|mountain) card and an? (forest|plains|island|swamp|mountain) card, put them onto the battlefield( tapped)?.*$/, (m) => ({ type: 'ramp', n: 2, filter: m[1] + '|' + m[2], dest: 'battlefield', tapped: !!m[3] }));
// v1.155: "… card with mana value 3 or less / with power 2 or less / with mana value equal to 1 plus the sacrificed creature's": the limit
// used to be dropped, so Birthing Pod could find anything. A limit that can't be read makes the sentence a Manual step.
function cardLimit(w) {
  if (!w) return {}; let m; w = w.trim(); const num = (v) => (v === 'x' ? 'x' : +v);
  if ((m = /^mana value (\d+|x) or (less|greater)$/.exec(w))) return { [m[2] === 'less' ? 'mvMax' : 'mvMin']: num(m[1]) };
  if ((m = /^mana value (\d+|x)$/.exec(w))) return { mvEq: num(m[1]) };
  if ((m = /^mana value less than or equal to (the number of .+)$/.exec(w)) && countable(m[1])) return { mvMax: '@c:' + m[1] };
  if ((m = /^mana value (?:equal to|x, where x is) (?:(\d+) plus )?the (?:mana value of the )?sacrificed (?:creature|artifact|enchantment|permanent)(?:'s mana value)?$/.exec(w))) return { mvEq: '@sac', mvPlus: +(m[1] || 0) };
  if ((m = /^(power|toughness) (\d+) or (less|greater)$/.exec(w))) return { [(m[1] === 'power' ? 'pow' : 'tough') + (m[3] === 'less' ? 'Max' : 'Min')]: +m[2] };
  if (w === 'a basic land type') return { basicType: true };
  if ((m = /^mana value equal to the (number of [a-z]+ counters on ~)$/.exec(w)) && countable('the ' + m[1])) return { mvEq: '@c:the ' + m[1] }; // Yisan
  if (w === "mana value less than ~'s power") return { mvMax: '@selfPow-1' }; // Sisay
  if ((m = /^mana value less than or equal to your devotion to (white|blue|black|red|green)$/.exec(w))) return { mvMax: '@dev:' + COLOR_WORDS[m[1]] }; // Grim Servant
  if ((m = /^(flash|flying|cycling|infect|devoid|changeling|convoke|cascade|morph|haste|defender)$/.exec(w))) return { kwNeed: m[1] };
  return null;
}
rule(/^search your library for (?:a|an) (.*?)card(?: with ([^,]+))?, (?:reveal it, )?put (?:it|that card) (into your hand|onto the battlefield|on top of your library)( tapped)?.*$/, (m) => { const lim = cardLimit(m[2]); if (!lim) return null; m = [m[0], m[1], m[3], m[4]]; return { ...tutorBase(m), ...lim }; });
const tutorBase = (m) => ({ type: 'tutor', filter: m[1].trim(), dest: m[2].includes('hand') ? 'hand' : m[2].includes('battlefield') ? 'battlefield' : 'top', ...(m[3] ? { tapped: true } : {}) });
rule(/^(?:then )?shuffle(?: your library)?$/, () => ({ type: 'noop' }));
// v1.141: a token "with indestructible, "A," "B," and "C"" can carry several quoted abilities (Ultrazord).
rule(new RegExp(`^create ${NUM} (tapped )?(\\d+|x)/(\\d+|x) ([a-z ,-]+?) creature tokens?(?: with ([a-z ,]+?|[a-z ,]*?toxic \\d+))?(?:,? (?:and )?(?:with )?"([^"]+(?:,?"(?:,? and)? "[^"]+)*)")?( that(?:'s| are)? (?:tapped and )?attacking| tapped and attacking)?(?: named ([^.,]+?))?(?: for each (.+?)(?: you control)?)?$`), (m) => {
  if (/\b(?:if|that|unless)\b/.test(m[6] || '')) return null; // v1.166: "with flying if there are four or more card types …" is a condition, not a keyword
  const desc = m[5].trim().split(' ');
  const cols = []; const sub = [];
  for (const w of desc.join(' ').replace(/,/g, '').split(' ')) {
    const c = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: null }[w];
    if (c !== undefined) { if (c) cols.push(c); } else if (w !== 'and' && w !== 'artifact' && w !== 'enchantment') sub.push(w);
  }
  const cap = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const sname = sub.join(' ');
  return { type: 'token', n: m[10] ? 'x' : m[1], xCount: m[10] || undefined, tapped: !!m[2] || !!m[8], attacking: !!m[8], p: m[3], t: m[4], colors: cols, name: m[9] ? cap(m[9]) : cap(sname) || 'Token', subtypes: sub, keywords: [...kwList(m[6]), ...(/toxic \d+/.test(m[6] || '') ? [/toxic \d+/.exec(m[6])[0]] : [])], text: (m[7] || '').split(/,?"(?:,? and)? "/).map((x) => x.replace(/,$/, '')).join('\n'), artifact: /artifact/.test(m[5]), enchantment: /enchantment/.test(m[5]) };
});
rule(new RegExp(`^create ${NUM} (tapped )?(treasure|food|clue|map|blood|gold|powerstone|junk|lander|mutagen|shard|walker) tokens?(?: and ${NUM} (treasure|food|clue|map|blood|gold|powerstone|junk|lander|mutagen) tokens?)?(?: for each (.+?)(?: you control)?)?$`), (m) => { const each = m[6] ? / for each (.+)$/.exec(m[0])[1] : null; if (each && !countable(each)) return null; return [
  // v1.115: the groups are NUM(1) tapped(2) kind(3) NUM(4) kind(5) for-each(6); "for each …" used to be read from the wrong group, so
  // "create a Treasure token for each opponent …" made one token. Now it is a count (and not automated if the game can't count it).
  { type: 'token', n: each ? 'x' : m[1], ...(each ? { xCount: each, xMul: wordToNum(m[1], 1) } : {}), tapped: !!m[2], kind: m[3], name: m[3][0].toUpperCase() + m[3].slice(1) },
  ...(m[5] ? [{ type: 'token', n: m[4], kind: m[5], name: m[5][0].toUpperCase() + m[5].slice(1) }] : [])].filter((e) => e.kind); });
rule(/^create (an? [a-z]+ token(?:, an? [a-z]+ token)*,? or an? [a-z]+ token)$/, (m) => {
  const kinds = m[1].split(/,? or |, /).map((x) => x.replace(/^an? /, '').replace(/ token$/, ''));
  return kinds.every((k) => PREDEF_KINDS.includes(k)) ? { type: 'tokenChoice', kinds } : null;
});
rule(/^create (?:a|an) (monster|royal|wicked|cursed|sorcerer|virtuous|young hero) role token attached to (.+)$/, (m) => {
  const w = m[2];
  if (w === '~' || w === 'it' || w === 'that creature') return { type: 'role', role: m[1], who: w === '~' ? 'self' : 'subject' };
  const t = parseTarget(w); return t && { type: 'role', role: m[1], target: t };
});
rule(new RegExp(`^incubate ${NUM}$`), (m) => ({ type: 'incubate', n: m[1] }));
rule(new RegExp(`^amass ([a-z]+) ${NUM}$`), (m) => ({ type: 'amass', sub: m[1], n: m[2] }));
rule(/^populate$/, () => ({ type: 'populate' }));
rule(/^choose a creature type$/, () => ({ type: 'chooseType' }));
// Distant Melody (v1.84): "Draw a card for each permanent you control of that type."
rule(/^draw a card for each (permanent|creature) you control of (?:that|the chosen) type$/, () => ({ type: 'draw', n: 'x', who: 'you', xCount: '@chosenTypeCount' }));
rule(/^level (\d+)$/, (m) => ({ type: 'levelUp', to: +m[1] }));
rule(new RegExp(`^draw ${NUM} more cards?$`), (m) => ({ type: 'draw', n: m[1], who: 'you' }));
rule(/^(?:that token|those tokens|the token|the tokens) gains? ([a-z ,]+?)(?: until end of turn)?$/, (m) => (kwList(m[1]).length ? { type: 'pump', p: '+0', t: '+0', keywords: kwList(m[1]), onCreated: true } : null));
rule(/^(sacrifice|exile) ~$/, (m) => ({ type: m[1] === 'exile' ? 'exileSelfNow' : 'sacSelfNow' }));
rule(/^(sacrifice|exile) (?:it|that token|those tokens|them|the token|that creature) at the beginning of the next end step$/, (m) => ({ type: 'atEnd', act: m[1], onCreated: true }));
rule(/^(sacrifice|exile) (?:it|that token|those tokens|them) at end of combat$/, (m) => ({ type: 'atEnd', act: m[1], onCreated: true, eoc: true }));
rule(/^~ deals x damage to that player, where x is (\d+) minus the number of cards in their hand$/, (m) => ({ type: 'dmgMinusHand', k: +m[1] })); // v1.135: Rackling, Wheel of Torture, Storm World
rule(/^return all cards exiled with (?:it|~) to the battlefield under their owners' control$/, () => ({ type: 'returnExiled' })); // v1.135: Helvault, Admonition Angel
rule(/^return (?:that card|it|the exiled card|those cards|the exiled cards) to the battlefield under (?:its|their) owner'?s'? control( at the beginning of the next end step)?$/, (m) => (m[1] ? { type: 'delayedEnd', act: 'battlefield' } : { type: 'returnExiled' }));
rule(/^(?:those creatures|they) gain ([a-z ,]+?) until end of turn$/, (m) => (kwList(m[1]).length ? { type: 'pump', p: '+0', t: '+0', keywords: kwList(m[1]), onPrev: true } : null));
rule(/^(?:those creatures|they) get ([+-]\d+)\/([+-]\d+)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[1], t: m[2], keywords: kwList(m[3]), onPrev: true }));
rule(/^return all attacking creatures to their owner'?s'? hands?$/, () => ({ type: 'bounceAll', filter: { types: ['creature'], attacking: true } }));
rule(new RegExp(`^each player draws ${NUM} cards?, then discards ${NUM} cards?$`), (m) => [{ type: 'draw', n: m[1], who: 'each' }, { type: 'discard', n: m[2], who: 'each' }]);
rule(/^(destroy|exile|tap|untap) (?:that creature|that permanent|that artifact|it)$/, (m) => ({ type: m[1], onPrev: true }));
rule(/^return (?:that creature|that permanent|it) to its owner's hand$/, () => ({ type: 'bounce', onPrev: true }));
rule(/^(double|triple) the number of (\+1\/\+1 counters|each kind of counter) on (~|it|this creature|each creature you control|target creature(?: you control)?)$/, (m) => { const base = { type: 'multCounters', mult: m[1] === 'double' ? 2 : 3, kind: /\+1/.test(m[2]) ? 'p1p1' : 'all' }; if (/^(~|it|this creature)$/.test(m[3])) return { ...base, who: 'self' }; if (/^each/.test(m[3])) return { ...base, who: 'allYours' }; return { ...base, target: parseTarget(m[3]) }; });
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on (?:that creature|it)$`), (m) => ({ type: 'counters', n: m[1], onPrev: true }));
rule(/^(?:that creature|it) gets ([+-]\d+)\/([+-]\d+)(?: and gains ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[1], t: m[2], keywords: kwList(m[3]), onPrev: true }));
rule(/^(?:it|that creature) gains ([a-z ,]+?) until end of turn$/, (m) => (kwList(m[1]).length ? { type: 'pump', p: '+0', t: '+0', keywords: kwList(m[1]), onPrev: true } : null));
rule(/^copy target (instant or sorcery |instant |sorcery )?spell( you control)?$/, (m) => ({ type: 'copySpell', filter: (m[1] || '').trim(), mine: !!m[2] }));
rule(/^copy (it|that spell)(?: for each (.+))?$/, (m) => ({ type: 'copySpell', who: 'subject', n: m[2] ? 'x' : 1, xCount: m[2] || undefined }));
rule(/^copy (it|that spell) (once|twice)$/, (m) => ({ type: 'copySpell', who: 'subject', n: m[2] === 'twice' ? 2 : 1 }));
rule(/^add (one|two|three|four|\d+) mana in any combination of \{([wubrg])\} and\/or \{([wubrg])\}$/, (m) => ({ type: 'addMana', n: m[1], combo: [m[2].toUpperCase(), m[3].toUpperCase()] }));
rule(/^(?:you )?lose life equal to (?:that permanent's|that creature's|that card's|its) mana value$/, () => ({ type: 'loseLife', n: 'x', who: 'you', xCount: '@prevCmc' }));
rule(/^shuffle ~ into its owner's library$/, () => ({ type: 'shuffleSelf' }));
rule(/^draw a card for each creature destroyed this way$/, () => ({ type: 'draw', n: 'x', who: 'you', xCount: '@destroyed' }));
rule(/^attacking creatures you control get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[1], t: m[2], keywords: kwList(m[3]), who: 'attacking' }));
rule(/^until end of turn, creatures you control gain ([a-z ,]+?) and get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)$/, (m) => ({ type: 'pump', p: m[2], t: m[3], keywords: kwList(m[1]), who: 'allYours' }));
rule(/^until end of turn, creatures you control get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gain ([a-z ,]+?))?$/, (m) => ({ type: 'pump', p: m[1], t: m[2], keywords: kwList(m[3]), who: 'allYours' }));
rule(/^each (other )?creature you control(?: with power (\d+) or greater)? gets ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gains ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[3], t: m[4], keywords: kwList(m[5]), who: 'allYours', minPower: m[2] ? +m[2] : undefined, other: !!m[1] }));
rule(/^(?:it's still a land|(?:you may )?choose new targets for the cop(?:y|ies)|look at the top card of your library|do this only once each turn|if you search your library this way, shuffle|until end of turn, you don't lose this mana as steps and phases end|it has "sacrifice ~: add \{c\}\.?"|then if you control (?:four|\d+) or more lands, untap that land|if you control (?:four|\d+) or more lands, untap that land)$/, () => ({ type: 'noop' }));
// v1.84 Terashi's Grasp / Bounteous Kirin: life equal to the mana value of what the sentence before affected, or of the spell cast.
rule(/^(?:you )?gain life equal to (?:its|that permanent's|that card's) mana value$/, () => ({ type: 'gainLife', n: 'x', xCount: '@prevMv' }));
rule(/^(?:you )?gain life equal to that spell's mana value$/, () => ({ type: 'gainLife', n: 'x', xCount: '@spellMv' }));
rule(/^(?:you )?gain life equal to the life lost this way$/, () => ({ type: 'gainLife', n: 'x', xCount: '@lifeLost' }));
// v1.126: Creeping Bloodsucker — "~ deals 1 damage to each opponent. You gain life equal to the damage dealt this way."
// v1.165: Treacherous Terrain — "~ deals damage to each opponent equal to the number of lands that player controls."
rule(/^~ deals damage to each opponent equal to the number of (lands|creatures|artifacts|enchantments|permanents) that player controls$/, (m) => ({ type: 'damage', n: 0, who: 'eachOpponent', perOppType: m[1].replace(/s$/, '') }));
rule(/^(?:you )?gain life equal to the (?:total )?damage dealt this way$/, () => ({ type: 'gainLife', n: 'x', xCount: '@dmgDealt' }));
rule(/^if it's an? ([a-z ]+?) card, (?:you may )?put it onto the battlefield( tapped)?$/, (m) => ({ type: 'topToHandIf', filter: m[1], toBattlefield: true, tapped: !!m[2] }));
// Winter Soldier (v1.110): "…with mana value less than or equal to ~'s power from your graveyard to the battlefield".
rule(/^return target (.*?)card with mana value less than or equal to ~'s power from your graveyard to the battlefield$/, (m) => ({ type: 'reanimate', filter: (m[1].trim() || 'creature'), maxCmc: '@selfPower', dest: 'battlefield', from: 'you' }));
// Winter Soldier / Heroic Return: "If a Hero enters this way, it enters with an additional +1/+1 counter on it" (merged into the return before it).
rule(new RegExp(`^if (?:a|an) ([a-z]+) enters this way, it enters with ${NUM} additional \\+1/\\+1 counters? on it$`), (m) => ({ type: 'enterBonus', subtype: m[1], n: wordToNum(m[2], 1) }));
// Dismantling Wave (v1.110): "For each opponent, destroy up to one target artifact or enchantment that player controls."
rule(/^(?:for each opponent, destroy up to one target|for any number of opponents, destroy target) ([a-z ]+?) that player controls$/, (m) => { const ty = m[1].split(/,? or |, /).map((w) => w.trim()); return ty.every((w) => ['artifact', 'enchantment', 'creature', 'planeswalker', 'land', 'nonland permanent', 'permanent'].includes(w)) ? [{ type: 'perOppCreature', types: ty }, { type: 'destroyChosen' }] : null; }); // v1.165: "for any number of opponents" (Windgrace's Judgment) is the same choice
rule(/^(?:you may )?return target (.*?)card with mana value (\d+) or less from your graveyard to (your hand|the battlefield)(?: tapped)?$/, (m) => ({ type: 'reanimate', filter: m[1].trim(), maxCmc: +m[2], dest: m[3].includes('hand') ? 'hand' : 'battlefield', from: 'you' }));
rule(/^return ~ from your graveyard to (your hand|the battlefield)( tapped)?$/, (m) => ({ type: 'returnSelfGy', dest: m[1].includes('hand') ? 'hand' : 'battlefield', tapped: !!m[2] }));
rule(/^(?:you may )?cast (?:a|an) (.*?)spell with mana value (\d+|x) or less from your hand without paying its mana cost$/, (m) => ({ type: 'freeCast', filter: m[1].trim(), max: m[2] }));
rule(new RegExp(`^draw cards equal to (the greatest power among (?:non-?[a-z]+ )?creatures you control|the number of .+)$`), (m) => (countable(m[1]) ? { type: 'draw', n: 'x', who: 'you', xCount: m[1] } : null));
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each of (up to (?:one|two|three|four|\\d+) target creatures?|(?:two|three|four|\\d+) target creatures)$`), (m) => { const t = parseTarget(m[2]); return t && { type: 'counters', n: m[1], target: t }; });
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each (other )?([a-z]+) (?:creature )?you control$`), (m) => (['creature', 'other'].includes(m[3]) ? null : /^(?:colorless|multicolored|white|blue|black|red|green)$/.test(m[3]) ? { type: 'counters', n: m[1], who: 'allYours', colorIs: m[3], other: !!m[2] } /* v1.154: Titans' Vanguard */ : { type: 'counters', n: m[1], who: 'allYours', subtype: PLURALS[m[3]] || m[3].replace(/s$/, ''), other: !!m[2] }));
// Captain America, Team Leader (v1.110): "Put a +1/+1 counter on that Hero and a +1/+1 counter on ~."
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on that ([a-z]+) and ${NUM} \\+1/\\+1 counters? on ~$`), (m) => [{ type: 'counters', n: m[1], who: 'subject' }, { type: 'counters', n: m[3], who: 'self' }]);
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on that (?!creature$)([a-z]+)$`), (m) => ({ type: 'counters', n: m[1], who: 'subject' }));
rule(/^(target .+?) can't be blocked this turn$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'pump', p: '+0', t: '+0', keywords: ['unblockable'], target: t }; });
rule(/^prevent all combat damage that would be dealt this turn$/, () => ({ type: 'fog' }));
// v1.121: Moonmist — "Prevent all combat damage that would be dealt this turn by creatures other than Werewolves and Wolves."
rule(/^prevent all combat damage that would be dealt this turn by creatures other than ([a-z]+?)s?(?:,? (?:and|or) ([a-z]+?)s?)?$/, (m) => ({ type: 'fog', except: [m[1], m[2]].filter(Boolean).map((x) => x.replace(/ve$/, 'f')) }));
// v1.121: Moonmist — "Transform all Humans." (only double-faced cards turn over).
rule(/^transform all ([a-z]+?)s?( you control)?$/, (m) => ({ type: 'transformAll', subtype: m[1], yours: !!m[2] }));
// Ethereal Haze (v1.84): all damage creatures would deal this turn, combat or not.
rule(/^prevent all damage that would be dealt by creatures this turn$/, () => ({ type: 'fog', creatures: true }));
// v1.126: Galadhrim Ambush — "Prevent all combat damage that would be dealt this turn by non-Elf creatures."
rule(/^prevent all combat damage that would be dealt this turn by non-([a-z]+) creatures$/, (m) => ({ type: 'fog', except: [m[1]] }));
rule(/^creatures your opponents control get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x) until end of turn$/, (m) => ({ type: 'pumpOpp', p: m[1], t: m[2] }));
rule(/^all creatures get ([+-]x|[+-]\d+)\/([+-]x|[+-]\d+) until end of turn$/, (m) => ({ type: 'pumpAll', p: m[1], t: m[2] }));
rule(/^(?:permanents|other permanents) you control gain ([a-z ,]+?) until end of turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: kwList(m[1]), who: 'allPerms' }));
rule(/^return (two|three|four|five|six|seven|\d+|up to (?:two|three|four|five)) target (.+?) to their owners' hands$/, (m) => { const t = parseTarget(`${m[1]} target ${m[2]}`); return t && { type: 'bounce', target: t }; });
rule(/^(destroy|exile) each (.+?) with mana value less than the revealed card's mana value$/, (m) => { const f = filterAll(m[2]); f.maxCmc = '@revealedLess'; return { type: m[1] === 'destroy' ? 'destroyAll' : 'exileAll', filter: f }; });
rule(/^destroy each (.+?)$/, (m) => { const mm = /mana value x or less/.test(m[1]); const f = groupOf(m[1]); if (!f) return null; if (mm) f.filter.maxCmc = 'x'; return { type: 'destroyAll', ...f }; });
rule(/^sacrifice (?:a|an|another) (creature|artifact|land|permanent|enchantment|nonland permanent)(?: of your choice)?$/, (m) => ({ type: 'sacOwn', filter: m[1], ...(/^sacrifice another/.test(m[0]) ? { other: true } : {}) })); // v1.154: "another" = not this one
rule(/^that player draws (an additional card|a card|two cards|three cards)$/, (m) => ({ type: 'draw', n: /two/.test(m[1]) ? 2 : /three/.test(m[1]) ? 3 : 1, who: 'that' }));
rule(new RegExp(`^each other player discards ${NUM} cards?$`), (m) => ({ type: 'discard', n: m[1], who: 'eachOpponent' }));
rule(/^draw a card for each card discarded this way$/, () => ({ type: 'draw', n: 'x', who: 'you', xCount: '@discarded' }));
rule(/^(?:its|their) controllers? may draw up to (one|two|three|\d+) cards?$/, (m) => ({ type: 'draw', n: m[1], who: 'prev' }));
rule(/^(its controller manifests|manifest) the top card of (?:their|your) library$/, (m) => ({ type: 'manifest', forPrev: /controller/.test(m[1]) }));
rule(/^(?:if it's|if that card is) an? ([a-z ]+?) card(?: of the chosen type)?, (?:you may )?(?:reveal it and )?put (?:it|that card) into your hand$/, (m) => ({ type: 'topToHandIf', filter: m[1], chosen: /chosen type/.test(m[0]) }));
rule(/^put (?:it|that card) into your hand if it's an? ([a-z ]+?) card$/, (m) => ({ type: 'topToHandIf', filter: m[1] }));
rule(new RegExp(`^(destroy|exile) (five|six|seven|x) target (.+)$`), (m) => { if (/, then [a-z]|, and (?!target\b|up to\b|all\b|\/or\b)[a-z]/.test(m[3])) return null; const t = parseTarget(`${m[2] === 'x' ? 'two' : m[2]} target ${m[3]}`); if (t && m[2] === 'x') t.countX = true; return t && { type: m[1], target: t }; });
rule(/^([a-z]+?)s you control get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => (['creature', 'other creature'].includes(m[1]) ? null : { type: 'pump', p: m[2], t: m[3], keywords: kwList(m[4]), who: 'allYours', subtype: m[1] }));
rule(/^creatures (you control )?of the chosen type get ([+-]\d+)\/([+-]\d+)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pumpChosen', p: m[2], t: m[3], keywords: kwList(m[4]), ...(m[1] ? {} : { all: true }) }));
// v1.144 (nightly): Defensive Maneuvers, Tribal Unity — "Creatures of the creature type of your choice get +0/+4 until end of turn." (everyone's)
rule(/^creatures of the creature type of your choice get ([+-](?:\d+|x))\/([+-](?:\d+|x))(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => [{ type: 'chooseType' }, { type: 'pumpChosen', p: m[1], t: m[2], keywords: kwList(m[3]), all: true }]);
rule(/^(?:you )?create a token that's a copy of (it|that creature|that permanent|~|target .+?|equipped creature|enchanted (?:creature|artifact|permanent))(?:,? except (?:it isn't legendary|the (?:copy|token) isn't legendary(?: if (?:that [a-z]+|equipped creature) is legendary)?|it's an artifact[^,]*|it has haste)[^.]*)?(?:\. (?:that token|it) gains haste[^.]*)?$/, (m) => ({ type: 'copyToken', ...(m[1] === '~' ? { who: 'self' } : /^(equipped|enchanted) /.test(m[1]) ? { onAttached: true } : /^(it|that)/.test(m[1]) ? { who: 'subject' } : { target: parseTarget(m[1]) }), nonLegendary: /legendary/.test(m[0]), haste: /haste/.test(m[0]), ...(/it's an artifact/.test(m[0]) ? { addType: 'Artifact' } : {}) })); // v1.171: the copy really is an artifact too
rule(/^(?:you )?create (?:a|an|one|two|three|\d+) .+ tokens?.*$/, () => null);
rule(/^you create (.+)$/, (m) => parseOne('create ' + m[1]));
rule(/^(?:that creature|target creature you control|it) explores$/, (m) => ({ type: 'explore', ...(/target/.test(m[0]) ? { target: parseTarget('target creature you control') } : { who: 'subject' }) }));
rule(/^~ explores$/, () => ({ type: 'explore', who: 'self' }));
rule(new RegExp(`^bolster ${NUM}$`), (m) => ({ type: 'bolster', n: m[1] }));
rule(new RegExp(`^support ${NUM}$`), (m) => ({ type: 'counters', n: 1, target: parseTarget(`up to ${m[1]} other target creatures`) }));
rule(/^(~|that creature|it|he|she|target creature you control) connives$/, (m) => ({ type: 'connive', ...(m[1] === '~' || m[1] === 'he' || m[1] === 'she' ? { who: 'self' } : /target/.test(m[1]) ? { target: parseTarget(m[1]) } : { who: 'subject' }) }));
rule(new RegExp(`^discover ${NUM}$`), (m) => ({ type: 'discover', n: m[1] }));
rule(/^learn$/, () => ({ type: 'loot', draw: 1, discard: 1, discardFirst: true }));
rule(/^venture into the dungeon$/, () => ({ type: 'venture' }));
rule(new RegExp(`^fateseal ${NUM}$`), () => ({ type: 'noop' }));
rule(/^clash with an opponent$/, () => ({ type: 'clash' })); // v1.132: a real clash (it was ignored before)
rule(/^detain (target [a-z ]+)$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'pump', p: '+0', t: '+0', keywords: ['noattack', "cantblock", 'noactivate'], dur: 'next', target: t }; }); // v1.175: was only a tap
rule(/^(?:cloak|manifest dread|manifest) the top card of your library$|^manifest dread$/, () => ({ type: 'manifest' }));

rule(/^exile the top card of your library$/, () => ({ type: 'impulse', n: 1 }));
rule(/^(?:you may )?play (that card|it|them|those cards) this turn$/, () => ({ type: 'noop' }));
rule(/^transform ~$/, () => ({ type: 'transformSelf' }));
// v1.144 (nightly): Explorer's Cache, Simic Fluxmage — "Move a +1/+1 counter from ~ onto target creature."
rule(/^move an? (\+1\/\+1|-1\/-1) counter from ~ onto (target creature|another target creature)$/, (m) => ({ type: 'moveOneCounterFromSelf', kind: m[1] === '+1/+1' ? 'p1p1' : 'm1m1', target: { ...parseTarget('target creature'), ...(/another/.test(m[2]) ? { other: true } : {}) } }));
// v1.144 (nightly): Hideous Taskmaster, In the Darkness Bind Them — "For each opponent, gain control of up to one target creature that player controls until end of turn."
rule(/^for each opponent, gain control of (?:up to one )?target (creature|artifact|enchantment|permanent) that player controls( until end of turn)?$/, (m) => ({ type: 'perOppAct', act: m[2] ? 'stealEOT' : 'steal', filter: filterAll(m[1]) }));
// v1.144 (nightly): Lancers / Nomads / Outrider en-Kor — "The next 1 damage that would be dealt to ~ this turn is dealt to target creature you control instead."
rule(/^the next (\w+) damage that would be dealt to ~ this turn is dealt to target creature you control instead$/, (m) => ({ type: 'redirectNextSelf', n: wordToNum(m[1], 1), target: { types: ['creature'], controller: 'you', count: 1 } }));
// v1.144 (nightly): Contract Hero, Reckless Detective — "You may sacrifice an artifact or discard a card." (an "if you do" follows)
rule(/^(?:you may )?sacrifice (a|an) ([a-z]+) or discard a card$/, (m) => { const f = parseGroup(m[2]); return f && !f.controller ? { type: 'sacOrDiscard', filter: m[2], group: f, may: true } : null; });
// v1.144 (nightly): Astute Terraformer, Survey Mechan — "This ability costs {X} less to activate, where X is <a count>."
rule(/^this ability costs \{x\} less to activate$/, () => ({ type: 'abilityCostLess', n: 'x' })); // the "where X is" part becomes its xCount
// v1.144 (nightly): Kamigawa flip cards — "flip ~", "you may flip it" (one way: a flipped permanent stays flipped while it's on the battlefield).
rule(/^(?:you may )?flip (?:~|it)$/, (m) => ({ type: 'flipSelf', ...(/^you may/.test(m[0]) ? { may: true } : {}) }));
rule(/^pay ((?:\{[^}]+\})+)$/, (m) => ({ type: 'payOrStop', cost: m[1] }));
rule(/^pay (\d+) life$/, (m) => ({ type: 'loseLife', n: +m[1], who: 'you', asCost: true }));
rule(new RegExp(`^monstrosity ${NUM}$`), (m) => ({ type: 'monstrosity', n: m[1] }));
rule(new RegExp(`^adapt ${NUM}$`), (m) => ({ type: 'adapt', n: m[1] }));
rule(new RegExp(`^(destroy|exile) (two|three|four|\\d+|up to (?:two|three|four|\\d+)) target (.+)$`), (m) => { const t = parseTarget(`${m[2]} target ${m[3]}`); return t && { type: m[1], target: t }; });
rule(new RegExp(`^each (opponent|player) sacrifices ${NUM} (creatures|artifacts|enchantments|permanents|nonland permanents|lands)(?: of their choice)?$`), (m) => ({ type: 'edict', who: m[1], n: m[2], filter: filterAll(m[3].replace(/s$/, '')) }));
rule(new RegExp(`^draw ${NUM} cards?, then put ${NUM} cards? from your hand on top of your library(?: in any order)?$`), (m) => ({ type: 'brainstorm', draw: m[1], put: m[2] }));
rule(new RegExp(`^draw ${NUM} cards?, then put ${NUM} cards? from your hand on the bottom of your library(?: in any order)?$`), (m) => ({ type: 'brainstorm', draw: m[1], put: m[2], bottom: true }));
rule(new RegExp(`^look at the top ${NUM} cards of your library(?:,|\\.)? then put them back in any order$`), (m) => ({ type: 'scry', n: m[1], noBottom: true }));
rule(/^(?:it|that creature|they) gains? haste(?: until end of turn)?$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['haste'], who: 'subject' }));
rule(/^(?:~ deals|it deals) damage equal to its power to (any target|target creature|target player|each opponent)$/, (m) => (m[1] === 'each opponent' ? { type: 'bite', self: true, eachOpp: true } : { type: 'bite', self: true, target: parseTarget(m[1]) }));
rule(/^draw a card\. this ability triggers only once each turn$/, () => ({ type: 'draw', n: 1, who: 'you' }));

rule(new RegExp(`^create ${NUM} (tapped )?(treasure|food|clue|map|blood|gold|powerstone|vibranium) tokens?$`), (m) => ({ type: 'token', n: m[1], tapped: !!m[2], kind: m[3], name: m[3][0].toUpperCase() + m[3].slice(1) }));
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on (target (?:attacking or blocking |attacking |tapped |nontoken |another |other )?creature(?: you control| an opponent controls)?|another target creature(?: you control)?|~|each creature you control|each other creature you control|up to one (?:other )?target creature(?: you control)?)$`), (m) => {
  if (m[2] === '~') return { type: 'counters', n: m[1], who: 'self' };
  if (/^each/.test(m[2])) return { type: 'counters', n: m[1], who: 'allYours', other: /other/.test(m[2]) };
  return { type: 'counters', n: m[1], target: parseTarget(m[2]) };
});
// v1.84: -1/-1 counters on a target, on ~, or on that creature (Plague Belcher).
rule(new RegExp(`^put ${NUM} -1/-1 counters? on (target creature(?: you control| an opponent controls)?|another target creature(?: you control)?|~|that creature|it)$`), (m) => {
  if (m[2] === '~') return { type: 'counters', n: m[1], kind: 'm1m1', who: 'self' };
  if (m[2] === 'that creature' || m[2] === 'it') return { type: 'counters', n: m[1], kind: 'm1m1', who: 'subject' };
  return { type: 'counters', n: m[1], kind: 'm1m1', target: parseTarget(m[2]) };
});
rule(/^(target creature|~|up to one target creature|target creature you control) gets ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gains ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[2], t: m[3], keywords: kwList(m[4]), ...(m[1] === '~' ? { who: 'self' } : { target: parseTarget(m[1]) }) }));
// Kyodai (v1.84): "Another target permanent gains indestructible for as long as you control ~."
rule(/^((?:another )?target (?:permanent|creature|artifact|enchantment|land)(?: you control)?) gains ([a-z ,]+?) for as long as you control ~$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'pump', p: '+0', t: '+0', keywords: kwList(m[2]), target: t, whileSrc: true } : null; });
rule(/^(target creature|~|target creature you control) gains ([a-z ,]+?) until end of turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: kwList(m[2]), ...(m[1] === '~' ? { who: 'self' } : { target: parseTarget(m[1]) }) }));
rule(/^(?:other )?creatures you control get ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[1], t: m[2], keywords: kwList(m[3]), who: 'allYours' }));
rule(/^(?:other )?creatures you control gain ([a-z ,]+?) until end of turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: kwList(m[1]), who: 'allYours' }));
// Myr Retriever: "return another target artifact card …" (not the source itself, rule 109.1 'another').
rule(/^return (another )?target (.*?)card from your graveyard to (your hand|the battlefield)(?: tapped)?(?: under your control)?$/, (m) => ({ type: 'reanimate', filter: m[2].trim(), dest: m[3].includes('hand') ? 'hand' : 'battlefield', from: 'you', ...(m[1] ? { other: true } : {}) }));
rule(/^return target (.*?)card from a graveyard to the battlefield under your control$/, (m) => ({ type: 'reanimate', filter: m[1].trim(), dest: 'battlefield', from: 'any' }));
rule(new RegExp(`^scry ${NUM}$`), (m) => ({ type: 'scry', n: m[1] }));
// v1.126: Kozilek's Command — "Target player scries X, then draws a card."
rule(new RegExp(`^(target player|you) scr(?:y|ies) ${NUM}, then draws? (a|one|two|three) cards?$`), (m) => ({ type: 'scry', n: m[2], thenDraw: wordToNum(m[3], 1), ...(m[1] === 'target player' ? { who: 'target', target: { playersOnly: true, count: 1 } } : {}) }));
rule(new RegExp(`^surveil ${NUM}$`), (m) => ({ type: 'scry', n: m[1], surveil: true }));
rule(new RegExp(`^(?:target player )?mills? ${NUM} cards?$`), (m) => ({ type: 'mill', n: m[1], who: /target/.test(m[0]) ? 'target' : 'you', target: /target/.test(m[0]) ? { playersOnly: true, count: 1 } : undefined }));
rule(new RegExp(`^each opponent mills ${NUM} cards?$`), (m) => ({ type: 'mill', n: m[1], who: 'eachOpponent' }));
rule(new RegExp(`^(?:target (player|opponent)|each opponent) discards ${NUM} cards?$`), (m) => ({ type: 'discard', n: m[2], who: m[1] ? 'target' : 'eachOpponent', target: m[1] ? { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1 } : undefined }));
rule(/^each (opponent|player) sacrifices (?:a|an) ((?:nontoken |other |non-?[a-z]+ |attacking |tapped |untapped )*(?:creature|artifact|enchantment|permanent|land|planeswalker|nonland permanent|creature or planeswalker|artifact or creature|creature or enchantment))(?: of their choice)?$/, (m) => ({ type: 'edict', who: m[1], filter: filterAll(m[2]) }));
rule(/^target (player|opponent) sacrifices (?:a|an) (creature|artifact|enchantment|permanent)(?: of their choice)?$/, (m) => ({ type: 'edict', who: 'target', filter: filterAll(m[2]), target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1 } }));
// Fall from Favor / Claustrophobia: "tap enchanted creature" (the permanent this Aura is attached to).
// Misleading Signpost: "you may reselect which player or permanent target attacking creature is attacking"
rule(/^(?:you may )?reselect which player or permanent (target attacking creature) is attacking$/, (m) => ({ type: 'reselectAttack', target: parseTarget(m[1]) }));
rule(/^tap (?:enchanted|equipped) (?:creature|permanent|artifact|land)$/, () => ({ type: 'tap', who: 'attached' })); // v1.144 (nightly): "permanent" (Malfunction)
rule(/^tap (target .+|up to .+)$/, (m) => { if (/, then [a-z]|, and (?!target\b|up to\b|all\b|\/or\b)[a-z]/.test(m[1])) return null; const t = parseTarget(m[1]); return t && { type: 'tap', target: t }; });
rule(/^untap each (creature|permanent|enchanted permanent|artifact|land) you control( with a counter on it)?$/, (m) => ({ type: 'untap', who: 'each', filter: m[1] === 'enchanted permanent' || m[1] === 'permanent' ? null : m[1], enchanted: m[1] === 'enchanted permanent', withCounter: !!m[2] }));
rule(/^(?:you may have |have )?(target attacking creature|target blocking creature|target creature) gains? ([a-z ,]+?) until end of turn$/, (m) => (kwList(m[2]).length ? { type: 'pump', p: '+0', t: '+0', keywords: kwList(m[2]), target: parseTarget(m[1]) } : null));
rule(/^that player sacrifices (?:a|an) ((?:artifact|creature|enchantment|land|planeswalker)(?:, (?:artifact|creature|enchantment|land|planeswalker))*,? or (?:artifact|creature|enchantment|land|planeswalker))$/, (m) => ({ type: 'edict', who: 'that', filter: filterAll(m[1]) }));
rule(/^untap ((?:another |up to one (?:other )?)?target .+|~)$/, (m) => (m[1] === '~' ? { type: 'untap', who: 'self' } : { type: 'untap', target: parseTarget(m[1]) }));
rule(/^(target creature you control|~) fights ((?:another )?target creature(?: you don't control| an opponent controls)?|up to one target creature you don't control)$/, (m) => ({ type: 'fight', self: m[1] === '~', mine: m[1] === '~' ? null : parseTarget(m[1]), target: parseTarget(m[2]) }));
rule(/^(target creature you control|~) deals damage equal to its power to (target creature(?: you don't control| an opponent controls)?|any target|any other target|up to one target creature you don't control|target creature or planeswalker(?: you don't control| an opponent controls)?)$/, (m) => ({ type: 'bite', self: m[1] === '~', mine: m[1] === '~' ? null : parseTarget(m[1]), target: parseTarget(m[2]) }));
rule(new RegExp(`^add ${NUM} mana of any (one )?colou?r$`), (m) => ({ type: 'addMana', n: m[1], any: true, ...(m[2] ? { oneColor: true } : {}) }));
rule(/^add ((?:\{[wubrgc]\})+)$/, (m) => ({ type: 'addMana', symbols: m[1].toUpperCase().match(/[WUBRGC]/g) }));
rule(/^(?:you may )?put a land card from your hand onto the battlefield( tapped)?$/, (m) => ({ type: 'putLand', ...(m[1] ? { tapped: true } : {}) }));
rule(/^(?:you may )?play an additional land (this turn|on each of your turns)$/, () => ({ type: 'extraLand' }));
rule(/^put target (.*?)card from a graveyard onto the battlefield under your control( tapped)?$/, (m) => ({ type: 'reanimate', filter: m[1].trim(), dest: 'battlefield', from: 'any', tapped: !!m[2] }));
rule(/^draw a card for each (.+?) you control$/, (m) => ({ type: 'draw', n: 'x', who: 'you', xCount: m[1] }));
rule(/^(all|other) creatures get ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpAll', p: m[2], t: m[3] }));
rule(/^return ~ to its owner's hand$/, () => ({ type: 'returnSelf', dest: 'hand' }));
rule(/^investigate$/, () => ({ type: 'token', n: 1, kind: 'clue', name: 'Clue', inv: true }));
rule(/^proliferate$/, () => ({ type: 'proliferate' }));
// v1.159: "You may play that card this turn." after a card was exiled from a graveyard or the battlefield (Rooting Moloch): it used to do
// nothing there. After "exile the top card of your library" the permission is already part of that effect (impulse).
rule(/^(?:until (?:the )?end of (your next )?turn, )?you may (?:play|cast) (?:it|that card|them|those cards)(?: (?:this turn|until (?:the )?end of (your next )?turn))?$/, (m) => (/^you may (?:play|cast) (?:it|that card|them|those cards)$/.test(m[0]) ? null : { type: 'mayPlay', next: !!(m[1] || m[2]), text0: m[0] }));
rule(/^~ deals damage to you equal to .+$|^~ doesn't untap.*$|^sacrifice it unless you pay .+$|^(then )?if you control (four|\d+) or more lands, untap that land$|^if it's a permanent card, (they|its owner) (may )?puts? it onto the battlefield$|^you may play (them|that card|those cards|it)( this turn| until (the )?end of (your next )?turn| until the end of your next turn)?$|^(until (the )?end of (your next )?turn, )?you may play (that card|them|those cards)$|^(then )?put the rest on the bottom of your library in a random order$|^this ability triggers only once each turn$/, () => ({ type: 'noop' }));
rule(/^(its|their) controllers? gains? life equal to its power$/, () => ({ type: 'prevGainPower' }));
rule(/^(its|their) controllers? may search (their|his or her) library for a basic land card, put (it|that card) onto the battlefield( tapped)?,? then shuffle$/, (m) => ({ type: 'prevRamp', tapped: !!m[4] }));
// v1.121: Curse of the Swine — "For each creature exiled this way, its controller creates a 2/2 green Boar creature token."
rule(/^for each (?:creature|permanent) (?:exiled|destroyed|sacrificed) this way, its controller creates (.+)$/, (m) => { const e = parseOne('create ' + m[1]); return e ? e.map((x) => ({ ...x, forPrev: true })) : null; });
rule(/^(its|their) controllers? (creates? .+)$/, (m) => { const e = parseOne(m[2].replace(/^creates/, 'create')); return e ? e.map((x) => ({ ...x, forPrev: true })) : null; });
rule(/^(its|their) controllers? draws? (a|one|two|\d+) cards?$/, (m) => ({ type: 'draw', n: m[2], who: 'prev' }));
rule(/^exile ~$/, () => ({ type: 'exileSelf' }));
rule(/^return a land you control to its owner's hand$/, () => ({ type: 'returnLand' }));
rule(new RegExp(`^draw ${NUM} cards?, then discard ${NUM} cards?$`), (m) => ({ type: 'loot', draw: m[1], discard: m[2] }));
rule(new RegExp(`^discard ${NUM} cards?, then draw ${NUM} cards?$`), (m) => ({ type: 'loot', draw: m[2], discard: m[1], discardFirst: true }));
rule(/^discard your hand, then draw (that many|\w+) cards?$/, (m) => ({ type: 'wheelSelf', n: m[1] }));
rule(/^(target creature|~|target creature you control) can't be blocked this turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['unblockable'], ...(m[1] === '~' ? { who: 'self' } : { target: parseTarget(m[1]) }) }));
rule(/^(?:then )?return (?:it|that card|those cards|them|the exiled card) to the battlefield(?: tapped)? under (?:its owner's|their owners'|(your)) control$/, (m) => ({ type: 'returnPrev', ...(/ tapped /.test(m[0]) ? { tapped: true } : {}), ...(m[1] ? { yours: true } : {}) }));
rule(new RegExp(`^put ${NUM} ([a-z]+) counters? on ~$`), (m) => (m[2] === 'n' ? null : { type: 'counters', n: m[1], kind: m[2], who: 'self' }));
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on (that creature|it)$`), (m) => ({ type: 'counters', n: m[1], who: 'subject' }));
rule(/^(it|that creature) gets ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x)(?: and gains ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[2], t: m[3], keywords: kwList(m[4]), who: 'subject' }));
rule(/^(it|that creature) gains ([a-z ,]+?) until end of turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: kwList(m[2]), who: 'subject' }));
rule(/^(it|that creature) can't be blocked this turn$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['unblockable'], who: 'subject' }));
rule(new RegExp(`^that player mills ${NUM} cards?$`), (m) => ({ type: 'mill', n: m[1], who: 'that' }));
rule(new RegExp(`^that player discards ${NUM} cards?$`), (m) => ({ type: 'discard', n: m[1], who: 'that' }));
rule(new RegExp(`^~ deals ${NUM} damage to (that player|that creature's controller|defending player|that creature|that permanent)$`), (m) => ({ type: 'damage', n: m[1], who: { 'that player': 'that', "that creature's controller": 'subjectController', 'defending player': 'that', 'that creature': 'subject', 'that permanent': 'subject' }[m[2]] }));
rule(/^(?:you )?get ((?:\{e\})+)$/, (m) => ({ type: 'energy', n: m[1].length / 3 }));
rule(new RegExp(`^discard ${NUM} cards?$`), (m) => ({ type: 'loot', draw: 0, discard: m[1], discardFirst: true }));
rule(/^you become the monarch$/, () => ({ type: 'monarch' }));
rule(/^you take the initiative$/, () => ({ type: 'monarch', initiative: true }));
rule(/^regenerate (~|target creature)$/, (m) => (m[1] === '~' ? { type: 'regen', who: 'self' } : { type: 'regen', target: parseTarget(m[1]) }));
rule(/^you may play an additional land (this turn|on each of your turns)$/, (m) => ({ type: 'extraLand' }));
rule(/^the owner of target (.+?) shuffles it into their library, then reveals the top card of their library$/, (m) => ({ type: 'chaosWarp', target: parseTarget('target ' + m[1]) }));
rule(new RegExp(`^exile the top ${NUM} cards? of your library$`), (m) => ({ type: 'impulse', n: m[1] }));
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each (other )?creature you control$`), (m) => ({ type: 'counters', n: m[1], who: 'allYours', other: !!m[2] }));
rule(/^(?:you )?create a token that's a copy of (target .+|~)$/, (m) => ({ type: 'copyToken', ...(m[1] === '~' ? { who: 'self' } : { target: parseTarget(m[1]) }) }));
rule(/^return (target .+?) to the battlefield under (its owner's|your) control$/, () => null);
rule(new RegExp(`^each player (discards their hand, then )?draws ${NUM} cards?$`), (m) => ({ type: 'draw', n: m[2], who: 'each', ...(m[1] ? { discardFirst: true } : {}) })); // v1.170: Wheel of Fortune, Dragon Mage… — the hands really are discarded now
rule(/^each player discards all the cards in their hand, then draws that many cards minus one$/, () => ({ type: 'windfall', minusOne: true })); // Dark Deal
rule(new RegExp(`^each opponent loses ${NUM} life and you gain life equal to the life lost this way$`), (m) => [{ type: 'loseLife', n: m[1], who: 'eachOpponent' }, { type: 'gainLife', n: m[1], perOpponent: true }]);
rule(/^untap all (creatures|lands|permanents) you control$/, (m) => ({ type: 'untapAll', types: m[1] }));
rule(/^tap all creatures your opponents control$/, () => ({ type: 'tapAllOpp' }));
rule(/^(?:target player|each player) shuffles their graveyard into their library$/, () => ({ type: 'noop' }));
rule(/^goad (target creature(?: an opponent controls| you don't control)?|up to one target creature)$/, (m) => ({ type: 'goad', target: parseTarget(m[1]) }));
rule(/^goad (target creature (?:that|defending) player controls)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'goad', target: t } : null; });
rule(/^goad each creature (?:your opponents control|you don't control|target player controls)$/, () => ({ type: 'goad', all: true }));
rule(/^goad each creature that player controls$/, () => ({ type: 'goad', ofThat: true })); // v1.160: Komainu Battle Armor
rule(/^goad (it|that creature)$/, () => ({ type: 'goad', onPrev: true }));

// "Look at the top N cards of your library. Put one/up to N [X] of them into your hand (or onto the battlefield) and the rest …"
function parseDig(t) {
  const l = t.toLowerCase().replace(/\s+/g, ' ');
  const m = new RegExp(`^(?:look at|reveal) the top ${NUM} cards of your library\\. (.+)$`).exec(l);
  if (!m) return null;
  const rest = m[2];
  if (!/into your hand|onto the battlefield/.test(rest) || /pile|opponent|separate/.test(rest)) return null;
  const take = /put all |all [a-z ]+cards revealed/.test(rest) ? 99 : (() => { const q = new RegExp(`(?:put|reveal) (up to ${NUM}|${NUM}|any number) `).exec(rest); if (!q) return 1; return /any number/.test(q[1]) ? 99 : wordToNum(q[1].replace('up to ', '')); })();
  const fm = /(?:reveal|put) (?:up to \w+ |an? |any number of )?([a-z ,/]*?)(?:cards? )?(?:with (?:total )?mana value [^,]+ )?(?:from among them|of them)/.exec(rest);
  let filter = fm ? fm[1].replace(/^(one|two|three)\s*/, '').trim() : '';
  if (/^(of|them)$/.test(filter)) filter = '';
  { const nh = !filter && /put an? non-([a-z]+) creature card/.exec(t.toLowerCase()); if (nh) filter = `non${nh[1]} creature`; } // v1.174: Kinnan
  const am = !fm && /put all (?:the )?([a-z ,/]+?) cards? revealed this way/.exec(rest); if (am) filter = am[1].trim().replace(/ and(?:\/or)? /g, ' or '); // v1.172: "put all land cards revealed this way" took every card
  // Ao, the Dawn Sky: "…nonland permanent cards with total mana value 4 or less from among them onto the battlefield."
  const tm = /with total mana value (\d+) or less/.exec(rest);
  return { type: 'dig', n: m[1], take, filter, ...(tm ? { maxTotalMv: +tm[1] } : {}), ...(am ? { all: true } : {}), dest: /onto the battlefield/.test(rest) && !/into your hand/.test(rest) ? 'battlefield' : 'hand', rest: /into your graveyard/.test(rest.split(/\b(?:the rest|the other)\b/)[1] || '') ? 'graveyard' : 'bottom' };
}

function splitSentences(text) {
  // Split on ". " and new lines, but never inside a quoted ability ("… draw a card.").
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === '“' || ch === '”') q = !q;
    if (ch === '\n' && !q) { out.push(cur); cur = ''; continue; }
    cur += ch;
    if (!q && (ch === '.' || (ch === '"' && text[i - 1] === '.')) && /\s/.test(text[i + 1] || '')) { out.push(cur); cur = ''; }
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

// v1.114: a die result table row: "1—9 | …", "10-19 | …", "20 | …", "6+ | …".
const DIE_ROW = /^(\d+)(?:\s*[—–-]\s*(\d+)|(\+))?\s*\|\s*(.+)$/;
// The rows of a table (inline markers "⟦1-9⟧ …", see parseAbilities): each row's effects happen only when the
// result is in its range (condition 'dieRange', checked against the last roll of this ability).
function dieTable(t, depth) {
  const parts = t.split(/\s*⟦(\d+)(?:-(\d+)|(\+))?⟧\s*/);
  const head = parts[0].trim() ? parseEffectText(parts[0], depth) : { effects: [], unhandled: [] };
  const effects = [...head.effects]; const unhandled = [...head.unhandled];
  if (!effects.some((e) => e.type === 'rollDie') && !head.unhandled.length) unhandled.push('(no die roll for the table)');
  for (let i = 1; i + 3 < parts.length + 1; i += 4) {
    const min = +parts[i]; const max = parts[i + 2] ? 999 : parts[i + 1] ? +parts[i + 1] : min; const body = parts[i + 3] || '';
    const r = parseEffectText(body, depth + 1);
    const c = { k: 'dieRange', min, max };
    for (const e of r.effects) e.cond = e.cond ? { k: 'all', of: [c, e.cond] } : c;
    effects.push(...r.effects);
    unhandled.push(...r.unhandled.map((u) => `${min}${parts[i + 2] ? '+' : max !== min ? '—' + max : ''} | ${u}`));
  }
  return { effects, unhandled };
}

// v1.125: "Put target creature on top of its owner's library" (Forced Retreat, Griptide-likes), "… on the bottom …".
rule(/^put (target (?:nonland permanent|creature|artifact|enchantment|land|permanent|planeswalker|attacking creature|blocking creature|tapped creature|nonland permanent an opponent controls|creature an opponent controls|artifact or enchantment|creature or planeswalker))(?: you don't control)? on (top|the bottom) of its owner's library$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'tuck', top: m[2] === 'top', target: t } : null; });
// "Put target card from a graveyard on the bottom of its owner's library." (chosen as it resolves)
rule(/^put (?:up to (one|two|three) )?target (?:([a-z]+) )?cards? from (?:a|an opponent's) graveyard on (top|the bottom) of (?:its|their) owner's library$/, (m) => ({ type: 'gyToLibrary', n: m[1] ? wordToNum(m[1], 1) : 1, upTo: !!m[1], filter: m[2] || '', top: m[3] === 'top', opp: /opponent's/.test(m[0]) }));
// Anger of the Gods: "If a creature dealt damage this way would die this turn, exile it instead."
rule(/^if a (?:creature|permanent) dealt damage this way would die this turn, exile it instead$/, () => ({ type: 'exileDamagedThisWay' }));
// v1.125: "Untap those creatures." / "Untap them." — the creatures the sentence before affected (War Flare, Mass Mutiny, Harness by Force).
rule(/^untap (?:those creatures|them|those permanents|those lands)$/, () => ({ type: 'untap', onPrev: true }));
// v1.125: Auras and Equipment — "Exile enchanted creature." / "Destroy equipped creature." (Journey to Nowhere-style Auras' triggers, Licids)
rule(/^(destroy|exile) (enchanted|equipped) (creature|permanent|land|artifact)$/, (m) => ({ type: m[1], onAttached: true }));
rule(/^~ becomes prepared$/, () => ({ type: 'prepare' })); // v1.125
// v1.125: Empower Jace N — loyalty counters on your Jace token, creating "[-1]: Surveil 1" / "[-3]: Draw a card." first if needed.
rule(/^empower jace (\d+|x)$/, (m) => ({ type: 'empowerJace', n: m[1] === 'x' ? 'x' : +m[1] }));
// v1.125: Earthbend N (Avatar): "Target land you control becomes a 0/0 creature with haste that's still a land. Put N +1/+1
// counters on it. When it dies or is exiled, return it to the battlefield tapped."
rule(/^earthbend (\d+|x)$/, (m) => ({ type: 'earthbend', n: m[1] === 'x' ? 'x' : +m[1], target: { types: ['land'], controller: 'you', count: 1, upTo: false } }));
// v1.125: "That creature doesn't untap during its controller's untap step for as long as ~ remains tapped." (Amber Prison, Ice Floe)
// v1.144 (nightly): Dungeon Geists, Icefall Regent — "… doesn't untap during its controller's untap step for as long as you control ~."
rule(/^(it|that creature|that permanent|that land|that artifact) doesn't untap during its controller's untap step for as long as you control ~$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['nountap'], onPrev: true, whileSrc: true }));
rule(/^(it|that creature|that permanent|that land|that artifact) doesn't untap during its controller's untap step for as long as ~ remains tapped$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['nountap'], onPrev: true, whileTapped: true }));
// v1.125 (nightly): "Search target opponent's library for an artifact card and put that card onto the battlefield under your
// control" (Acquire, Bribery), "Search target player's library for up to seven cards and exile them" (Lobotomy-likes, Jester's Cap).
rule(new RegExp(`^search (target opponent|target player|that player)'s library for (up to )?${NUM} ([a-z ,]*?)cards?(?:, where x is (the number of [a-z ]+?),)? and (exile (?:it|them|that card|those cards)|put (?:it|that card) onto the battlefield under your control)$`), (m) => ({
  type: 'searchOppLib', n: m[3] === 'x' ? 'x' : wordToNum(m[3], 1), upTo: !!m[2], filter: m[4].trim().replace(/,? or /g, ' or ').replace(/, /g, ' or '), dest: /^exile/.test(m[6]) ? 'exile' : 'steal',
  ...(m[5] ? { xCount: m[5] } : {}), ...(m[1] === 'that player' ? { who: 'that' } : { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 } }) }));
// "Then that player shuffles." after a search of someone else's library (the search already shuffles; this is a reminder).
rule(/^that player shuffles(?: their library)?$/, () => ({ type: 'shuffleThat' }));
// Counterbore, Eradicate, Crumble to Dust: "Search its controller's graveyard, hand, and library for all cards with the same name as that
// spell and exile them." — the card the sentence before targeted.
rule(/^search (?:its controller's|its owner's|that player's) graveyard, hand, and library for (?:all|any number of) cards with the same name as (?:that|the chosen|the exiled) (?:spell|creature|card|land|artifact|enchantment|permanent|planeswalker) and exile them$/, () => ({ type: 'exileSameName' }));

// v1.125 (nightly): hand attack read as one instruction — "Target opponent reveals their hand. You choose a nonland card
// from it. That player discards that card." (Thoughtseize, Duress, Coercion, Castigate, Distress …); also "Look at target
// player's hand and choose a card from it" and "reveals three/X cards from their hand and you choose one of them".
// The sentences become one marker sentence "⁅handpick;who;filter;dest;may;gy;reveal⁆" that a rule turns into the effect.
const HP_WHO = '(target opponent|target player|that player|each opponent)';
const HP_FILTER = "(?:an? )?((?:[a-z]+(?:,? (?:or )?|\\s))*?)cards?(?: from (?:it|that player's hand))?(?: with mana value (\\d+) or (less|greater))?";
const HP_END = "(?: and (exile|discard) (?:that card|it)\\.?|\\.\\s+(?:that player|they) discards? (?:that card|it)\\.?|\\.\\s+(exile) (?:that card|it)\\.?)";
const HP_RES = [
  new RegExp(`${HP_WHO} reveals (?:their|his or her) hand(?: and you (may )?choose ${HP_FILTER}|\\.\\s+you (may )?choose ${HP_FILTER}(?: from (?:it|that player's hand))?( or a card from (?:their|that player's) graveyard)?)${HP_END}`, 'gi'),
  new RegExp(`look at ${HP_WHO}'s hand and (?:you )?(may )?choose ${HP_FILTER}${HP_END}`, 'gi'),
  new RegExp(`${HP_WHO} reveals (a|an|one|two|three|four|five|x) cards? from (?:their|his or her) hand(?:,? where x is (the number of [a-z ]+?))?(?: and you choose one of them|\\.\\s+you choose one of (?:them|those cards))${HP_END}`, 'gi'),
];
const hpFilter = (f, mv, dir) => [(/\bor\b/.test(f) ? f.trim().replace(/,? (?:or )?(?=[a-z])/g, (z) => (/,|or/.test(z) ? ' or ' : ' ')) : f.trim().replace(/, /g, ' ')).replace(/^(?:a|an) /, '').trim(), mv ? `${dir === 'less' ? '<=' : '>='}${mv}` : ''].join('|');
// v1.125: "Exile cards from the top of your library until you exile a nonland card. You may cast that card without paying its mana
// cost." (and "Reveal … until you reveal …", the target-opponent version, and "Then put … on the bottom … in a random order").
const XU_RES = [
  /\b(exile|reveal) cards from the top of your library until you (?:exile|reveal) an? ([a-z ,]+?) card(?: with (lesser mana value|mana value (\d+) or less))?\.\s+you may cast (?:that card|it) without paying its mana cost(\.\s+(?:then )?put all (?:cards revealed|revealed cards|exiled cards|other cards revealed) (?:this way )?(?:not cast this way |that weren't cast this way )?on the bottom of your library in a random order)?/gi,
  /\b(target opponent|that player) exiles cards from the top of their library until they exile an? ([a-z ,]+?) card\.\s+you may cast that card without paying its mana cost(\.\s+then (?:put the exiled cards that weren't cast this way on the bottom of that library|that player puts the exiled cards that weren't cast this way on the bottom of their library) in a random order)?/gi,
];
const xuFilter = (f) => (/\bor\b/.test(f) ? f.replace(/,? (?:or )?(?=[a-z])/g, (z) => (/,|or/.test(z) ? ' or ' : ' ')) : f.replace(/, /g, ' ')).trim();
function mergeExileUntil(t) {
  if (!/until (?:you|they) (?:exile|reveal)/i.test(t)) return t;
  return t.replace(XU_RES[0], (z, verb, f, lim, mv, bottom) => `⁅exileuntil;you;${xuFilter(f.toLowerCase())};${lim ? (mv || 'lesser') : ''};${verb.toLowerCase() === 'reveal' || bottom ? 1 : 0}⁆`)
    .replace(XU_RES[1], (z, who, f, bottom) => `⁅exileuntil;${who.toLowerCase() === 'that player' ? 'that' : 'target'};${xuFilter(f.toLowerCase())};;${bottom ? 1 : 0}⁆`);
}
rule(/^⁅exileuntil;(you|that|target);([^;]*);([^;]*);([01])⁆$/, (m) => ({ type: 'exileUntilCast', who: m[1], filter: m[2], ...(m[3] ? { maxMv: m[3] === 'lesser' ? '@lesser' : +m[3] } : {}), bottom: m[4] === '1',
  ...(m[1] === 'target' ? { target: { playersOnly: true, opponentOnly: true, count: 1 } } : {}) }));
function mergeHandPick(t) {
  t = mergeExileUntil(t);
  if (!/hand/i.test(t)) return t;
  let o = t;
  o = o.replace(HP_RES[0], (z, who, may1, f1, mv1, d1, may2, f2, mv2, d2, gy, dest1, dest2) => `⁅handpick;${who.toLowerCase()};${hpFilter((f1 ?? f2 ?? '').toLowerCase(), mv1 ?? mv2, d1 ?? d2)};${(dest1 || dest2 || 'discard').toLowerCase()};${may1 || may2 ? 1 : 0};${gy ? 1 : 0};⁆.`);
  o = o.replace(HP_RES[1], (z, who, may, f, mv, d, dest1, dest2) => `⁅handpick;${who.toLowerCase()};${hpFilter((f || '').toLowerCase(), mv, d)};${(dest1 || dest2 || 'discard').toLowerCase()};${may ? 1 : 0};0;⁆.`);
  o = o.replace(HP_RES[2], (z, who, n, xc, dest1, dest2) => `⁅handpick;${who.toLowerCase()};|;${(dest1 || dest2 || 'discard').toLowerCase()};0;0;${n.toLowerCase()}${xc ? '=' + xc.toLowerCase() : ''}⁆.`);
  return o.replace(/⁆\.\./g, '⁆.');
}
rule(/^⁅handpick;([a-z ]+);([^;]*);(exile|discard);([01]);([01]);([^⁆]*)⁆$/, (m) => {
  const [flt, mv] = m[2].split('|'); const who = m[1] === 'that player' ? 'that' : m[1] === 'each opponent' ? 'eachOpponent' : 'target';
  const rv = m[6] ? m[6].split('=') : null;
  return { type: 'handPick', who, filter: flt || '', ...(mv ? { mv: mv.slice(0, 2), mvN: +mv.slice(2) } : {}), dest: m[3] === 'exile' ? 'exile' : 'graveyard', may: m[4] === '1', gy: m[5] === '1',
    ...(rv ? { reveal: rv[0] === 'x' ? 'x' : wordToNum(rv[0], 1), ...(rv[1] ? { xCount: rv[1] } : {}) } : {}),
    ...(who === 'target' ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 } } : {}) };
});

// ---- v1.127 (nightly): shared wordings ----
// Forced blocks and attacks (rules 509.1c / 508.1d): "Target creature blocks ~ this turn if able" (Lurking Arynx),
// "Target creature blocks this turn if able", "Target creature attacks this turn if able" (Boiling Blood), and
// "Target creature can't block ~ this turn" (Burning-Tree Bloodscale). The keyword carries this card's id.
const FORCE_T = '(target creature|target creature an opponent controls|target creature defending player controls|up to one target creature|target creature you don\'t control)';
rule(new RegExp(`^${FORCE_T} blocks ~ this turn if able$`), (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: [], kwSrc: 'mustblock', target: parseTarget(m[1]) }));
rule(new RegExp(`^${FORCE_T} can't block ~ this turn$`), (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: [], kwSrc: 'cantblockvs', target: parseTarget(m[1]) }));
rule(new RegExp(`^${FORCE_T} blocks this turn if able$`), (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['mustblockany'], target: parseTarget(m[1]) }));
rule(new RegExp(`^${FORCE_T} attacks this turn if able$`), (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['mustattack'], target: parseTarget(m[1]) }));
// Walls: "~ can attack this turn as though it didn't have defender" (Dark Maze, Glade Watcher).
rule(/^~ can attack this turn as though it didn't have defender$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['attacksDespiteDefender'], who: 'self' }));
// "Switch target creature's power and toughness until end of turn" (Twisted Image, Inside Out) — rule 613.4d.
rule(/^switch (target creature's|~'s) power and toughness until end of turn$/, (m) => ({ type: 'switchPT', ...(m[1] === "~'s" ? { who: 'self' } : { target: parseTarget('target creature') }) }));
// "Target creature has base power and toughness 0/2 until end of turn" (Diminish, Ovinize), "~ has base power and toughness …".
rule(/^(target creature(?: you control)?|~) has base power and toughness (\d+)\/(\d+) until end of turn$/, (m) => ({ type: 'setBase', p: +m[2], t: +m[3], ...(m[1] === '~' ? { who: 'self' } : { target: parseTarget(m[1]) }) }));
// Ayli, Bushmeat Poacher: "You gain life equal to the sacrificed creature's toughness."
rule(/^you gain life equal to the sacrificed creature's toughness$/, () => ({ type: 'gainLife', n: 'x', xCount: '@sacToughness' }));
// v1.153 Serpentera: "Whenever ~ attacks, it deals 2 damage to each creature defending player controls."
rule(/^(?:~|it) deals (\d+) damage to each creature defending player controls$/, (m) => ({ type: 'damage', n: m[1], who: 'defendingCreatures' }));
// Burn Down the House: "~ deals 5 damage to each creature and each planeswalker."
rule(/^(~|it) deals (\d+|x) damage to each creature and each planeswalker$/, (m) => ({ type: 'damage', n: m[2], who: 'all', filter: { types: ['creature', 'planeswalker'] }, players: false }));
// "Tap ~." (Cement Shoes' granted trigger, Deep Spawn); "~ phases out." (Blink Dog, Crystal Golem).
rule(/^tap (?:~|this creature|this permanent)$/, () => ({ type: 'tap', onSelf: true }));
rule(/^(?:~|this creature) phases out$/, () => ({ type: 'phaseOut', onSelf: true }));
// "Prevent the next 1 damage that would be dealt to ~ this turn." (Ethereal Champion, Balduvian Hydra)
rule(/^prevent the next (\d+|x) damage that would be dealt to ~ this turn$/, (m) => ({ type: 'preventNext', n: m[1] === 'x' ? 'x' : +m[1], onSelf: true }));
// Barkform Harvester: "Put target card from your graveyard on the bottom of your library."
rule(/^put target (?:([a-z]+) )?card from your graveyard on (top|the bottom) of your library$/, (m) => ({ type: 'gyToLibrary', n: 1, upTo: false, filter: m[1] || '', top: m[2] === 'top', own: true }));
// "You and target opponent each draw two cards." (Commander William Riker)
rule(new RegExp(`^you and target (opponent|player) each draw ${NUM} cards?$`), (m) => [{ type: 'draw', n: m[2] }, { type: 'draw', n: m[2], who: 'target', target: { playersOnly: true, count: 1, ...(m[1] === 'opponent' ? { opponentOnly: true } : {}) } }]);
// Inner Struggle: "Target creature deals damage to itself equal to its power."
rule(/^(target creature|target creature an opponent controls) deals damage to itself equal to its power$/, (m) => ({ type: 'selfHarm', target: parseTarget(m[1]) }));
// Arms of Hadar: "Creatures target player controls get -2/-2 until end of turn."
rule(/^creatures target (player|opponent) controls get ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpTargetPlayer', p: +m[2], t: +m[3], target: { playersOnly: true, count: 1, ...(m[1] === 'opponent' ? { opponentOnly: true } : {}) } }));
// Homesickness, Donatello: "Tap up to two target creatures. Put a stun counter on each of them."
rule(/^put (?:a|one) stun counter on each of them$/, () => ({ type: 'addCounter', kind: 'stun', n: 1, onPrev: true }));
// Belligerent Hatchling, Ebon Praetor: "Remove a -1/-1 counter from ~."
const CTR_KIND = { '+1/+1': 'p1p1', '-1/-1': 'm1m1', '+1/+0': 'p1p0', '+0/+1': 'p0p1', '+2/+2': 'p2p2' };
// v1.135: Ammit Eternal, Hapatra's Mark: "Remove all -1/-1 counters from it / ~ / target creature."
rule(/^remove all ([+-]\d+\/[+-]\d+|[a-z]+) counters from (~|it|that creature|target creature(?: you control)?)$/, (m) => { const kind = CTR_KIND[m[1]] || (/\//.test(m[1]) ? null : m[1]); if (!kind) return null; return { type: 'removeAllCountersOf', kind, ...(/^target/.test(m[2]) ? { target: parseTarget(m[2]) } : m[2] === '~' ? { onSelf: true } : { onPrev: true }) }; });
rule(new RegExp(`^remove ${NUM} ([+-]\\d+\\/[+-]\\d+) counters? from ~$`), (m) => (CTR_KIND[m[2]] ? { type: 'removeSelfCounter', n: m[1], kind: CTR_KIND[m[2]] } : null));
// Avarax, Daru Cavalier: "You may search your library for a card named ~, reveal it, put it into your hand, then shuffle."
rule(/^(?:you may )?search your library for (?:a|up to \w+) cards? named ~, reveal (?:it|them), put (?:it|them) into your hand, then shuffle$/, () => ({ type: 'tutor', filter: '', dest: 'hand', named: true }));
// Ingest (and Ulamog's Crusher-likes): "Exile the top card of that player's library" / "That player exiles the top card …".
rule(new RegExp(`^exile the top (?:${NUM} )?cards? of (that player's|target player's|target opponent's|each opponent's|defending player's) library$`), (m) => { const w = m[2].replace(/'s$/, ''); const e = { type: 'exileTopOf', n: m[1] || 1, who: EXILE_TOP_WHO[w] }; if (e.who === 'target') e.target = { playersOnly: true, count: 1, ...(w === 'target opponent' ? { opponentOnly: true } : {}) }; return e; });

const WHOLE = [
  // v1.167: the newest precons (Avengers Assemble, Witherbloom Pestilence, Dance of the Elements, Hatsune Miku)
  [/^(create a token that's a copy of it\. the token gains haste until end of turn\.) at the beginning of your next end step, sacrifice it unless you pay ((?:\{[^}]+\})+)\.?$/i, (m) => { const r = parseEffectText(m[1]); return r.effects.length && !r.unhandled.length ? [...r.effects, { type: 'atEnd', act: 'sacrifice', yours: true, onCreated: true, unlessPay: m[2] }] : null; }], // Ashling
  [/^(?:you may )?exile it\. if you do, put another target card from your graveyard on top of your library\.?$/i, () => [{ type: 'exileSubjectGy' }, { type: 'gyToLibrary', n: 1, upTo: false, filter: '', top: true, own: true }]], // Cavalier of Thorns
  [/^choose a creature type\. reveal cards from the top of your library until you reveal x creature cards of the chosen type, where x is the number of creatures you control of that type\. put those cards onto the battlefield, then shuffle the rest of the revealed cards into your library\.?$/i, () => [{ type: 'chooseType' }, { type: 'kindredSummons' }]],
  [/^choose a creature type\. return up to two creature cards of that type from your graveyard to the battlefield\. if ~ was foretold, return all creature cards of that type from your graveyard to the battlefield instead\.?$/i, () => [{ type: 'chooseType' }, { type: 'returnOfType', n: 2, allIf: { k: 'altPaid', mode: 'foretell' } }]], // Haunting Voyage
  [/^(?:you may )?look at the top x cards of your library, where x is that creature's power\. if you do, put one of those cards on top of your library and the rest on the bottom of your library in any order\.?$/i, () => [{ type: 'keepOneOnTop', n: 'x', xCount: '@subjectPower' }]], // Cream of the Crop
  [/^any number of target players each lose (\w+) life and sacrifice a creature\.? ?(?:you )?(add (?:\{[wubrgc]\})+) and draw a card\.?$/i, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1) + '.'); return r.unhandled.length ? null : [{ type: 'loseLife', n: m[1], who: 'target', thenSac: true, target: { playersOnly: true, count: 9, upTo: true } }, ...r.effects, { type: 'draw', n: 'a', who: 'you' }]; }], // Priest of Forgotten Gods
  [/^exile target creature card with mana value x from your graveyard\. create a token that's a copy of it, except it's an? (\d+)\/(\d+) (white|blue|black|red|green) ([a-z]+)\.?$/i, (m) => (isSubtype(m[4].toLowerCase()) ? [{ type: 'exileGyCopy', filter: 'creature', only: { pt: [m[1], m[2]], color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[3].toLowerCase()], sub: m[4][0].toUpperCase() + m[4].slice(1).toLowerCase() } }] : null)], // Lazotep Quarry
  [/^you and defending player each discard a card or sacrifice a permanent\. you draw a card for each land card put into a graveyard this way\.?$/i, () => [{ type: 'wastewake' }]], // Eumidian Wastewaker
  [/^(?:you may )?discard one or more land cards\. when you do, return up to that many target nonland permanent cards from your graveyard to your hand\.?$/i, () => [{ type: 'loamcraft' }]], // Loamcrafter Faun
  [/^if it's your main phase, there's an additional combat phase after this phase\. at the beginning of that combat, untap all creatures you control\.?$/i, () => [{ type: 'extraCombat', untapAll: true, cond: { k: 'myMain' } }]], // Moraug
  [/^choose target artifact card in your graveyard\. (?:you may )?cast that card this turn\.?$/i, () => [{ type: 'castFromGyThisTurn', filter: 'artifact' }]], // Emry
  [/^proliferate, then choose any number of permanents you control that had a counter put on them this way\. those permanents phase out\.?$/i, () => [{ type: 'proliferate' }, { type: 'phaseProliferated' }]], // Ripples of Potential
  [/^any number of target noncreature artifacts you control become (\d+)\/(\d+) artifact creatures\. sacrifice them at the beginning of the next end step\.?$/i, (m) => [{ type: 'animateTarget', p: +m[1], t: +m[2], keywords: [], thenSac: true, target: { types: ['artifact'], controller: 'you', count: 99, upTo: true, noncreature: true } }]], // Depthshaker Titan
  // v1.168: Goblin Storm and Federation Fleet
  [/^exile the top three cards of your library\. you may play those cards this turn\.\s+at the beginning of the next end step, if any of those cards remain exiled, put them into your graveyard, then create a 0\/1 colorless eldrazi spawn creature token for each card put into your graveyard this way\. (?:those tokens|they) have "sacrifice (?:this creature|this token|~): add \{c\}\.?"\.?$/i, () => { const r = parseEffectText('Create a 0/1 colorless Eldrazi Spawn creature token with "Sacrifice this creature: Add {C}."'); return r.unhandled.length ? null : [{ type: 'impulse', n: 'three', eot: true }, { type: 'glimpse', token: r.effects[0] }]; }], // Glimpse the Impossible
  [/^each instant and sorcery card in your graveyard gains flashback until end of turn\. the flashback cost is equal to its mana cost\.?$/i, () => [{ type: 'flashbackAll' }]], // Past in Flames
  [/^exile the top card of your library\. if it's an? ([a-z]+) creature card, you may cast that card until the end of your next turn\.?$/i, (m) => (isSubtype(m[1].toLowerCase()) ? [{ type: 'impulse', n: 1, castOnly: true, onlyIf: m[1].toLowerCase() + ' creature' }] : null)], // Rundvelt Hordemaster
  [/^put a \+1\/\+1 counter on each creature you control that entered this turn\. if you put two or more \+1\/\+1 counters on creatures this way, draw a card\.?$/i, () => [{ type: 'counterEntered' }]], // Guinan
  [/^put a time counter on ~, then draw x cards, where x is the number of time counters on (?:her|him|it|~)\. then if (?:she|he|it|~) has nine or more time counters on (?:her|him|it), sacrifice (?:her|him|it)\.?$/i, () => [{ type: 'timeDraw', max: 9 }]], // Kes
  [/^draw a card, then discard a card\. when you discard a nonland card this way, (put two charge counters on up to one target artifact)\.?$/i, (m) => { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1) + '.'); return r.unhandled.length ? null : [{ type: 'loot', draw: 'a', discard: 'a' }, ...r.effects.map((e) => ({ ...e, cond: { k: 'discardedNonland' } }))]; }], // Seven of Nine
  [/^choose up to two target attacking creatures\. for each of them, you may reselect which player or permanent that creature is attacking\.?$/i, () => [{ type: 'reselectAttack', n: 2 }]], // Tuvok
  [/^surveil 2, then you may reveal the top card of your library\. draw a card if it's an artifact card\. if you don't draw a card this way, put two \+1\/\+1 counters on ~\.?$/i, () => [{ type: 'scry', n: '2', surveil: true }, { type: 'revealDrawOr', what: 'artifact', n: 2 }]], // B'Elanna Torres
  [/^target opponent whose turn it is may cast a spell from their hand without paying its mana cost\. if they do, you copy that spell\. you may choose new targets for the copy\. if they don't, you draw a card\.?$/i, () => [{ type: 'letThemCast' }]], // Cmdr. Troi
  [/^the owner of up to one target creature draws two cards, then shuffles that creature into their library\.?$/i, () => [{ type: 'tuck', shuffle: true, ownerDraws: 2, target: { types: ['creature'], controller: null, count: 1, upTo: true } }]], // Unification I
  [/^choose target opponent\. whenever a creature you control deals combat damage to that player this turn, (create a tapped treasure token)\.?$/i, (m) => [{ type: 'turnTrig', text: `Whenever a creature you control deals combat damage to a player, ${m[1].toLowerCase()}.`, target: { playersOnly: true, opponentOnly: true, count: 1 } }]], // Great Train Heist
  [/^choose a player with the most life or tied for most life\. target creature can't be blocked by creatures that player controls this turn\.?$/i, () => [{ type: 'noBlockFrom', target: parseTarget('target creature') }]], // The Black Gate
  [/^each opponent draws a card\. you draw a card for each card drawn this way\.?$/i, () => [{ type: 'oppsDrawYou' }]], // Struggle for Project Purity
  [/^(?:you may )?return a nonland permanent you own to your hand\. if you do, draw a card\.?$/i, () => [{ type: 'returnOwnDraw' }]], // Phenomenon Investigators
  // ---- v1.175 (fixer B, batch 2) ----
  [/^~ deals x damage to target creature\.\s*(?:spell mastery — )?if there are two or more instant and\/or sorcery cards in your graveyard, ~ also deals x damage to that creature's controller\.?$/i, () => [parseOne('~ deals x damage to target creature'), { type: 'damage', n: 'x', who: 'prevController', cond: parseCond('there are two or more instant and/or sorcery cards in your graveyard') }].flat()], // Ravaging Blaze
  [/^~ deals (\d+) damage to target creature or planeswalker\. if that permanent is (white|blue|black|red|green), ~ deals (\d+) damage instead\.?$/i, (m) => [{ type: 'colorBurn', n: +m[1], color: COLOR_WORDS[m[2].toLowerCase()], more: +m[3], target: { types: ['creature', 'planeswalker'], count: 1 } }]], // Burning Hands
  [/^(~ deals \d+ damage to any target)\. if a player is dealt damage this way, scry (\d+)\.?$/i, (m) => [parseOne(m[1].toLowerCase()), { type: 'scry', n: m[2], cond: { k: 'aimedPlayer' } }].flat()], // Play with Fire
  [/^prevent all combat damage that would be dealt this turn\.\s+each attacking creature doesn't untap during its controller's next untap step\.?$/i, () => [{ type: 'fog' }, { type: 'tangle' }]], // Tangle
  [/^until your next turn, target creature an opponent controls can't be blocked\. goad that creature\.?$/i, () => [{ type: 'pump', p: '+0', t: '+0', keywords: ['unblockable'], dur: 'next', target: { types: ['creature'], controller: 'opponent', count: 1, upTo: false } }, { type: 'goad', onPrev: true }]], // Sly Instigator
  [/^goad all creatures your opponents control\. until your next turn, those creatures can't block\.?$/i, () => [{ type: 'goad', all: true }, { type: 'pump', p: '+0', t: '+0', keywords: ["cantblock"], dur: 'next', who: 'group', filter: { types: ['creature'], controller: 'opponent' } }]], // Taunt from the Rampart
  [/^look at target opponent's hand\. you may exile a nonland card from it until ~ leaves the battlefield\.?$/i, () => [{ type: 'batPeek', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]], // Deep-Cavern Bat
  [/^each player chooses any number of creatures they control with total power (\d+) or less, then sacrifices all other creatures they control\.?$/i, (m) => [{ type: 'slaughterStrong', max: +m[1] }]], // Slaughter the Strong
  [/^take an extra turn after this one\. skip the untap step of that turn\.?$/i, () => [{ type: 'extraTurn', noUntap: true }]], // Savor the Moment
  // ---- v1.175 (fixer B, batch 1) ----
  [/^(search your library for up to )two( basic [a-z]+ cards, reveal those cards, and put one onto the battlefield tapped and the rest into your hand)\. then shuffle\.\s*(?:spell mastery — )?if there are two or more instant and\/or sorcery cards in your graveyard, search your library for up to three basic [a-z]+ cards instead of two\.?$/i, (m) => { const c = parseCond('there are two or more instant and/or sorcery cards in your graveyard'); const f = (n) => parseEffectText(`${m[1]}${n}${m[2]}. Then shuffle.`).effects.find((e) => e.type === 'ramp'); const a = f('three'); const b = f('two'); return c && a && b ? [{ ...a, cond: c }, { ...b, cond: { k: 'not', c } }] : null; }], // Nissa's Pilgrimage
  [/^(~ deals \d+ damage to [^.]+)\.\s*(?:spell mastery — )?if there are two or more instant and\/or sorcery cards in your graveyard, (?:~|this spell) can't be countered\.?$/i, (m) => { const f = [parseOne(m[1].toLowerCase())].flat(); return f[0]?.type === 'damage' ? [...f, { type: 'noStop', noCounterIf: parseCond('there are two or more instant and/or sorcery cards in your graveyard') }] : null; }], // Exquisite Firecraft
  [/^(~ deals \d+ damage to [^.]+)\.\s*the damage can't be prevented\.?$/i, (m) => { const f = [parseOne(m[1].toLowerCase())].flat(); return f[0]?.type === 'damage' ? [...f, { type: 'noStop', dmgOnly: true }] : null; }], // Combust
  [/^exile the top card of your library\. you may cast that card\. if you don't, ~ deals (\d+) damage to each opponent\.?$/i, (m) => [{ type: 'torchTop', n: +m[1] }]], // Chandra, Torch of Defiance
  // ---- v1.175 (fixer B, part 1: speed) ----
  [/^search your library for up to x basic land cards, where x is your speed\. put those cards onto the battlefield tapped, then shuffle\.?$/i, () => { const f = [parseOne('search your library for up to x basic land cards, put them onto the battlefield tapped, then shuffle')].flat(); return f.length === 1 && f[0]?.type === 'ramp' ? [{ ...f[0], n: 'x', xCount: '@speed' }] : null; }], // Point the Way
  [/^([^.]+?), where x is your speed\.?$/i, (m) => { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1) + '.'); return r.effects.length && !r.unhandled.length && r.effects.every((e) => /x/i.test(String(e.n ?? '') + String(e.p ?? '') + String(e.t ?? ''))) ? r.effects.map((e) => ({ ...e, xCount: '@speed' })) : null; }], // The Speed Demon
  [/^you gain life equal to your speed\.?$/i, () => [{ type: 'gainLife', n: 'x', xCount: '@speed' }]],
  [/^(?:it|~) deals (\d+) damage to each player who doesn't have max speed\.?$/i, (m) => [{ type: 'slowDamage', n: +m[1] }]], // Outpace Oblivion
  [/^creatures and vehicles you control gain ([a-z ]+) until end of turn\.?$/i, (m) => (KEYWORDS.includes(m[1].toLowerCase()) ? [{ types: ['creature'], controller: 'you' }, { types: ['permanent'], subtype: "vehicle", controller: 'you' }].map((filter) => ({ type: 'pump', p: '+0', t: '+0', keywords: [m[1].toLowerCase()], who: 'group', filter })) : null)], // Kickoff Celebrations
  // ---- v1.174 (fixer A, part 2) ----
  [/^target creature gets ([+-]\d+)\/([+-]\d+) until end of turn\.\s*(?:landfall — )?if you had a land enter the battlefield under your control this turn, that creature gets ([+-]\d+)\/([+-]\d+) until end of turn instead\.?$/i, (m) => { const c = parseCond('a land entered the battlefield under your control this turn') || { k: 'landTurn' }; const f = (p, t, cond) => ({ type: 'pump', p, t, keywords: [], target: parseTarget('target creature'), cond }); return c ? [{ ...f(m[1], m[2]), better: { cond: c, p: m[3], t: m[4] } }] : null; }], // Groundswell
  // ---- v1.174 (fixer A, part 1) ----
  // "Create two … tokens. If …, create five of those tokens instead." (either condition reader; never both)
  [/^(create (?:\w+) .+? tokens?(?: with [a-z ,]+)?|draw (?:a|\w+) cards?)\.\s*(?:fateful hour — )?if (.+?), (create|draw) (\w+) (?:of those tokens|[a-z]+ tokens|cards) instead\.?$/i, (m) => { const a = [parseOne(m[1].toLowerCase())].flat(); const c = m[2].toLowerCase(); const cond = c === "the sacrificed creature's toughness was 4 or greater" ? { k: 'sacTough', n: 4 } : c === 'a graveyard has twenty or more cards in it' ? { k: 'anyGyN', n: 20 } : parseCond(c); const n = wordToNum(m[4].toLowerCase(), 0); if (a.length !== 1 || !a[0] || a[0].cond || !['token', 'draw'].includes(a[0].type) || !cond || !n || (a[0].type === 'token') !== /^create/i.test(m[3])) return null; return [{ ...a[0], cond: { k: 'not', c: cond } }, { ...a[0], n, cond, insteadOfPrev: true }]; }],
  [/^~ gains ([a-z ]+) until end of turn\. tap it\.?$/i, (m) => (KEYWORDS.includes(m[1].toLowerCase()) ? [{ type: 'pump', p: '+0', t: '+0', keywords: [m[1].toLowerCase()], who: 'self' }, { type: 'tap', who: 'self' }] : null)], // v1.174: Underrealm Lich, Witch-king of Angmar
  // ---- v1.174 (fixer B, part 2) ----
  [/^you gain (\w+) life and you may (return up to one target .+)$/i, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1)); return r.effects.length && !r.unhandled.length ? [{ type: 'gainLife', n: m[1].toLowerCase() }, ...r.effects] : null; }], // Sword of Light and Shadow
  [/^each player loses (\w+) life, discards (\w+) cards?, sacrifices (\w+) creatures?, then sacrifices (\w+) lands?\.?$/i, (m) => { const n = m.slice(1).map((z) => z.toLowerCase()); return [{ type: 'loseLife', n: n[0], who: 'each' }, { type: 'discard', n: n[1], who: 'each' }, { type: 'edict', who: 'player', n: n[2], filter: { types: ['creature'] } }, { type: 'edict', who: 'player', n: n[3], filter: { types: ['land'] } }]; }], // Smallpox, Death Cloud
  [/^you may put a creature card with mana value (\d+) or less from your hand or graveyard onto the battlefield\. that creature gains haste\. return it to your hand at the beginning of the next end step\.?$/i, (m) => [{ type: 'warkite', mv: +m[1] }]], // Swift Warkite
  [/^exile the top (\w+) cards of your library\. you may put any number of creature and\/or land cards from among them onto the battlefield\.?$/i, (m) => [{ type: 'exileTopPut', n: m[1].toLowerCase() }]], // Xenagos, the Reveler
  [/^((?:.+\.\s+)?)at the beginning of your next upkeep, pay ((?:\{[^}]+\})+)\. if you don't, you lose the game\.?$/is, (m) => { if (!m[1].trim()) return [{ type: 'pact', cost: m[2] }]; const r = parseEffectText(m[1].trim()); return r.effects.length && !r.unhandled.length ? [...r.effects, { type: 'pact', cost: m[2] }] : null; }], // Pact of Negation, Slaughter Pact, Summoner's Pact
  [/^counter target spell\. at the beginning of your next (?:first )?main phase, add (?:an amount of \{c\} equal to that spell's mana value|x mana in any combination of colou?rs, where x is that spell's mana value)\.?$/i, (m) => [{ type: 'counter', filter: '' }, { type: 'drainMana', any: /combination/i.test(m[0]), first: /next first/i.test(m[0]) }]], // Mana Drain, Plasm Capture
  [/^draw a card\. each player may put a land card from their hand onto the battlefield, then each opponent who didn't draws a card\.?$/i, () => [{ type: 'draw', n: '1', who: 'you' }, { type: 'eachPut', what: ['land'], who: 'each', orDraw: true }]], // Kynaios and Tiro
  // ---- v1.174 (fixer C, part 1) ----
  [/^counter target spell with mana value x or less, where x is the number of ([a-z]+) you control\.?$/i, (m) => { const s = m[1].toLowerCase() === 'faeries' ? 'faerie' : singularSub(m[1].toLowerCase()); return s && isSubtype(s) ? [{ type: 'counter', filter: '', capText: `${s} you control` }] : null; }], // Spellstutter Sprite
  [/^exile all attacking creatures target player controls\. that player may search their library for that many basic land cards, put those cards onto the battlefield tapped, then shuffle\.?$/i, () => [{ type: 'settle', target: { playersOnly: true, count: 1 } }]], // Settle the Wreckage
  [/^the next time a source of your choice would deal damage to you this turn, prevent that damage\. if damage is prevented this way, ~ deals that much damage to that source's controller\.?$/i, () => [{ type: 'palm' }]], // Deflecting Palm
  // ---- v1.174 (fixer C, part 3) ----
  [/^scry (\d+), then you may reveal the top card of your library\. if it's a creature card, draw a card\.?$/i, (m) => [{ type: 'scry', n: m[1] }, { type: 'farsight' }]], // Elven Farsight
  [/^put a \+1\/\+1 counter on ~\. then if that creature's power is greater than ~'s power, put another \+1\/\+1 counter on ~\.?$/i, () => [{ type: 'counters', n: 'a', who: 'self' }, { type: 'counters', n: 'a', who: 'self', cond: { k: 'subjStronger' } }]], // Yorvo
  [/^put a \+1\/\+1 counter on ~\. if that land is an? ([a-z]+), put two \+1\/\+1 counters on ~ instead\.?$/i, (m) => (isSubtype(m[1].toLowerCase()) ? [{ type: 'counters', n: 'x', xCount: `@landHit:${m[1].toLowerCase()}`, who: 'self' }] : null)], // Oran-Rief Hydra
  [/^target (player|opponent) mills two cards\. if two (nonland )?cards that share a color were milled this way, repeat this process\.?$/i, (m) => [{ type: 'grind', nonland: !!m[2], target: { playersOnly: true, ...(m[1].toLowerCase() === 'opponent' ? { opponentOnly: true } : {}), count: 1 } }]], // Grindstone, Sphinx's Tutelage
  [/^reveal the top card of your library\. if it's a creature card, put it onto the battlefield\. otherwise, you may put that card on the bottom of your library\.?$/i, () => [{ type: 'topOrDraw', filter: 'creature', elseBottom: true }]], // Lurking Predators
  // ---- v1.174 (fixer C, part 2) ----
  [/^(?:you may )?put a creature card from your hand onto the battlefield\. (?:that creature|it) gains haste\. sacrifice (?:the|that) creature at the beginning of the next end step\.?$/i, () => [{ type: 'putFromHand', filter: 'creature' }, { type: 'pump', p: '+0', t: '+0', keywords: ['haste'], onCreated: true }, { type: 'atEnd', act: 'sacrifice', onCreated: true }]], // Sneak Attack, Through the Breach
  [/^pay ((?:\{e\})+)\. if you can't, return ~ to its owner's hand and you get ((?:\{e\})+)\.?$/i, (m) => [{ type: 'rampager', n: m[1].length / 3, get: m[2].length / 3 }]], // Greenbelt Rampager
  [/^choose ((?:[a-z ]+, )+(?:or )?[a-z ]+)\. creatures you control gain that ability until end of turn\.?$/i, (m) => { const k = kwList(m[1].toLowerCase().replace(/,? or /, ', ')); return k.length === m[1].split(/, (?:or )?/).length ? [{ type: 'giveOne', kws: k }] : null; }], // Angelic Skirmisher
  [/^counter target (noncreature )?spell unless its controller pays \{(\d+)\}\.\s+(?:[a-z]+ — )?if (.+?), counter that spell instead\.?$/i, (m) => { const c = parseCond(m[3].toLowerCase()); return c ? [{ type: 'counter', filter: m[1] ? 'noncreature' : '', unlessPay: +m[2], hardIf: c }] : null; }], // Stubborn Denial
  [/^~ deals (\d+) damage to (any target|target [a-z ,]+?)\.\s+(?:(?:[a-z]+ — )?(?:~|it) deals (\d+) damage instead if (.+?)|(?:[a-z]+ — )?if (.+?), (?:instead )?(?:~|it) deals (\d+) damage(?: to that (?:creature|permanent or player|permanent|player|creature or planeswalker))?(?: instead)?( and the damage can't be prevented)?)\.?$/i, (m) => { if (!/\binstead\b/i.test(m[0])) return null; const c = parseCond((m[4] || m[5]).toLowerCase()); const t = parseTarget(m[2]); if (!c || !t || (m[7] && c.k !== 'kicked')) return null; return [{ type: 'damage', n: m[1], target: t, nIf: { cond: c, n: m[3] || m[6] } }, ...(m[7] ? [{ type: 'noStop', kicked: true }] : [])]; }], // Galvanic Blast, Brimstone Volley, Firebending Lesson, Urza's Rage
  [/^~ deals (\d+) damage to target player or planeswalker and \1 damage to target creature that player or that planeswalker's controller controls\.\s+landfall — if you had a land enter the battlefield under your control this turn, ~ deals (\d+) damage to that player or planeswalker and \2 damage to that creature instead\.?$/i, (m) => { const c = parseCond('you had a land enter the battlefield under your control this turn'); return c ? [{ type: 'damage', n: m[1], target: parseTarget('target player or planeswalker'), nIf: { cond: c, n: m[2] } }, { type: 'damage', n: m[1], target: { types: ['creature'], controller: 'that', count: 1 }, nIf: { cond: c, n: m[2] } }] : null; }], // Searing Blaze
  [/^target player sacrifices a creature or planeswalker(?: of their choice)?\.\s+delirium — if there are four or more card types among cards in your graveyard, instead that player sacrifices a creature and a planeswalker(?: of their choice)?\.?$/i, () => [{ type: 'slaughter', target: { playersOnly: true, count: 1 } }]], // To the Slaughter
  [/^shuffle all cards from your graveyard into your library\. target player mills that many cards\.?$/i, () => [{ type: 'spiral', target: { playersOnly: true, count: 1 } }]], // Psychic Spiral
  [/^(scry \d+, then )?reveal the top card of your library\. if it's an? (land|creature) card, put it (onto the battlefield( tapped)?|into your hand)\. otherwise, draw a card\.?$/i, (m) => [...(m[1] ? [{ type: 'scry', n: /\d+/.exec(m[1])[0] }] : []), { type: 'topOrDraw', filter: m[2].toLowerCase(), hand: /hand/i.test(m[3]) || undefined, tapped: !!m[4] }]], // Thrasios
  [/^put a \+1\/\+1 counter on target creature, then double the number of \+1\/\+1 counters on that creature\.?$/i, () => [{ type: 'counters', n: 'a', target: parseTarget('target creature') }, { type: 'doubleCounters', fromPrev: true }]], // Sazh Katzroy
  [/^distribute three \+1\/\+1 counters among one, two, or three target creatures, then double the number of \+1\/\+1 counters on each of those creatures\.?$/i, () => [{ type: 'distribute', n: 3, target: { types: ['creature'], controller: null, count: 3, upTo: true, min: 1 } }, { type: 'doubleCounters', fromPrev: true }]], // Biogenic Upgrade
  [/^reveal cards from the top of your library until you reveal a nonland card, then put all cards revealed this way into your hand\.?$/i, () => [{ type: 'treasureHunt' }]], // Treasure Hunt
  [/^put any number of cards from your hand on the bottom of your library, then draw that many cards plus one\.?$/i, () => [{ type: 'awakening' }]], // Valakut Awakening
  [/^draw three cards, then put two cards from your hand both on top of your library or both on the bottom of your library\.?$/i, () => [{ type: 'draw', n: 'three', who: 'you' }, { type: 'dreamCache' }]], // Dream Cache
  [/^for each attacking creature, its owner puts it on the top or bottom of their library\.?$/i, () => [{ type: 'aetherspouts' }]], // Aetherspouts
  [/^exile target creature card from a graveyard\. put x \+1\/\+1 counters on target creature, where x is the power of the card you exiled\.?$/i, () => [{ type: 'flesh', target: parseTarget('target creature') }]], // Flesh // Blood
  // ---- v1.173 (fixer A, part 1: Adventures) ----
  // "Mill four cards, then put up to two land cards from among them into your hand." — any number, any kinds, hand or battlefield
  [/^mill (?:the top )?(\w+) cards?(?: of your library)?(?:, then|\. then|\.) (?:put|return) (all|an?|up to \w+) ([a-z, \/]*?)\s*cards?( that have an adventure)? (?:(?:from among (?:them|(?:the )?milled cards|(?:the )?cards milled this way)|milled this way) (into your hand|onto the battlefield)|milled this way (to your hand))\.?$/i, (m) => {
    const parts = m[3].toLowerCase().split(/,? (?:and|or) |, |\//).map((z) => z.trim()).filter(Boolean);
    if (parts.some((z) => !['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'instant', 'sorcery', 'permanent', 'nonland'].includes(z) && !isSubtype(z))) return null;
    const to = /battlefield/i.test(m[5] || '') ? 'battlefield' : 'hand'; const all = /^all$/i.test(m[2]); const up = /^up to (\w+)$/i.exec(m[2]); const n = all ? 99 : up ? wordToNum(up[1], 0) : 1; if (!n) return null;
    return [{ type: 'mill', n: m[1].toLowerCase(), who: 'you' }, { type: 'milledPick', n, all: all || undefined, upTo: !!up || undefined, filter: parts, adventure: !!m[4] || undefined, to }]; }],
  [/^choose target creature\. mill (\w+) cards, then put a \+1\/\+1 counter on that creature for each creature card milled this way\.?$/i, (m) => [{ type: 'mill', n: m[1].toLowerCase(), who: 'you' }, { type: 'counters', n: 'x', xCount: '@milledCreatures', target: parseTarget('target creature') }]], // Dig Deep
  [/^target noncreature artifact you control becomes a 0\/0 artifact creature\. put four \+1\/\+1 counters on it\.?$/i, () => [{ type: 'riseShine', target: { types: ['artifact'], controller: 'you', count: 1, noncreature: true } }]], // Bring to Life
  [/^exile the top (two|three|four|five) cards of your library\. until your next end step, you may play those cards\.?$/i, (m) => [{ type: 'impulse', n: wordToNum(m[1], 2), nextEnd: true }]], // Seek the Beast, Riveteers Charm
  [/^look at the top two cards of your library and exile them face down\. for as long as they remain exiled, you may play them if you control a wizard\.?$/i, () => [{ type: 'impulse', n: 2, whileSub: "wizard" }]], // Flameshape
  [/^exile the top two cards of target opponent's library face down\. you may look at and play those cards for as long as they remain exiled\.?$/i, () => [{ type: 'exileTopEachPlay', n: 2, target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]], // Expensive Taste
  // ---- v1.173 (fixer A, part 2: Graveyard Overdrive) ----
  [/^target opponent sacrifices a creature or planeswalker, discards a card, and loses 3 life\. you draw a card and gain 3 life\.?$/i, () => [{ type: 'edict', who: 'target', filter: { types: ['creature', 'planeswalker'] }, target: { playersOnly: true, opponentOnly: true, count: 1 } }, { type: 'discard', n: 1, who: 'prevPlayer' }, { type: 'loseLife', n: 3, who: 'prevPlayer' }, { type: 'draw', n: 1, who: 'you' }, { type: 'gainLife', n: 3 }]], // Archon of Cruelty
  [/^you may mill that many cards\. if you do, you may put a creature card from among them into your hand\.?$/i, () => [{ type: 'mayMillPick', filter: ['creature'] }]], // Barrowgoyf
  [/^each player sacrifices x creatures\. ~ enters with two \+1\/\+1 counters on it for each creature sacrificed this way\.?$/i, () => [{ type: 'edict', who: 'player', n: 'x', filter: { types: ['creature'] } }, { type: 'sacToEnter', per: 2 }]], // Gluttonous Hellkite
  [/^tempting offer — choose target instant or sorcery spell\. each opponent may copy that spell and may choose new targets for the copy they control\. you copy that spell once plus an additional time for each opponent who copied the spell this way\. you may choose new targets for the copies you control\.?$/i, () => [{ type: 'copySpell', filter: 'instant or sorcery', mine: false, tempt: true }]], // Tempt with Mayhem
  // ---- v1.173 (fixer B, part 3: Food and Fellowship) ----
  [/^(put that many ([a-z]+) counters on ~)\. then if there are (\w+) or more \2 counters on ~, remove those counters and untap it\.?$/i, (m) => { const a = parseEffectText(`${m[1]}.`); return a.effects.length && !a.unhandled.length ? [...a.effects, { type: 'countersUntap', n: wordToNum(m[3].toLowerCase(), 3), kind: m[2].toLowerCase() }] : null; }], // Prize Pig
  [/^(create [^.]+? tokens?(?:, where x is [^.]+)?)\. put an? ([a-z ]+) counter on each of them\.?$/i, (m) => { if (!KEYWORDS.includes(m[2].toLowerCase())) return null; const r = parseEffectText(`${m[1]}.`); return r.effects.length === 1 && r.effects[0].type === 'token' && !r.unhandled.length ? [r.effects[0], { type: 'newCounters', kw: m[2].toLowerCase() }] : null; }], // Assemble the Entmoot
  [/^~ gets \+x\/\+x until end of turn, where x is the amount of life you gained\.?$/i, () => [{ type: 'pump', p: '+x', t: '+x', keywords: [], who: 'self', n: 'x', xCount: '@amount' }]], // Field-Tested Frying Pan
  [/^attacking creatures get \+(\d+)\/\+(\d+) until end of turn\. if an? ([a-z]+) entered under your control this turn, untap those creatures and they get an additional \+(\d+)\/\+(\d+) until end of turn\.?$/i, (m) => { const a = parseEffectText(`Attacking creatures get +${m[1]}/+${m[2]} until end of turn.`); const c = parseCond(`a ${m[3].toLowerCase()} entered under your control this turn`); return a.effects.length === 1 && !a.unhandled.length && c ? [...a.effects, { type: 'attackersMore', p: +m[4], t: +m[5], cond: c }] : null; }], // Motivated Pony
  // ---- v1.173 (fixer B, part 2: Peace Offering) ----
  [/^that creature enters with x additional \+1\/\+1 counters on it, where x is the number of ([a-z]+) counters on ~\.?$/i, (m) => [{ type: 'enterMore', per: m[1].toLowerCase() }]], // Communal Brewing
  [/^each player may draw a card, then each player who drew a card this way gains (\d+) life\.?$/i, (m) => [{ type: 'kwain', life: +m[1] }]], // Kwain, Itinerant Meddler
  [/^draw cards equal to the number of cards in defending player's hand minus the number of cards in your hand\. if you didn't draw cards this way, you may put a creature card from your hand onto the battlefield\.?$/i, () => [{ type: 'foxglove' }]], // Mr. Foxglove
  [/^choose up to (\w+) target creatures\. until your next turn, whenever either of those creatures deals combat damage, you draw a card\.?$/i, (m) => [{ type: 'watchHits', target: { types: ['creature'], controller: null, count: wordToNum(m[1].toLowerCase(), 2), upTo: true } }]], // Tamiyo, Field Researcher
  [/^remove all attacking creatures from combat and untap them\. after this phase, there is an additional combat phase\. each of those creatures attacks that combat if able\. they can't attack you or planeswalkers you control that combat\.?$/i, () => [{ type: 'gambit' }]], // Illusionist's Gambit
  [/^any number of target opponents each draw a card\. put an? ([a-z]+) counter on ~, then put an? \1 counter on it for each card drawn this way\.?$/i, (m) => [{ type: 'brewDraw', kind: m[1].toLowerCase(), target: { playersOnly: true, opponentOnly: true, count: 9, upTo: true } }]], // Communal Brewing
  [/^look at the top card of your library\. you may reveal it if it's a land card\. (create an? [^.]+? creature token) if you revealed it this way\. then draw a card\.?$/i, (m) => { const f = [parseOne(m[1].toLowerCase())].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'landReveal', token: f[0] }, { type: 'draw', n: 'a', who: 'you' }] : null; }], // Fisher's Talent
  // ---- v1.173 (fixer B, part 1: Deep Clue Sea) ----
  [/^target artifact becomes an artifact creature\. if it isn't a vehicle, it has base power and toughness (\d+)\/(\d+)\.?$/i, (m) => [{ type: 'artCreature', p: +m[1], t: +m[2], target: { types: ['artifact'], controller: null, count: 1, upTo: false } }]], // Tezzeret, Betrayer of Flesh
  [/^(?:you may )?untap all lands you control\. if you do, you can't cast spells until your next turn\.?$/i, () => [{ type: 'untapNoCast' }]], // Innocuous Researcher
  [/^target opponent reveals the top x cards of their library\. you may put a nonland permanent card with mana value x or less from among them onto the battlefield under your control\. that player puts the rest on the bottom of their library in a random order\.?$/i, () => [{ type: 'lonis', target: { playersOnly: true, opponentOnly: true, count: 1 } }]], // Lonis
  [/^~ and ([a-z]+) you control get \+x\/\+x until end of turn, where x is the number of cards in your hand\.?$/i, (m) => { const s = singularSub(m[1].toLowerCase()); return isSubtype(s) ? [{ type: 'selfSubPump', sub: s }] : null; }], // Alandra
  [/^investigate for each goaded creature you control\. then each creature you control is no longer goaded\.?$/i, () => [{ type: 'sleuth' }]], // Serene Sleuth
  // ---- v1.172 (fixer A, part 3: Living Energy) ----
  [/^you may exile (?:~|obzedat)\. if you do, return it to the battlefield under its owner's control at the beginning of your next upkeep\. it gains haste\.?$/i, () => [{ type: 'exileUntilUpkeep' }]], // Obzedat, Ghost Council
  [/^look at the top (\w+) cards of your library\. you may cast a spell from among them without paying its mana cost\. put the rest on the bottom of your library in a random order\.?$/i, (m) => [{ type: 'castFromTop', n: wordToNum(m[1], 6), cap: 'any' }]], // Aetherworks Marvel
  [/^starting with you, each player may choose an artifact or enchantment you don't control\. destroy each permanent chosen this way\.?$/i, () => [{ type: 'druidPurge' }]], // Druid of Purification
  // ---- v1.172 (fixer A, part 2: Forged in Stone) ----
  [/^create a colorless equipment artifact token named ([a-z' ]+)\. it has ([a-z ]+), "([^"]+?),?" and equip (\{\d+\})\.?$/i, (m) => { const kws = m[2].split(/, /); if (!kws.every((k) => KEYWORDS.includes(k.toLowerCase()))) return null; const line = m[3].replace(/^./, (z) => z.toUpperCase()).replace(/\.?$/, '.'); const text = `${kws.map((k) => k[0].toUpperCase() + k.slice(1)).join(', ')}\n${line}\nEquip ${m[4]}`; const name = m[1].replace(/\b[a-z]/g, (z) => z.toUpperCase());
    const d = makeDef({ name, type_line: 'Token Artifact — Equipment', oracle_text: text, mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], oracle_id: `token:${name}` }); return unhandledOf(d).length ? null : [{ type: 'gearToken', name, text, typeLine: 'Token Artifact — Equipment' }]; }], // Nahiri, the Lithomancer
  [/^prevent all damage that would be dealt to you and planeswalkers you control this turn by sources you don't control\. if damage from a creature source is prevented this way, ~ deals that much damage to that creature\. if damage from a noncreature source is prevented this way, ~ deals that much damage to the source's controller\.?$/i, () => [{ type: 'comeuppance' }]], // Comeuppance
  // ---- v1.172 (fixer B, part 1: Temur Roar, Death Toll) ----
  [/^choose target ([a-z]+ or [a-z]+) an opponent controls\. for as long as ~ remains on the battlefield, gain control of that permanent, it loses all abilities, and it can't attack or block\.?$/i, (m) => { const [s2, ty] = m[1].toLowerCase().split(' or '); return isSubtype(s2) && ['artifact', 'creature', 'enchantment', 'land'].includes(ty) ? [{ type: 'oppDragon', target: { ...parseTarget(`target ${ty} an opponent controls`), orSub: s2 } }] : null; }], // Opportunistic Dragon
  [/^(?:council's dilemma — )?starting with you, each player votes for wild or free\. reveal cards from the top of your library until you reveal a creature card for each wild vote\. put those creature cards onto the battlefield, then shuffle the rest into your library\. you may put a permanent card from your hand onto the battlefield for each free vote\.?$/i, () => [{ type: 'vote', options: ['wild', 'free'] }, { type: 'stampede' }]], // Selvala's Stampede
  [/^(?:you may )?exile any number of cards from your graveyard with four or more card types among them\. if you do, put a permanent card from among them onto the battlefield with a finality counter on it\.?$/i, () => [{ type: 'winter' }]], // Winter, Cynical Opportunist
  [/^create an? (.+? creature token), then mill a card\. if an? ([a-z]+) card was milled this way, put a loyalty counter on ~ and repeat this process\.?$/i, (m) => { const f = [parseOne(`create a ${m[1].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'grist', token: f[0], sub: m[2].toLowerCase() }] : null; }], // Grist
  [/^each opponent may discard a card\. if they don't, they lose (\d+) life\. repeat this process (\w+) more times\.?$/i, (m) => [{ type: 'onyx', n: +m[1], times: 1 + wordToNum(m[2].toLowerCase(), 1) }]], // Professor Onyx
  [/^([^.]+)\. (look at the top \w+ cards of your library\. put one of them into your hand and the (?:rest|other) (?:into your graveyard|on the bottom of your library in (?:any|a random) order))\.?$/i, (m) => { const a = parseEffectText(m[1] + '.'); const d = a.effects.length && !a.unhandled.length && parseDig(m[2] + '.'); return d ? [...a.effects, d] : null; }], // Professor Onyx (+1)
  [/^reveal cards from the top of your library until you reveal x creature cards\. put all (?:the )?creature cards revealed this way into your graveyard and the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'stickfingers' }]], // Old Stickfingers
  [/^each player creates (an? .+? creature token(?: with [a-z ,]+)?)\. the tokens are goaded for the rest of the game\.?$/i, (m) => { const f = [parseOne(`create ${m[1].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'goadGame', token: f[0] }] : null; }], // Rendmaw
  [/^choose a card at random in your graveyard\. if it's a creature card, put it onto the battlefield\. otherwise, put it into your hand\.?$/i, () => [{ type: 'deadChant' }]], // Deadbridge Chant
  // ---- v1.171 (eleventh part: Call for Backup) ----
  [/^look at the top x cards of your library, where x is its power\. you may put a permanent card with mana value x or less from among them onto the battlefield\. put the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'woodwurm' }]], // Emergent Woodwurm
  [/^for each attacking modified creature you control, create a tapped and attacking token that's a copy of that creature\. exile those tokens at end of combat\.?$/i, () => [{ type: 'mirrorStyle' }]], // Mirror-Style Master
  [/^exile any number of target creatures and\/or planeswalkers you control\. at the beginning of the next end step, return each of them to the battlefield under its owner's control\. each of them enters with an additional \+1\/\+1 counter on it if it's a creature and an additional loyalty counter on it if it's a planeswalker\.?$/i, () => [{ type: 'semester' }]], // Semester's End
  // ---- v1.171 (tenth part: Eternal Bargain, Eternal Might) ----
  [/^choose left or right\. starting with you and proceeding in the chosen direction, each player chooses a creature controlled by the next player in that direction\. each player gains control of the creature they chose\.?$/i, () => [{ type: 'succession' }]], // Order of Succession
  [/^exchange its power and the power of target creature it's blocking until end of combat\.?$/i, () => [{ type: 'serene' }]], // Serene Master
  [/^you gain (\d+) life\. then if you have more life than an opponent, draw a card\.?$/i, (m) => [{ type: 'gainLife', n: +m[1] }, { type: 'cacheDraw' }]], // Survival Cache
  [/^(?:tempting offer — )?return a creature card from your graveyard to the battlefield\. each opponent may return a creature card from their graveyard to the battlefield\. for each opponent who does, return a creature card from your graveyard to the battlefield\.?$/i, () => [{ type: 'temptDead' }]], // Tempt with Immortality
  [/^you may discard all the cards in your hand\. if you do, draw that many cards\.?$/i, () => [{ type: 'forgotten' }]], // Forgotten Creation
  [/^exile target creature card from a graveyard\. create a token that's a copy of it, except it's a 4\/4 black zombie\.?$/i, () => [{ type: 'zomCopy', from: 'any' }]], // The Scarab God
  [/^you may exile a creature card from your graveyard\. if you do, create a token that's a copy of that card, except it's a 4\/4 black zombie\. it gains haste until end of turn\.?$/i, () => [{ type: 'zomCopy', from: 'you', may: true, haste: true }]], // God-Pharaoh's Gift
  [/^for each token you control of the chosen type that entered this turn, create a token that's a copy of it\.?$/i, () => [{ type: 'solidarity' }]], // Renewed Solidarity
  [/^search your graveyard, hand, and\/or library for a card named (.+?) and put it onto the battlefield\.(?: if you search your library this way, shuffle\.?)?$/i, (m) => [{ type: 'gateSearch', name: m[1] }]], // Gate to the Afterlife
  // ---- v1.171 (ninth part: Phantom Premonition, Mishra's Burnished Banner) ----
  [/^target player draws a card, then exiles a card from their hand\. if a creature card is exiled this way, that player creates a token that's a copy of that card\.?$/i, () => [{ type: 'artisan', target: { playersOnly: true, count: 1, types: [] } }]], // Arcane Artisan
  [/^exile all tokens created with (?:it|~) at the beginning of the next end step\.?$/i, () => [{ type: 'artisanEnd' }]],
  [/^if a permanent you control would be put into a graveyard from the battlefield this turn, exile it instead\. return it to the battlefield under its owner's control at the beginning of the next end step\.?$/i, () => [{ type: 'cosmic' }]], // Cosmic Intervention
  [/^draw a card, then exile a card from your hand face down\. it becomes foretold\. its foretell cost is its mana cost reduced by \{(\d+)\}\.?$/i, (m) => [{ type: 'valkyrie', n: +m[1] }]], // Ethereal Valkyrie
  [/^add \{w\}\{u\}\. spend this mana only to foretell cards or cast spells that have foretell\.?$/i, () => [{ type: 'foretellMana', symbols: ['W', 'U'] }]], // Niko Defies Destiny
  [/^search your library for a basic plains card and reveal it\. if an opponent controls more lands than you, put it onto the battlefield tapped\. otherwise put it into your hand\. then shuffle\.?$/i, () => [{ type: 'scholar', basic: true, must: true }]], // Stoic Farmer
  [/^you may reveal that many cards from the top of your library\. put an artifact card revealed this way into your hand and the rest into your graveyard\.?$/i, () => [{ type: 'glint' }]], // Glint Raker
  [/^look at the top x cards of your library, where x is the highest mana value among artifacts you control\. you may put an artifact card from among them onto the battlefield\. put the rest on the bottom of your library in any order\.?$/i, () => [{ type: 'muzzio' }]], // Muzzio
  [/^choose target creature\. put four \+1\/\+1 counters, a flying counter, a vigilance counter, a trample counter, and a lifelink counter on that creature\.?$/i, () => [{ type: 'brawler', target: { types: ['creature'], controller: null, count: 1 } }]], // Scavenged Brawler
  [/^mill two cards, then exile a nonland card at random from your graveyard\. copy it\. you may cast the copy without paying its mana cost\.?$/i, () => [{ type: 'mill', n: 2, who: 'you' }, { type: 'crucible' }]], // Wondrous Crucible
  [/^put target artifact or creature card with mana value x from an opponent's graveyard onto the battlefield under your control tapped\. then that player mills x cards\.?$/i, () => [{ type: 'geth' }]], // Geth, Lord of the Vault
  // ---- v1.171 (eighth part: Primal Genesis, Ruthless Regiment) ----
  [/^populate\. the token enters tapped and attacking\.?$/i, () => [{ type: 'popAttack' }]], // Ghired
  [/^create a colorless sculpture artifact creature token with "(?:~|this token)'s power and toughness are each equal to the number of sculptures you control\.?"\.?$/i, () => [{ type: 'sculpture' }]], // Doomed Artisan
  [/^create a token that's a copy of another target attacking creature and that's tapped and attacking\. exile the token at end of combat\.?$/i, () => [{ type: 'flamerush' }]], // Flamerush Rider
  [/^you may have that opponent gain control of ~ until end of combat\. if you do, choose a player or planeswalker that opponent is attacking\. ~ is attacking that player or planeswalker\.?$/i, () => [{ type: 'tahngarth' }]], // Tahngarth
  [/^you may exile another target attacking creature you control\. if you do, reveal cards from the top of your library until you reveal a creature card\. put that card onto the battlefield tapped and attacking and the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'fireflux' }]], // Fireflux Squad
  // ---- v1.171 (seventh part: Witherbloom Witchcraft, Tinker Time) ----
  [/^you gain (\d+) life\. shuffle ~ and your graveyard into their owner's library\.?$/i, (m) => [{ type: 'gainLife', n: +m[1] }, { type: 'elixir' }]], // Elixir of Immortality
  [/^rather than pay the mana cost of the next spell you cast this turn, you may pay life equal to that spell's mana value\.?$/i, () => [{ type: 'lifeCast' }]], // Marshland Bloodcaster
  [/^for each permanent type, return up to one card of that type from your graveyard to the battlefield\. you lose (\d+) life for each card returned this way\.( exile ~\.)?$/i, (m) => [{ type: 'revival', n: +m[1] }, ...(m[2] ? [{ type: 'exileSelfNow' }] : [])]], // Revival Experiment
  [/^reveal the top card of your library\. if it's a creature card, you gain life equal to that card's toughness, lose life equal to its power, then put it into your hand\.?$/i, () => [{ type: 'colfenor' }]], // Sapling of Colfenor
  [/^(?:if you gained life this turn, )?you may pay x life, where x is the amount of life you gained this turn\. if you do, create an x\/x black demon creature token with flying\.?$/i, () => [{ type: 'tivash' }]], // Tivash
  [/^you may return it to the battlefield face down under its owner's control\. it's a forest land\.?$/i, () => [{ type: 'yedora' }]], // Yedora
  [/^(if a permanent left the battlefield under your control this turn, )?reveal the top card of your library\. if it's a permanent card, you may put it onto the battlefield\. otherwise, you may put it on the bottom of your library\.?$/i, (m) => [{ type: 'cowl', ...(m[1] ? { cond: { k: 'leftBf', what: 'permanent' } } : {}) }]], // Aid from the Cowl
  [/^exile the top card of target opponent's library and create a treasure token\. then you may cast the exiled card without paying its mana cost if it's a spell with mana value less than the number of artifacts you control\. if you don't cast it this way, you may cast it this turn\.?$/i, () => [{ type: 'rashmi', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]], // Rashmi and Ragavan
  [/^choose target artifact you control\. each other artifact you control becomes a copy of that artifact until end of turn\.?$/i, () => [{ type: 'masterCopy', target: { types: ['artifact'], controller: 'you', count: 1 } }]], // Masterful Replication
  [/^put a night counter on ~\. then if it has eight or more night counters on it, remove all of them and create eight colorless snow artifact tokens named replicated ring with "\{t\}: add one mana of any color\.?"\.?$/i, () => [{ type: 'nightRing' }]], // Replicating Ring
  [/^(target|each) noncreature artifact you control becomes a 0\/0 artifact creature\. put four \+1\/\+1 counters on each artifact that became a creature this way\.?$/i, (m) => [{ type: 'riseShine', ...(/target/i.test(m[1]) ? { target: { types: ['artifact'], controller: 'you', count: 1, noncreature: true } } : { all: true }) }]], // Rise and Shine
  [/^you may have target noncreature artifact you control become a 0\/0 artifact creature\. if you do, put four \+1\/\+1 counters on it\.?$/i, () => [{ type: 'riseShine', may: true, target: { types: ['artifact'], controller: 'you', count: 1, upTo: true, noncreature: true } }]], // Workshop Elders
  [/^target artifact you control becomes a copy of another target artifact or creature you control until end of turn, except it's an artifact in addition to its other types\.?$/i, () => [{ type: 'sahCopy', target: { types: ['artifact'], controller: 'you', count: 1 } }]], // Saheeli, Sublime Artificer
  [/^shuffle your library\. as many times as you choose, you may exile the top card of your library\. if the total mana value of the cards exiled this way is 13 or less, you may cast any number of spells from among those cards without paying their mana costs\.?$/i, () => [{ type: 'calamity', n: 13 }]], // Dance with Calamity
  // ---- v1.171 (sixth part: Desert Bloom, Family Matters, Divine Convocation) ----
  [/^celebrate with ~\.?$/i, () => [{ type: 'celebrant' }]], // Combat Celebrant
  [/^you may discard any number of land cards\. put that many \+1\/\+1 counters on ~ and draw that many cards\.?$/i, () => [{ type: 'cultivator' }]], // Nantuko Cultivator
  [/^choose creature or land\. reveal the top four cards of your library\. put all cards of the chosen type revealed this way into your hand and the rest into your graveyard\.?$/i, () => [{ type: 'windingWay' }]], // Winding Way
  [/^~ deals (\d+) damage to (target creature or planeswalker|target creature|any target)\.\s+(?:delirium — )?~ deals (\d+) damage instead if there are four or more card types among cards in your graveyard\.?$/i, (m) => { const f = [parseOne(`~ deals ${m[1]} damage to ${m[2].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'damage' ? [{ ...f[0], n: 'x', xCount: '@heat', low: +m[1], high: +m[3] }] : null; }], // Unholy Heat
  [/^until end of turn, ~ becomes an x\/x green plant creature with reach, where x is the greatest mana value among your commanders\. it's still a land\.?$/i, () => [{ type: 'cactus' }]], // Cactus Preserve
  [/^return it to the battlefield under its owner's control with a flying counter on it\.?$/i, () => [{ type: 'broodmoth' }]], // Luminous Broodmoth
  [/^create a treasure token if this is the first or second time this ability has resolved this turn\. otherwise, you may pay \{x\}\. when you do, ~ deals x damage to any target\.?$/i, () => [{ type: 'roseRoom' }]], // Rose Room Treasurer
  [/^return all creature cards from your graveyard to the battlefield\. each of them is a 1\/1 spirit with flying in addition to its other types\.( exile ~\.)?$/i, (m) => [{ type: 'stormSouls' }, ...(m[1] ? [{ type: 'exileSelfNow' }] : [])]], // Storm of Souls
  [/^choose target nontoken creature that's attacking that player\. create a token that's a copy of that creature, except it's 1\/1\. the token enters tapped and attacking that player\. sacrifice it at the beginning of the next end step\.?$/i, () => [{ type: 'echoAssault' }]], // Echoing Assault
  [/^prevent the next (\d+) damage that would be dealt this turn to any number of targets, divided as you choose\.?$/i, (m) => [{ type: 'preventDivide', n: +m[1], target: { ...parseTarget('any target'), count: +m[1], upTo: true } }]], // Angel of Salvation
  [/^prevent all damage that would be dealt by creatures this turn\. you gain life equal to the damage prevented this way\.?$/i, () => [{ type: 'chant' }]], // Chant of Vitu-Ghazi
  [/^the owner of target nonland permanent puts it into their library second from the top or on the bottom\.?$/i, () => [{ type: 'cleansing', target: { types: ['permanent'], controller: null, count: 1, nonland: true } }]], // Temporal Cleansing
  [/^you may cast target instant or sorcery card from that player's graveyard without paying its mana cost\. if that spell would be put into (?:a|your|their) graveyard, exile it instead\.?$/i, () => [{ type: 'dragster' }]], // Deluxe Dragster
  [/^create a 1\/1 red human creature token if this is the first time this ability has resolved this turn\. if it's the second time, create a 1\/1 blue spirit creature token with flying\. if it's the third time, create a 4\/4 white angel creature token with flying\.?$/i, () => [{ type: 'traft' }]], // Saint Traft and Rem Karolus
  // ---- v1.171 (fifth part: Mardu Surge, Sultai Arisen) ----
  [/^mill (\w+) cards\. then you may return an? (land|creature|permanent) card from your graveyard to the battlefield( tapped)?\.?$/i, (m) => [{ type: 'mill', n: wordToNum(m[1].toLowerCase(), 3), who: 'you' }, { type: 'reanimate', filter: m[2].toLowerCase(), dest: 'battlefield', from: 'you', may: true, ...(m[3] ? { tapped: true } : {}) }]], // Teval
  [/^draw a card if it was attacking\. otherwise, each opponent loses (\d+) life\.?$/i, (m) => [{ type: 'zurgo', n: +m[1] }]], // Zurgo Stormrender
  [/^exile a number of cards from the top of your library equal to the number of differently named tokens you control\. during any turn you attacked with a commander, you may play those cards\.?$/i, () => [{ type: 'neriv' }]], // Neriv
  [/^for each creature token you control that entered this turn, create a tapped and attacking token that's a copy of that token\. at the beginning of the next end step, sacrifice those tokens\.?$/i, () => [{ type: 'redouble' }]], // Redoubled Stormsinger
  [/^its controller may pay 1 life\. if they do, they draw a card\.?$/i, () => [{ type: 'gixPay' }]], // Gix, Yawgmoth Praetor
  [/^exile the top x cards of target opponent's library\. you may play lands and cast spells from among cards exiled this way without paying their mana costs\.?$/i, () => [{ type: 'gixExile', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]],
  [/^mill two cards, then return a nonland card of an opponent's choice from your graveyard to your hand\.?$/i, () => [{ type: 'mill', n: 2, who: 'you' }, { type: 'tasigur' }]], // Tasigur
  [/^choose target creature card in your graveyard\. if that card's mana value is less than or equal to the number of experience counters you have, return it to the battlefield\. otherwise, put it into your hand\.?$/i, () => [{ type: 'meren' }]], // Meren of Clan Nel Toth
  [/^for each player, choose up to one target creature card in that player's graveyard\. put those cards onto the battlefield under your control\. they're zombies in addition to their other types\.?$/i, () => [{ type: 'afterLoam' }]], // Afterlife from the Loam
  [/^choose target nonland permanent card in your graveyard\. if you haven't cast a spell this turn, you may cast that card\. if you do, you can't cast additional spells this turn\.?$/i, () => [{ type: 'conduit' }]], // Conduit of Worlds
  // ---- v1.171 (fourth part: Chaos Incarnate, Urza's Iron Alliance, Nature of the Beast) ----
  [/^each player reveals the top card of their library\. ~ enters with x \+1\/\+1 counters on it, where x is the total mana value of all cards revealed this way\.?$/i, () => [{ type: 'parley' }, { type: 'noop', entersRevealed: true }]], // Naya Soulbeast
  [/^until your next turn, creatures your opponents control attack each combat if able and attack a player other than you if able\.?$/i, () => [{ type: 'kardur' }]], // Kardur, Doomscourge
  [/^draw a card, then each other player may draw a card\. whenever a card is drawn this way, ~ deals (\d+) damage to target opponent chosen at random from among your opponents\.?$/i, (m) => [{ type: 'riches', n: +m[1] }]], // Explosion of Riches
  [/^draw a card unless target opponent sacrifices a creature or pays (\d+) life\.?$/i, (m) => [{ type: 'tormentor', n: +m[1], target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]], // Indulgent Tormentor
  [/^put target creature card from defending player's graveyard onto the battlefield under your control\.?$/i, () => [{ type: 'debase' }]], // Rakshasa Debaser
  [/^each opponent discards a card\. each player who discarded a card with the highest mana value among cards discarded this way loses life equal to that mana value\.?$/i, () => [{ type: 'scythe' }]], // Scythe Specter
  [/^each opponent sacrifices a creature or planeswalker with the highest mana value among creatures and planeswalkers they control\.?$/i, () => [{ type: 'soulShatter' }]], // Soul Shatter
  [/^choose a player at random\. that player exiles an instant or sorcery card from their graveyard\. copy that card\. you may cast the copy without paying its mana cost\.?$/i, () => [{ type: 'wildfire' }]], // Wildfire Devils
  [/^look at the top card of your library, then exile it face down\.?$/i, () => [{ type: 'boxIn' }]], // Kayla's Music Box
  [/^until end of turn, you may play cards you own exiled with ~\.?$/i, () => [{ type: 'boxOut' }]],
  [/^choose (target|each) artifact creature you control\. for each creature chosen this way, create a token that's a copy of it\.?$/i, (m) => (/target/i.test(m[1]) ? [{ type: 'copyToken', target: { types: ['artifact'], controller: 'you', count: 1, alsoCreature: true } }] : [{ type: 'marchAll' }])], // March of Progress
  [/^exile the top six cards of your library\. you may cast a vehicle or artifact creature spell from among them\. then put the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'sanwell' }]], // Sanwell, Avenger Ace
  [/^search your library for a plains card and reveal it\. if an opponent controls more lands than you, you may put that card onto the battlefield tapped\. if you don't put the card onto the battlefield, put it into your hand\. then shuffle\.?$/i, () => [{ type: 'scholar' }]], // Scholar of New Horizons
  [/^create a token that's a copy of the exiled card, except it's an artifact in addition to its other types\.?$/i, () => [{ type: 'copyPaidExile' }]], // Tawnos, Solemn Survivor
  [/^choose target player\. you create a tapped powerstone token for each nonland card in that player's graveyard that was put there from the battlefield this turn\.?$/i, () => [{ type: 'wreck', target: { playersOnly: true, count: 1, types: [] } }]], // Wreck Hunter
  [/^reveal the top card of your library\. if it's a creature card, create a 1\/1 green saproling creature token\. if it's a land card, put that card onto the battlefield under your control\. if it's a noncreature, nonland card, you gain 2 life\.?$/i, () => [{ type: 'satchel' }]], // Druidic Satchel
  [/^destroy all nonbasic lands\. for each land destroyed this way, its controller may search their library for a basic land card and put it onto the battlefield\. then each player who searched their library this way shuffles\.?$/i, () => [{ type: 'fromAshes' }]], // From the Ashes
  // ---- v1.171 (third part: Built from Scratch, Exquisite Invention, Invent Superiority) ----
  [/^choose target artifact a player controls and target artifact card in that player's graveyard\. if both targets are still legal as this ability resolves, that player simultaneously sacrifices the artifact and returns the artifact card to the battlefield\.?$/i, () => [{ type: 'welder', target: { types: ['artifact'], controller: null, count: 1, gyArtifact: true } }]], // Goblin Welder
  [/^~ deals x damage divided as you choose among any number of target creatures, where x is the greatest amount of damage dealt by a source to a permanent or player this turn\.?$/i, () => { const f = [parseOne('~ deals x damage divided as you choose among any number of target creatures')].flat(); return f.length === 1 && f[0]?.divided ? [{ ...f[0], xCount: '@maxHit', target: { ...f[0].target, count: '@maxHit' } }] : null; }], // Impact Resonance
  [/^for each player, ~ deals damage to that player and each creature that player controls equal to the number of creatures they control\.?$/i, () => [{ type: 'inciteRebellion' }]], // Incite Rebellion
  [/^each player exiles all artifact cards from their graveyard, then sacrifices all artifacts they control, then puts all cards they exiled this way onto the battlefield\.?$/i, () => [{ type: 'livingDeath', what: 'artifact' }]], // Scrap Mastery
  [/^create ~ the returned, a legendary (\d+)\/(\d+) colorless goblin golem artifact creature token\.?$/i, (m) => { const f = [parseOne(`create a ${m[1]}/${m[2]} colorless goblin golem artifact creature token`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ ...f[0], name: 'Tuktuk the Returned', legendary: true }] : null; }], // Tuktuk the Explorer
  [/^target enchantment deals damage equal to its mana value to its controller unless that player sacrifices it\.?$/i, () => [{ type: 'enchBane', target: { types: ['enchantment'], controller: null, count: 1 } }]], // Enchanter's Bane
  [/^create a token that's a copy of the exiled card\. x is the mana value of that card\.?$/i, () => [{ type: 'copyToken', who: 'imprinted', xImprint: true }]], // Prototype Portal
  [/^draw x cards\. for each card drawn this way, discard a card unless you sacrifice a permanent\.?$/i, () => [{ type: 'readRunes' }]], // Read the Runes
  [/^you draw x cards and you lose x life, where x is the number of counters on that creature\.?$/i, () => [{ type: 'draw', n: 'x', who: 'you', xCount: '@goneCounters' }, { type: 'loseLife', n: 'x', who: 'you', xCount: '@goneCounters' }]],
  [/^destroy target creature\. you draw x cards and you lose x life, where x is the number of counters on that creature\.?$/i, () => [{ type: 'destroy', target: { types: ['creature'], controller: null, count: 1 } }, { type: 'draw', n: 'x', who: 'you', xCount: '@goneCounters' }, { type: 'loseLife', n: 'x', who: 'you', xCount: '@goneCounters' }]], // Parting Thoughts
  // ---- v1.171 (second part: Vampiric Bloodline, Enhanced Evolution) ----
  [/^~ deals (\d+) damage divided as you choose among any number of targets\. if ~'s madness cost was paid, it deals x damage divided as you choose among those permanents and\/or players instead\.?$/i, (m) => { const f = [parseOne(`~ deals ${m[1]} damage divided as you choose among any number of targets`)].flat(); return f.length === 1 && f[0]?.divided ? [{ ...f[0], n: 'x', xCount: '@madnessX', base: +m[1], target: { ...f[0].target, count: '@madnessX', base: +m[1] } }] : null; }], // Avacyn's Judgment
  [/^each player may discard their hand and draw cards equal to the greatest mana value of a commander they own on the battlefield or in the command zone\.?$/i, () => [{ type: 'grandeur' }]], // Imposing Grandeur
  [/^destroy up to x target artifacts without mana abilities, where x is the number of vampires you control\.?$/i, () => [{ type: 'destroy', xCount: 'vampires you control', target: { types: ['artifact'], controller: null, count: 'x', upTo: true, noManaAb: true } }]], // Midnight Arsonist
  [/^until end of turn, creatures you control gain menace and "whenever ~ deals combat damage to a player, exile the top card of that player's library face down\. you may look at and play that card for as long as it remains exiled, and you may spend mana as though it were mana of any color to cast that spell\.?"\.?$/i, () => [{ type: 'predHour' }]], // Predators' Hour
  [/^exile the top card of that player's library face down\. you may look at and play that card for as long as it remains exiled, and you may spend mana as though it were mana of any color to cast that spell\.?$/i, () => [{ type: 'predExile' }]],
  [/^choose three target creature cards in your graveyard\. return two of them at random to the battlefield and put the other on the bottom of your library\.?$/i, () => [{ type: 'sinisterWaltz' }]], // Sinister Waltz
  [/^each opponent chooses a creature card in their graveyard\. put those cards onto the battlefield under your control\.?$/i, () => [{ type: 'dredgeMire' }]], // Dredge the Mire
  [/^return each creature card exiled with ~ to the battlefield under its owner's control\.?$/i, () => [{ type: 'returnAllExiledWith', filter: 'creature' }]], // Endless Sands
  [/^you may put two \+1\/\+1 counters on a creature you control\. then all creatures get -4\/-4 until end of turn\.?$/i, () => [{ type: 'finality' }]], // Finality
  [/^look at the top card of your library\. if it's a land card or a creature card with mana value less than or equal to the number of loyalty counters on ~, you may put that card onto the battlefield\.?$/i, () => [{ type: 'nissaTop' }]], // Nissa, Steward of Elements
  [/^untap up to two target lands you control\. they become 5\/5 elemental creatures with flying and haste until end of turn\. they're still lands\.?$/i, () => [{ type: 'untap', target: { types: ['land'], controller: 'you', count: 2, upTo: true } }, { type: 'nissaLands' }]],
  // ---- v1.171 (first part) ----
  [/^remove all counters from all permanents and exile all tokens\.?$/i, () => [{ type: 'aetherSnap' }]], // Aether Snap
  [/^choose an opponent\. you and that player each sacrifice a creature\. each player who sacrificed a creature this way draws two cards\.?$/i, () => [{ type: 'infernalOffer', part: 1 }]], // Infernal Offering
  [/^choose an opponent\. return a creature card from your graveyard to the battlefield, then that player returns a creature card from their graveyard to the battlefield\.?$/i, () => [{ type: 'infernalOffer', part: 2 }]],
  [/^choose an opponent\. you and that player each sacrifice a creature\. each player who sacrificed a creature this way draws two cards\.\s+choose an opponent\. return a creature card from your graveyard to the battlefield, then that player returns a creature card from their graveyard to the battlefield\.?$/i, () => [{ type: 'infernalOffer', part: 1 }, { type: 'infernalOffer', part: 2 }]],
  [/^sacrifice a creature other than ~, then each opponent loses life equal to the sacrificed creature's power\. if you can't sacrifice a creature, tap ~ and you lose (\d+) life\.?$/i, (m) => [{ type: 'xathrid', n: +m[1] }]], // Xathrid Demon
  [/^put target spell or nonland permanent into its owner's library second from the top\.?$/i, () => [{ type: 'commit', target: { types: ['permanent'], controller: null, count: 1, nonland: true, orSpell: true } }]], // Commit
  [/^put a flood counter on target land\. that land is an island in addition to its other types for as long as it has a flood counter on it\.?$/i, () => [{ type: 'floodLand', target: { types: ['land'], controller: null, count: 1 } }]], // Xolatoyac
  // ---- v1.170 (ninth part: Nature's Vengeance) ----
  [/^discard a card, then draw a card\. if a land card is discarded this way, draw an additional card\.?$/i, () => [{ type: 'loot', draw: 0, discard: 'a', discardFirst: true }, { type: 'windgraceDraw' }]], // Lord Windgrace
  [/^each player may discard a card\. each player who discarded a card this way may search their library for a basic land card, reveal it, put it into their hand, then shuffle\.?$/i, () => [{ type: 'borderland' }]], // Borderland Explorer
  [/^you may exile target creature card with lesser power from your graveyard\. if you do, create a token that's a copy of that card and that's tapped and attacking\. exile the token at end of combat\.?$/i, () => [{ type: 'gyrus' }]], // Gyrus
  [/^put target permanent you own on the bottom of your library\. reveal cards from the top of your library until you reveal a card that shares a card type with that permanent\. put that card onto the battlefield and the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'realityScramble', target: { types: ['permanent'], controller: null, own: true, count: 1 } }]], // Reality Scramble
  [/^~'s controller loses 2 life and you draw a card\. any player may activate this ability\.?$/i, () => [{ type: 'xantcha' }, { type: 'anyPlayerMay' }]], // Xantcha
  // ---- v1.170 (eighth part: Painbow) ----
  [/^(create a \d+\/\d+) ([a-z]+ creature token(?: with [a-z, ]+)?) that's all colors\.?$/i, (m) => { const f = [parseOne(`${m[1]} green ${m[2]}`.toLowerCase())].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ ...f[0], colors: ['W', 'U', 'B', 'R', 'G'] }] : null; }], // Jared Carthalion
  [/^choose up to two target creatures\. for each of them, put a number of \+1\/\+1 counters on it equal to the number of colors it is\.?$/i, () => [{ type: 'countersPerColor', target: { types: ['creature'], controller: null, count: 2, upTo: true } }]],
  [/^return target multicolored card from your graveyard to your hand\. if that card was all colors, draw a card and create two treasure tokens\.?$/i, () => [{ type: 'jaredReturn' }]],
  [/^remove all charge counters from ~\. add one mana of any color for each charge counter removed this way\.?$/i, () => [{ type: 'relicMana', kind: "charge" }]], // Coalition Relic
  [/^exile the top ten cards of your library\. you may cast any number of spells with total mana value (\d+) or less from among them without paying their mana costs\.?$/i, (m) => [{ type: 'castUpToTotal', n: 10, total: +m[1] }]], // Primeval Spawn
  // ---- v1.170 (seventh part) ----
  [/^gain control of target creature\. it becomes a ([a-z]+) in addition to its other types\.?$/i, (m) => [...[parseOne('gain control of target creature')].flat(), { type: 'addSubtype', sub: m[1].toLowerCase(), onPrev: true }]], // Captivating Vampire
  [/^choose a creature type\. for each creature you control of the chosen type, create a token that's a copy of that creature\. those tokens gain haste\. exile them at the beginning of the next end step\.?$/i, () => [{ type: 'chooseType' }, { type: 'kindredCharge' }]],
  [/^put a bounty counter on target creature an opponent controls\. for as long as that creature has a bounty counter on it, it has "when (?:~|this creature) dies, each opponent draws a card and gains 2 life\.?"\.?$/i, () => [{ type: 'bounty', target: parseTarget('target creature an opponent controls') }]], // Mathas, Fiend Seeker
  [/^choose any number of target opponents\. create x (1\/1 .+? creature tokens), where x is the number of creatures those opponents control\.?$/i, (m) => { const f = [parseOne(`create x ${m[1].toLowerCase()}`)].flat(); return f[0]?.type === 'token' ? [{ type: 'coppercoats', token: { ...f[0], n: 1 }, target: { playersOnly: true, opponentOnly: true, count: 99, upTo: true, types: [] } }] : null; }], // Call the Coppercoats
  [/^if it's the first combat phase of the turn, untap each attacking creature\. after this phase, there is an additional combat phase\.?$/i, () => [{ type: 'untapAttackers', cond: { k: 'firstCombat' } }, { type: 'extraCombat', cond: { k: 'firstCombat' } }]], // Hexplate Wallbreaker
  // ---- v1.170 (sixth part) ----
  [/^copy that spell if it targets a permanent or player, and you may choose new targets for the copy\. if you don't copy a spell this way, draw a card\.?$/i, () => [{ type: 'flurryCopy' }]], // Shiko and Narset, Unified
  [/^(if you cast it, )?counter target spell\. if that spell is countered this way, exile it instead of putting it into its owner's graveyard, then you may cast it without paying its mana cost\.?$/i, (m) => [{ type: 'counter', filter: '' }, { type: 'counterExileMark' }, { type: 'castCountered' }].map((e) => (m[1] ? { ...e, cond: { k: 'wasCast' } } : e))], // Transcendent Dragon
  [/^you may cast a spell with lesser mana value that shares a card type with it from your hand without paying its mana cost\. if you don't, (create first mate ragavan, .+? creature token)\. it gains haste until end of turn\.?$/i, (m) => { const f = [parseOne(m[1].toLowerCase())].flat(); return f[0]?.type === 'token' ? [{ type: 'baralCast', token: { ...f[0], name: 'First Mate Ragavan' } }] : null; }], // Baral and Kari Zev
  [/^destroy target artifact or creature you don't control\. if that permanent is destroyed this way, its controller exiles cards from the top of their library until they exile a nonland card, then they may cast that card without paying its mana cost\.?$/i, () => [...[parseOne("destroy target artifact or creature you don't control")].flat(), { type: 'flourish' }]], // Transforming Flourish
  [/^target attacking ([a-z]+) that isn't a ([a-z]+) becomes a \2 in addition to its other types\. it gains "when (?:~|this creature) dies, (draw a card and create a tapped .+?)\.?"\.?$/i, (m) => { const tr = parseTrigger(`when ~ dies, ${m[3].toLowerCase()}`); const f = [parseOne(`target attacking ${m[1].toLowerCase()} that isn't a ${m[2].toLowerCase()} becomes a ${m[2].toLowerCase()} in addition to its other types`)].flat(); return tr && !tr.unhandled.length && tr.effects.length && f[0]?.type === 'addSubtype' ? [...f, { type: 'giveForGood', onPrev: true, trigger: { ...tr, text: `When this creature dies, ${m[3]}.` } }] : null; }], // Clavileño
  [/^gain control of target creature\. change the text of that creature by replacing all instances of one creature type with ([a-z]+)\.?$/i, (m) => [...[parseOne('gain control of target creature')].flat(), { type: 'retype', sub: m[1].toLowerCase(), onPrev: true }]], // New Blood
  [/^destroy up to three target creatures and\/or other planeswalkers\. return each card put into a graveyard this way to the battlefield under your control\.?$/i, () => [...[parseOne('destroy up to three target creatures and/or other planeswalkers')].flat(), { type: 'returnKilled' }]], // Sorin, Lord of Innistrad
  [/^you may pay \{1\} and exile it\. if you do, create a 1\/1 black bat creature token with flying\. it gains "when (?:~|this creature) deals combat damage to a player, sacrifice it and return the exiled card to the battlefield tapped\.?"\.?$/i, () => [{ type: 'timothar', token: [parseOne('create a 1/1 black bat creature token with flying')].flat()[0] }]],
  // ---- v1.170 (fifth part) ----
  [/^~ deals 1 damage to any target\. if that land is a ([a-z]+), ~ deals 2 damage instead\.?$/i, (m) => { const f = [parseOne('~ deals 1 damage to any target')].flat(); return f.length === 1 && f[0]?.type === 'damage' ? [{ ...f[0], n: 'x', xCount: `@landHit:${m[1].toLowerCase()}` }] : null; }], // Akoum Hellkite
  [/^(?:it|~) deals (\d+) damage to target opponent unless that player sacrifices a creature\.?$/i, (m) => [{ type: 'damageOrSac', n: +m[1], target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }]], // Demanding Dragon
  [/^choose target creature you control\. whenever that creature deals combat damage to a player or planeswalker this turn, draw that many cards\.?$/i, () => { const trigger = quotedTrigger('Whenever ~ deals combat damage to a player, draw that many cards'); return trigger ? [{ type: 'pump', p: '+0', t: '+0', keywords: [], target: parseTarget('target creature you control') }, { type: 'watchTrig', who: 'prev', trigger: { ...trigger, on: trigger.on.map((o) => ({ ...o, orPw: true })) } }] : null; }], // Hunter's Insight
  [/^until end of turn, target creature gets \+(\d+)\/\+(\d+) and gains ([a-z ]+?) and "(whenever .+?)\.?"$/i, (m) => { const kw = kwList(m[3].toLowerCase()); const trigger = quotedTrigger(m[4]); return kw.length && trigger ? [{ type: 'pump', p: `+${m[1]}`, t: `+${m[2]}`, keywords: kw, target: parseTarget('target creature') }, { type: 'watchTrig', who: 'prev', trigger }] : null; }], // Hunter's Prowess
  [/^it deals 1 damage to each creature with flying your opponents control\. tap those creatures\.?$/i, () => [{ type: 'thundermaw' }]], // Thundermaw Hellkite
  [/^exile all creatures\. each player creates a 0\/0 green and blue fractal creature token and puts a number of \+1\/\+1 counters on it equal to the total power of creatures they controlled that were exiled this way\.?$/i, () => [{ type: 'oversimplify', token: [parseOne('create a 0/0 green and blue fractal creature token')].flat()[0] }]],
  [/^create a 0\/0 green and blue fractal creature token\. put x \+1\/\+1 counters on it, where x is the number of ([a-z]+) counters removed this way\.?$/i, () => [[parseOne('create a 0/0 green and blue fractal creature token')].flat()[0], { type: 'counters', n: 'x', onPrev: true }]], // Geometric Nexus
  // ---- v1.170 (fourth part) ----
  [/^exile all creatures you control\. then create that many (.+? creature tokens(?: with [a-z, ]+)?)\.?$/i, (m) => { const f = [parseOne(`create x ${m[1].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'dragonsIn', token: { ...f[0], n: 1 } }] : null; }], // Day of the Dragons
  [/^sacrifice all ([a-z]+?)s you control\. then return the exiled cards to the battlefield under your control\.?$/i, (m) => (isSubtype(m[1].toLowerCase()) ? [{ type: 'dragonsOut', sub: m[1].toLowerCase() }] : null)],
  [/^reveal the top x cards of your library, where x is that spell's mana value\. you may cast a spell with mana value x or less from among cards revealed this way without paying its mana cost\. put the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'castFromTop', n: 'mv', filter: '', cap: 'mv' }]], // Sunbird's Invocation
  [/^for each creature attacking you or a planeswalker you control, create a token that's a copy of that creature and that's blocking that creature\. exile those tokens at end of combat\.?$/i, () => [{ type: 'mirrorMatch' }]],
  [/^until end of turn, target creature loses all abilities and becomes a (white|blue|black|red|green) ([a-z]+) with base power and toughness (\d+)\/(\d+)\.\s*(draw a card)?\.?$/i, (m) => [{ type: 'snakeform', color: COLOR_WORDS[m[1].toLowerCase()], sub: m[2].toLowerCase(), p: +m[3], t: +m[4], target: parseTarget('target creature') }, ...(m[5] ? [{ type: 'draw', n: 'a', who: 'you' }] : [])]], // Snakeform
  [/^exile all creatures you control\. at the beginning of the next end step, reveal cards from the top of your library until you reveal that many creature cards, put all creature cards revealed this way onto the battlefield, then shuffle the rest of the revealed cards into your library\.?$/i, () => [{ type: 'syntheticDestiny' }]],
  // ---- v1.170 (third part) ----
  [/^return each creature your opponents control with toughness x or less to its owner's hand, where x is the number of islands you control\.?$/i, () => [{ type: 'bounceWhere', opp: true }]], // Scourge of Fleets
  [/^tap up to (\w+) target creatures\. those creatures don't untap during their controllers' untap steps for as long as you control ~\.?$/i, (m) => [{ type: 'tap', target: { types: ['creature'], controller: null, count: wordToNum(m[1].toLowerCase(), 4), upTo: true } }, { type: 'freezeWhile', onPrev: true }]], // Shipbreaker Kraken
  [/^discard your hand\. each opponent sacrifices a creature for each card discarded this way\.?$/i, () => [{ type: 'malfegor' }]],
  [/^each player starting with you may pay any amount of mana\. ~ gets \+x\/\+0 until end of turn, where x is the total amount of mana paid this way\.?$/i, () => [{ type: 'joinForces' }, { type: 'pump', p: '+x', t: '+0', keywords: [], who: 'self', n: 'x', xCount: '@joined' }]], // Mana-Charged Dragon
  [/^(?:join forces — )?starting with you, each player may pay any amount of mana\. each player creates x (1\/1 .+? creature tokens), where x is the total amount of mana paid this way\.?$/i, (m) => { const f = [parseOne(`create x ${m[1].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'joinForces' }, { type: 'eachPlayerToken', token: { ...f[0], xCount: '@joined' } }] : null; }], // Alliance of Arms
  [/^~ deals 1 damage to any target\. that permanent's controller or that player creates a (1\/1 .+? creature token)\.?$/i, (m) => { const f = [parseOne(`create a ${m[1].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [parseOne('~ deals 1 damage to any target'), { type: 'prevGetsToken', token: f[0] }].flat() : null; }], // Acorn Catapult
  [/^you choose which creatures attack this turn\.\s+you choose which creatures block this turn and how those creatures block\.?$/i, () => [{ type: 'warcraft' }]], // Master Warcraft
  // ---- v1.170 (second part) ----
  [/^exile target nonland permanent\. its controller incubates x, where x is its mana value\.?$/i, () => [{ type: 'exile', target: parseTarget('target nonland permanent') }, { type: 'prevIncubates' }]], // Excise the Imperfect
  [/^(?:then )?(?:you )?put a creature card from a graveyard onto the battlefield under your control\. it's an artifact in addition to its other types\.?$/i, () => [{ type: 'reanimate', filter: 'creature', dest: 'battlefield', from: 'any' }, { type: 'alsoArtifact' }]],
  [/^each player mills two cards\. then you put a creature card from a graveyard onto the battlefield under your control\. it's an artifact in addition to its other types\.?(\s+[\s\S]+)?$/i, (m) => withRest(m[1], [{ type: 'mill', n: 'two', who: 'each' }, { type: 'reanimate', filter: 'creature', dest: 'battlefield', from: 'any' }, { type: 'alsoArtifact' }])], // Path of the Schemer
  [/^put a \+1\/\+1 counter on each of any number of target creatures and a charge counter on each of any number of target artifacts\.?$/i, () => [parseOne('put a +1/+1 counter on each of any number of target creatures'), { type: 'addCounter', kind: "charge", n: 1, target: { types: ['artifact'], controller: null, count: 99, upTo: true } }].flat()], // Filigree Vector
  [/^reveal cards from the top of your library until you reveal an artifact card\. put that card onto the battlefield and the rest on the bottom of your library in a random order\. ~ deals damage to you equal to the number of cards revealed this way\.?$/i, () => [{ type: 'revealUntil', filter: 'artifact', dest: 'battlefield', rest: 'random', hurts: true }]], // Audacious Reshapers
  [/^return up to one target artifact card, up to one target enchantment card, up to one target instant card, up to one target sorcery card, and up to one target planeswalker card from your graveyard to your hand\.?(\s+[\s\S]+)?$/i, (m) => withRest(m[1], [{ type: 'returnEachType', types: ['artifact', 'enchantment', 'instant', 'sorcery', 'planeswalker'] }])], // Reconstruct History
  [/^look at the top (\w+) cards of your library\. you may cast an instant or sorcery spell with mana value less than or equal to ~'s power from among them without paying its mana cost\. put the rest on the bottom of your library in a random order\.?$/i, (m) => [{ type: 'castFromTop', n: wordToNum(m[1].toLowerCase(), 7), filter: 'instant or sorcery', cap: 'power' }]], // Velomachus Lorehold
  [/^create a token that's a copy of target token you control\. if that token is a ([a-z]+), instead create two tokens that are copies of it\.?$/i, (m) => [{ type: 'copyTokenMore', sub: m[1].toLowerCase(), target: { types: ['permanent'], controller: 'you', count: 1, upTo: false, token: true } }]], // Hazel of the Rootbloom
  [/^create a food token, then you may exile three cards from your graveyard\. if you do, repeat this process\.?$/i, () => [{ type: 'frugivore' }]], // Insatiable Frugivore
  [/^mill four cards\. you may put a permanent card from among the cards milled this way into your hand\. if you control a ([a-z]+) or returned a \1 card to your hand this way, create a food token\.?$/i, (m) => [{ type: 'mill', n: 'four', who: 'you' }, { type: 'cacheGrab', sub: m[1].toLowerCase() }]], // Cache Grab
  [/^create two 1\/1 green squirrel creature tokens\. then each creature that isn't an insect, rat, spider, or squirrel gets -1\/-1 until end of turn for each creature you control that's an insect, rat, spider, or squirrel\.?$/i, () => [parseOne('create two 1/1 green squirrel creature tokens'), { type: 'massacreExcept', subs: ['insect', 'rat', 'spider', 'squirrel'] }].flat()], // Swarmyard Massacre
  [/^each player sacrifices a creature or planeswalker\. each player who can't discards a card\.?$/i, () => [{ type: 'edict', who: 'player', filter: { types: ['creature', 'planeswalker'] }, orDiscard: true }]], // Plaguecrafter
  [/^choose any number of target creatures\. each of those creatures gains persist until end of turn\.?$/i, () => [{ type: 'pump', p: '+0', t: '+0', keywords: ['persist'], target: { types: ['creature'], controller: null, count: 99, upTo: true } }]], // Cauldron of Souls
  [/^reveal the top ten cards of your library\. starting with the next opponent in turn order, each opponent chooses a different nonland card from among them\. put the chosen cards into your hand and the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'manifoldInsights' }]],
  [/^you may pay \{x\}\{x\}\. when you do, distribute x \+1\/\+1 counters among any number of target ([a-z]+?)(?:s|ves)\.?$/i, (m) => [{ type: 'payOrStop', cost: '{X}{X}' }, { type: 'distributeAmong', n: 'x', sub: /^el$/i.test(m[1]) ? 'elf' : m[1].toLowerCase() }]], // Numa, Joraga Chieftain
  [/^choose a creature type\. target player draws x cards and loses x life, where x is the number of creatures they control of the chosen type\.?$/i, () => [{ type: 'serpentPact', target: { playersOnly: true, count: 1, types: [] } }]], // Pact of the Serpent
  [/^mill three cards, then return a land card or elf card from your graveyard to your hand\. if you can't, draw a card\.?$/i, () => [{ type: 'mill', n: 'three', who: 'you' }, { type: 'rootsReturn', sub: 'elf' }]], // Roots of Wisdom
  [/^you may pay \{1\} and 1 life\. if you do, draw a card\.?$/i, () => [{ type: 'payOrStop', cost: '{1}', life: 1 }, { type: 'draw', n: 'a', who: 'you' }]], // Miara
  // ---- v1.170 ----
  [/^scry x, where x is the highest mana value among permanents you control, then draw (two|three|four) cards\.?$/i, (m) => [{ type: 'scry', n: 'x', xCount: 'the greatest mana value among permanents you control' }, { type: 'draw', n: m[1].toLowerCase(), who: 'you' }]], // Ugin's Insight
  [/^~ deals x damage to each creature your opponents control, where x is the revealed card's mana value\.?$/i, () => [{ type: 'damage', n: 'x', who: 'all', filter: { types: ['creature'], controller: 'opponent' }, players: false, xCount: '@revealedMv' }]], // Disaster Radius
  [/^reveal the top card of your library\. if it's a land card, put it onto the battlefield( tapped)?\. otherwise, put it into your hand\.?$/i, (m) => [{ type: 'topToHandIf', filter: 'land', toBattlefield: true, tapped: !!m[1], elseHand: true }]], // Skyward Eye Prophets
  [/^search your library for up to x basic land cards, where x is the number of players who control at least two more lands than you\. put those cards onto the battlefield, then shuffle\.?$/i, () => [{ type: 'ramp', n: 'x', xCount: '@playersTwoMoreLands', filter: 'basic land', dest: 'battlefield', tapped: false, splitHand: false }]], // Surveyor's Scope
  [/^exile enchanted creature and all auras attached to it\. at the beginning of the next end step, return that card to the battlefield under its owner's control\. if you do, return the other cards exiled this way to the battlefield under their owners' control attached to that creature\.?$/i, () => [{ type: 'flickerform' }]],
  [/^sacrifice any number of creatures each with base power or toughness 1 or less\. (create) that many (.+? creature tokens.*?)\.?$/i, (m) => { const f = [parseOne(`create x ${m[2].toLowerCase()}`)].flat(); return f.length === 1 && f[0]?.type === 'token' ? [{ type: 'sacSmallTokens', token: { ...f[0], n: 1 } }] : null; }], // Angelic Aberration
  [/^you may put (two|three) cards your opponents own from exile into their owners' graveyards\. if you do, (.+)$/i, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1)); return r.effects.length && !r.unhandled.length ? [{ type: 'processN', n: wordToNum(m[1].toLowerCase(), 2) }, ...r.effects] : null; }], // Ulamog's Nullifier
  [/^exile x target cards from target player's graveyard\. for each card exiled this way, that player loses 1 life and you gain 1 life\.?$/i, () => [{ type: 'sufferPast', n: 'x', target: { playersOnly: true, count: 1, types: [] } }]],
  [/^if (you control another [a-z]+), (look at the top .+)$/i, (m) => { const c = parseCond(m[1].toLowerCase()); const r = c && parseEffectText(m[2][0].toUpperCase() + m[2].slice(1)); return r && r.effects.length && !r.unhandled.length ? r.effects.map((e) => ({ ...e, cond: c })) : null; }], // Acclaimed Contender
  [/^put all creature cards from all graveyards onto the battlefield under your control\. they're black zombies in addition to their other colors and types\.?$/i, () => [{ type: 'returnAllGy', filter: 'creature', allGy: true, mine: true }, { type: 'alsoIs', color: 'B', sub: 'zombie' }]], // Grimoire of the Dead
  [/^you may cast target creature card in a graveyard this turn\. when you cast it this turn, ~ gains all activated abilities of that card until end of turn\.?$/i, () => [{ type: 'castFromGyThisTurn', filter: 'creature', anyGy: true, lich: true }]], // Havengul Lich
  [/^choose a creature card in an opponent's graveyard, then that player chooses a creature card in your graveyard\. you may return those cards to the battlefield under their owners' control\.?$/i, () => [{ type: 'dawnbreak' }]], // Dawnbreak Reclaimer
  [/^each player sacrifices all artifacts, enchantments, and nonbasic lands they control\. for each land sacrificed this way, its controller may search their library for a basic land card and put it onto the battlefield tapped\. then each player who searched their library this way shuffles\.?$/i, () => [{ type: 'waveOfVitriol' }]],
  // ---- v1.169 ----
  [/^you may draw a card for each other creature you control that shares a creature type with it\. if you do, discard a card\.?$/i, () => [{ type: 'typeLoot' }]], // Titan of Littjara
  [/^(?:if an opponent controls more lands than you, )?you may search your library for an? (plains|island|swamp|mountain|forest) card and put it onto the battlefield tapped\. then if an opponent controls more lands than you, repeat this process once\. if you search your library this way, shuffle\.?$/i, (m) => [{ type: 'landsBehind', filter: m[1].toLowerCase(), times: 2 }]], // Claim Jumper
  [/^(?:you may )?exile one of them from your graveyard\. if you do, you may cast it this turn\.?$/i, () => [{ type: 'castDiscarded' }]], // Conspiracy Theorist
  [/^return up to one target artifact, creature, or non-aura enchantment card with mana value (\d+) or less from your graveyard to the battlefield with a finality counter on it\. it's a 1\/1 spirit creature with flying in addition to its other types\.?$/i, (m) => [{ type: 'spiritReturn', maxMv: +m[1] }]], // Excava
  [/^choose target card exiled with ~\. you may cast that card this turn without paying its mana cost\. if that spell would be put into a graveyard, put it on the bottom of its owner's library instead\.?$/i, () => [{ type: 'castExiledWith' }]], // Quintorius
  [/^put a \+1\/\+1 counter on ~, then you may have ~ become a copy of an artifact or creature card from among those cards until end of turn\.?$/i, () => [{ type: 'counters', n: 'a', who: 'self' }, { type: 'copyLeftGy' }]], // Spirit of Resilience
  [/^(?:council's dilemma — )?(starting with you, each player votes for past or present)\. you mill a card for each past vote, then ~ deals damage to each opponent equal to the total mana value of cards milled this way\. exile the top card of your library for each present vote\. until the end of your next turn, you may play the exiled cards\.?$/i, () => { const v = [parseOne('starting with you, each player votes for past or present')].flat(); return v[0]?.type === 'vote' ? [...v, { type: 'votesMillBurn', opt: 'past' }, { type: 'repeatVotes', opt: 'present', effects: [{ type: 'impulse', n: 1 }] }] : null; }], // Fateful Tempest
  [/^count the number of cards in your library\. your life total becomes that number\.?$/i, () => [{ type: 'setLife', n: 'x', xCount: '@library', who: 'you' }]], // Invincible Hymn
  // v1.166: 25 more precon cards
  [/^(create .+?\.) then you may choose a token you control\. if you do, each other token you control becomes a copy of that token\.?$/i, (m) => { const r = parseEffectText(m[1]); return r.effects.length && !r.unhandled.length ? [...r.effects, { type: 'tokensBecome' }] : null; }], // Brudiclad
  [/^for each opponent, you may cast up to one target instant or sorcery card from that player's graveyard without paying its mana cost\. if a spell cast this way would be put into a graveyard this turn, exile it instead\.?$/i, () => [{ type: 'castEachGy', filter: 'instant or sorcery' }]], // Diluvian Primordial
  [/^choose up to one creature\. destroy the rest\.?$/i, () => [{ type: 'destroyRest' }]], // Duneblast
  [/^choose up to two target creatures you don't control\. for each of those creatures, create a token that's a copy of that creature\. those tokens gain haste\. exile them at the beginning of the next end step\.?$/i, () => [{ type: 'copyToken', target: { ...parseTarget('target creature an opponent controls'), count: 2, upTo: true }, haste: true }, { type: 'atEnd', act: 'exile', onCreated: true }]], // Hate Mirage
  [/^untap all creatures you control and all creatures target opponent controls\. you and that opponent each gain control of all creatures the other controls until end of turn\. those creatures gain haste until end of turn\.?$/i, () => [{ type: 'swapArmies', target: { playersOnly: true, opponentOnly: true, count: 1 } }]], // Reins of Power
  [/^for each player, you choose from among the permanents that player controls an artifact, a creature, an enchantment, and a planeswalker\. then each player sacrifices all other nonland permanents they control\.?$/i, () => [{ type: 'keepEachType', each: true, nonland: true, byYou: true, types: ['artifact', 'creature', 'enchantment', 'planeswalker'] }]], // Tragic Arrogance
  [/^(?:you may )?exile that card\. if you do, return each other card exiled with ~ to its owner's graveyard\.?$/i, () => [{ type: 'exileSubjectGy' }, { type: 'vatOthers' }]], // Mimic Vat
  [/^(?:tempting offer — )?search your library for a land card and put it onto the battlefield\. each opponent may search their library for a land card and put it onto the battlefield\. for each opponent who searches a library this way, search your library for a land card and put it onto the battlefield\. then each player who searched a library this way shuffles\.?$/i, () => [{ type: 'temptLands' }]], // Tempt with Discovery
  [/^you may choose new targets for target instant or sorcery spell\. then copy that spell\. you may choose new targets for the copy\.?$/i, () => [{ type: 'ricochet' }]], // Wild Ricochet
  // v1.166: "Tempting offer — Do it. Each opponent may do it. For each opponent who does, do it again."
  [/^tempting offer — (.+?\.) (?:then )?each opponent may [^."]+\. for each opponent who does, [^."]+\.?$/i, (m) => { const r = parseEffectText(m[1].replace(/^[a-z]/, (c) => c.toUpperCase())); return r.effects.length && !r.unhandled.length && r.effects.every((e) => ['draw', 'token'].includes(e.type) || (e.type === 'counters' && e.who === 'allYours')) ? [{ type: 'tempt', effects: r.effects }] : null; }],
  // v1.166: Furygale Flocking — tokens for each opponent that must attack that opponent this turn
  [/^for each opponent, (?:you )?(create .+? creature tokens?(?: with [a-z, ]+?)?) that attacks? that opponent this turn if able\. (?:they|those tokens) gain haste(?: until end of turn)?\.?$/i, (m) => { const e = parseOne(m[1].toLowerCase()); const f = e && [e].flat(); return f?.length === 1 && f[0].type === 'token' ? [{ type: 'tokensAtEach', token: f[0] }, { type: 'pump', p: '+0', t: '+0', keywords: ['haste'], onCreated: true }] : null; }],
  [/^look at the top (\w+) cards of target opponent's library, exile one of them face down, then put the rest on the bottom of that library in a random order\. you may cast that card for as long as it remains exiled, and (?:mana of any type can be spent|you may spend mana as though it were mana of any (?:type|color)) to cast that spell\.?$/i, (m) => [{ type: 'peekExile', n: wordToNum(m[1].toLowerCase(), 4), target: { playersOnly: true, opponentOnly: true, count: 1 } }, { type: 'playExiled', until: 'exiled', castOnly: true, anyMana: 'type' }]], // Gonti
  // v1.164: the next 25 unread precon cards
  [/^each player may put (\w+) \+1\/\+1 counters on a creature they control\. goad each creature that had counters put on it this way\.?$/i, (m) => [{ type: 'advokist', n: wordToNum(m[1].toLowerCase(), 2), goad: true }]],
  [/^(?:you may )?exile up to (\w+) other target creatures from the battlefield and\/or creature cards from graveyards\.?$/i, (m) => [{ type: 'serenity', n: wordToNum(m[1].toLowerCase(), 3) }]],
  // v1.163: the unread cards in the most Commander precons
  // These six said "destroy all …, then …" and the second half used to be skipped without a word.
  [/^destroy all enchantments\.\s*threshold — if there are seven or more cards in your graveyard, instead destroy all enchantments, then return all cards in your graveyard destroyed this way to the battlefield\.?$/i, () => [{ type: 'thresholdMark' }, { type: 'destroyAll', filter: { types: ['enchantment'] } }, { type: 'returnDied', all: true }]],
  [/^(?:it|~) deals x damage to any target, target player draws x cards, and you gain x life, where x is (the number of different color pairs among permanents you control that are exactly two colors)\.?$/i, () => { const xCount = 'color pair among permanents you control'; const p = (z) => parseEffectText(z).effects[0]; return [p('~ deals X damage to any target.'), p('Target player draws X cards.'), p('You gain X life.')].map((e) => ({ ...e, n: 'x', xCount })); }], // Niv-Mizzet, Guildpact
  [/^target player gains 5 life, ~ deals 5 damage to any target, then you draw five cards\.?$/i, () => ['Target player gains 5 life.', '~ deals 5 damage to any target.', 'Draw five cards.'].map((z) => parseEffectText(z).effects[0])], // Inspired Ultimatum
  [/^exile (target creature that has a [a-z]+ counter on it), then return it to the battlefield under its owner's control\.?$/i, (m) => [{ ...parseEffectText('Exile target creature, then return it to the battlefield under its owner\'s control.').effects[0], target: parseTarget(m[1].toLowerCase()) }]], // Triad of Fates
  [/^each player puts a vow counter on a creature they control and sacrifices the rest\. each of those creatures can't attack you or planeswalkers you control for as long as it has a vow counter on it\.?$/i, () => [{ type: 'vowKeep' }]],
  [/^each player may put (\w+) \+1\/\+1 counters on a creature they control\. if a player does, creatures that player controls can't attack you or planeswalkers you control until your next turn\.?$/i, (m) => [{ type: 'advokist', n: wordToNum(m[1].toLowerCase(), 2) }]],
  [/^that player draws (\w+) cards? and gains control of ~\. untap it\.?$/i, (m) => [{ type: 'draw', n: wordToNum(m[1].toLowerCase(), 1), who: 'that' }, { type: 'gainControl', itself: true, toThat: true }, { type: 'untap', who: 'self' }]],
  [/^(?:you may )?reveal cards from the top of your library until you reveal a creature card that shares a creature type with it\. put that card into your hand and the rest on the bottom of your library in a random order\.?$/i, () => [{ type: 'revealUntil', filter: 'creature', share: true, dest: 'hand', rest: 'random' }]],
  [/^search your library for up to x (plains|island|swamp|mountain|forest) cards, where x is (the number of .+?)\. reveal those cards, put them into your hand, then shuffle\.?$/i, (m) => [{ type: 'ramp', n: 'x', xCount: m[2].toLowerCase(), filter: m[1].toLowerCase(), dest: 'hand' }]],
  [/^destroy all creatures, then return a creature card put into a graveyard this way to the battlefield under your control\. it's a black zombie in addition to its other colors and types\. exile ~\.?$/i, () => [{ type: 'destroyAll', filter: { types: ['creature'] } }, { type: 'returnDied', color: 'B', sub: 'zombie' }, { type: 'exileSelfNow' }]],
  [/^(?:you may )?have that player gain control of equipped creature until end of turn\. if you do, untap it\.?$/i, () => [{ type: 'lendAttached' }]],
  [/^target opponent may have you draw (\w+) cards\. if the player doesn't, you mill (\w+) cards, then ~ deals damage to that player equal to the total mana value of those cards\.?$/i, (m) => [{ type: 'drawOrMillDamage', n: wordToNum(m[1].toLowerCase(), 3), mill: wordToNum(m[2].toLowerCase(), 3), target: { playersOnly: true, opponentOnly: true, count: 1 } }]],
  [/^choose any target, then choose another target for each time ~ was kicked\. ~ deals x damage to each of them\.?$/i, () => { const a = parseEffectText('~ deals X damage to any target.').effects[0]; return [{ ...a, target: { ...a.target, perKick: true } }]; }],
  [/^move a counter from (target .+?) onto (?:another |a second )(target .+?)\.?$/i, (m) => { const a = parseTarget(m[1].toLowerCase()); const b = parseTarget(m[2].toLowerCase()); return a && b ? [{ type: 'moveOneCounter', part: 'from', target: a }, { type: 'moveOneCounter', part: 'to', target: { ...b, notChosen: true } }] : null; }],
  // v1.162: starter-deck cards
  [/^for each creature your opponents control, create a 4\/4 green phyrexian beast creature token\. each of those beasts fights a different one of those creatures\.?$/i, () => [{ type: 'predation' }]],
  [/^(?:it|~) deals 4 damage to any target and 3 damage to each of up to two other targets\.?$/i, () => { const a = parseEffectText('~ deals 4 damage to any target.').effects[0]; return [a, { ...a, n: '3', target: { ...a.target, count: 2, upTo: true, notChosen: true } }]; }],
  [/^(?:you may )?return target nonland permanent card from your graveyard to your hand\. if that land is a plains, you may return that nonland permanent card to the battlefield instead\.?$/i, () => [{ type: 'reanimate', filter: 'nonland permanent', dest: 'hand', from: 'you', plainsToBf: true }]],
  [/^exile cards from the top of your library until you exile a nonland card\. you may cast it without paying its mana cost if that spell's mana value is 8 or less\. if you don't, put that card into your hand\.?$/i, () => [{ type: 'exileUntilCast', who: 'you', filter: 'nonland', bottom: false, castMax: 8, elseHand: true }]],
  [/^you may pay any amount of \{r\}\. when you do, it deals that much damage to any target\.?$/i, () => { const a = parseEffectText('~ deals 1 damage to any target.').effects[0]; return [{ type: 'payRedDamage', target: a.target }]; }],
  [/^discover (\d+)\. if the discovered card's mana value is less than \1, create a number of tapped treasure tokens equal to the difference\.?$/i, (m) => [{ type: 'discover', n: m[1], diffTreasure: true }]],
  [/^target creature you control deals damage equal to its power to target creature you don't control\. if the creature you control has trample, excess damage is dealt to that creature's controller instead\.?$/i, () => parseEffectText("Target creature you control deals damage equal to its power to target creature you don't control.").effects.map((e) => ({ ...e, trampleOver: true }))],
  [/^exile the top x cards of your library, where x is the number of creatures you control with power 4 or greater\. you may play those cards until your next end step\. at the beginning of your next end step, ~ deals 2 damage to each opponent for each of those cards that are still exiled\.?$/i, () => [{ type: 'dragonhawk', n: 'x', xCount: 'creature you control with power 4 or greater' }]],
  // v1.162: mutate and impending creatures
  [/^exile cards from the top of your library until you exile a nonland permanent card\. put that card onto the battlefield or into your hand\.?$/i, () => [{ type: 'exileUntilPut', n: 1, filter: 'nonland permanent', orHand: true }]],
  [/^exile cards from the top of your library until you exile x permanent cards, where x is the number of times ~ has mutated\. put those permanent cards onto the battlefield\.?$/i, () => [{ type: 'exileUntilPut', n: 'x', xCount: 'the number of times ~ has mutated', filter: 'permanent' }]],
  [/^create a red artifact token named feather with "\{1\}, sacrifice feather: return target phoenix card from your graveyard to the battlefield tapped\.?"\.?$/i, () => [{ type: 'featherToken' }]],
  [/^exile the top card of each opponent's library face down\. you may look at and play those cards for as long as they remain exiled\.?$/i, () => [{ type: 'exileTopEachPlay' }]],
  [/^return any number of target creature cards with total power 10 or less from your graveyard to the battlefield\.?$/i, () => [{ type: 'reanimateTotalPower', max: 10 }]],
  [/^(?:you may )?cast target noncreature card with mana value 3 or less from your graveyard without paying its mana cost\.?$/i, () => [{ type: 'castGyFree', filter: 'noncreature', maxCmc: 3 }]],
  [/^mill four cards, then you may return a non-avatar creature card or a planeswalker card from your graveyard to your hand\.?$/i, () => [...parseEffectText('Mill four cards.').effects, { type: 'regrowBalemurk' }]],
  [/^create a tapped colorless land token named everywhere that is every basic land type\.?$/i, () => [{ type: 'everywhereToken' }]],
  [/^return target creature card with mutate from your graveyard to your hand\.?$/i, () => [{ type: 'reanimate', filter: 'creature', dest: 'hand', from: 'you', withMutate: true }]],
  [/^for each opponent, choose a creature that player controls\. create a token that's a copy of one of those creatures, except its power is equal to the total power of those creatures, its toughness is equal to the total toughness of those creatures, and it's a colorless eldrazi creature\.?$/i, () => [{ type: 'benthicToken' }]],
  [/^that player exiles cards from the top of their library until they exile a nonland card\. you may cast that card by paying life equal to that spell's mana value rather than paying its mana cost\.?$/i, () => [{ type: 'exileCastForLife' }]],
  [/^if you control equipment named ~, sword of kaldra, and shield of kaldra, create kaldra, a legendary 4\/4 colorless avatar creature token\. attach those equipment to it\.?$/i, () => [{ type: 'makeKaldra' }]],
  [/^up to two target players each manifest two cards from their hands\. for each card manifested this way, you draw a card\.?$/i, () => [{ type: 'manifestHands', n: 2, target: { playersOnly: true, count: 2, upTo: true } }]],
  [/^you may exile your hand\. if you do, draw three cards\.?$/i, () => [{ type: 'exileHandDraw', n: 3 }]],
  [/^create a 2\/2 white alien creature token\. if ~'s emerge cost was paid, instead create x of those tokens, where x is the sacrificed creature's toughness\.?$/i, () => { const t = parseEffectText('Create a 2/2 white Alien creature token.').effects[0]; return [{ ...t, cond: { k: 'not', c: { k: 'altPaid', mode: 'emerge' } } }, { ...t, n: 'x', xCount: '@emergeTough', cond: { k: 'altPaid', mode: 'emerge' } }]; }],
  [/^target opponent reveals their hand\. you choose from it a nonland card with mana value 3 or less and a card with mana value 4 or greater\. that player discards those cards\.?$/i, () => [{ type: 'mindbend', target: { playersOnly: true, opponentOnly: true, count: 1 } }]],
];
// v1.172 (fixer A): one wording for every "then you may pay … {E}" (Living Energy). "Choose target X. You get {E}…" marks the target, so the
// later "it" / "that creature" can only mean the marked permanent.
function energyWords(text) {
  if (!/\{e\}/i.test(text) || !/\bpay (?:one or more|any amount of|an amount of|[a-z]+) \{e\}/i.test(text)) return text;
  let t = stripReminder(text).replace(/\s+([,.])/g, '$1').replace(/(?:,|\.) then you may pay /i, '. You may pay ').replace(/\bIf you pay, /i, 'If you do, ');
  t = t.replace(/\byou may pay (two|three|four|five|six|seven|eight|nine|ten) \{E\}/i, (z, w) => `You may pay ${'{E}'.repeat(wordToNum(w, 1))}`);
  const m = /^choose target ([^.]+)\. (you get .+)$/i.exec(t);
  if (m) t = `Mark target ${m[1]}. ${m[2].replace(/that (?:permanent|creature|card)'s/gi, "the marked permanent's").replace(/damage to that (?:permanent|creature)/gi, 'damage to the marked permanent').replace(/gain control of it/gi, 'gain control of the marked permanent').replace(/\bthe creature gets/gi, 'The marked permanent gets')}`;
  return t;
}
// v1.173: "You may sacrifice …" is a choice (a trigger's own "you may" is asked before its effects).
export function parseEffectText(text, depth = 0) {
  const r = parseEffectText0(text, depth);
  if (/\byou may sacrifice\b/i.test(text) && !/(?:^|[.,] )(?:then )?sacrifice /i.test(text)) for (const e of r.effects || []) if (e.type === 'sacOwn') e.may = true;
  return r;
}
function parseEffectText0(text, depth = 0) {
  text = energyWords(text).replace(/\buntil the end of turn\b/i, 'until end of turn'); // Scale Deflection (v1.173)
  // v1.161: sentences that only make sense together (the owner's Eldrazi and Kaldra cards, and the emerge/blitz creatures).
  for (const [re, fn] of WHOLE) { const wm = re.exec(stripReminder(text).trim()); const we = wm && fn(wm); if (we) return { effects: we, unhandled: [] }; }
  // v1.160: Grisly Sigil, Saproling Burst — sentences that only make sense together.
  { const sg = /^choose target creature or planeswalker\. if it was dealt noncombat damage this turn, ~ deals 3 damage to it and you gain 3 life\. otherwise, ~ deals 1 damage to it and you gain 1 life\.?$/i.exec(text.trim()); if (sg) return { effects: [{ type: 'grislySigil', target: parseTarget('target creature or planeswalker') }], unhandled: [] }; }
  if (/^copy that spell for each other creature you control that the spell could target\. each copy targets a different one of those creatures\.?$/i.test(text.trim())) return { effects: [{ type: 'zadaCopy' }], unhandled: [] }; // Zada
  if (/^create a green saproling creature token\. (?:it has|they have) "(?:this token|this creature|~)'s power and toughness are each equal to the number of fade counters on ~\.?"\.?$/i.test(text.trim())) return { effects: [{ type: 'burstToken' }], unhandled: [] };
  const effects = []; const unhandled = [];
  const t0 = stripReminder(text); const t = t0.includes('•') ? t0 : mergeHandPick(t0);
  if (t.includes('⟦')) return dieTable(t, depth);
  // v1.114: Tariel, Reckoner of Souls — a random creature card from target opponent's graveyard onto the battlefield under your control.
  { const tm = /^choose (?:a|an) ([a-z ]+?) card at random from target (opponent|player)'s graveyard\. put that card onto the battlefield under your control\.?$/i.exec(t);
    if (tm) return { effects: [{ type: 'reanimate', filter: tm[1].toLowerCase(), dest: 'battlefield', from: 'target', random: true, target: { playersOnly: true, opponentOnly: tm[2].toLowerCase() === 'opponent', count: 1 } }], unhandled: [] }; }
  // v1.121: Villainous Wealth — exile the top X of an opponent's library, then cast any number of them with mana value X or less for free.
  if (/^target opponent exiles the top x cards of their library\. you may cast any number of spells with mana value x or less from among them without paying their mana costs\.?$/i.test(t)) return { effects: [{ type: 'villainousWealth', target: { playersOnly: true, opponentOnly: true, count: 1 } }], unhandled: [] };
  // v1.122: Dragon's Fire — "~ deals 3 damage to target creature or planeswalker. If you revealed a Dragon card or chose a Dragon as you cast ~,
  // ~ deals damage equal to the power of that card or creature instead." The best of the two is used.
  { const dm = /^~ deals (\d+) damage to (target [a-z ]+?)\. if you revealed an? ([a-z]+) card or chose an? [a-z]+ as you cast ~, ~ deals damage equal to the power of that card or creature instead\.?$/i.exec(t);
    if (dm) { const r = parseOne(`~ deals x damage to ${dm[2].toLowerCase()}`); if (r) return { effects: r.map((e) => (e.n === 'x' ? { ...e, xCount: '@revealPower', xBase: +dm[1], xSub: dm[3].toLowerCase() } : e)), unhandled: [] }; } }
  // v1.122: Peer into the Abyss — "Target player draws cards equal to half the number of cards in their library and loses half their life. Round up each time."
  if (/^target player draws cards equal to half the number of cards in their library and loses half their life\. round up each time\.?$/i.test(t)) return { effects: [{ type: 'peerAbyss', target: { playersOnly: true, count: 1 } }], unhandled: [] };
  // v1.154: "Sacrifice a creature. If you can't, <effect>" (Eldrazi Monument): the second part only when there was nothing to sacrifice.
  { const sm = /^(sacrifice an? [a-z ]+)\. if you can't, (.+?)\.?$/i.exec(t); const a = sm && parseOne(sm[1].toLowerCase());
    if (a && a.length === 1 && a[0].type === 'sacOwn') { const r = parseEffectText(sm[2][0].toUpperCase() + sm[2].slice(1) + '.', depth + 1); if (r.effects.length && !r.unhandled.length) return { effects: [...a, ...r.effects.map((e) => ({ ...e, cond: { k: 'notDid' } }))], unhandled: [] }; } }
  if (/^create a token that's a copy of target creature\. if ~ was kicked, create five of those tokens instead\.?$/i.test(t)) { const e = parseOne("create a token that's a copy of target creature"); if (e?.length === 1) return { effects: [{ ...e[0], n: 'x', xCount: '@fiveIfKicked' }], unhandled: [] }; } // v1.154: Rite of Replication
  if (/^exile up to one target creature you own, then search your library for a basic land card\. put both cards onto the battlefield under your control, then shuffle\.?$/i.test(t)) return { effects: [{ type: 'exile', target: { types: ['creature'], controller: 'you', count: 1, upTo: true } }, { type: 'returnExiledNow' }, { type: 'ramp', n: 1, filter: 'basic land', dest: 'battlefield', tapped: false, splitHand: false }], unhandled: [] }; // Sword of Hearth and Home
  // v1.155: "If ~ is a Citizen, it becomes a Halfling Scout with base power and toughness 2/3 and lifelink." (Frodo, Sauron's Bane; Figure of
  // Destiny; Warden of the First Tree): for good, so the card gets a new definition until it leaves the battlefield.
  { let s1 = t.replace(/\.$/, ''); let gain = null; const qm = /^(.+?) with "(.+)"$/.exec(s1); if (qm) { s1 = qm[1]; gain = qm[2]; }
    const bm = /^(?:[Ii]f ~ is an? ([A-Za-z]+), it|~) becomes an? ((?:[A-Z][a-z]+ ?)+?)(?: with base power and toughness (\d+)\/(\d+)(?:,? (?:and )?([a-z ,]+))?| with ([a-z ,]+))?$/.exec(s1);
    if (bm) { const w = bm[5] || bm[6] || ''; const kws = kwList(w); if (kws.length === w.split(/, and |, | and /).filter(Boolean).length) return { effects: [{ type: 'becomePerm', need: bm[1] ? bm[1].toLowerCase() : null, types: bm[2].trim(), pt: bm[3] ? [bm[3], bm[4]] : null, keywords: kws, gain }], unhandled: [] }; } }
  if (/^that player loses the game if the ring has tempted you (\w+) or more times this game\. otherwise, the ring tempts you\.?$/i.test(t)) return { effects: [{ type: 'ringLose', n: wordToNum(/you (\w+) or/i.exec(t)[1].toLowerCase(), 4) }], unhandled: [] };
  if (/^the ring tempts you, then each player mills cards equal to your ring-bearer's power\.?$/i.test(t)) return { effects: [{ type: 'ringTempts' }, { type: 'mill', n: 'x', xCount: '@bearerPower', who: 'each' }], unhandled: [] };
  if (/^choose odd or even\. creatures with mana value of that quality can't block this turn\.?$/i.test(t)) return { effects: [{ type: 'oddEvenNoBlock' }], unhandled: [] };
  // v1.154: Well of Lost Dreams, Kodama of the East Tree, Ripples of Undeath, Eladamri, Selective Obliteration.
  if (/^you may pay \{x\}, where x is less than or equal to the amount of life you gained\. if you do, draw x cards\.?$/i.test(t)) return { effects: [{ type: 'payXDraw' }], unhandled: [] };
  if (/^if it wasn't put onto the battlefield with this ability, you may put a permanent card with equal or lesser mana value from your hand onto the battlefield\.?$/i.test(t)) return { effects: [{ type: 'kodama' }], unhandled: [] };
  { const rm = /^mill (\w+) cards\. then you may pay ((?:\{[^}]+\})+) and (\d+) life\. if you do, put a card from among those cards into your hand\.?$/i.exec(t);
    if (rm) return { effects: [{ type: 'mill', n: rm[1].toLowerCase() }, { type: 'payTakeMilled', cost: rm[2], life: +rm[3] }], unhandled: [] }; }
  if (/^reveal a card from your hand or the top of your library\. if you reveal a creature card this way, put it onto the battlefield\.?$/i.test(t)) return { effects: [{ type: 'revealHandOrTop' }], unhandled: [] };
  if (/^each player chooses a color\. then exile each permanent unless it's colorless or it's only the color its controller chose\.?$/i.test(t)) return { effects: [{ type: 'selectiveObliteration' }], unhandled: [] };
  // v1.154: Sevinne's Reclamation — cast from a graveyard, the spell's effect happens a second time (the copy, with its own choice).
  { const cm = /^(.+?\.) if ~ was cast from a graveyard, you may copy ~ and may choose a new target for the copy\.?$/i.exec(t);
    if (cm) { const r = parseEffectText(cm[1], depth + 1); if (r.effects.length && !r.unhandled.length) return { effects: [...r.effects, ...r.effects.map((e) => ({ ...e, may: true, cond: { k: 'castFromGy' } }))], unhandled: [] }; } }
  // v1.122: Final Parting — "Search your library for two cards. Put one into your hand and the other into your graveyard. Then shuffle."
  if (/^search your library for two cards\. put one into your hand and the other into your graveyard\. then shuffle\.?$/i.test(t)) return { effects: [{ type: 'finalParting' }], unhandled: [] };
  // v1.122: Dimir Machinations — "Look at the top three cards of target player's library. Exile any number of those cards, then put the rest back in any order."
  { const dm = /^look at the top (\w+) cards of target player's library\. exile any number of those cards, then put the rest back in any order\.?$/i.exec(t);
    if (dm) return { effects: [{ type: 'lookExileTop', n: wordToNum(dm[1].toLowerCase(), 3), target: { playersOnly: true, count: 1 } }], unhandled: [] }; }
  // v1.122: Saw in Half.
  if (/^destroy target creature\. if that creature dies this way, its controller creates two tokens that are copies of that creature, except their base power is half that creature's power and their base toughness is half that creature's toughness\. round up each time\.?$/i.test(t)) return { effects: [{ type: 'destroy', target: parseTarget('target creature') }, { type: 'sawInHalf' }], unhandled: [] };
  // v1.122: Praetor's Grasp, Hoarding Broodlord, Beseech the Mirror — a card exiled face down that you may play.
  if (/^search target opponent's library for a card and exile it face down\. then that player shuffles\. you may look at and play that card for as long as it remains exiled\.?$/i.test(t)) return { effects: [{ type: 'tutorExilePlay', opp: true, target: { playersOnly: true, opponentOnly: true, count: 1 } }], unhandled: [] };
  if (/^search your library for a card, exile it face down, then shuffle\. for as long as that card remains exiled, you may play it\.?$/i.test(t)) return { effects: [{ type: 'tutorExilePlay' }], unhandled: [] };
  if (/^search your library for a card, exile it face down, then shuffle\. if ~ was bargained, you may cast the exiled card without paying its mana cost if that spell's mana value is (\d+) or less\. put the exiled card into your hand if it wasn't cast this way\.?$/i.test(t)) return { effects: [{ type: 'beseech', mv: +/(\d+) or less/.exec(t)[1] }], unhandled: [] };
  // v1.122: Braids, Arisen Nightmare.
  if (/^you may sacrifice an artifact, creature, enchantment, land, or planeswalker\. if you do, each opponent may sacrifice a permanent that shares a card type with it\. for each opponent who doesn't, that player loses (\d+) life and you draw a card\.?$/i.test(t)) return { effects: [{ type: 'braids', life: +/loses (\d+) life/i.exec(t)[1] }], unhandled: [] };
  // v1.122: Karn -2 — "You may reveal an artifact card you own from outside the game or choose a face-up artifact card you own in exile. Put that card into your hand."
  if (/^you may reveal an artifact card you own from outside the game or choose a face-up artifact card you own in exile\. put that card into your hand\.?$/i.test(t)) return { effects: [{ type: 'karnWish' }], unhandled: [] };
  // v1.128: Etali, Primal Conqueror.
  if (/^create a tapped and attacking x\/x green dinosaur creature token with trample, where x is the greatest power among other attacking creatures\.?$/i.test(t)) return { effects: [{ type: 'ghaltaToken' }], unhandled: [] };
  if (/^each player exiles cards from the top of their library until they exile a nonland card\. you may cast any number of spells from among the nonland cards exiled this way without paying their mana costs\.?$/i.test(t)) return { effects: [{ type: 'etali', untilNonland: true }], unhandled: [] };
  // v1.123 (Alpha): Lord of the Pit, Natural Selection, Fireball (one target for now).
  if (/^if enchanted creature has flying, ~ deals 2 damage to that creature and ~ gains "enchanted creature loses flying\.?"\.?$/i.test(t)) return { effects: [{ type: 'earthbind' }], unhandled: [] };
  { const lp = /^sacrifice a creature other than ~\. if you can't, ~ deals (\d+) damage to you\.?$/i.exec(t); if (lp) return { effects: [{ type: 'lordPit', n: +lp[1] }], unhandled: [] }; }
  if (/^look at the top three cards of target player's library, then put them back in any order\. you may have that player shuffle\.?$/i.test(t)) return { effects: [{ type: 'natSelect', target: { playersOnly: true, count: 1 } }], unhandled: [] };
  if (/^~ deals x damage divided evenly, rounded down, among any number of targets\.?$/i.test(t)) { const r = parseEffectText('~ deals X damage to any target.', depth + 1); if (!r.unhandled.length) return r; }
  // v1.122 (Alpha): Channel.
  if (/^until end of turn, any time you could activate a mana ability, you may pay 1 life\. if you do, add \{c\}\.?$/i.test(t)) return { effects: [{ type: 'channel' }], unhandled: [] };
  // v1.122: Necrodominance / Dauthi Voidwalker.
  if (/^you may pay any amount of life\. if you do, draw that many cards\.?$/i.test(t)) return { effects: [{ type: 'payLifeDraw' }], unhandled: [] };
  if (/^choose an exiled card an opponent owns with a void counter on it\. you may play it this turn without paying its mana cost\.?$/i.test(t)) return { effects: [{ type: 'dauthiPlay' }], unhandled: [] };
  const dig = parseDig(t);
  let fm;
  if (dig) return { effects: [dig], unhandled: [] };
  // ---- v1.41: K'rrik deck ----
  // Nykthos: "Choose a color. Add an amount of mana of that color equal to your devotion to that color."
  if (/^choose a colou?r\. add an amount of mana of that colou?r equal to your devotion to that colou?r\.?$/i.test(t)) return { effects: [{ type: 'devotionMana' }], unhandled: [] };
  // Malakir Rebirth: "Choose target creature. You lose 2 life. Until end of turn, that creature gains 'When this creature dies, return it to the battlefield tapped under its owner's control.'"
  if ((fm = /^choose target creature\. you lose (\d+) life\. until end of turn, that creature gains "when (?:this creature|~) dies, return it to the battlefield tapped under its owner's control\.?"\.?$/i.exec(t))) return { effects: [{ type: 'rebirth', target: parseTarget('target creature') }, { type: 'loseLife', n: +fm[1], who: 'you' }], unhandled: [] };
  // Burning-Rune Demon: two different cards, an opponent picks which one goes to your hand (the other to the graveyard).
  // Myr Battlesphere: "You may tap X untapped Myr you control. If you do, ~ gets +X/+0 until end of turn and deals X damage to the player or planeswalker it's attacking."
  if ((fm = /^you may tap x untapped ([a-z]+?)s? you control\. if you do, ~ gets \+x\/\+0 until end of turn and deals x damage to the player or planeswalker it's attacking\.?$/i.exec(t))) return { effects: [{ type: 'tapXBoost', subtype: fm[1].toLowerCase() }], unhandled: [] };
  // Sarkhan, Fireblood +1: the draw only happens if a card was discarded.
  if (/^you may discard a card\. if you do, draw a card\.?$/i.test(t)) return { effects: [{ type: 'loot', draw: 1, discard: 1, discardFirst: true, may: true }], unhandled: [] };
  if (/^you may search your library for exactly two cards not named ~ that have different names\. if you do, reveal those cards\. an opponent chooses one of them\. put the chosen card into your hand and the other into your graveyard, then shuffle\.?$/i.test(t)) return { effects: [{ type: 'gifted2' }], unhandled: [] };
  // Inspiring Call (v1.73): "those creatures" are the ones with +1/+1 counters that were counted.
  if ((fm = /^draw a card for each creature you control with a \+1\/\+1 counter on it\. those creatures gain ([a-z ,]+?) until end of turn\.?$/i.exec(t))) return { effects: [{ type: 'draw', n: 'x', who: 'you', xCount: 'creature you control with a +1/+1 counter on it' }, { type: 'pump', p: '+0', t: '+0', keywords: kwList(fm[1].toLowerCase()), who: 'group', filter: { types: ['creature'], controller: 'you', counters: 'p1p1' } }], unhandled: [] };
  // Archdruid's Charm (v1.73): a creature or land card; a land goes onto the battlefield tapped, a creature to your hand.
  if ((fm = /^search your library for an? ([a-z]+) or ([a-z]+) card and reveal it\. put it onto the battlefield tapped if it's an? \2 card\. otherwise, put it into your hand\. then shuffle\.?$/i.exec(t))) return { effects: [{ type: 'tutor', filter: `${fm[1].toLowerCase()} or ${fm[2].toLowerCase()}`, dest: 'hand', toBattlefieldIf: fm[2].toLowerCase(), tapped: true }], unhandled: [] };
  // Victimize (v1.84): two creature cards from your graveyard (chosen first), sacrifice a creature, and if you do they return tapped.
  if ((fm = /^choose (two|three|\d+) target creature cards in your graveyard\. sacrifice a creature\. if you do, return the chosen cards to the battlefield( tapped)?\.?$/i.exec(t))) return { effects: [{ type: 'sacThenReanimate', n: fm[1].toLowerCase(), tapped: !!fm[2] }], unhandled: [] };
  // Descendants' Path (v1.84): reveal the top card; a creature card sharing a creature type with one of yours may be cast free, otherwise it goes to the bottom.
  if (/^reveal the top card of your library\. if it's a creature card that shares a creature type with a creature you control, you may cast it without paying its mana cost\. if you don't cast it, put (?:it|that card) on the bottom of your library\.?$/i.test(t)) return { effects: [{ type: 'revealCastShared' }], unhandled: [] };
  // Smothering Tithe (v1.84): "That player may pay {2}. If the player doesn't, you create a Treasure token."
  if ((fm = /^that player may pay \{(\d+)\}\. if (?:the player|that player|they) do(?:es)?n't, (.+?)\.?$/i.exec(t))) { const r = parseEffectText(fm[2], depth + 1); if (r.effects.length && !r.unhandled.length) return { effects: [{ type: 'unlessPays', n: +fm[1], effects: r.effects }], unhandled: [] }; }
  // Torment of Hailfire
  if (/^repeat the following process x times\. each opponent loses 3 life unless that player sacrifices a nonland permanent(?: of their choice)? or discards a card\.?$/i.test(t)) return { effects: [{ type: 'hailfire', n: 'x' }], unhandled: [] };
  // Necropotence: "Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step."
  if (/^exile the top card of your library face down\. put that card into your hand at the beginning of your next end step\.?$/i.test(t)) return { effects: [{ type: 'necro' }], unhandled: [] };
  // Cabal Ritual: "Add {B}{B}{B}. Threshold — Add {B}{B}{B}{B}{B} instead if there are seven or more cards in your graveyard."
  if ((fm = /^add ((?:\{[wubrgc]\})+)\.\s*threshold — add ((?:\{[wubrgc]\})+) instead if there are seven or more cards in your graveyard\.?$/i.exec(t))) {
    const sy = (q) => q.match(/\{([wubrgc])\}/gi).map((z) => z[1].toUpperCase());
    return { effects: [{ type: 'addMana', symbols: sy(fm[1]), thresholdSymbols: sy(fm[2]) }], unhandled: [] };
  }
  // Animate Dead (the whole enters-ability): reanimate a creature card from any graveyard with this Aura attached.
  if (/^(?:when ~ enters, )?if it's on the battlefield, it loses "enchant creature card in a graveyard".*return enchanted creature card to the battlefield under your control and attach ~ to it\b/i.test(t)) return { effects: [{ type: 'animateDead' }], unhandled: [] };
  // "Reveal that many cards from the top of your library. Put any number of Dinosaur creature cards from among them onto the battlefield and the rest …"
  if ((fm = /^reveal (that many|the top (\w+)|(\w+)) cards (?:from the top|of the top) of your library\. put (?:any number of|all) ([a-z ]+?) cards? (?:from among them|revealed this way) (onto the battlefield|into your hand) and the rest (on the bottom of your library|into your graveyard)[^.]*\.?$/i.exec(t.trim()) || /^reveal (that many|the top (\w+)|(\w+)) cards of your library\. put (?:any number of|all) ([a-z ]+?) cards? (?:from among them|revealed this way) (onto the battlefield|into your hand) and the rest (on the bottom of your library|into your graveyard)[^.]*\.?$/i.exec(t.trim()))) return { effects: [{ type: 'revealPut', n: /that many/i.test(fm[1]) ? '@amount' : wordToNum(fm[2] || fm[3]), filter: fm[4].toLowerCase(), dest: /battlefield/.test(fm[5]) ? 'battlefield' : 'hand', rest: /graveyard/.test(fm[6]) ? 'graveyard' : 'bottom' }], unhandled: [] };
  // "Reveal cards from the top of your library until you reveal a creature card. Put that card into your hand and the rest …"
  if ((fm = /^reveal cards from the top of your library until you reveal (?:a|an) ([a-z ]+?) card\. put (?:that card|it) (into your hand|onto the battlefield)(?: tapped)?(?:,)? and (?:put )?(?:all other cards revealed this way|the rest) (on the bottom of your library|into your graveyard)[^.]*\.?$/i.exec(t.trim()))) return { effects: [{ type: 'revealUntil', filter: fm[1].toLowerCase(), dest: /battlefield/.test(fm[2]) ? 'battlefield' : 'hand', rest: /graveyard/.test(fm[3]) ? 'graveyard' : 'bottom' }], unhandled: [] };
  if ((fm = /reveal the top (\w+) cards of your library\. an opponent separates those cards into two piles/i.exec(t))) return { effects: [{ type: 'dig', n: fm[1], take: 2, rest: 'graveyard', approx: 'piles' }], unhandled: [] };
  // Klauth: X mana where X is the total power of attacking creatures, spells only, kept until end of turn.
  if (/^add x mana in any combination of colou?rs, where x is the total power of attacking creatures\. spend this mana only to cast spells\. until end of turn, you don't lose this mana as steps and phases end\.?$/i.test(t)) return { effects: [{ type: 'addMana', n: 'x', xFrom: 'attackingPower', any: true, only: 'spell', keep: true }], unhandled: [] };
  // Scarlet Witch, Chaotic Avenger (v1.110): exile the top two face down, then cast a Hero or noncreature spell from among the cards she exiled, free.
  if ((fm = /^look at the top (\w+) cards of your library, then exile them face down\. then you may cast (?:a|an) ([a-z ]+?) spell from among cards exiled with ~ without paying its mana cost\.?$/i.exec(t))) return { effects: [{ type: 'scarletWitch', n: wordToNum(fm[1].toLowerCase(), 2), filter: fm[2].toLowerCase() }], unhandled: [] };
  // Gift of Immortality (v1.110): the creature comes back now, the Aura at the next end step attached to it.
  if (/^return that card to the battlefield under its owner's control\. return ~ to the battlefield attached to that creature at the beginning of the next end step\.?$/i.test(t)) return { effects: [{ type: 'returnDiedToBf' }, { type: 'auraBackAtEnd' }], unhandled: [] };
  // Heroic Sacrifice (v1.110): redirect all damage to you and your creatures to one creature this turn; when it dies, move its counters and draw.
  if (/^choose target creature you control\. until end of turn, all damage that would be dealt to you and creatures you control is dealt to the chosen creature instead(?: \(if it's still on the battlefield\))?\. when that creature dies this turn, put its counters on up to one target creature you control and draw a card\.?$/i.test(t)) return { effects: [{ type: 'heroicSacrifice', target: { types: ['creature'], controller: 'you', count: 1, upTo: false } }], unhandled: [] };
  // Photon, Mighty Marvel (v1.110): combat damage as mana of one colour, kept until end of turn.
  if (/^add that much mana of any one colou?r\. until end of turn, you don't lose this mana as steps and phases end\.?$/i.test(t)) return { effects: [{ type: 'addMana', n: 'x', xCount: '@amount', keep: true, oneColor: true }], unhandled: [] };
  // Sarkhan, Fireblood: "Add two mana in any combination of colors. Spend this mana only to cast Dragon spells."
  if ((fm = /^add (\w+) mana in any combination of colou?rs\. spend this mana only to cast ([a-z]+ )?spells\.?$/i.exec(t))) return { effects: [{ type: 'addMana', n: wordToNum(fm[1].toLowerCase(), 1), any: true, only: fm[2] ? fm[2].trim().toLowerCase() : 'spell' }], unhandled: [] };
  // Bebop, Skull & Crossbones (v1.78): "You may draw X cards, where X is the number of counters on Bebop. If you do, you lose X life."
  if (/^(?:you may )?draw x cards, where x is the number of counters on ~\. if you do, you lose x life\.?$/i.test(t)) return { effects: [{ type: 'draw', n: 'x', xCount: '@lastCountersAll', who: 'you' }, { type: 'loseLife', n: 'x', xCount: '@lastCountersAll', who: 'you' }], unhandled: [] };
  // O-Kagachi Made Manifest's attack trigger (three sentences that belong together).
  if (/^defending player chooses a nonland card in your graveyard\. return that card to your hand\. ~ gets \+x\/\+0 until end of turn, where x is the mana value of that card\.?$/i.test(t)) return { effects: [{ type: 'okagachi' }], unhandled: [] };
  // Unite the Coalition: "Choose five. You may choose the same mode more than once."
  if ((fm = /^choose (\w+)\. you may choose the same mode more than once\.?\s*•/i.exec(t))) {
    const [, ...rest] = t.split('•').map((x) => x.trim());
    const modes = rest.map((r) => ({ text: r, ...parseEffectText(r) }));
    return { effects: [{ type: 'modal', modes, pick: wordToNum(fm[1].toLowerCase(), 1), repeat: true }], unhandled: [] };
  }
  // v1.122: Spree — "+{2} — <mode>" lines: choose one or more, and each chosen mode adds its cost.
  { const lines = t.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    if (lines.length && lines.every((x) => /^\+ ?((?:\{[^}]+\})+) — /.test(x))) {
      const modes = lines.map((x) => { const mm = /^\+ ?((?:\{[^}]+\})+) — (.+)$/.exec(x); return { text: `${mm[1]} — ${mm[2]}`, cost: mm[1], ...parseEffectText(mm[2], depth + 1) }; });
      return { effects: [{ type: 'modal', modes, pick: -1, spree: true }], unhandled: [] };
    } }
  if (/^choose one\. [^•]+?, then —/i.test(t.trim())) return { effects: [], unhandled: [t.trim()] }; // v1.174: Common Black Removal: modes after another effect aren't supported
  if (/choose (one|two|three|one or more|one or both|any number)\b[^•]*•/i.test(t)) {
    const [head, ...rest] = t.split('•').map((s) => s.trim());
    // Named modes ("• Jump Kick — Destroy target artifact."): the name is flavour, the rules text follows the dash.
    const modes = rest.map((r) => ({ text: r, ...parseEffectText(r.replace(/^[A-Z][A-Za-z' ,!-]{0,32} — /, '')) }));
    const pick = /choose three/i.test(head) ? 3 : /choose two/i.test(head) ? 2 : /one or both|one or more|any number|choose both/i.test(head) ? -1 : 1;
    if (modes.length) return { effects: [{ type: 'modal', modes, pick, ...(/hasn't been chosen/i.test(head) ? { unique: true, ...(/hasn't been chosen this turn/i.test(head) ? { thisTurn: true } : {}) } : {}) }], unhandled: [] };
  }
  // v1.115: Samwise the Stouthearted — "Choose up to one target permanent card in your graveyard that was put there from the battlefield
  // this turn. Return it to your hand." is one instruction (the turn record knows which cards came from the battlefield this turn).
  { const sm = /^choose up to (one|two|three) target ([a-z ]+?) cards? in your graveyard that (?:was|were) put there from the battlefield this turn\. return (?:it|them|those cards) to your hand\.\s*(.*)$/i.exec(t);
    if (sm) { const r = sm[3] ? parseEffectText(sm[3], depth + 1) : { effects: [], unhandled: [] }; return { effects: [{ type: 'reanimate', filter: sm[2].toLowerCase(), dest: 'hand', from: 'you', count: wordToNum(sm[1].toLowerCase(), 1), may: true, fromBfTurn: true }, ...r.effects], unhandled: r.unhandled }; } }
  const starts = []; // v1.110: "If you do / When you do" sentences depend on the sentence before actually happening
  for (let s of splitSentences(t)) {
    const orig = s;
    starts.push({ at: effects.length, ifDo: /^(?:if|when) you do\b/i.test(s.trim()) });
    // Rule fixes can rewrite one sentence ("" means ignore it).
    const fix = depth < 2 ? fixFor(orig) : null;
    if (fix != null) { if (fix.trim()) { const r = parseEffectText(fix, depth + 1); effects.push(...r.effects); unhandled.push(...r.unhandled); } continue; }
    s = s.toLowerCase().replace(/\s{2,}/g, ' ').replace(/\.$/, '').replace(/^then,? /, '').replace(/^(if you do|you may|when you do)(,)? /, '').trim();
    s = s.replace(/^[a-z0-9'!, ]+ — /, '') // ability words: "ferocious — …", "metalcraft — …"
      .replace(/^at the beginning of the next turn's upkeep, /, '').replace(/,? at the beginning of the next turn's upkeep$/, '')
      .replace(/^you (draw|lose|sacrifice|search|return|exile|destroy|put|scry|surveil|mill|discard)\b/, '$1')
      .replace(/^(?:he|she) (deals|gets|gains|explores|fights)\b/, '~ $1').trim(); // v1.113: "he deals damage equal to …" (Smaug, Dáin)
    // v1.110: "You may have ~ deal 5 damage to any target" / "… have target player mill two cards": the same as "~ deals …".
    s = s.replace(/^(?:you may )?have (it|~|target (?:player|opponent|creature(?: you control)?)|that player|each opponent|each player|its controller|that creature|they) (deal|mill|lose|gain|draw|discard|sacrifice|return|fight|get|exile|put|create|search|shuffle)\b/, (z, who, v) => `${who} ${who === 'they' ? v : v + 's'}`);
    if (!s) continue;
    // v1.153: "Exile target … until ~ leaves the battlefield" (Banisher Priest, Pudgy Pig, Space Dumpster): the card comes back when this does.
    { const ul = /^(.*\bexile .+?) until ~ leaves the battlefield$/.exec(s); const r = ul && trySplit(ul[1]);
      if (r && r.some((e) => e.type === 'exile' || (e.type === 'perOppAct' && e.act === 'exile'))) { r.forEach((e) => { if (e.type === 'exile' || e.type === 'perOppAct') e.untilLeaves = true; }); effects.push(...r); continue; } }
    // v1.114: "Otherwise, <effect>" after an "If <condition>, …" sentence: the effect happens when the condition doesn't hold
    // ("If you win the flip, … Otherwise, …"). Specific "otherwise" rules (monarch, revealed card) still come first.
    { const om = /^otherwise, (.+)$/.exec(s); const prevS = starts[starts.length - 2]; const prevC = prevS && effects.length > prevS.at ? effects[prevS.at].cond : null;
      if (om && prevC && !parseOne(s) && effects.slice(prevS.at).every((e) => e.cond === prevC)) { const r = trySplit(om[1]); if (r) { r.forEach((e) => { e.cond = e.cond ? { k: 'all', of: [{ k: 'not', c: prevC }, e.cond] } : { k: 'not', c: prevC }; }); effects.push(...r); continue; } } }
    // "if you control …, <effect>": the effect happens only when the condition holds.
    let cond = null; let mc;
    // v1.86: "If <cond>, <effect> instead." replaces the sentence before it when the condition holds (Tragic Slip-style).
    // v1.140 (Power Blaster): "If you control artifacts named A, B, and C, ~ deals 10 damage to that permanent instead and 5 damage
    // to its controller." — the damage just before changes amount, and the controller of what it hit takes damage too.
    { const kc = /^if (.+), (?:it|~) deals (\d+) damage to that (?:permanent|creature|planeswalker) instead and (\d+) damage to its controller$/.exec(s);
      const kcond = kc && parseCond(kc[1]); const pv = effects[effects.length - 1];
      if (kcond && pv?.type === 'damage' && pv.target && !pv.nIf) { pv.nIf = { cond: kcond, n: kc[2] }; effects.push({ type: 'damage', n: kc[3], who: 'prevController', cond: kcond }); continue; } }
    let instead = false;
{ const ta = /^(create an? .*?tokens?.*? named .+?) that's tapped and attacking$/.exec(s); const r = ta && parseOne(ta[1]); if (r?.[0]?.type === 'token') { r[0].tapped = true; r[0].attacking = true; effects.push(...r); continue; } } // v1.158
    s = s.replace(/^(if [^,]+), instead (?:only )?(.+)$/, '$1, $2 instead'); // v1.115: "if seven or more creatures died this turn, instead you draw seven cards" (Tallyman)
    if (/^if .+, .+ instead$/.test(s) && effects.length) { instead = true; s = s.replace(/ instead$/, ''); }
    // v1.115: "Then discard a card unless you attacked this turn" (Chart a Course): the effect happens only when the condition doesn't hold;
    // "Create a 3/3 … token if an opponent lost 3 or more life this turn" (Davros): a condition written after the effect.
    if (!/^if /.test(s) && !parseOne(s)) {
      const um = /^(.+) (unless|if) (.+)$/.exec(s); const uc = um && parseCond(um[3]);
      const parts = uc ? trySplit(um[1].replace(/^you (draw|lose|discard|sacrifice|create|gain|return|exile|put)\b/, '$1')) : null;
      if (parts) { const c2 = um[2] === 'unless' ? { k: 'not', c: uc } : uc; parts.forEach((e) => { e.cond = e.cond ? { k: 'all', of: [e.cond, c2] } : c2; }); effects.push(...parts); continue; }
    }
    mc = /^if (.+?), (?:you may )?(.+)$/.exec(s);
    if (mc && /\bnamed /.test(mc[1])) { // v1.153: a name with a comma in it ("named Rita Repulsa, Space Witch"): split where the rest reads as an effect
      const bits = s.slice(3).split(', ');
      for (let k = 1; k < bits.length; k++) { const c1 = bits.slice(0, k).join(', '); const r1 = bits.slice(k).join(', ').replace(/^you may /, ''); if (parseCond(c1) && (trySplit(r1) || forEach(r1))) { mc = [s, c1, r1]; break; } }
    }
    if (mc && (cond = parseCond(mc[1]))) { s = mc[2]; const an = /^(equipped|enchanted) creature /.exec(mc[1]); if (an) s = s.replace(/ on it$/, ` on ${an[1]} creature`); else if (/^~ /.test(mc[1])) s = s.replace(/ on it$/, ' on ~'); } // v1.114: "it" is that creature
    else cond = null;
    // v1.131 (nightly): "If this spell was kicked, it deals 4 damage instead." (Burst Lightning) — the damage just before changes amount.
    { const kd = cond && instead && /^(?:it|~) deals (\d+|x) damage$/.exec(s); if (kd && effects[effects.length - 1]?.type === 'damage' && !effects[effects.length - 1].nIf) { effects[effects.length - 1].nIf = { cond, n: kd[1] }; continue; } }
    if (cond) { const parts = trySplit(s) || forEach(s) || equalToCount(s) || byAmount(s); if (parts) { parts.forEach((e) => { e.cond = cond; if (instead) e.insteadOfPrev = true; }); if (instead && parts[0]?.onPrev === undefined && effects[effects.length - 1]?.target && parts.length === 1 && !parts[0].target && !parts[0].who) parts[0].onPrev = true; effects.push(...parts); continue; } s = mc[0]; }
    if (instead) s = s + ' instead';
    let xCount = null; let mx; let xHalf = null;
    if ((mx = /,? where x is the number of (.+?) you control$/.exec(s))) { xCount = mx[1]; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is the number of cards in your hand$/.exec(s))) { xCount = '@hand'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is the sacrificed creature's power$/.exec(s))) { xCount = '@sacPower'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is (the number of .+|the greatest power among .+|the highest mana value among .+|the total power of .+|the (?:total )?amount of life .+ this turn|the greatest number of .+ this turn)$/.exec(s)) && countable(mx[1])) { xCount = mx[1]; s = s.slice(0, mx.index); } // v1.115: "the amount of life you gained this turn"
    else if ((mx = /,? where x is twice (the number of .+)$/.exec(s)) && countable(mx[1])) { xCount = mx[1]; s = s.slice(0, mx.index); xHalf = 'twice'; } // v1.113 (Siegfried)
    else if ((mx = /,? where x is your life total$/.exec(s))) { xCount = '@life'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is your devotion to (white|blue|black|red|green)$/.exec(s))) { xCount = '@devotion:' + COLOR_WORDS[mx[1]]; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is half the number of (.+?) you control, rounded (down|up)$/.exec(s))) { xCount = mx[1]; s = s.slice(0, mx.index); xHalf = mx[2]; }
    else if ((mx = /,? where x is (?:~'s|its) power plus its toughness$/.exec(s))) { xCount = '@selfPowerToughness'; s = s.slice(0, mx.index); } // v1.141: Ultrazord
    else if ((mx = /,? where x is (?:that creature's|its) power$/.exec(s))) { xCount = '@targetPower'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is (?:~|this creature)'s power$/.exec(s))) { xCount = '@selfPower'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is (?:~|this creature)'s toughness$/.exec(s))) { xCount = '@selfToughness'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is that spell's mana value$/.exec(s))) { xCount = '@spellMv'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is that (?:creature|enchantment|artifact|permanent|card|land)'s mana value$/.exec(s))) { xCount = '@prevMv'; s = s.slice(0, mx.index); } // v1.112: Aura Mutation, Hoard-Smelter Dragon
    else if ((mx = /,? where x is the number of opponents you attacked this turn$/.exec(s))) { xCount = '@oppsAttacked'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is the discarded card's mana value$/.exec(s))) { xCount = '@discardedMv'; s = s.slice(0, mx.index); }
    else if ((mx = /,? where x is the mana value of the permanent exiled this way$/.exec(s))) { xCount = '@exiledPermMv'; s = s.slice(0, mx.index); } // v1.171: Ruinous Intrusion
    else if ((mx = /,? where x is the exiled card's (power|toughness|mana value)$/.exec(s))) { xCount = { power: '@exiledPower', toughness: '@exiledToughness', 'mana value': '@exiledMv' }[mx[1]]; s = s.slice(0, mx.index); } // v1.115: Lobelia, Morbid Bloom
    else if ((mx = /,? where x is the total power of creatures goaded this way$/.exec(s))) { xCount = '@chosenPower'; s = s.slice(0, mx.index); }
    let xTc = null;
    if (!xCount && (mx = /,? where x is (the number of .+)$/.exec(s)) && (xTc = targetCount(mx[1]))) { xCount = xTc.phrase; s = s.slice(0, mx.index); }
    if (xCount) {
      const parts = trySplit(s);
      if (parts && xTc && parts.some((e) => e.target)) { unhandled.push(orig); continue; }
      if (parts) { parts.forEach((e, i) => { e.xCount = xCount; if (xHalf === 'twice') e.xTimes = 2; else if (xHalf) e.xHalf = xHalf; if (xTc) { e.xFor = 'target'; if (!i) e.target = xTc.target; } }); effects.push(...parts); } else unhandled.push(orig);
      continue;
    }
    // Split "X, then Y" and "X and Y" compound sentences when both halves parse.
    const parts = trySplit(s) || forEach(s) || forEachTheir(s) || equalToCount(s) || byAmount(s);
    if (parts) effects.push(...parts);
    else unhandled.push(orig);
  }
  for (let i = 1; i < effects.length; i++) {
    const e = effects[i]; const pv = effects[i - 1];
    if (e.insteadOfPrev && e.who === 'that' && pv.target?.playersOnly) e.who = 'prevPlayer'; // "that player mills ten cards instead": the target
    if (e.cond?.k === 'x' && e.cond.xc == null) { const src = effects.slice(0, i).reverse().find((q) => q.xCount); if (src && (src.xCount === '@spellSpent' || !String(src.xCount).startsWith('@'))) e.cond = { ...e.cond, xc: src.xCount }; } // "If X is 4 or more": the X of the sentence before
  }
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'mayPlay') {
    const before = effects.slice(0, i); const src = [...before].reverse().find((e) => ['exileGy', 'exile', 'impulse'].includes(e.type)); const { text0 } = effects[i]; delete effects[i].text0;
    if (src?.type === 'exileGy' || (src?.type === 'exile' && src.target)) continue;
    if (/\bcast\b/.test(text0) && src?.type !== 'impulse') { effects.splice(i--, 1); unhandled.push(text0); } else {
      // v1.164: "until end of turn" used to last until the end of your next turn, and "cast" also let you play a land.
      if (src?.type === 'impulse') { if (!effects[i].next) src.eot = true; if (/\bcast\b/.test(text0)) src.castOnly = true; }
      effects[i] = { type: 'noop' };
    }
  }
  // v1.170: "Untap ~. It gains hexproof …" (Trench Behemoth): it = this card.
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'pump' && effects[i].onPrev && effects[i - 1].type === 'untap' && effects[i - 1].who === 'self') { delete effects[i].onPrev; effects[i].who = 'self'; }
  // v1.164: "Put target creature card … onto the battlefield. It gains haste": it = the card that came back, not the card saying so.
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'pump' && effects[i].who === 'subject' && ((effects[i - 1].type === 'reanimate' && effects[i - 1].dest === 'battlefield') || (effects[i - 1].type === 'copyToken' && effects[i - 1].who === 'imprinted'))) { delete effects[i].who; effects[i].onCreated = true; }
  // "~ becomes a 3/2 creature. It's still a land. It can't be blocked this turn." (Creeping Tar Pit)
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'pump' && effects[i].onPrev && effects.slice(0, i).every((e) => ['animateSelf', 'noop'].includes(e.type)) && effects[0].type === 'animateSelf') { delete effects[i].onPrev; effects[i].who = 'self'; }
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'playExiled') { // it needs something that was exiled just before
    const { text0 } = effects[i]; delete effects[i].text0;
    const src = effects.slice(0, i).reverse().find((e) => ['exileTopOf', 'impulse', 'exileGy', 'exileSubjectGy', 'exileOwnGy', 'mill'].includes(e.type) || (e.type === 'searchOppLib' && e.dest === 'exile') || (e.type === 'exile' && e.target && !e.target.playersOnly));
    if (!src) { effects.splice(i--, 1); unhandled.push(text0); }
    else if (src.type === 'impulse' && !effects[i].anyMana && effects[i].until !== 'exiled') { if (effects[i].until === 'eot') src.eot = true; if (effects[i].castOnly) src.castOnly = true; effects[i] = { type: 'noop' }; } // the permission is part of "impulse"
    else if (src.type === 'mill') { if (effects[i].until === 'eot' && src.who === 'you') effects[i].milled = true; else { effects.splice(i--, 1); unhandled.push(text0); } }
  }
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'tokenHasMark') { // "It has trample, haste, and "…"" belongs to the token
    const pv = effects[i - 1]; const { text0, keywords, text: tt } = effects[i];
    if (pv?.type === 'token' && !pv.kind) { pv.keywords = [...new Set([...(pv.keywords || []), ...keywords])]; pv.text = [pv.text, tt].filter(Boolean).join('\n'); } else unhandled.push(text0);
    effects.splice(i--, 1);
  }
  // v1.159: "At the beginning of the next end step, sacrifice it. If you do, you gain life equal to its toughness." — all of it then, not now.
  if (/at the beginning of the next end step, sacrifice it\. if you do, you gain life equal to its toughness/i.test(text)) for (let i = 1; i < effects.length; i++) if (effects[i].type === 'gainLife' && effects[i].n === '@subjectToughness' && effects[i - 1].type === 'atEnd') { effects[i - 1].act = 'sacLife'; effects[i] = { type: 'noop' }; }
  for (let i = 0; i < starts.length; i++) {
    const { at, ifDo } = starts[i]; const end = starts[i + 1]?.at ?? effects.length;
    if (!ifDo || !at || !DID_SETTERS.has(effects[at - 1]?.type)) continue;
    for (let j = at; j < end; j++) effects[j].cond = effects[j].cond ? { k: 'all', of: [{ k: 'didIt' }, effects[j].cond] } : { k: 'didIt' };
  }
  // v1.133: the Enduring cycle — "If it was a creature, return it to the battlefield under its owner's control. It's an enchantment."
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'enduringMark' && effects[i - 1].type === 'returnExiled' && effects[i - 1].cond?.k === 'lastExiledType') { effects[i - 1] = { type: 'returnSelfEnduring' }; effects.splice(i--, 1); }
  // v1.132: "You may put a permanent card from among them into your hand." only follows a mill; anything else stays a Manual step.
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'milledToHand') { if (effects.slice(0, i).some((z) => z.type === 'mill')) delete effects[i].text; else { unhandled.push(effects[i].text); effects.splice(i--, 1); } }
  // v1.132: "Excess damage is dealt to that creature's controller instead." — the damage just before.
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'excessMark' && effects[i - 1].type === 'bite' && effects[i - 1].prevMine) effects[i - 1] = { type: 'damage', n: 'x', xCount: '@doerPower', target: effects[i - 1].target }; // v1.158
  for (let i = 1; i < effects.length; i++) if (effects[i].type === 'excessMark' && effects[i - 1].type === 'damage') { effects[i - 1].excessToCtl = true; effects.splice(i--, 1); }
  // v1.131: "Otherwise, put it into your graveyard." — the revealed top card that didn't go to hand goes to the graveyard.
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'elseGyMark') { const j = effects.slice(0, i).map((e) => e.type).lastIndexOf('topToHandIf'); if (j >= 0) { effects[j].elseGy = effects[i].may ? 'may' : true; effects[i].type = 'noop'; } else { effects.splice(i--, 1); unhandled.push('Otherwise, put it into your graveyard.'); } }
  // ---- v1.150 (nightly) marks, joined to the effect they belong to ----
  { const fix = (i, ok) => { if (!ok) unhandled.push(effects[i].text0 || ({ fbCostMark: 'The flashback cost is equal to its mana cost.', gyExileMark: 'If that spell would be put into your graveyard, exile it instead.', copyCardMark: 'Copy that card.', castCopyMark: 'You may cast the copy without paying its mana cost.', chooseColorMark: 'Choose a color.', chooseTargetMark: 'Choose target creature.', impulsePickMark: 'Choose one of them.', elseHandMark: "If you don't put the card onto the battlefield, put it into your hand." })[effects[i].type]); effects.splice(i, 1); };
    const before = (i, ty) => { for (let j = i - 1; j >= 0; j--) if (ty.includes(effects[j].type)) return j; return -1; };
    for (let i = 0; i < effects.length; i++) {
      const ty = effects[i].type; let j;
      if (ty === 'fbCostMark') { j = before(i, ['castFromGyThisTurn']); fix(i--, j >= 0 && effects[j].flashback); }
      else if (ty === 'tokensInsteadMark') { j = before(i, ['token']); const { n, cond: c2 } = effects[i]; if (j === i - 1 && !effects[j].cond) { const alt = { ...effects[j], n, cond: c2 }; effects[j].cond = { k: 'not', c: c2 }; effects[i] = alt; } else fix(i--, false); } // v1.166: Increasing Devotion
      else if (ty === 'counterBottomMark') { j = before(i, ['counter']); if (j >= 0) effects[j].toBottom = true; fix(i--, j >= 0); } // Spell Crumple
      else if (ty === 'threshBfMark') { j = before(i, ['reanimate']); if (j >= 0) effects[j].threshBf = true; fix(i--, j >= 0); } // Stitch Together
      else if (ty === 'copyAtTokenMark') { j = before(i, ['copySpell']); if (j >= 0) effects[j].atToken = true; fix(i--, j >= 0); } // v1.168
      else if (ty === 'gyExileMark') { j = before(i, ['castGyNow', 'castFromGyThisTurn', 'playExiled']); if (j >= 0) effects[j].exileAfter = true; fix(i--, j >= 0); }
      else if (ty === 'copyCardMark') { j = before(i, ['exileGy']); if (j >= 0) effects[j].copy = true; fix(i--, j >= 0); }
      else if (ty === 'copySpell' && effects[i].who === 'subject' && i > 0 && effects[i - 1].type === 'exileGy' && effects[i + 1]?.type === 'castCopyMark') { effects[i - 1].copy = true; effects.splice(i--, 1); }
      else if (ty === 'castCopyMark') { j = before(i, ['exileGy']); if (j >= 0) { effects[j].castCopy = true; delete effects[j].copy; } fix(i--, j >= 0); }
      else if (ty === 'chooseColorMark') { const k = effects.findIndex((e, q) => q > i && (e.protChosen || e.effect?.protChosen)); fix(i--, k > i); }
      else if (ty === 'chooseTargetMark') { const k = effects.findIndex((e, q) => q > i && e.onPrev && !e.target); if (k > i) { effects[k].target = effects[i].target; delete effects[k].onPrev; } fix(i--, k > i); }
      else if (ty === 'impulsePickMark') { j = i > 0 && effects[i - 1].type === 'impulse' && !effects[i - 1].noPlay ? i - 1 : -1; if (j >= 0) effects[j].pick = 1; fix(i--, j >= 0); }
      else if (ty === 'elseHandMark') { j = before(i, ['topToHandIf']); if (j >= 0) effects[j].elseHand = true; fix(i--, j >= 0); }
    }
    if (effects.some((e) => e.type === 'exileGy' && e.copy)) unhandled.push('Copy that card.'); }
  // v1.144 (nightly): "Exile the top card of your library. You may play it until the end of your next turn." (Clockwork Percussionist) —
  // the impulse before it already lasts that long; anywhere else the sentence stays a Manual step.
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'playItNextTurnMark') { if (i > 0 && effects[i - 1].type === 'impulse' && !effects[i - 1].noPlay) effects.splice(i--, 1); else { effects.splice(i--, 1); unhandled.push('You may play it until the end of your next turn.'); } }
  // v1.144 (nightly): "Look at the top four cards of your library." then (after another sentence's effect) "Put one of those cards into
  // your hand and the rest on the bottom of your library in any / a random order." (Prophetic Bolt, Creative Outburst, Machinate).
  for (let i = 0; i < effects.length; i++) if (effects[i].type === 'digTakeMark') { const j = effects.slice(0, i).map((e) => e.type).lastIndexOf('lookTop'); if (j >= 0) { const lt = effects[j]; effects[j] = { type: 'dig', n: lt.xCount ? 'x' : lt.n, ...(lt.xCount ? { xCount: lt.xCount } : {}), take: effects[i].take, filter: '', dest: 'hand', rest: 'bottom' }; effects.splice(i--, 1); } else { effects.splice(i--, 1); unhandled.push('Put one of those cards into your hand and the rest on the bottom of your library.'); } }
  // v1.130: "A creature destroyed this way can't be regenerated." — the destroy effects of this ability ignore regeneration.
  if (effects.some((e) => e.type === 'noRegenMark')) { const ds = effects.filter((e) => /^destroy/.test(e.type)); ds.forEach((e) => { e.noRegen = true; }); effects.forEach((e) => { if (e.type === 'noRegenMark') e.type = 'noop'; }); }
  // v1.112: "Create Ragavan, a legendary 2/1 … token. Ragavan enters tapped and attacking." — the token just created.
  for (let i = effects.length - 1; i >= 0; i--) if (effects[i].type === 'tokenAttacking') { const g = effects[i].grantText; if (i > 0 && effects[i - 1].type === 'token' && !effects[i - 1].kind) effects[i - 1] = g ? { ...effects[i - 1], text: [effects[i - 1].text, g].filter(Boolean).join('\n') } : { ...effects[i - 1], tapped: true, attacking: true }; else unhandled.push(g ? `They have "${g}"` : 'The token enters tapped and attacking.'); effects.splice(i, 1); }
  // "…instead" (Scute Swarm): the sentence before only happens when the condition doesn't hold.
  for (let i = effects.length - 1; i > 0; i--) if (effects[i].type === 'enterBonus' && ['reanimate', 'putFromHand'].includes(effects[i - 1].type)) { effects[i - 1] = { ...effects[i - 1], enterBonus: { subtype: effects[i].subtype, n: effects[i].n } }; effects.splice(i, 1); }
  // v1.115: an "If …, … instead" sentence replaces every effect of the sentence before it (was: only the one effect just before, so
  // "you draw a card and you lose 1 life. If seven or more …, instead you draw seven cards and you lose 7 life" mixed the two up).
  for (let si = 1; si < starts.length; si++) {
    const at = starts[si].at; const end = starts[si + 1]?.at ?? effects.length; const prevAt = starts[si - 1].at;
    const ins = effects.slice(at, end); if (!ins.length || !ins[0].insteadOfPrev || !ins[0].cond || at === prevAt) continue;
    const ic = ins[0].cond;
    for (let j = prevAt; j < at; j++) { const pv = effects[j]; pv.cond = pv.cond ? { k: 'all', of: [pv.cond, { k: 'not', c: ic }] } : { k: 'not', c: ic }; }
  }
  // v1.161: "Draw X cards, where X is … . ~ deals X damage …": the same X in the sentences after it (Balin, Loremaster).
  { const wx = /\bwhere X is\b/i.test(t) && (t.match(/\bwhere X is\b/gi) || []).length === 1 ? effects.findIndex((e) => e?.xCount) : -1; if (wx >= 0 && !effects[wx].xFor && !effects[wx].target) for (const e of effects.slice(wx + 1)) if (e.n === 'x' && !e.xCount && ['damage', 'gainLife', 'loseLife', 'draw', 'mill'].includes(e.type)) Object.assign(e, { xCount: effects[wx].xCount, ...(effects[wx].xTimes ? { xTimes: effects[wx].xTimes } : {}) }); }
  // v1.162: "You may pay {X}. … X can't be greater than the amount of life you gained this turn." (Shanna, Mortarion)
  { const ci = effects.findIndex((e) => e?.type === 'xCapMark'); if (ci >= 0) { const py = effects.find((e) => e.type === 'payOrStop' && /\{x\}/i.test(e.cost)); if (py) { py.xMax = effects[ci].cap; effects.splice(ci, 1); } else { effects.splice(ci, 1); unhandled.push("X can't be greater than that."); } } }
  fixCounts(effects, unhandled);
  // v1.164: "X damage, where X is <something nobody can count>" used to become 0 without a word.
  { const wx = /[^.]*, where x is [^.]*/i.exec(text); if (wx && depth === 0 && !/"(?:xCount|cap|powerOf|xFrom)"/.test(JSON.stringify(effects)) && effects.some((e) => e.n === 'x' || e.p === 'x' || /^[+-]x$/.test(String(e.p)))) { for (let i = 0; i < effects.length; i++) if (effects[i].n === 'x' || effects[i].p === 'x' || /^[+-]x$/.test(String(effects[i].p))) effects.splice(i--, 1); unhandled.push(wx[0].trim()); } }
  return { effects, unhandled };
}
// v1.160: a count the game can't do used to be a silent 0. Now "this way" amounts are looked up (js/parts.js), and anything
// that still can't be counted is a Manual step, so the card says so instead of quietly doing nothing.
function fixCounts(effects, unhandled) {
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i]; if (!e || typeof e !== 'object') continue;
    if (e.effect) { const in1 = [e.effect]; fixCounts(in1, unhandled); if (!in1.length) { effects.splice(i--, 1); continue; } }
    if (Array.isArray(e.effects)) fixCounts(e.effects, unhandled);
    const w = e.xCount; if (typeof w !== 'string' || w.startsWith('@') || countable(w) || countable(`${w} you control`) || (e.xFor && e.xFor !== 'self')) continue;
    const a = amountPart(w);
    if (a) { Object.assign(e, a); if (e.xMul > 1 && a.xCount !== '@sacThisWay') { e.xTimes = (e.xTimes || 1) * e.xMul; } if (a.xCount !== '@sacThisWay') delete e.xMul; continue; }
    if (/^(other )?[a-z]+s?$/.test(w) || KNOWN_COUNTS.has(w)) continue;
    unhandled.push(`(count) ${w}`); effects.splice(i--, 1);
  }
}
const KNOWN_COUNTS = new Set();

// v1.110: "… life / damage / tokens / counters equal to <a count>" → the same sentence with X, X bound to the count
// (Malakir Bloodwitch "Each opponent loses life equal to the number of Vampires you control", Krenko, Tin Street Kingpin).
function equalToCount(s) {
  // v1.113: "~ deals damage equal to its power to that player" (Gleeful Arsonist), "… equal to the number of creature tokens you
  // control to target opponent" (Caesar), "… equal to twice its power to another target creature" (Duggan): the count in the middle.
  let mx = /^(.+?) deals damage equal to (.+?) to ((?:any|another|each|target|that|up to)\b.*)$/.exec(s);
  if (mx) mx = [mx[0], `${mx[1]} deals damage to ${mx[3]}`, mx[2]];
  // "Put a number of +1/+1 counters equal to ~'s power on up to one other target creature" (Szarel, Maester Seymour)
  else if ((mx = /^put a number of ([+-]1\/[+-]1 counters) equal to (.+?) on ((?:up to one |another |other |each )?(?:other )?target .+|~|each .+)$/.exec(s))) mx = [mx[0], `put a number of ${mx[1]} on ${mx[3]}`, mx[2]];
  else mx = /^(.+?) equal to (the number of .+|the greatest power among .+|the greatest toughness among .+|the highest mana value among .+|the total power of .+|the sacrificed creature's power|(?:twice )?(?:~'s|its) power)$/.exec(s);
  if (!mx) return null;
  // "its power": this card's when the sentence is about ~ ("~ deals damage equal to its power"); otherwise the object the
  // ability is about (the creature targeted earlier, the trigger's creature, or this card) — Threefold Thunderhulk, Rapacious Guest.
  const twice = /^twice /.test(mx[2]); const cnt = mx[2].replace(/^twice /, '');
  const tc = !twice && !countable(cnt) ? targetCount(cnt) : null;
  const xc = cnt === "the sacrificed creature's power" ? '@sacPower' : cnt === "~'s power" ? '@selfPower' : cnt === 'its power' ? (/^~ /.test(s) ? '@selfPower' : /^it /.test(s) ? '@doerPower' : '@itsPower') : !twice && countable(cnt) ? cnt : tc ? tc.phrase : null;
  if (!xc) return null;
  const head = mx[1].replace(/\b(gains?|loses?|pays?) life(?=$| and )/, '$1 x life').replace(/\bcreate a number of (.+? tokens?(?: with [a-z, ]+)?)$/, 'create x $1')
    .replace(/\bdeals? damage to (.+)$/, (z, w) => z.replace(/damage to .+$/, `x damage to ${w}`)).replace(/\bput a number of ([+-]1\/[+-]1 counters on .+)$/, 'put x $1').replace(/\b(mills?|draws?|discards?) cards(?=$| and )/, '$1 x cards');
  const parts = head !== mx[1] ? trySplit(head) : null;
  if (!parts || !parts.some((e) => e.n === 'x')) return null;
  if (tc && parts.some((e) => e.target)) return null;
  let tgtSet = false;
  for (const e of parts) if (e.n === 'x' && !e.xCount) { e.xCount = xc; if (twice) e.xTimes = 2; if (tc) { e.xFor = 'target'; if (!tgtSet) { e.target = tc.target; tgtSet = true; } } }
  return parts;
}

// v1.158: the HOW MANY part read on its own (js/parts.js): "…, where X is A", "… equal to A", "… for each A".
// The rest of the sentence is read as usual with X in it, and must really use X; otherwise nothing is guessed (null).
function byAmount(s) {
  let m; if (/^it endures\b/.test(s)) return null; // that creature endures, not this one
  const usesX = (e) => e && (e.n === 'x' || /^[+-]?x$/.test(String(e.p)) || /^[+-]?x$/.test(String(e.t)));
  const put = (list, a) => { if (!list || !list.some(usesX) || list.some((e) => usesX(e) && e.xCount)) return null; for (const e of list) if (usesX(e)) Object.assign(e, a); return list; };
  if (/\beach\b.* (?:it|them)?/.test(s) && /\b(?:its|that creature's|that card's) (?:toughness|power|mana value)$/.test(s) && !/^(?:~|it|when|you|target)\b/.test(s)) return null; // "on each other creature equal to that creature's toughness": a different number for each one
  const mine = (a, head) => { // "~ deals damage equal to its toughness": this card's own, not the target's
    if (!a) return null; const own = /^~ (?:deals|gets|gains)\b/.test(head) && /\bits /.test(s); if (/^it /.test(head) && /^@its(Power|Toughness)$/.test(a.xCount)) return { ...a, xCount: a.xCount.replace('@its', '@doer') }; // "it deals …": the creature the sentence before was about
    return own && a.xCount === '@itsToughness' ? { ...a, xCount: '@selfToughness' } : own && a.xCount === '@itsPower' ? { ...a, xCount: '@selfPower' } : a; };
  if ((m = /^(.+?),? where x is (.+)$/.exec(s))) return put(amountPart(m[2]) && trySplit(m[1]), amountPart(m[2]));
  if ((m = /^(.+?) for each (.+)$/.exec(s))) {
    const a = amountPart(m[2]); const base = a && !a.xAdd && !a.xTimes && parseOne(m[1]); if (!base || base.length !== 1 || base[0].xCount || base[0].n === 'x') return null;
    const k = typeof base[0].n === 'number' ? base[0].n : wordToNum(String(base[0].n ?? ''), 0);
    return k ? [{ ...base[0], n: 'x', ...a, ...(k > 1 ? { xTimes: k } : {}) }] : null;
  }
  let head; let words;
  if ((m = /^(.+?) deals damage equal to (.+?) to ((?:any|another|each|target|that|up to|you)\b.*)$/.exec(s))) { head = `${m[1]} deals x damage to ${m[3]}`; words = m[2]; }
  else if ((m = /^put a number of (.+? counters) equal to (.+?) on (~|(?:up to one |another |other |each )?(?:other )?target .+|each .+)$/.exec(s))) { head = `put x ${m[1]} on ${m[3]}`; words = m[2]; }
  else if ((m = /^(.+?) equal to (.+)$/.exec(s))) {
    words = m[2];
    head = m[1].replace(/\b(gains?|loses?) life$/, '$1 x life').replace(/\bcreate a number of (.+? tokens?(?: with [a-z, ]+)?)$/, 'create x $1').replace(/\bdeals? damage to (.+)$/, (z, w) => z.replace(/damage to .+$/, `x damage to ${w}`))
      .replace(/\bput a number of (.+? counters on .+)$/, 'put x $1').replace(/\b(mills?|draws?|discards?) (?:a number of )?cards$/, '$1 x cards');
    if (head === m[1]) return null;
  } else return null;
  const a = mine(amountPart(words), head); return a && put(trySplit(head), a);
}

// Effects that record whether they happened (Game.lastDid), so a following "If you do, …" can depend on them.
const DID_SETTERS = new Set(['payEnergy', 'handToBottom', 'forage', 'sacOrDiscard', 'exert', 'bounceOwn', 'sacOwn', 'exileOwnGy', 'removeCounterFrom', 'kinship', 'blight', 'processExile', 'exileNamed', 'exileSelfGy', 'behold']);

// "<effect> for each <thing>": multiply a one-off effect by a count.
// Counts the engine knows how to compute (Game.countFor).
// What the game can count lives in js/counts.js (v1.65), shared with Game.countFor.
export { countable };
// v1.114: "for each flip you win", "for each coin that comes up heads": counted from this ability's last flips.
const FLIP_COUNTS = { 'flip you win': '@flipsWon', 'flip you won': '@flipsWon', 'flip you lose': '@flipsLost', 'flip you lost': '@flipsLost', 'coin that comes up heads': '@flipsWon', 'coin that comes up tails': '@flipsLost' };
function forEach(s) {
  const fl = /^(?:for each (flip you w[io]n|flip you los[te]|coin that comes up (?:heads|tails)), (.+)|(.+?) for each (flip you w[io]n|flip you los[te]|coin that comes up (?:heads|tails)))$/.exec(s);
  if (fl) {
    const base = parseOne(fl[2] || fl[3]); if (!base || base.length !== 1 || base[0].xCount || base[0].n === 'x') return null;
    const e = base[0]; const k = typeof e.n === 'number' ? e.n : wordToNum(String(e.n ?? 'one'), 0);
    if (e.type === 'extraTurn' || e.n == null) return [{ type: 'repeat', n: 'x', xCount: FLIP_COUNTS[fl[1] || fl[4]], effect: e }];
    return k ? [{ ...e, n: 'x', xCount: FLIP_COUNTS[fl[1] || fl[4]], xMul: k }] : null;
  }
  // v1.115: "For each spell you've cast this turn, create a 1/2 … token" (Murmuration): the same as "… for each …".
  { const lm = /^for each ([^,]+), (.+)$/.exec(s); if (lm && countable(lm[1]) && !/ for each /.test(lm[2])) return forEach(`${lm[2]} for each ${lm[1]}`); }
  const m = /^(.+?) for each (.+)$/.exec(s);
  // v1.115: "create a Treasure token for each artifact they control" (Hoard Hauler): "they" is the player the trigger is about.
  if (m && !countable(m[2]) && /\bthey control$/.test(m[2]) && countable(m[2].replace(/\bthey control$/, 'you control'))) { const b = parseOne(m[1]); const e = b?.length === 1 ? b[0] : null; const k = e && typeof e.n !== 'number' ? wordToNum(String(e.n ?? ''), 0) : e?.n; if (e && k && !e.xCount && e.n !== 'x' && !e.target) return [{ ...e, n: 'x', xCount: m[2].replace(/\bthey control$/, 'you control'), xMul: k, xFor: 'that' }]; }
  const tc = m && !countable(m[2]) ? targetCount(m[2]) : null;
  if (!m || (!countable(m[2]) && !tc)) return null;
  const base = parseOne(m[1]);
  if (!base || base.length !== 1 || base[0].xCount) return null;
  const e = base[0]; const k = typeof e.n === 'number' ? e.n : wordToNum(String(e.n ?? ''), 0);
  if (!k || e.n === 'x') return null;
  if (tc) return e.target ? null : [{ ...e, n: 'x', xCount: tc.phrase, xMul: k, xFor: 'target', target: tc.target }];
  if (e.target?.controller === 'that' && /^(?:opponent|player)$/.test(m[2])) return null; // v1.169: "for each opponent, … that player controls" is one target per player, never one target
  return [{ ...e, n: 'x', xCount: m[2], xMul: k }];
}
// v1.113: "Defending player loses 1 life for each card in their graveyard" (Guiltfeeder): "their" is that player's.
function forEachTheir(s) {
  const m = /^(defending player|that player|target player|target opponent) (.+?) for each (.+)$/.exec(s);
  if (!m || !/\b(their|they control)\b/.test(m[3])) return null;
  const mine = m[3].replace(/\btheir\b/g, 'your').replace(/\bthey control\b/g, 'you control');
  if (!countable(mine)) return null;
  const base = parseOne(`${m[1]} ${m[2]}`);
  if (!base || base.length !== 1 || base[0].xCount || base[0].n === 'x') return null;
  const e = base[0]; const k = typeof e.n === 'number' ? e.n : wordToNum(String(e.n ?? ''), 0);
  const who = { 'defending player': 'defending', 'that player': 'that' }[m[1]] || 'target';
  return k ? [{ ...e, n: 'x', xCount: mine, xMul: k, xFor: who }] : null;
}
// v1.113: a count about a targeted player — "tapped creature target opponent controls" (Theft of Dreams), "cards in target
// opponent's hand" (Recurring Insight), "creature cards in target player's graveyard" (Corpse Augur): counted from that player's side.
function targetCount(phrase) {
  const m = /^(?:the number of )?(.+?) (target (player|opponent) controls|in target (player|opponent)'s (hand|graveyard))$/.exec(phrase);
  if (!m) return null;
  const mine = m[3] ? `${m[1]} you control` : `${m[1]} in your ${m[5]}`;
  if (!countable(mine)) return null;
  return { phrase: mine, target: { playersOnly: true, opponentOnly: (m[3] || m[4]) === 'opponent', count: 1 } };
}

// Conditions for "if …, <effect>" sentences and intervening-if triggers.
// ---- Sliver Swarm / Turtle Power! review (v35) ----
// "…its controller may draw a card" (Synapse Sliver, Brood Sliver): the Sliver's controller does it.
rule(/^its controller may (.+)$/, (m) => { const e = parseOne(m[1]); return e ? e.map((x) => ({ ...x, forPlayer: 'subjectCtl' })) : null; });
rule(/^creatures that aren't of the chosen type get ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpNotChosen', p: m[1], t: m[2] }));
rule(/^each player chooses a creature type$/, () => ({ type: 'eachChooseType' }));
rule(/^destroy all creatures that aren't of a type chosen this way$/, () => ({ type: 'destroyNotChosen' }));
rule(/^each player may shuffle their hand and graveyard into their library\. each player who shuffled draws seven cards$|^each player may shuffle their hand and graveyard into their library$/, () => ({ type: 'windfallish' }));
rule(/^each player discards their hand, then draws cards equal to the greatest number of cards a player discarded this way$/, () => ({ type: 'windfall' }));
rule(/^look at the top (\w+) cards of your library$/, (m) => ({ type: 'lookTop', n: wordToNum(m[1], 1) }));
rule(/^(?:you may )?play (?:it|that card) until the end of your next turn$/, () => ({ type: 'playItNextTurnMark' })); // v1.144 (nightly)
rule(/^(?:you may )?exert ~$/, () => ({ type: 'exert', may: true })); // v1.144 (nightly): it won't untap during your next untap step
rule(/^put (one|two|three) of (?:them|those cards) into your hand and the rest on the bottom of your library in (?:a random|any) order$/, (m) => ({ type: 'digTakeMark', take: wordToNum(m[1], 1) })); // v1.144 (nightly): joined to the "look at" before it
rule(/^(?:you may )?reveal any number of (?:creature )?cards of the chosen type from among them and put the revealed cards into your hand$/, () => ({ type: 'takeLooked', chosen: true }));
// Descendants' Fury
rule(/^(?:you may )?sacrifice one of them$/, () => ({ type: 'descFury' }));
rule(/^reveal cards from the top of your library until you reveal a creature card that shares a creature type with the sacrificed creature$/, () => ({ type: 'noop' }));
rule(/^put that card onto the battlefield and the rest on the bottom of your library in a random order$/, () => ({ type: 'noop' }));
rule(/^regenerate (target .+)$/, (m) => ({ type: 'regen', target: parseTarget(m[1]) }));
rule(/^defending player loses (\d+|x) life$/, (m) => ({ type: 'loseLife', who: 'defending', n: m[1] === 'x' ? 'x' : +m[1] }));
rule(/^(.+) if you're the monarch$/, (m) => { const e = parseOne(m[1]); return e ? e.map((x) => ({ ...x, cond: { k: 'monarch' } })) : null; });
rule(/^otherwise, you become the monarch$/, () => ({ type: 'monarch', cond: { k: 'notMonarch' } }));
rule(/^(?:it|~) deals that much damage to (target .+|any target)$/, (m) => ({ type: 'damage', n: 'x', xCount: '@amount', fromSubject: true, target: parseTarget(m[1] === 'any target' ? 'any target' : m[1]) }));
rule(/^~ deals that much damage to (target .+)$/, (m) => ({ type: 'damage', n: 'x', xCount: '@amount', target: parseTarget(m[1]) }));
// Irma, Part-Time Mutant: becomes a copy (keeping her name and this trigger), then gets a +1/+1 counter (irmaCopy adds it).
rule(/^~ becomes a copy of up to one other target creature you control, except (?:her|his|its) name is ~ and (?:she|he|it) has this ability$/, () => ({ type: 'irmaCopy', target: { types: ['creature'], controller: 'you', count: 1, upTo: true, other: true } }));
// v1.110: "put a +1/+1 counter on him/her" is the card itself (Hercules; Irma's copy no longer adds its own counter).
rule(/^(?:then )?put a \+1\/\+1 counter on (?:her|him)$/, () => ({ type: 'counters', n: 1, who: 'self' }));
// Hercules (v1.110): "put that many +1/+1 counters on him" (the damage dealt).
rule(/^put that many \+1\/\+1 counters on (?:~|him|her|it)$/, () => ({ type: 'counters', n: 'x', xCount: '@amount', who: 'self' }));
// Hawkeye, Trick Shot (v1.110): "it deals damage equal to the number of Heroes you control to any target" (it = the creature that entered).
rule(/^(?:it|~|that creature) deals damage equal to the number of ([a-z]+) you control to (any target|target .+)$/, (m) => { const t = parseTarget(m[2]); return t ? { type: 'damage', n: 'x', xCount: PLURALS[m[1]] || m[1].replace(/s$/, ''), target: t } : null; });
// Daredevil (v1.110): "If that card is a Hero card, ~ gets +2/+1 until end of turn." (the card just exiled)
rule(/^if that card is (?:a|an) ([a-z ]+?) card, (.+)$/, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1) + '.', 2); if (r.unhandled.length || !r.effects.length) return null; return r.effects.map((e) => ({ ...e, cond: { k: 'lastExiledType', what: m[1] } })); });
// Photon (v1.110): "add that much mana of any one color. Until end of turn, you don't lose this mana as steps and phases end."
rule(/^add that much mana of any one colou?r$/, () => ({ type: 'addMana', n: 'x', xCount: '@amount', oneColor: true }));
// Foot Chopper: "…you may sacrifice it. If you do, draw cards equal to its power."
rule(/^draw cards equal to (?:its|that creature's|the sacrificed creature's) power$/, () => ({ type: 'draw', n: 'x', xCount: '@sacPower', cond: { k: 'didIt' } }));
// ---- The Ur-Dragon (Draconic Domination) review (v36) ----
rule(/^(?:then )?(?:you may )?put a permanent card from your hand onto the battlefield$/, () => ({ type: 'putFromHand', filter: 'permanent', land: true })); // v1.172: a land card is a permanent card too
rule(/^draw that many cards$/, () => ({ type: 'draw', n: 'x', xCount: '@attackingSubtype' }));
rule(/^choose a colou?r, then that player reveals their hand and discards all cards of that colou?r$/, () => ({ type: 'discardColor', who: 'that' }));
rule(/^untap all nonland permanents you control$/, () => ({ type: 'untapAll', who: 'you', nonland: true }));
rule(/^each opponent attacking that player untaps all nonland permanents they control$/, () => ({ type: 'untapAll', who: 'attacker', nonland: true }));
rule(/^each opponent attacking that player does the same$/, () => ({ type: 'sameForAttackers' }));
rule(/^choose a nonland permanent you don't control, then each other player chooses a nonland permanent they don't control that hasn't been chosen this way$/, () => ({ type: 'fortunateFew' }));
rule(/^destroy all other nonland permanents$/, () => ({ type: 'noop' }));
rule(/^each player other than its controller creates a token that's a copy of it$/, () => ({ type: 'copyForOthers' }));
rule(/^untap all attacking creatures and after this phase, there is an additional combat phase$/, () => [{ type: 'untapAttackers' }, { type: 'extraCombat' }]);
// v1.121: Hydroid Krasis — "you gain half X life and draw half X cards. Round down each time."
rule(/^you gain half x life and draw half x cards$/, () => [{ type: 'gainLife', n: 'x', xHalf: 'down' }, { type: 'draw', n: 'x', who: 'you', xHalf: 'down' }]);
rule(/^round down each time$/, () => ({ type: 'noop' }));
// v1.121: Pemmin's Aura — "Enchanted creature gets +1/-1 or -1/+1 until end of turn." (the controller picks one)
rule(/^(enchanted|equipped) creature gets ([+-]\d+)\/([+-]\d+) or ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpEither', a: [m[2], m[3]], b: [m[4], m[5]] }));
// v1.121: Finale of Revelation — "shuffle your graveyard into your library".
rule(/^shuffle your graveyard into your library$/, () => ({ type: 'shuffleGyIntoLib' }));
// v1.122: Ancient Brass Dragon — after a d20 roll, creature cards from any graveyards with total mana value up to the result.
rule(/^(?:when you do, )?put any number of target creature cards with total mana value x or less from graveyards onto the battlefield under your control, where x is the result$/, () => ({ type: 'reanimateTotalMv' }));
// v1.122: Emergence Zone / Winding Canyons — "You may cast [creature] spells this turn as though they had flash."
rule(/^(?:you may )?cast (creature )?spells this turn as though they had flash$/, (m) => ({ type: 'flashThisTurn', creature: !!m[1] }));
// v1.122 (The Dungeon deck): Mindslicer, Sensei's Divining Top, Sudden Spoiling.
rule(/^each player discards their hand$/, () => ({ type: 'discardHandAll' }));
rule(/^(?:draw a card, then )?put ~ on top of its owner's library$/, (m) => (/^draw/.test(m[0]) ? [{ type: 'draw', n: 1, who: 'you' }, { type: 'selfToTop' }] : { type: 'selfToTop' }));
rule(/^until end of turn, creatures target player controls lose all abilities and have base power and toughness (\d+)\/(\d+)$/, (m) => ({ type: 'spoilAll', p: +m[1], t: +m[2], target: { playersOnly: true, count: 1 } }));
rule(/^(if you cast it, )?you gain protection from everything until your next turn$/, (m) => ({ type: 'protEverything', ifCast: !!m[1] })); // v1.122: The One Ring
rule(/^an opponent gains control of ~$/, () => ({ type: 'giveSelfToOpponent' })); // v1.122: Wishclaw Talisman
// v1.122: Yawgmoth's Will (the exile part is done by the same effect, for this turn).
rule(/^(?:until end of turn, )?(?:you may )?play lands and cast spells from your graveyard(?: this turn)?$/, () => ({ type: 'yawgWill' }));
rule(/^if a card would be put into your graveyard from anywhere this turn, exile that card instead$/, () => ({ type: 'noop' }));
rule(/^(?:you may )?exile an? (nonartifact, nonland|nonland|[a-z]+) card from your hand$/, (m) => ({ type: 'imprintFromHand', filter: m[1] })); // v1.122: Chrome Mox (imprint)
// v1.122: Urza's Saga — chapters that give it an ability; chapter III's cheap-artifact tutor.
rule(/^~ gains "(.+)"$/, (m) => ({ type: 'selfGainsText', text: m[1].replace(/'/g, '"').replace(/^\{t\}/, '{T}').replace(/\{c\}/g, '{C}') }));
rule(/^search your library for an artifact card with mana cost \{0\} or \{1\}, put it onto the battlefield, then shuffle$/, () => ({ type: 'tutor', filter: 'artifact', dest: 'battlefield', maxMv: 1 }));
rule(/^until end of turn, lands you control gain "sacrifice (?:~|this land): add \{b\}\.?"$/, () => ({ type: 'rainOfFilth' })); // v1.122: Rain of Filth
// v1.122: Karn, the Great Creator; Tezzeret, Cruel Captain; Mastermind's Acquisition.
rule(/^until your next turn, (up to one target noncreature artifact) becomes an artifact creature with power and toughness each equal to its mana value$/, (m) => ({ type: 'animateMv', target: parseTarget(m[1]) }));
rule(/^put a card you own from outside the game into your hand$/, () => ({ type: 'outsideGame' }));
rule(/^if it's an artifact creature, put a \+1\/\+1 counter on it$/, () => ({ type: 'counterIfArtCreature' }));
rule(/^you get an emblem with "at the beginning of combat on your turn, put three \+1\/\+1 counters on target artifact you control\. if it's not a creature, it becomes a 0\/0 robot artifact creature\.?"$/, () => ({ type: 'emblem', emblem: 'tezzCombat', text: 'At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it\'s not a creature, it becomes a 0/0 Robot artifact creature.' }));
// v1.128 (Pantlaza deck) effects.
rule(/^create a green fungus dinosaur creature token with base power and toughness each equal to the total power of those creatures$/, () => ({ type: 'skullsporeToken' }));
rule(/^if you exiled a (land|nonland) card this way, (create .+)$/, (m) => { const r = parseOne(m[2]); return r ? { type: 'ifExiledType', land: m[1] === 'land', effects: r } : null; });
rule(/^put target card with mana value x exiled with ~ into its owner's graveyard$/, () => ({ type: 'exiledWithToGy' }));
rule(/^exile the top card of each player's library, then (?:you may )?cast any number of spells from among those cards without paying their mana costs$/, () => ({ type: 'etali' }));
rule(/^they get that many poison counters$/, () => ({ type: 'poisonThat' }));
rule(/^create a tapped and attacking x\/x green dinosaur creature token with trample, where x is the greatest power among other attacking creatures$/, () => ({ type: 'ghaltaToken' }));
rule(/^put any number of (creature|land|artifact|permanent) cards from your hand onto the battlefield$/, (m) => ({ type: 'putFromHandAny', filter: m[1] }));
rule(/^~ deals (\d+) damage to it$/, (m) => ({ type: 'dmgSubject', n: +m[1] }));
rule(/^if an? ([a-z]+) is dealt damage this way, ~ gets ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpIfSubjectSub', sub: m[1], p: m[2], t: m[3] }));
rule(/^(?:you may )?have it become a copy of (another target ([a-z]+) you control), except its name is ~ and it has this ability$/, (m) => ({ type: 'becomeCopyKeep', target: parseTarget(m[1]) }));
rule(/^if it's not a token, create a token that's a copy of it, except it's an artifact in addition to its other types$/, () => ({ type: 'tokenCopySelfArtifact' }));
rule(/^if you cast it from your hand, (.+)$/, (m) => { const r = parseOne(m[1]); return r ? { type: 'ifCastFromHand', effects: r } : null; });
rule(/^deal that much to a non-([a-z]+) target$/, (m) => ({ type: 'subjectDealsAmount', notSub: m[1], target: parseTarget('any target') }));
rule(/^return target creature card of the chosen type from your graveyard to the battlefield with a finality counter on it$/, () => ({ type: 'rubble' }));
rule(/^for each opponent, up to one target noncreature artifact they control becomes a 0\/4 wall artifact creature with defender for as long as you control ~$/, () => ({ type: 'wallify' }));
rule(/^target creature you control deals damage equal to its power to each other creature and each opponent$/, () => ({ type: 'ignition', target: parseTarget('target creature you control') }));

// ---- v1.129 (nightly): shared wordings ----
// Divided damage (rule 601.2d): "~ deals 4 damage divided as you choose among any number of targets" (Pyrotechnics),
// "among one or two targets" (Forked Bolt), "among one, two, or three targets" (Arc Lightning), "among any number of
// target creatures" (Fire Covenant). Each target gets at least 1; the split kills what it can first (see engine).
rule(/^(?:~|it) deals (\d+|x) damage divided (?:as you choose |evenly )?among (any number of|one or two|one, two, or three|one, two, three, or four) (targets|target creatures|target creatures and\/or planeswalkers|target creatures and\/or players)( your opponents control)?$/, (m) => {
  const n = m[1] === 'x' ? 'x' : +m[1];
  const k = /four/.test(m[2]) ? 4 : /three/.test(m[2]) ? 3 : /two/.test(m[2]) ? 2 : n;
  const base = m[3] === 'targets' || /players/.test(m[3]) ? parseTarget('any target') : /planeswalkers/.test(m[3]) ? { ...parseTarget('target creature'), types: ['creature', 'planeswalker'] } : parseTarget('target creature');
  if (/players/.test(m[3])) base.types = ['creature'];
  if (m[4]) { if (!/^target creatures(?! and\/or players)/.test(m[3])) return null; base.controller = parseTarget('target creature an opponent controls').controller; } // v1.172: Dragonlord Atarka
  return { type: 'damage', n, divided: true, target: { ...base, count: k, upTo: true, min: 1 } };
});
// "Regenerate it." (Boon of Erebos, Necrobite) — the creature an earlier sentence chose.
rule(/^regenerate (?:it|that creature)$/, () => ({ type: 'regen', onPrev: true }));
// Tolarian Winds, Soratami Seer: "Discard all the cards in your hand, then draw that many cards."
rule(/^discard all the cards in your hand, then draw that many cards$/, () => ({ type: 'wheelSelf', n: 'that many' }));
// Downdraft, Canopy Claws: "Target creature loses flying until end of turn." (any printed keywords)
rule(/^(target creature|target creature an opponent controls|target creature you don't control|target creature with flying) loses ([a-z ,]+?) until end of turn$/, (m) => { const k = kwList(m[2]); return k.length && k.length === m[2].replace(/ and /g, ', ').split(/,\s*/).length ? { type: 'loseKw', kws: k, target: parseTarget(m[1]) } : null; });
// Barl's Cage, Sleeper Dart: "Target creature doesn't untap during its controller's next untap step."
rule(/^(target (?:tapped )?(?:creature|artifact|land|permanent)(?: an opponent controls)?) doesn't untap during its controller's next untap step$/, (m) => ({ type: 'skipNextUntap', target: parseTarget(m[1]) }));
// Countermand, Glacial Grasp: "Its controller mills four cards." (the countered spell's / targeted permanent's controller)
rule(new RegExp(`^its controller mills ${NUM} cards?$`), (m) => ({ type: 'mill', n: m[1], who: 'itsCtl' }));
// Alluring Scent, Bloodscent: "All creatures able to block target creature this turn do so."
rule(/^all creatures able to block (target creature(?: you control)?) this turn do so$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['lure'], target: parseTarget(m[1]) }));
// Dwell on the Past, Krosan Reclamation: "Target player shuffles up to four target cards from their graveyard into their library."
rule(/^target player shuffles up to (one|two|three|four|five|\d+) target cards from their graveyard into their library$/, (m) => ({ type: 'shuffleGyCards', n: wordToNum(m[1]), target: { playersOnly: true, count: 1 } }));
// Telepathic Spies: "Look at target opponent's hand." Dewdrop Spy: "Look at the top card of target player's library."
rule(/^look at target opponent's hand$/, () => ({ type: 'lookHand', target: { playersOnly: true, opponentOnly: true, count: 1 } }));
rule(/^(?:you may )?put that card into (?:their|that player's|its owner's) graveyard$/, () => ({ type: 'millTopMay' })); // v1.153: Rita Repulsa, after "look at the top card of target player's library"
rule(/^look at the top card of target (player|opponent)'s library$/, (m) => ({ type: 'lookTopOf', target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1 } }));
// Elvish Berserker, Gang of Elk: "It gets +1/+1 until end of turn for each creature blocking it." (after "becomes blocked")
rule(/^(?:it|~) gets \+(\d+)\/\+(\d+) until end of turn for each creature blocking it$/, (m) => (m[2] !== '0' && m[1] !== m[2] ? null : { type: 'pump', p: '+x', t: m[2] === '0' ? '+0' : '+x', keywords: [], who: 'subject', xCount: '@blockers', ...(+m[1] > 1 ? { xTimes: +m[1] } : {}) }));
// Jinx, Reef Shaman: "Target land becomes the basic land type of your choice until end of turn." (it taps for that colour only)
rule(/^(target land|target nonbasic land) becomes the basic land type of your choice until end of turn$/, (m) => ({ type: 'landTypeEot', target: parseTarget(m[1]) }));
// Mistform Dreamer: "~ becomes the creature type of your choice until end of turn." (it loses its other creature types)
rule(/^(~|target creature) becomes the creature type of your choice until end of turn$/, (m) => ({ type: 'typeEot', ...(m[1] === '~' ? { onSelf: true } : { target: parseTarget(m[1]) }) }));
// Meditate, Chronatog: "You skip your next turn."
rule(/^you skip your next turn$/, () => ({ type: 'skipTurn' }));
// Maze of Ith: "Prevent all combat damage that would be dealt to and dealt by that creature this turn."
rule(/^prevent all combat damage that would be dealt to and dealt by (that creature|it|target creature|target attacking creature) this turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['fogbank'], ...(/target/.test(m[1]) ? { target: parseTarget(m[1]) } : { onPrev: true }) }));

// ---- v1.130 (nightly): shared wordings ----
// Loyal Gyrfalcon: "~ loses defender until end of turn." Mobile Fort: "~ gets +3/-1 until end of turn and can attack this turn as
// though it didn't have defender."
rule(/^~ loses ([a-z ,]+?) until end of turn$/, (m) => { const k = kwList(m[1]); return k.length && k.length === m[1].replace(/ and /g, ', ').split(/,\s*/).length ? { type: 'loseKw', kws: k, onSelf: true } : null; });
rule(/^~ gets ([+-]\d+)\/([+-]\d+) until end of turn and can attack this turn as though it didn't have defender$/, (m) => [{ type: 'pump', p: m[1], t: m[2], keywords: [], who: 'self' }, { type: 'loseKw', kws: ['defender'], onSelf: true }]);
// Mounted Archers: "~ can block an additional creature this turn."
rule(/^~ can block an additional creature this turn$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['extrablock'], who: 'self' }));
// Assassin's Strike: "Destroy target creature. Its controller discards a card."
rule(new RegExp(`^its controller discards ${NUM} cards?$`), (m) => ({ type: 'discard', n: m[1], who: 'prevController' }));
// Avenge, Fumigate: "You gain 1 life for each creature destroyed this way."
rule(/^you gain (\d+) life for each creature destroyed this way$/, (m) => ({ type: 'gainLife', n: 'x', who: 'you', xCount: '@destroyed', ...(+m[1] > 1 ? { xTimes: +m[1] } : {}) }));
// Dwarven Vigilantes, Floral Spuzzem: "If you do, ~ assigns no combat damage this turn." Fend Off, Safeguard: "Prevent all combat
// damage that would be dealt by target creature this turn."
rule(/^~ assigns no combat damage this turn$/, () => ({ type: 'noCombatDmg', onSelf: true }));
rule(/^prevent all combat damage that would be dealt by (target creature|target attacking creature|target blocking creature|that creature|it|~) this turn$/, (m) => ({ type: 'noCombatDmg', ...(/target/.test(m[1]) ? { target: parseTarget(m[1]) } : m[1] === '~' ? { onSelf: true } : { onThat: true }) }));
// Ohran Viper, Tangle Asp: "Destroy that creature at end of combat." Wall of Tears, Scrappy Bruiser: "Return that creature to its
// owner's hand at end of combat."
rule(/^destroy (that creature|it) at end of combat$/, () => ({ type: 'eocAct', act: 'destroy' }));
rule(/^return (that creature|it) to its owner's hand at end of combat$/, () => ({ type: 'eocAct', act: 'bounce' }));
// Gravebind, Furnace Brood: "Target creature can't be regenerated this turn." Damn, Soul Rend: "A creature destroyed this way can't
// be regenerated." (the destroy before it ignores regeneration shields)
rule(/^(target creature) can't be regenerated this turn$/, (m) => ({ type: 'noRegenTurn', target: parseTarget(m[1]) }));
rule(/^(?:a creature|creatures|permanents) destroyed this way can't be regenerated$|^(?:they|it|those creatures) can't be regenerated(?: this turn)?$|^that creature can't be regenerated$/, () => ({ type: 'noRegenMark' }));
// Gustcloak Runner: "Whenever ~ becomes blocked, you may untap it and remove it from combat."
rule(/^untap (it|~) and remove it from combat$/, () => ({ type: 'untapRemoveCombat' }));
// Oust: "Put target creature into its owner's library second from the top." Run Behind: "Target creature's owner puts it on their
// choice of the top or bottom of their library." Civic Guildmage: "Put target creature you control on top of its owner's library."
rule(/^put (target (?:creature|nonland permanent|permanent|artifact|enchantment)) into its owner's library just beneath the top x cards of that library$/, (m) => ({ type: 'tuck', top: true, nthX: true, target: parseTarget(m[1]) })); // v1.165: Unexpectedly Absent
rule(/^put (target (?:creature|nonland permanent|attacking creature)(?: you control)?) into its owner's library (second|third) from the top$/, (m) => ({ type: 'tuck', top: true, nth: m[2] === 'third' ? 3 : 2, target: parseTarget(m[1]) }));
// v1.131: Run Ashore, Moonsnare Prototype — "The owner of target nonland permanent puts it on the top or bottom of their library."
rule(/^the owner of (target (?:creature|nonland permanent|artifact|creature or planeswalker|permanent)) puts it on (?:their choice of )?the top or bottom of their library$/, (m) => ({ type: 'tuck', top: true, ownerChoice: true, target: parseTarget(m[1]) }));
rule(/^(target (?:creature|nonland permanent|artifact|creature or planeswalker))'s owner puts it on (?:their choice of )?the top or bottom of their library$/, (m) => ({ type: 'tuck', top: true, ownerChoice: true, target: parseTarget(m[1]) }));
rule(/^put (target creature you control) on top of its owner's library$/, (m) => ({ type: 'tuck', top: true, target: parseTarget(m[1]) }));
// Scrabbling Claws: "Target player exiles a card from their graveyard." Mindmelter: "Target opponent exiles a card from their hand."
rule(new RegExp(`^(target player|target opponent|each opponent|each player) exiles ${NUM} cards? from their (graveyard|hand)$`), (m) => ({ type: 'playerExile', n: m[2], zone: m[3], who: m[1].startsWith('target') ? 'target' : m[1] === 'each opponent' ? 'eachOpponent' : 'each', ...(m[1].startsWith('target') ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 } } : {}) }));
// Dreamwinder, Tidal Warrior: "Target land becomes an Island until end of turn."
rule(/^(target land|target nonbasic land) becomes an? (plains|island|swamp|mountain|forest) until end of turn$/, (m) => ({ type: 'landTypeEot', col: { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' }[m[2]], target: parseTarget(m[1]) }));
// Golgari Charm, Wrap in Vigor: "Regenerate each creature you control."
rule(/^regenerate each creature you control$/, () => ({ type: 'regen', who: 'allMine' }));
// Havoc, Sheoldred, the Apocalypse, Mai: "they lose 2 life" (the player the trigger is about).
rule(new RegExp(`^they lose ${NUM} life$`), (m) => ({ type: 'loseLife', n: m[1], who: 'that' }));
// Gaze of Adamaro, Sudden Impact: "~ deals damage to target player equal to the number of cards in that player's hand."
rule(/^~ deals damage to (target player|target opponent) equal to the number of cards in that player's hand$/, (m) => ({ type: 'damage', n: 'x', xCount: '@targetHand', target: { ...parseTarget(m[1]), playersOnly: true } }));
// Demonic Pact, Glorious End: "You lose the game."
rule(/^(?:you )?lose the game$/, () => ({ type: 'loseGameSelf' }));
// Cruel Bargain, Infernal Contract: "You lose half your life, rounded up."
rule(/^(you |each opponent |each player |target player |target opponent |)loses? half (?:your|their) life, rounded (up|down)$/, (m) => ({ type: 'loseHalfLife', up: m[2] === 'up', who: ['you ', ''].includes(m[1]) ? 'you' : m[1] === 'each opponent ' ? 'eachOpponent' : m[1] === 'each player ' ? 'each' : 'target', ...(m[1].startsWith('target') ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent ', count: 1 } } : {}) }));
// Arc Blade, Cyclical Evolution: "Exile ~ with three time counters on it." (the spell goes to exile suspended instead of the graveyard)
rule(new RegExp(`^exile ~ with ${NUM} time counters? on it$`), (m) => ({ type: 'suspendSelf', n: m[1] }));
// Kinship (Ink Dissolver, Mudbutton Clanger): "If it shares a creature type with ~, you may reveal it. If you do, …"
rule(/^if it shares a creature type with ~, (?:you may )?reveal it$/, () => ({ type: 'kinship' }));
// Leaf-Crowned Elder: "If you do, you may play that card without paying its mana cost." (the revealed top card)
rule(/^(?:you may )?play that card without paying its mana cost$/, () => ({ type: 'playRevealedFree' }));
// Genesis Effect, Saurian Explorer: 'Create a tapped Planet land token named New Planet with "{T}: Add one mana of any color."'
rule(/^create (a|an|one|two) (tapped )?(?:([a-z]+) )?land tokens? named ([a-z' ]+?) with "([^"]+)"$/, (m) => { const cap = (w) => w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return { type: 'token', n: m[1], tapped: !!m[2], name: cap(m[4]), sf: { name: cap(m[4]), type_line: `Token Land${m[3] ? ` — ${cap(m[3])}` : ''}`, oracle_text: m[5].replace(/\{t\}/g, '{T}').replace(/^[a-z{]/, (c) => c.toUpperCase()).replace(/add one mana/, 'Add one mana'), colors: [] } }; });
// Dockworker Drone, Broodguard Elite: "When this creature dies, put its counters on target creature you control." (the counters it had)
rule(/^put its counters on (target creature you control|target creature|target artifact creature you control|target creature or vehicle you control)$/, (m) => ({ type: 'putLastCounters', target: parseTarget(m[1]) }));
// Comet Crawler, Glorifier of Suffering: "You may sacrifice another creature or artifact."
rule(/^sacrifice (another|a|an) (creature or artifact|artifact or creature)$/, (m) => ({ type: 'sacOwn', filter: 'artifact or creature', other: m[1] === 'another' }));

// ---- v1.131 (nightly): shared wordings ----
// Blight N (Lorwyn Eclipsed): put N -1/-1 counters on a creature you control. "You may blight 1. If you do, …" (Dream Seizer).
rule(new RegExp(`^(you may )?blight ${NUM}$`), (m) => ({ type: 'blight', n: m[2], may: !!m[1] }));
// Recruit: draw a card, then discard a card; if you discarded a nonland card, create a 1/1 white Human Soldier token.
rule(/^recruit$/, () => ({ type: 'recruit' }));
// Processors (Mind Raker, Ruin Processor): "You may put a card an opponent owns from exile into that player's graveyard."
rule(/^(?:you may )?put a card an opponent owns from exile into that player's graveyard$/, () => ({ type: 'processExile' }));
// Masticore, Coral Net: "Sacrifice ~ unless you discard a card."
rule(/^sacrifice (?:~|this creature|it) unless you discard a card$/, () => ({ type: 'sacUnlessDiscard' }));
// Neurok Familiar, Bloodline Shaman: "…put it into your hand. Otherwise, put it into your graveyard." (the revealed top card)
rule(/^otherwise, put (?:it|that card) into your graveyard$/, () => ({ type: 'elseGyMark' }));
// v1.144 (nightly): Archghoul of Thraben, Sarinth Steelseeker — "If you don't put the card into your hand, you may put it into your graveyard."
rule(/^if you don't put the card into your hand, you may put it into your graveyard$/, () => ({ type: 'elseGyMark', may: true }));
// Blood Operative, Gigapede: "If you do, return ~ to your hand." (from the graveyard)
rule(/^return ~ (?:from your graveyard )?to your hand$/, () => ({ type: 'returnSelf', dest: 'hand' }));
// Endure N (Tarkir: Dragonstorm): "It endures 3." — +1/+1 counters on it, or an N/N white Spirit token if it isn't on the battlefield.
rule(new RegExp(`^(?:~|it) endures ${NUM}$`), (m) => ({ type: 'endure', n: m[1] }));
// Bespoke Battlewagon, Capenna Express: "~ becomes an artifact creature until end of turn." (a Vehicle, as if crewed)
rule(/^~ becomes an artifact creature until end of turn$/, () => ({ type: 'vehicleAnimate' }));
// Masticore relatives: "sacrifice it unless you discard a card at random" (Balduvian Horde), "unless you discard a land card" (Fallow Wurm).
rule(/^sacrifice (?:~|this creature|it) unless you discard (a card at random|a land card|an? [a-z]+ card)$/, (m) => ({ type: 'sacUnlessDiscard', ...(/random/.test(m[1]) ? { random: true } : { filter: m[1].replace(/^an? /, '').replace(/ card$/, '') }) }));
// Chimeric Idol: "Tap all lands you control." Thundermare: "Tap all other creatures."
rule(/^tap all (lands|creatures|artifacts) you control$/, (m) => ({ type: 'tapAllWhat', what: m[1].replace(/s$/, ''), mine: true }));
rule(/^tap all other creatures$/, () => ({ type: 'tapAllWhat', what: 'creature', other: true }));
rule(/^tap all creatures without (flying|horsemanship|reach)$/, (m) => ({ type: 'tapAllWhat', what: 'creature', noKw: m[1] })); // v1.135: Deluge, Aboshan
// Blessed Wind, Magister Sphinx: "Target player's life total becomes 20."
// v1.165: Arbiter of Knollridge — "Each player's life total becomes the highest life total among all players."
rule(/^each player's life total becomes the (highest|lowest) life total among all players$/, (m) => ({ type: 'setLife', n: 0, who: 'each', amongAll: m[1] }));
rule(new RegExp(`^(target player|target opponent|your|each player)(?:'s)? life total becomes ${NUM}$`), (m) => ({ type: 'setLife', n: m[2], who: m[1] === 'your' ? 'you' : m[1] === 'each player' ? 'each' : 'target', ...(m[1].startsWith('target') ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1, types: [] } } : {}) }));
// Ionize: "Counter target spell. ~ deals 2 damage to that spell's controller."
rule(new RegExp(`^~ deals ${NUM} damage to that spell's controller$`), (m) => ({ type: 'damage', n: m[1], who: 'counteredCtl' }));
// Chandra's Outrage: "~ deals 4 damage to target creature and 2 damage to that creature's controller."
rule(new RegExp(`^~ deals ${NUM} damage to (target creature|target creature an opponent controls|target creature or planeswalker) and ${NUM} damage to (?:that creature's|that permanent's|its) controller$`), (m) => [{ type: 'damage', n: m[1], target: parseTarget(m[2]) }, { type: 'damage', n: m[3], who: 'prevController' }]);
// Turf Wound: "Target player can't play lands this turn."
rule(/^(target player|target opponent|each opponent) can't play lands this turn$/, (m) => ({ type: 'noLandsTurn', who: m[1] === 'each opponent' ? 'eachOpponent' : 'target', ...(m[1].startsWith('target') ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1, types: [] } } : {}) }));
// Irresistible Prey: "Target creature must be blocked this turn if able."
rule(/^(target creature(?: you control)?) must be blocked this turn if able$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['mustbeblocked'], target: parseTarget(m[1]) }));
// Chittering Rats: "Target opponent puts a card from their hand on top of their library."
rule(/^(target opponent|target player|each opponent) puts a card from their hand on top of their library$/, (m) => ({ type: 'handToTop', who: m[1] === 'each opponent' ? 'eachOpponent' : 'target', ...(m[1].startsWith('target') ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1, types: [] } } : {}) }));
// Restock, Nostalgic Dreams: "Return two target cards from your graveyard to your hand."
rule(/^return (two|three|four|five) target ((?:instant |sorcery |instant or sorcery |artifact |enchantment |land )?)cards from your graveyard to your hand$/, (m) => ({ type: 'regrowMany', max: wordToNum(m[1], 2), exact: true, filter: m[2].trim().replace(/ or /g, '|') }));

// ---- v1.132 (nightly): shared wordings ----
// Ambush Krotiq: "Return another creature you control to its owner's hand." Aviary Mechanic / Temur Sabertooth: "You may return another …"
rule(/^(you may )?return another (creature|permanent|artifact|land|enchantment) you control to its owner's hand$/, (m) => ({ type: 'bounceOwn', filter: m[2], other: true, may: !!m[1] }));
// Azorius Charm, Whisk Away: "Put target attacking or blocking creature on top of its owner's library."
rule(/^put (target (?:attacking or blocking|attacking|blocking|tapped) creature) on top of its owner's library$/, (m) => ({ type: 'tuck', top: true, target: parseTarget(m[1]) }));
// Change of Heart, Netter en-Dal: "Target creature can't attack this turn." / "can't block this turn".
rule(/^(target creature(?: an opponent controls| you don't control)?) can't (attack|block) this turn$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'pump', p: '+0', t: '+0', keywords: [m[2] === 'attack' ? 'noattack' : 'cantblock'], target: t }; });
// Blitz Hellion, Lightning Shrieker: "At the beginning of the end step, ~'s owner shuffles it into their library."
// v1.165: Oblation, Ominous Cemetery — "The owner of target nonland permanent shuffles it into their library, then draws two cards." / "Target creature's owner shuffles it into their library."
rule(new RegExp(`^(?:the owner of (target [^,]+?)|(target [^,]+?)'s owner) shuffles it into their library(?:, then draws ${NUM} cards?)?$`), (m) => ({ type: 'tuck', shuffle: true, ownerDraws: m[3] ? wordToNum(m[3], 1) : 0, target: parseTarget(m[1] || m[2]) }));
rule(/^~'s owner shuffles it into their library$/, () => ({ type: 'shuffleSelfIntoLibrary', fromBf: true }));
// Avarice Amulet, Humble Defector: "Target opponent gains control of ~."
rule(/^target opponent gains control of ~$/, () => ({ type: 'giveSelfToOpponent', target: { playersOnly: true, opponentOnly: true, count: 1 } }));
// Bontu's Last Reckoning: "Lands you control don't untap during your next untap step."
rule(/^lands you control don't untap during your next untap step$/, () => ({ type: 'landsNoUntapNext' }));
// Casting of Bones, Soldevi Sage: "Draw three cards, then discard one of them."
rule(new RegExp(`^draw ${NUM} cards, then discard ${NUM} of them$`), (m) => ({ type: 'loot', draw: m[1], discard: m[2] }));
// Ancient Kavu: "~ becomes colorless until end of turn." Caldera Kavu: "~ becomes the color of your choice until end of turn."
// Cerulean Wisps: "Target creature becomes blue until end of turn."
rule(/^(~|target creature|target permanent) becomes (colorless|white|blue|black|red|green|the color of your choice|the color or colors of your choice) until end of turn$/, (m) => ({ type: 'colorEOT', color: m[2] === 'colorless' ? '' : /your choice/.test(m[2]) ? 'choice' : { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]], ...(m[1] === '~' ? { onSelf: true } : { target: parseTarget(m[1]) }) }));

// Grafted Growth, Seven-Tail Mentor: "Put a +1/+1 counter on target creature or Vehicle you control."
rule(new RegExp(`^put ${NUM} (\\+1/\\+1|-1/-1) counters? on target creature or vehicle you control$`), (m) => ({ type: 'counters', n: m[1], ...(m[2] === '-1/-1' ? { kind: 'm1m1' } : {}), target: { ...parseTarget('target creature you control'), orSub: 'vehicle' } }));
// Appeal to Eirdu: "One or two target creatures each get +2/+1 until end of turn."
rule(/^one or two target creatures( you control)? each get ([+-]\d+)\/([+-]\d+)(?: and gain ([a-z ,]+?))? until end of turn$/, (m) => ({ type: 'pump', p: m[2], t: m[3], keywords: kwList(m[4]), target: { ...parseTarget(`up to two target creatures${m[1] || ''}`), min: 1 } }));
// Brightling, Endling: "~ gets +1/-1 or -1/+1 until end of turn."
rule(/^~ gets ([+-]\d+)\/([+-]\d+) or ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpEither', self: true, a: [m[1], m[2]], b: [m[3], m[4]] }));
// Forage (Bloomburrow): exile three cards from your graveyard or sacrifice a Food. "You may forage. If you do / When you do, …"
rule(/^(you may )?forage$/, (m) => ({ type: 'forage', may: !!m[1] }));
// Architects of Will, Portent: "Look at the top three cards of target player's library, then put them back in any order."
rule(new RegExp(`^look at the top ${NUM} cards of target player's library,? then put them back in any order$`), (m) => ({ type: 'natSelect', n: m[1], noShuffle: true, target: { playersOnly: true, count: 1 } }));
// Abiding Grace: "Return target creature card with mana value 1 from your graveyard to the battlefield."
rule(/^(?:you may )?return target (.*?)card with mana value (\d+|x) from your graveyard to (your hand|the battlefield)$/, (m) => ({ type: 'reanimate', filter: m[1].trim() || 'card', exactCmc: m[2] === 'x' ? 'x' : +m[2], dest: m[3].includes('hand') ? 'hand' : 'battlefield', from: 'you' }));

// Clockwork Beetle: "Whenever ~ attacks or blocks, remove a +1/+1 counter from it at end of combat."
rule(/^remove a \+1\/\+1 counter from (?:it|~) at end of combat$/, () => ({ type: 'p1p1OffEOC' }));
// Cast into the Fire: "~ deals 1 damage to each of up to two target creatures." Meteor Blast: "~ deals 4 damage to each of X targets."
rule(new RegExp(`^~ deals ${NUM} damage to each of (up to )?${NUM} (targets|target creatures(?: and/or planeswalkers)?|target creatures your opponents control|target creatures an opponent controls)$`), (m) => {
  const any = m[4] === 'targets'; const t = any ? { types: ['creature', 'planeswalker', 'battle'], controller: null, any: true, players: true } : parseTarget(`target ${m[4].replace(/^target /, '')}`);
  return t && { type: 'damage', n: m[1], target: { ...t, count: m[3] === 'x' ? 'x' : wordToNum(m[3], 1), upTo: !!m[2] } }; });
// Avaricious Dragon, Heightened Awareness: "At the beginning of your draw step, draw an additional card."
rule(/^draw an additional card$/, () => ({ type: 'draw', n: 1, who: 'you' }));
// Flame Spill: "Excess damage is dealt to that creature's controller instead."
rule(/^excess damage is dealt to that creature's controller instead$/, () => ({ type: 'excessMark' }));
// Flaring Pain: "Damage can't be prevented this turn."
rule(/^damage can't be prevented this turn$/, () => ({ type: 'noPreventTurn' }));

// ---- v1.133 (nightly): shared wordings ----
// Battalion Foot Soldier, Andromedan Automatons: "You may search your library for any number of cards named ~, reveal them, put them into your hand, then shuffle."
rule(/^(?:you may )?search your library for any number of cards named ~, reveal them, put them into your hand, then shuffle$/, () => ({ type: 'tutor', filter: '', dest: 'hand', named: true, anyNumber: true }));
// Homeward Path, Brooding Saurian: "Each player gains control of all creatures they own."
rule(/^each player gains control of all creatures they own$/, () => ({ type: 'homeward' }));
// Filthy Cur, Emberwilde Caliph: "Whenever ~ is dealt damage / deals damage, you lose that much life." Jackal Pup: "… it deals that much damage to you."
rule(/^(?:it|~) deals that much damage to you$/, () => ({ type: 'damage', who: 'you', n: 'x', xCount: '@amount' }));
// Honor the Fallen, Crypt Incursion: "You gain 3 life for each card exiled this way."
rule(/^you gain (\d+) life for each card exiled this way$/, (m) => ({ type: 'gainLife', n: 'x', who: 'you', xCount: '@exiledN', ...(+m[1] > 1 ? { xTimes: +m[1] } : {}) }));
// Dueling Coach, Patron of the Valiant: "Put a +1/+1 counter on each creature you control with a +1/+1 counter on it."
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each creature you control with a \\+1/\\+1 counter on it$`), (m) => ({ type: 'counters', n: m[1], who: 'allYours', withCounter: 'p1p1' }));
// Emrakul / Kozilek / Ulamog (the originals): "When ~ is put into a graveyard from anywhere, its owner shuffles their graveyard into their library."
rule(/^its owner shuffles their graveyard into their library$/, () => ({ type: 'shuffleGyIntoLib', owner: true }));
// Phantom Wings, Ghostly Wings: "Return enchanted creature to its owner's hand."
rule(/^return (?:enchanted|equipped) creature to its owner's hand$/, () => ({ type: 'bounce', onAttached: true }));
// Hornet Cannon, Old Hob: "Create a … token … Destroy it at the beginning of the next end step."
rule(/^destroy (?:it|that token|those tokens|them) at the beginning of the next end step$/, () => ({ type: 'atEnd', act: 'destroy', onCreated: true }));
// Fire Prophecy, Manhole Missile: "You may put a card from your hand on the bottom of your library. If you do, draw a card."
rule(/^(you may )?put a card from your hand on the bottom of your library$/, (m) => ({ type: 'handToBottom', may: !!m[1] }));
// Fog Elemental, Dorothea: "When ~ attacks or blocks, sacrifice it at end of combat."
rule(/^sacrifice ~ at end of combat$/, () => ({ type: 'sacSelfEOC' }));
rule(/^return ~ to its owner's hand at end of combat$/, () => ({ type: 'bounceSelfEOC' })); // v1.135: Phantom Whelp, Quicksilver Behemoth
// Invulnerability, Haazda Shield Mate: "The next time a source of your choice would deal damage to you this turn, prevent that damage."
// The source is chosen when its damage arrives (like the Circles of Protection here): the next damage to you this turn is prevented.
rule(/^the next time a source of your choice would deal damage to you this turn, prevent that damage$/, () => ({ type: 'copShield', color: 'any' }));
// Doublecast, Chandra the Firebrand: "When you cast your next instant or sorcery spell this turn, copy that spell."
rule(/^when you cast your next instant or sorcery spell this turn, copy that spell$/, () => ({ type: 'nextISCopy' }));
// Enduring Curiosity & co.: "When ~ dies, if it was a creature, return it to the battlefield under its owner's control. It's an enchantment."
rule(/^if it was a creature, return it to the battlefield under its owner's control$/, () => ({ type: 'returnSelfEnduring' }));
rule(/^it's an enchantment$/, () => ({ type: 'enduringMark' }));
// Flaying Tendrils, Cry of the Carnarium: "If a creature would die this turn, exile it instead."
rule(/^if a creature would die this turn, exile it instead$/, () => ({ type: 'exileDyingTurn' }));
// Deftblade Elite, Moonlight Geist: "Prevent all combat damage that would be dealt to and dealt by ~ this turn."
// v1.135: Djeru's Resolve, Harvestguard Alseids, Gideon Jura: "Prevent all damage that would be dealt to it / target creature / him this turn."
rule(/^prevent all damage that would be dealt to (it|him|her|~|that creature|target creature|target creature you control|another target creature) this turn$/, (m) => ({ type: 'pump', p: '+0', t: '+0', keywords: ['nodmgto'], ...(/target/.test(m[1]) ? { target: parseTarget(m[1]) } : /^(him|her|~)$/.test(m[1]) ? { who: 'self' } : { onPrev: true }) }));
rule(/^prevent all combat damage that would be dealt to and dealt by ~ this turn$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['fogbank'], who: 'self' }));

// v1.123 (Alpha) effects.
rule(/^~ deals (\d+) damage to that player$/, (m) => ({ type: 'dmgCtxPlayer', n: +m[1] }));
rule(/^copy target instant or sorcery spell, except that the copy is (?:red|blue|black|white|green)$/, () => ({ type: 'copySpell', filter: 'instant or sorcery', mine: false }));
rule(/^each player shuffles their hand and graveyard into their library, then draws seven cards$/, () => ({ type: 'timetwister' }));
rule(/^if it's a creature, it can't be regenerated this turn, and if it would die this turn, exile it instead$/, () => ({ type: 'exileIfDiesTurn' }));
rule(/^if this ability has been activated four or more times this turn, sacrifice ~ at the beginning of the next end step$/, () => ({ type: 'whelp' }));
rule(/^~ deals x damage to that player, where x is the number of untapped lands they controlled at the beginning of this turn$/, () => ({ type: 'powerSurge' }));
rule(/^the next time an unblocked creature of your choice would deal combat damage to you this turn, prevent all but 1 of that damage$/, () => ({ type: 'forcefield' }));
rule(/^kudzu moves$/, () => ({ type: 'kudzu' }));
rule(/^earthbind it$/, () => ({ type: 'earthbind' }));
// v1.122 (Alpha) effects.
rule(/^target spell or permanent becomes (white|blue|black|red|green)$/, (m) => ({ type: 'setColor', color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]], target: parseTarget('target permanent') }));
rule(/^~ deals (\d+) damage to that (?:land|creature|artifact|enchantment|permanent)'s controller$/, (m) => ({ type: 'dmgSubjectCtl', n: m[1] }));
rule(/^~ deals damage equal to that creature's toughness to the creature's controller$/, () => ({ type: 'dmgSubjectCtl', n: '@subjToughness' }));
rule(/^~ deals damage to that player equal to the number of (swamp|forest|island|mountain|plains)s? they control$/, (m) => ({ type: 'dmgThatPlayerCount', what: m[1] }));
rule(/^~ deals (\d+) damage to you unless you pay ((?:\{[^}]+\})+)$/, (m) => ({ type: 'unlessPayDmg', n: +m[1], cost: m[2] }));
rule(/^unless you pay ((?:\{[^}]+\})+), tap ~ and sacrifice a land of an opponent's choice$/, (m) => ({ type: 'unlessPayHordes', cost: m[1] }));
rule(/^destroy that creature at the beginning of the next end step$/, () => ({ type: 'atEnd', act: 'destroy', onPrev: true }));
rule(/^~ becomes an? (\d+)\/(\d+) [a-z]+ artifact creature until end of combat$/, (m) => ({ type: 'animateSelfEOC', p: +m[1], t: +m[2] }));
rule(/^prevent the next (\d+) damage that would be dealt to you this turn$/, (m) => ({ type: 'preventNextYou', n: +m[1] }));
rule(/^the next time an? (white|blue|black|red|green) source of your choice would deal damage to you this turn, prevent that damage$/, (m) => ({ type: 'copShield', color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]] }));
rule(/^look at target player's hand$/, () => ({ type: 'lookHand', target: { playersOnly: true, count: 1 } }));
rule(/^tap all lands target player controls and that player loses all unspent mana$/, () => ({ type: 'manaShort', target: { playersOnly: true, count: 1 } }));
rule(/^if that player doesn't, they tap all lands with mana abilities they control and lose all unspent mana$/, () => ({ type: 'powerSinkMark' }));
rule(/^destroy the creatures in combat with it at end of combat$/, () => ({ type: 'basilisk' }));
rule(/^counter the triggering spell$/, () => ({ type: 'counterSubjectSpell' }));
rule(/^after this phase, there is an additional combat phase$/, () => ({ type: 'extraCombat' }));
// v1.121: The Incredible Hulk — "untap him and there is an additional combat phase after this phase".
rule(/^untap (?:~|him|her|it) and (?:after this phase, )?there is an additional combat phase(?: after this phase)?$/, () => [{ type: 'untap', who: 'self' }, { type: 'extraCombat' }]);
rule(/^there is an additional combat phase after this phase$/, () => ({ type: 'extraCombat' }));
rule(/^exile the top card of your library face down$/, () => ({ type: 'intetExile' }));
rule(/^(?:you may )?look at that card for as long as it remains exiled$/, () => ({ type: 'noop' }));
rule(/^(?:you may )?play that card without paying its mana cost for as long as ~ remains on the battlefield$/, () => ({ type: 'noop' }));
rule(/^until end of turn, ~ becomes a copy of (target creature you control of the chosen type), except it's an artifact in addition to its other types$/, (m) => ({ type: 'tempCopy', target: { ...parseTarget(m[1]), chosenType: true }, addType: 'artifact' }));
rule(/^(?:that permanent|it|that creature|that land|that artifact) doesn't untap during its controller's next untap step$|^(?:those creatures|those permanents|they|those lands) don't untap during their controllers?'s? next untap steps?$/, () => ({ type: 'skipNextUntap' }));
rule(/^put a \+1\/\+1 counter on ~ for each of that spell's colou?rs$/, () => ({ type: 'counters', who: 'self', n: 'x', xCount: '@spellColors' }));
rule(/^search your library for an? (.+?) card and put it into your graveyard$/, (m) => ({ type: 'searchToGy', filter: m[1] }));
// Entomb, Buried Alive, Vampiric Tutor, Varragoth
rule(new RegExp(`^search your library for (?:a|an|up to ${NUM}) ?(.*?)cards?, put (?:that card|it|them) into your graveyard(?:, then shuffle)?$`), (m) => ({ type: 'searchToGy', filter: m[2].trim(), upTo: m[1] || 1 }));
rule(/^search your library for a card, then shuffle and put that card on top$/, () => ({ type: 'tutor', filter: '', dest: 'top' }));
rule(/^target player searches their library for a card, then shuffles and puts that card on top$/, () => ({ type: 'tutor', filter: '', dest: 'top', forTarget: true, target: { playersOnly: true, count: 1 } }));
rule(/^each player puts a creature card from their graveyard onto the battlefield$/, () => ({ type: 'exhume' }));
rule(/^put your commander into your hand from the command zone$/, () => ({ type: 'commanderToHand' }));
rule(/^destroy ~$/, () => ({ type: 'destroySelf' }));
// Liliana, Dreadhorde General −9 (v1.88): each opponent keeps one permanent of each permanent type.
rule(/^each opponent chooses a permanent they control of each permanent type and sacrifices the rest$/, () => ({ type: 'keepEachType' }));
rule(/^that player chooses up to (\w+) creatures they control, then sacrifices the rest$/, (m) => ({ type: 'keepN', n: m[1], who: 'that' }));
rule(/^exile the top (\w+) cards of that player's library, then put a creature card from among them onto the battlefield under your control$/, (m) => ({ type: 'lordVoid', n: m[1] }));
rule(/^if there are fewer than (\w+) creature cards in your graveyard, sacrifice a creature$/, (m) => ({ type: 'sacIfFewGy', n: m[1] }));
rule(/^each opponent loses life equal to the life (?:that player|they) lost this turn$/, () => ({ type: 'loseLostThisTurn' })); // v1.115: Wound Reflection "they"
// v1.115 (turn history): Gollum, Obsessed Stalker — "Each opponent dealt combat damage this game by a creature named ~ loses life equal to …".
rule(/^each opponent dealt combat damage this game by a creature named ~ loses life equal to (.+)$/, (m) => (countable(m[1]) ? { type: 'loseLife', who: 'eachOpponent', n: 'x', xCount: m[1], whoIf: 'combatDmgByName' } : null));
// v1.115: Papalymo Totolymo — "Each opponent who lost life this turn sacrifices a creature with the greatest power among creatures they control."
rule(/^each opponent who lost life this turn sacrifices a creature with the greatest power among creatures they control$/, () => ({ type: 'edict', who: 'opponent', filter: { types: ['creature'] }, greatest: true, whoIf: 'lostLifeTurn' }));
// v1.115: Fell Shepherd — "return to your hand all creature cards that were put into your graveyard from the battlefield this turn".
rule(/^return to your hand all (creature|permanent|artifact) cards (?:that were )?put into your graveyard from the battlefield this turn$/, (m) => ({ type: 'returnFromBfTurn', what: m[1] }));
// v1.115: "put a +1/+1 counter on each green creature that entered this turn" (Oran-Rief), "… each creature that entered the battlefield
// under your control this turn" (Shaile): permanents that entered this turn (turn record / their entered turn).
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each ([a-z ]*?)creature that entered (?:the battlefield )?(under your control )?this turn$`), (m) => (!m[2].trim() || filterOk(m[2].trim()) ? { type: 'countersEntered', n: m[1], what: m[2].trim() || null, mine: !!m[3] } : null));
rule(/^exile that card from your graveyard$/, () => ({ type: 'exileSubjectGy' }));
rule(/^if it would leave the battlefield, exile it instead of putting it anywhere else$/, () => ({ type: 'exileIfLeaves' }));
rule(/^add an amount of \{b\} equal to the sacrificed creature's mana value$/, () => ({ type: 'addMana', symbols: [], perSacMv: 'B' }));
rule(/^mill (\w+) cards, then return a creature or planeswalker card from your graveyard to your hand$/, (m) => [{ type: 'mill', n: m[1] }, { type: 'reanimate', filter: 'creature or planeswalker', dest: 'hand', from: 'you' }]);
rule(/^~ becomes a copy of that card until end of turn$/, () => ({ type: 'tempCopy', fromFound: true, cond: { k: 'didIt' } }));
rule(/^creatures defending player controls get ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pumpDefending', p: m[1], t: m[2] }));
rule(/^that spell gains rebound$/, () => ({ type: 'giveRebound' }));
// The Ring tempts you (v1.66): choose your Ring-bearer; the Ring gains its next ability (rule 701.54).
rule(/^the ring tempts you$/, () => ({ type: 'ringTempts' }));
rule(/^choose an opponent at random that ~ didn't attack during your last combat$/, () => ({ type: 'territorial' }));
rule(/^~ attacks that player this combat if able$/, () => ({ type: 'noop' }));
rule(/^if you can't choose an opponent this way, tap ~$/, () => ({ type: 'noop' }));
rule(/^you create (a|an|\d+) (.+? token(?: with .+)?)$/, (m) => parseOne(`create ${m[1]} ${m[2]}`));
// "Each player loses N life" / "Each player gains N life" (Rankle, Happily Ever After …).
rule(new RegExp(`^each player loses ${NUM} life$`), (m) => ({ type: 'loseLife', n: m[1], who: 'each' }));
rule(new RegExp(`^each player gains ${NUM} life$`), (m) => ({ type: 'gainLife', n: m[1], who: 'each' }));
// Turtles
rule(/^create a number of (.+?) tokens? equal to the number of \+1\/\+1 counters on (~|it)$/, (m) => { const e = parseOne(`create a ${m[1]} token`); return e ? e.map((x) => ({ ...x, n: 'x', xCount: '@selfP1P1' })) : null; });
rule(/^goad all creatures (?:your opponents control|you don't control)$/, () => ({ type: 'goad', all: true }));
rule(/^target player gains (\d+) life and draws (a|one|two|three|\d+) cards?$/, (m) => [{ type: 'gainLife', n: +m[1], who: 'target', target: { playersOnly: true, count: 1 } }, { type: 'draw', n: wordToNum(m[2], 1), who: 'prevPlayer' }]);
rule(/^each of your opponents discards (a|one|two|\d+) cards?$/, (m) => ({ type: 'discard', who: 'eachOpponent', n: wordToNum(m[1], 1) }));
rule(/^that player loses half their life, rounded up$/, () => ({ type: 'loseHalf', who: 'that' }));
rule(/^return each creature without a \+1\/\+1 counter on it to its owner's hand$/, () => ({ type: 'bounceAll', filter: { types: ['creature'], noCounter: 'p1p1' } }));
rule(/^create (a|an) (.+?) token, then attach ~ to it$/, (m) => { const e = parseOne(`create a ${m[2]} token`); return e ? [...e, { type: 'attachSelfToCreated' }] : null; });
rule(/^put an? (flying|first strike|deathtouch|lifelink|trample|vigilance|menace|reach|hexproof|indestructible|haste) counter on (target .+)$/, (m) => ({ type: 'kwCounter', kw: m[1], target: parseTarget(m[2]) }));
rule(/^until end of turn, it has base power and toughness (\d+)\/(\d+)$/, (m) => ({ type: 'setBase', p: +m[1], t: +m[2], onPrev: true }));
rule(/^~ deals (\d+) damage to each non-([a-z]+) creature$/, (m) => ({ type: 'damage', who: 'all', n: +m[1], filter: { types: ['creature'], notSubtype: m[2] } }));
rule(/^~ exploits it$/, () => ({ type: 'exploited' })); // v1.158: Exploit (702.110)
rule(/^until end of turn, (whenever .+)$/, (m) => { const t = parseTrigger(m[1]); return t && !t.unhandled.length ? { type: 'eotTrigger', trigger: t } : null; });
rule(/^draw a card if you control a creature with the greatest power among creatures on the battlefield$/, () => ({ type: 'draw', n: 1, cond: { k: 'greatestPower' } }));
rule(/^choose target creature with a counter on it\. when that creature dies this turn, return that card to its owner's hand$/, () => ({ type: 'returnOnDeath', target: { types: ['creature'], count: 1, withCounter: true } }));
rule(/^choose target creature with a counter on it$/, () => ({ type: 'returnOnDeath', target: { types: ['creature'], count: 1, withCounter: true } }));
// v1.135: Ares, Squee's Embrace, Zendikons: "When enchanted creature / land dies, return that card to its owner's hand." (the card that died)
rule(/^return that card to its owner's hand$/, () => ({ type: 'returnDiedToHand' }));
rule(/^when that creature dies this turn, return that card to its owner's hand$/, () => ({ type: 'noop' }));
rule(/^choose up to (\w+) target creature cards in your graveyard that were put there from the battlefield this turn$/, (m) => ({ type: 'reviveDiedThisTurn', n: wordToNum(m[1], 1) }));
rule(/^return them to the battlefield$/, () => ({ type: 'noop' }));
rule(/^for each opponent, choose up to one target creature that player controls$/, () => ({ type: 'perOppCreature' }));
rule(/^~ deals x damage to each of those creatures$/, () => ({ type: 'damageChosen', n: 'x' }));
rule(/^you create a (mutagen|treasure|food|clue) token for each creature dealt damage this way$/, (m) => ({ type: 'token', kind: m[1], name: m[1][0].toUpperCase() + m[1].slice(1), n: 'x', xCount: '@damagedCount' }));
rule(/^for each opponent, create (a|an) (.+?) token that's tapped and attacking that player$/, (m) => { const e = parseOne(`create a ${m[2]} token`); return e ? e.map((x) => ({ ...x, type: 'tokenPerOpp', tapped: true, attackingEach: true })) : null; });
rule(/^for each other opponent, create a token that's a copy of ~ tapped and attacking that player, except it isn't legendary$/, () => ({ type: 'shredderCopies' }));
rule(/^sacrifice those tokens at end of combat$/, () => ({ type: 'noop' }));
rule(/^create a token that's a copy of up to one target creature with mana value x or less$/, () => ({ type: 'copyToken', target: { types: ['creature'], count: 1, upTo: true, maxCmc: 'x' } }));
rule(/^create a token that's a copy of another target creature you control, except it isn't legendary$/, () => ({ type: 'copyToken', target: { types: ['creature'], controller: 'you', count: 1, other: true }, nonLegendary: true }));
rule(/^(?:you may )?sacrifice it\. if you do, draw cards equal to its power$/, () => ({ type: 'sacSubjectDraw' }));
rule(/^(?:you may )?sacrifice it$/, () => ({ type: 'sacSubject', optional: true }));
rule(/^if you do, draw cards equal to its power$/, () => ({ type: 'draw', n: 'x', xCount: '@sacPower' }));
rule(/^(?:you may )?put a permanent card from among them onto the battlefield$/, () => ({ type: 'milledToBattlefield', what: 'permanent' }));
rule(/^put a \+1\/\+1 counter on each of those creatures$/, () => ({ type: 'countersOnDealers' }));
rule(/^put a \+1\/\+1 counter on each of those creatures and draw a card$/, () => [{ type: 'countersOnDealers' }, { type: 'draw', n: 1 }]);
// v1.114: the equipped / enchanted creature (Blade of the Bloodchief, Sword of the Paruns, Junk Jet).
// Ian the Reckless: "… have it deal damage equal to its power to you and any target".
rule(/^(?:have )?(?:~|it) deals? damage equal to its power to you and any target$/, () => [{ type: 'damage', n: 'x', xCount: '@selfPower', who: 'you' }, { type: 'bite', self: true, target: parseTarget('any target') }]);
rule(/^(?:that token|it) gains haste$/, () => ({ type: 'pump', p: '+0', t: '+0', keywords: ['haste'], onCreated: true }));
// Barret Wallace: "it deals damage equal to the number of equipped creatures you control to defending player".
rule(/^(?:~|it) deals damage equal to the number of (.+) to defending player$/, (m) => (countable(m[1]) ? { type: 'damage', n: 'x', xCount: m[1], who: 'defending' } : null));
// Endurance: "up to one target player puts all the cards from their graveyard on the bottom of their library in a random order".
rule(/^(up to one target player|target player|each player) puts all the cards from their graveyard on the bottom of their library in a random order$/, (m) => ({ type: 'gyToBottom', ...(m[1] === 'each player' ? { who: 'each' } : { who: 'target', target: { playersOnly: true, opponentOnly: false, count: 1, upTo: /up to/.test(m[1]) } }) }));
rule(/^untap (?:equipped|enchanted) creature$/, () => ({ type: 'untap', onAttached: true }));
rule(/^(?:you may )?tap or untap (?:equipped|enchanted) creature$/, () => ({ type: 'tapOrUntap', onAttached: true }));
rule(/^double (?:equipped|enchanted) creature's power until end of turn$/, () => ({ type: 'doublePT', both: false, onAttached: true }));
rule(/^put (a|one|two|three|\d+) (\+1\/\+1|-1\/-1) counters? on (?:enchanted|equipped) creature$/, (m) => ({ type: 'counters', who: 'attached', kind: m[2] === '-1/-1' ? 'm1m1' : 'p1p1', n: wordToNum(m[1], 1) })); // v1.132: -1/-1 too (Torture)
rule(/^(?:then )?if (?:it|~) has power (\d+) or greater, draw a card$/, (m) => ({ type: 'draw', n: 1, cond: { k: 'selfPower', min: +m[1] } }));
rule(/^put a pressure counter on ~$/, () => ({ type: 'counters', who: 'self', kind: 'pressure', n: 1 }));
rule(/^(?:~|it) deals (\d+) damage to you$/, (m) => ({ type: 'damage', who: 'you', n: +m[1] }));

// ---- v1.38 keywords ----
rule(/^each opponent loses (\d+) life and you gain life equal to the total life lost this way$/, (m) => [{ type: 'loseLife', who: 'eachOpponent', n: +m[1] }, { type: 'gainLife', n: 'x', xCount: '@lifeLost' }]);
rule(/^put a \+1\/\+1 counter on target attacking creature with lesser power$/, () => ({ type: 'mentor' }));
rule(/^each other attacking creature gets ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pump', who: 'group', filter: { types: ['creature'], other: true, attacking: true }, p: m[1], t: m[2], keywords: [] }));
rule(/^~ gets \+1\/\+1 until end of turn for each opponent you attacked this combat$/, () => ({ type: 'pump', who: 'self', p: '+x', t: '+x', keywords: [], xCount: '@oppsAttacked' }));
// Attach (701.3): "Attach target Equipment you control to target creature you control." / "You may attach an Equipment you control to it."
// v1.126: Codsworth, Handy Helper — "Attach target Aura or Equipment you control to target creature you control."
rule(/^(?:you may )?attach target aura or equipment you control to (target creature you control|target creature)$/, (m) => ({ type: 'attachEquip', which: 'choose', auras: true, to: 'target', target: parseTarget(m[1]) }));
rule(/^(?:you may )?attach (target equipment you control|an equipment you control|up to one target equipment you control|~|it) to (it|that creature|target creature you control|target creature|up to one target creature you control|the token)$/, (m) => ({ type: 'attachEquip', which: m[1] === '~' || m[1] === 'it' ? 'self' : 'choose', to: /^target|^up to one target/.test(m[2]) ? 'target' : 'prev', ...(/^target|^up to one target/.test(m[2]) ? { target: parseTarget(m[2]) } : {}) }));
// Whtz: "This ability costs {3} less to activate if you had 200 or more cards in your starting deck."
rule(/^this ability costs \{(\d+)\} less to activate if you had (\w+) or more cards in your starting deck$/, (m) => ({ type: 'abilityCostLess', n: +m[1], startDeckMin: wordToNum(m[2], 200) }));
rule(/^this ability costs \{(\d+)\} less to activate if (.+)$/, (m) => { const c = parseCond(m[2]); return c ? { type: 'abilityCostLess', n: +m[1], ifCond: c } : null; });
// Ms. Bumbleflower: "Target opponent draws a card."
rule(new RegExp(`^target opponent draws ${NUM} cards?$`), (m) => ({ type: 'draw', n: m[1], who: 'target', target: { playersOnly: true, opponentOnly: true, count: 1 } }));
// Angel of Destiny: "you and that player each gain that much life"
// Exquisite Blood / Sanguine Bond: amounts from the life change that triggered the ability.
rule(/^(?:you )?gain that much life$/, () => ({ type: 'gainLife', n: 'x', xCount: '@amount' }));
// Old Gnawbone (v1.84): "create that many Treasure tokens" — as many as the damage dealt (or the trigger's amount).
rule(/^create that many ([a-z]+) tokens$/, (m) => (PREDEF_KINDS.includes(m[1]) ? { type: 'token', n: 'x', xCount: '@amount', kind: m[1], name: m[1][0].toUpperCase() + m[1].slice(1) } : null));
// Falcon and Redwing (v1.110): "create that many 1/1 white Bird creature tokens with flying".
rule(/^create that many (\d+\/\d+ .+? creature tokens.*)$/, (m) => { const e = parseOne(`create two ${m[1]}`); return e?.length === 1 && e[0].type === 'token' ? [{ ...e[0], n: 'x', xCount: '@amount' }] : null; });
// She-Hulk, Wallbreaker (v1.110): "put a +1/+1 counter on that Hero for each creature blocking it".
rule(/^put a \+1\/\+1 counter on that ([a-z]+) for each creature blocking it$/, () => ({ type: 'counters', n: 'x', xCount: '@blockers', who: 'subject' }));
rule(/^(target opponent|target player|each opponent) loses that much life$/, (m) => (m[1] === 'each opponent' ? { type: 'loseLife', n: 'x', xCount: '@amount', who: 'eachOpponent' } : { type: 'loseLife', n: 'x', xCount: '@amount', who: 'target', target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 } }));
rule(/^you and that player each gain that much life$/, () => ({ type: 'gainLife', n: 'x', xCount: '@amount', alsoThat: true }));
// Hakbal: "each Merfolk creature you control explores"
rule(/^each ([a-z]+) (?:creature )?you control explores$/, (m) => ({ type: 'exploreEach', filter: m[1] }));
rule(/^if you don't, (.+)$/, (m) => { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1) + '.', 2); if (r.unhandled.length || !r.effects.length) return null; return r.effects.map((e) => ({ ...e, cond: { k: 'notDid' } })); });
// Angel of Destiny: "…each player ~ attacked this turn loses the game."
rule(/^each player ~ attacked this turn loses the game$/, () => ({ type: 'attackedLose' }));
// God-Eternals: "you may put it into its owner's library third from the top"
rule(/^(?:you may )?put (?:it|her|him|~) into (?:its|her|his|their) owner's library (second|third|fourth) from the top$/, (m) => ({ type: 'selfToLibraryNth', n: { second: 2, third: 3, fourth: 4 }[m[1]] }));
// ---- v1.38: Slivers and Eldrazi decks ----
rule(/^its controller gains that much life$/, () => ({ type: 'gainLife', n: 'x', xCount: '@amount', forPlayer: 'subjectCtl' }));
rule(/^end the turn$/, () => ({ type: 'endTurn' }));
rule(/^put (a|one|two|three) \+1\/\+1 counters? on (target [a-z ]+? that entered this turn)$/, (m) => ({ type: 'counters', n: wordToNum(m[1], 1), target: parseTarget(m[2]) }));
rule(/^until end of turn, creatures your opponents control lose hexproof and shroud and can't have hexproof or shroud$/, () => ({ type: 'noHexproofOpp' }));
// v1.126: Thrull Parasite — "Remove a counter from target nonland permanent." (the player chooses which kind of counter)
rule(/^remove (a|one|two|three) counters? from (target .+?)$/, (m) => { const t = parseTarget(m[2]); return t && !t.playersOnly ? { type: 'removeAnyCounter', n: wordToNum(m[1], 1), target: t } : null; });
// v1.126: Shadowspear — "Permanents your opponents control lose hexproof and indestructible until end of turn."
rule(/^(permanents|creatures) your opponents control lose (hexproof|indestructible|hexproof and indestructible) until end of turn$/, (m) => ({ type: 'loseKwOpp', what: m[1].replace(/s$/, ''), kws: m[2].split(' and ') }));
rule(/^for each opponent, exile up to one target permanent that player controls with an? (even|odd) mana value$/, (m) => ({ type: 'perOppPick', act: 'exile', parity: m[1] }));
rule(/^return a permanent card with an? (even|odd) mana value from your graveyard to the battlefield$/, (m) => ({ type: 'reanimate', filter: 'permanent', parity: m[1], dest: 'battlefield', from: 'you' }));
rule(/^choose (target commander that entered this turn)$/, (m) => ({ type: 'forgeCounter', target: parseTarget(m[1]) }));
rule(/^put a \+1\/\+1 counter on it if it's a creature and a loyalty counter on it if it's a planeswalker$/, () => ({ type: 'noop' }));
rule(/^put that card onto the battlefield under your control$/, () => ({ type: 'stealSubject' }));
rule(/^exile that creature$/, () => ({ type: 'exileVictim' }));
rule(/^sacrifice it and create a number of (.+?) tokens equal to its power$/, (m) => { const e = parseOne(`create a ${m[1]} token`); return e?.length === 1 ? { type: 'sacSelfTokensPower', token: e[0] } : null; });
rule(new RegExp(`^(target opponent) exiles the top ${NUM} cards of their library, then you may put any number of land cards that player owns from exile onto the battlefield under your control$`), (m) => ({ type: 'sowerExile', n: m[2], target: { playersOnly: true, opponentOnly: true, count: 1 } }));
rule(/^manifest a number of cards from the top of your library equal to the number of counters on it$/, () => ({ type: 'manifest', n: 'x', xCount: '@lastCountersAll' }));
rule(/^(target .+?) becomes an? ([a-z]+) in addition to its other types$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'addSubtype', sub: m[2], target: t } : null; });
rule(/^(?:you may )?turn a face-down creature you control face up$/, () => ({ type: 'turnFaceUp' }));
rule(/^exile the top card of your library face down and look at it$/, () => ({ type: 'exileTopFaceDown' }));
rule(/^when that token leaves the battlefield, put the exiled card into your hand$/, () => ({ type: 'linkExiledToToken' }));
rule(/^destroy (target permanent that's one or more colou?rs)$/, (m) => ({ type: 'destroy', target: parseTarget(m[1]) }));
rule(/^counter target spell or ability that targets a permanent you control$/, () => ({ type: 'counter', filter: '', targetsYours: true, orAbility: true }));
// v1.135: Keep Safe, Rebuff the Wicked: "Counter target spell that targets a permanent you control." Disallow, Voidslime: "Counter target
// spell, activated ability, or triggered ability." — abilities resolve at once here, so only the spell half can have a target.
rule(/^counter target spell that targets a permanent you control$/, () => ({ type: 'counter', filter: '', targetsYours: true }));
rule(/^counter target spell, activated ability, or triggered ability$/, () => ({ type: 'counter', filter: '', orAbility: true }));
rule(/^counter target spell with mana value x$/, () => ({ type: 'counter', filter: '', mvFromHand: true }));
rule(/^copy target activated or triggered ability you control from a colou?rless source(?:\. you may choose new targets for the copy)?$/, () => ({ type: 'copyAbility', colorless: true }));
// ---- v1.38: deck checks and the daily report ----
rule(/^this ability triggers only once each turn$/, () => ({ type: 'noop' }));
rule(/^put its \+1\/\+1 counters on target artifact creature$/, () => ({ type: 'modularMove', target: { types: ['creature'], isArtifact: true, controller: null, count: 1 } }));
rule(/^move a \+1\/\+1 counter from ~ onto it$/, () => ({ type: 'graftMove' }));
rule(/^unearth ~$/, () => ({ type: 'unearth' }));
rule(/^(embalm|eternalize) ~$/, (m) => ({ type: 'embalm', eternal: m[1] === 'eternalize' }));
rule(/^scavenge ~ onto target creature$/, () => ({ type: 'counters', n: 'x', xCount: '@selfPrintedPower', target: { types: ['creature'], controller: null, count: 1 } }));
rule(/^each opponent loses 1 life for each creature card in that player's graveyard$/, () => ({ type: 'losePerGyCreature' }));
// ---- v1.154 (Dec 24, the owner's decks) ----
rule(/^gain control of all (artifacts|creatures|lands|enchantments|permanents) target (player|opponent) controls$/, (m) => ({ type: 'gainControlAll', filter: m[1].replace(/s$/, ''), who: 'target', target: { playersOnly: true, opponentOnly: m[2] === 'opponent', count: 1, types: [] } }));
rule(/^sacrifice all (creatures|artifacts|lands|enchantments|permanents) you control$/, (m) => ({ type: 'sacAllYours', filter: m[1].replace(/s$/, '') }));
rule(/^search your library for an? ([a-z ]*?)card with mana value (\d+) or (greater|less), reveal it, then shuffle and put (?:the|that) card on top$/, (m) => ({ type: 'tutor', filter: m[1].trim(), [m[3] === 'less' ? 'maxMv' : 'minMv']: +m[2], dest: 'top' }));
rule(/^search your library and\/or graveyard for an? ([a-z ]*?)card(?: with mana value (x|\d+) or less)?(?:,? reveal it,)? and put it (into your hand|onto the battlefield)( tapped)?$/, (m) => ({ type: 'tutorGy', filter: m[1].trim(), maxMv: m[2] === 'x' ? 'x' : m[2] ? +m[2] : null, dest: /hand/.test(m[3]) ? 'hand' : 'battlefield', tapped: !!m[4] }));
rule(/^search your library and\/or graveyard for a card named (.+?), reveal it, and put it into your hand$/, (m) => ({ type: 'tutorGy', filter: '', named: m[1], dest: 'hand' }));
rule(/^return all creature cards of the chosen type from your graveyard to the battlefield$/, () => ({ type: 'returnAllGy', filter: 'creature', chosen: true }));
rule(new RegExp(`^(each opponent|each player|target opponent|target player) blights ${NUM}$`), (m) => ({ type: 'blight', n: m[2], who: { 'each opponent': 'eachOpponent', 'each player': 'each' }[m[1]] || 'target', ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1, types: [] } } : {}) }));
rule(/^draw a card unless that player pays \{x\}$/, () => ({ type: 'drawUnlessPays', n: 'x' }));
rule(/^each opponent draws a card, then you draw a card for each opponent who drew a card this way$/, () => ({ type: 'cutDeal' }));
rule(/^exile ~ from your graveyard$/, () => ({ type: 'exileSelfGy' }));
rule(/^return each nonland permanent you don't control to its owner's hand$/, () => ({ type: 'bounceAll', filter: { types: ['permanent'], nonland: true, controller: 'opponent' } }));
rule(/^create a (treasure|food|clue) token for each creature you control of that type$/, (m) => ({ type: 'tokenPerChosen', kind: m[1] }));
rule(/^return target artifact card from your graveyard to the battlefield if its mana value is less than or equal to their total power$/, () => ({ type: 'reanimate', filter: 'artifact', maxCmc: '@theirPower', dest: 'battlefield', from: 'you' }));
rule(/^(?:you may )?cast a spell from your hand with mana value less than or equal to that damage without paying its mana cost$/, () => ({ type: 'freeCast', filter: '', max: '@amount' }));
rule(/^(?:you may )?return an? ([a-z ]*?)card with mana value (\d+) or less from your graveyard to (your hand|the battlefield)$/, (m) => ({ type: 'reanimate', filter: m[1].trim() || 'permanent', maxCmc: +m[2], dest: /hand/.test(m[3]) ? 'hand' : 'battlefield', from: 'you', may: true }));
rule(/^(?:you may )?attach target aura or equipment attached to a creature you control to target creature you control$/, () => ({ type: 'attachEquip', which: 'choose', auras: true, attachedOnly: true, to: 'target', target: { types: ['creature'], controller: 'you', count: 1 } }));
rule(/^(?:you may )?behold an? ([a-z]+)$/, (m) => ({ type: 'behold', sub: PLURALS[m[1]] || m[1] }));
rule(/^untap that land$/, () => ({ type: 'untapFound' }));
rule(/^exile ~ and each artifact and creature your opponents control$/, () => [{ type: 'exileAll', filter: { types: ['creature', 'artifact'], controller: 'opponent' } }, { type: 'exileSelfNow' }]);
rule(/^create a (\d+\/\d+ [a-z ]+?) creature token named ([^"]+?) with ("[^"]+")$/, (m) => parseOne(`create a ${m[1]} creature token with ${m[3]} named ${m[2]}`));
rule(/^its controller investigates$/, () => ({ type: 'token', n: 1, kind: 'clue', name: 'Clue', inv: true, forPrev: true }));
// v1.165: Voice of Many — "Draw a card for each opponent who controls fewer creatures than you."
rule(/^draw a card for each opponent who controls (fewer|more) (creatures|lands|artifacts|enchantments|permanents) than you$/, (m) => ({ type: 'draw', n: 'x', who: 'you', xCount: `@opps:${m[1]}:${m[2].replace(/s$/, '')}` }));
rule(/^investigate once for each opponent who has more cards in hand than you$/, () => ({ type: 'token', n: 'x', xCount: '@oppsMoreCards', kind: 'clue', name: 'Clue', inv: true }));
rule(/^put a \+1\/\+1 counter on ~ for each creature destroyed this way$/, () => ({ type: 'counters', n: 'x', who: 'self', xCount: '@destroyed' }));
rule(/^(?:until end of turn, )?creatures you control have base power and toughness x\/x(?: until end of turn)?( and gain all creature types)?$/, (m) => ({ type: 'baseXAll', allTypes: !!m[1] })); // Mirror Entity, Biomass Mutation
rule(/^each creature deals (\d+) damage to its controller$/, (m) => ({ type: 'eachCreatureHitsCtl', n: +m[1] })); // Rakdos Charm
rule(/^that (?:creature|permanent|land|artifact)'s controller creates (.+)$/, (m) => { const e = parseOne('create ' + m[1]); return e ? e.map((x) => ({ ...x, forPrev: true })) : null; }); // Rapid Hybridization
rule(/^for each permanent put into a graveyard this way, its controller creates (a .+ token)$/, (m) => { const e = parseOne('create ' + m[1]); return e && e.length === 1 && e[0].type === 'token' ? { type: 'tokenPerDied', token: e[0] } : null; }); // Terastodon
rule(/^for each creature card put into a graveyard this way, you create (a .+ token)$/, (m) => { const e = parseOne('create ' + m[1]); return e && e.length === 1 && e[0].type === 'token' ? { ...e[0], n: 'x', xCount: '@milledCreatures' } : null; }); // Dread Summons
rule(/^if a creature is destroyed this way, you gain life equal to its toughness$/, () => ({ type: 'gainLife', n: 'x', who: 'you', xCount: '@destroyedTough' })); // Noxious Gearhulk
rule(/^put a \+1\/\+1 counter on ~ for each permanent destroyed this way$/, () => ({ type: 'counters', n: 'x', who: 'self', xCount: '@destroyedAll' })); // Bane of Progress
rule(/^(each player|target player|each opponent) search(?:es) their library for a basic land card, puts? it onto the battlefield( tapped)?, then shuffles?$/, (m) => ({ type: 'rampWho', who: { 'each player': 'each', 'each opponent': 'eachOpponent' }[m[1]] || 'target', tapped: !!m[2], ...(m[1] === 'target player' ? { target: { playersOnly: true, count: 1, types: [] } } : {}) })); // Field of Ruin, Fertilid
rule(/^that land's controller may search their library for a basic land card, put it onto the battlefield( tapped)?, then shuffle$/, (m) => ({ type: 'rampWho', who: 'prevController', tapped: !!m[1] })); // Demolition Field
rule(/^each player other than target player (creates .+)$/, (m) => { const e = parseOne(m[1].replace(/^creates/, 'create')); return e && e.length === 1 && e[0].type === 'token' ? { type: 'tokenOthers', token: e[0], target: { playersOnly: true, count: 1, types: [] } } : null; }); // Death by Dragons
rule(/^each player exiles all creature cards from their graveyard, then sacrifices all creatures they control, then puts all cards they exiled this way onto the battlefield$/, () => ({ type: 'livingDeath' }));
rule(/^return all creature cards with power (\d+) or less from your graveyard to your hand$/, (m) => ({ type: 'gyAllToHand', maxPower: +m[1] })); // Dusk // Dawn
rule(/^target opponent exiles the top half of their library, rounded (up|down)$/, (m) => ({ type: 'exileTopHalf', up: m[1] === 'up', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } })); // Ulamog, the Defiler
rule(/^(?:you may )?exile an? ([a-z ]*?)card with mana value (\d+) or greater from your hand$/, (m) => ({ type: 'imprintHand', filter: m[1].trim(), minMv: +m[2] })); // Ugin's Labyrinth
rule(/^return the exiled card to its owner's hand$/, () => ({ type: 'exiledToHand' }));
rule(/^you get an emblem with "creatures you control (?:get \+(\d+)\/\+(\d+)(?: and have ([a-z ,]+?))?|have ([a-z ,]+?))\.?"$/, (m) => { const k = kwList(m[3] || m[4] || ''); if ((m[3] || m[4]) && !k.length) return null; return { type: 'emblem', emblem: 'anthem', p: +(m[1] || 0), t: +(m[2] || 0), keywords: k, text: `Creatures you control ${m[1] ? `get +${m[1]}/+${m[2]}${k.length ? ' and ' : ''}` : ''}${k.length ? `have ${k.join(', ')}` : ''}.` }; }); // Elspeth, Sun's Champion
// "Return all land cards from your graveyard to the battlefield tapped." (Splendid Reclamation, World Shaper, Aftermath Analyst)
rule(/^return all (land|creature|artifact|enchantment|permanent|[a-z]+ creature) cards from your graveyard to the battlefield( tapped)?$/, (m) => ({ type: 'returnAllGy', filter: m[1], tapped: !!m[2] }));
// Noxious Ghoul: "All non-Zombie creatures get -1/-1 until end of turn."
rule(/^all non-?([a-z]+) creatures get ([+-]\d+)\/([+-]\d+) until end of turn$/, (m) => ({ type: 'pump', who: 'group', filter: { types: ['creature'], notSubtype: m[1] }, p: m[2], t: m[3], keywords: [] }));
// Syphon Flesh: "Each other player sacrifices a creature (of their choice)."
rule(/^each other player sacrifices (?:a|an) (creature|artifact|enchantment|permanent|nonland permanent)(?: of their choice)?$/, (m) => ({ type: 'edict', who: 'opponents', filter: filterAll(m[1]) }));
// Marchesa's Decree: "That creature's controller loses 1 life."
rule(new RegExp(`^(?:that creature's|its) controller loses ${NUM} life$`), (m) => ({ type: 'loseLife', who: 'prevController', n: m[1] }));
// Cemetery Recruitment: "If it's a Zombie card, draw a card." (looks at the card the sentence before returned)
rule(/^if it's an? ([a-z]+)(?: card)?, (.+)$/, (m) => { const r = parseEffectText(m[2][0].toUpperCase() + m[2].slice(1) + '.', 2); if (r.unhandled.length || !r.effects.length) return null; return r.effects.map((e) => ({ ...e, cond: { k: 'lastExiledType', what: m[1] } })); });
// Castle Locthwain: "…then you lose life equal to the number of cards in your hand."
rule(/^(?:you )?lose life equal to the number of cards in your hand$/, () => ({ type: 'loseLife', n: 'x', xCount: '@hand' }));
// Kozilek: "If you have fewer than seven cards in hand, draw cards equal to the difference."
rule(/^if you have fewer than (\w+) cards in hand, draw cards equal to the difference$/, (m) => ({ type: 'drawUpTo', n: wordToNum(m[1], 7) }));
// Mystic Remora, Rhystic Study: "You may draw a card unless that player pays {N}."
rule(/^(?:you may )?draw a card unless that player pays \{(\d+)\}$/, (m) => ({ type: 'drawUnlessPays', n: +m[1] }));
// Rise of the Eldrazi, Time Warp: "Take an extra turn after this one." / "Target player takes an extra turn after this one."
rule(/^(?:you )?take an extra turn after this one$/, () => ({ type: 'extraTurn' }));
rule(/^at the beginning of that turn's end step, you lose the game$/, () => ({ type: 'extraTurnLoseMark' })); // v1.135: Final Fortune, Last Chance, Warrior's Oath
rule(/^target player takes an extra turn after this one$/, () => ({ type: 'extraTurn', target: { playersOnly: true, count: 1 } }));
// Raving Dead: "Choose an opponent at random. That player loses half their life, rounded down."
rule(/^choose an opponent at random$/, () => ({ type: 'randomOpp' }));
// v1.114: "Choose an opponent." — the chosen player is "that player" for the rest of the ability (it was ignored before).
rule(/^choose an opponent$/, () => ({ type: 'chooseOpp' }));
rule(/^choose a player at random$/, () => ({ type: 'randomOpp', any: true }));
rule(/^that player loses half their life, rounded (down|up)$/, (m) => ({ type: 'loseHalf', who: 'that', down: m[1] === 'down' }));
// Hungry Lynx: "Target opponent creates a 1/1 black Rat creature token with deathtouch."
rule(/^(target opponent|target player|each opponent|that player|they) creates? (.+? tokens?(?: with .+)?)$/, (m) => { const e = parseOne(`create ${m[2]}`); if (!e || e.length !== 1 || e[0].type !== 'token') return null; const tg = m[1].startsWith('target'); return { ...e[0], forWho: tg ? 'target' : m[1] === 'each opponent' ? 'eachOpponent' : 'that', ...(tg ? { target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 } } : {}) }; });
// Commodore Guff: "Put a loyalty counter on another target planeswalker you control." (also "+1/+1 counter"-style counters of any kind)
// v1.115: "Untap all attacking creatures" (Scourge of the Throne); "Untap all creatures that attacked this turn" (Relentless Assault).
rule(/^untap all (?:attacking creatures|creatures that attacked this turn)$/, (m) => ({ type: 'untapAttackers', now: /^untap all attacking/.test(m[0]) }));
// v1.115: Voracious Fell Beast "Create a Food token for each creature sacrificed this way" (after "each opponent sacrifices a creature").
rule(new RegExp(`^create ${NUM} (treasure|food|clue|blood|map) tokens? for each (?:creature|permanent) sacrificed this way$`), (m) => ({ type: 'token', n: 'x', xCount: '@sacThisWay', xMul: wordToNum(m[1], 1), kind: m[2], name: m[2][0].toUpperCase() + m[2].slice(1) }));
// v1.115: "Tap target creature, then put three stun counters on it" (Stall Out): on the permanent the sentence just dealt with.
rule(/^put (a|an|one|two|three|\d+) (stun|shield|time|oil|charge) counters? on (?:it|that creature|that permanent)$/, (m) => ({ type: 'addCounter', kind: m[2], n: wordToNum(m[1], 1), onPrev: true }));
rule(/^put (a|an|one|two|three|\d+) (loyalty|time|charge|oil|quest|lore|shield|stun|page|storage|level|verse|ki|study|fate|doom|bounty|hour|ice) counters? on (target .+|another target .+)$/, (m) => { const t = parseTarget(m[3]); return t ? { type: 'addCounter', kind: m[2], n: wordToNum(m[1], 1), target: t } : null; });
// Gerrard Capashen: "You gain 1 life for each card in target opponent's hand."
rule(/^(?:you )?gain (\d+) life for each card in target (opponent|player)'s hand$/, (m) => ({ type: 'gainPerHand', n: +m[1], target: { playersOnly: true, opponentOnly: m[2] === 'opponent', count: 1 } }));
// Biovisionary, Hellkite Tyrant: "If you control four or more creatures named ~, you win the game."
rule(/^(?:you )?win the game$/, () => ({ type: 'winGame' }));
// Tahngarth: "That creature deals damage equal to its power to ~."
rule(/^that creature deals damage equal to its power to ~$/, () => ({ type: 'subjectBitesSelf' }));
// Syrix: "target Phoenix you control deals damage equal to its power to any target"
rule(/^(target [a-z ]+? you control) deals damage equal to its power to (any target|target creature|target player|target creature or planeswalker)$/, (m) => { const a = parseTarget(m[1]); const b = parseTarget(m[2]); return a && b ? { type: 'bite', mine: a, target: b } : null; });
// Bane of Bala Ged: "Defending player exiles two permanents they control."
rule(new RegExp(`^(defending player|target opponent|each opponent) exiles ${NUM} (creatures|permanents|nonland permanents) they control$`), (m) => ({ type: 'edict', who: m[1] === 'defending player' ? 'defending' : m[1] === 'each opponent' ? 'opponents' : 'target', n: m[2], filter: filterAll(m[3].replace(/s$/, '')), exile: true, ...(m[1] === 'target opponent' ? { target: { playersOnly: true, opponentOnly: true, count: 1 } } : {}) }));
// Gain control (Threaten effects, Dragonlord Silumgar, Karrthus, Hellkite Tyrant, Assault Suit).
// ---- v1.159: precon cards ----
rule(/^gain control of target equipment, then create (an? .+? creature token) and attach that equipment to it$/, (m) => { const a = parseOne('gain control of target equipment'); const b = parseOne(`create ${m[1]}`); return a && b ? [...a, ...b, { type: 'attachEquip', which: 'target', to: 'created' }] : null; }); // Grip of Phyresis
rule(/^untap (target .+?) and gain control of it$/, (m) => { const t = parseTarget(m[1]); return t ? [{ type: 'untap', target: t }, { type: 'gainControl', onPrev: true, eot: false }] : null; }); // Spinal Embrace
rule(/^destroy (target .+? you don't control) and (target .+?) of an opponent's choice you don't control$/, (m) => { const a = parseOne(`destroy ${m[1]}`); const sp = parseTarget(`${m[2]} you don't control`); return a && sp ? [...a, { type: 'oppChoice', act: 'destroy', spec: sp }] : null; }); // Volcanic Offering
rule(/^~ deals (\d+) damage to (target .+? you don't control) and (\d+) damage to (target .+?) of an opponent's choice you don't control$/, (m) => { const a = parseOne(`~ deals ${m[1]} damage to ${m[2]}`); const sp = parseTarget(`${m[4]} you don't control`); return a && sp ? [...a, { type: 'oppChoice', act: 'damage', n: +m[3], spec: sp }] : null; });
// "… unless that creature's controller has ~ deal 5 damage to them" (Craig Boone, Blazing Salvo, Lava Blister): its controller decides.
rule(/^(.+?\btarget .+?) unless (?:that (?:creature|land|permanent)'s|its) controller has ~ deal (that much|\d+) damage to them$/, (m) => {
  const p = parseOne(m[1]) || forEach(m[1]) || equalToCount(m[1]) || byAmount(m[1]); if (p?.length !== 1 || !p[0].target || !['damage', 'destroy'].includes(p[0].type)) return null;
  const { target, ...eff } = p[0]; if (m[2] === 'that much' && eff.type !== 'damage') return null;
  return { type: 'unlessDamage', target, n: m[2] === 'that much' ? eff.n : m[2], ...(m[2] === 'that much' && eff.xCount ? { xCount: eff.xCount, ...(eff.xTimes ? { xTimes: eff.xTimes } : {}), ...(eff.xMul ? { xMul: eff.xMul } : {}) } : {}), effect: { ...eff, target: null } };
});
rule(/^target creature becomes (white|blue|black|red|green) and (gains|gets) (.+?) until end of turn$/, (m) => { const a = parseOne(`target creature becomes ${m[1]} until end of turn`); const b = parseOne(`target creature ${m[2]} ${m[3]} until end of turn`); if (!a || b?.length !== 1 || b[0].type !== 'pump') return null; const { target, ...z } = b[0]; return [...a, { ...z, onPrev: true }]; }); // Crimson Wisps
rule(/^destroy (target creature you control) unless you pay ((?:\{[^}]+\})+) and repeat this process$/, (m) => ({ type: 'flipAgain', target: parseTarget(m[1]), cost: m[2] })); // Crooked Scales
rule(/^exile (target nonland permanent an opponent controls) and all tokens that player controls with the same name as that permanent$/, (m) => ({ type: 'spreadLike', by: 'name', sameCtl: true, tokensOnly: true, target: parseTarget(m[1]), effect: { type: 'exile', target: null } })); // Legions to Ashes
rule(/^exile target card with a cycling ability from your graveyard$/, () => ({ type: 'exileGy', n: 1, upTo: false, filter: '', opp: false, yours: true, cycling: true })); // Rooting Moloch
rule(/^exile target ([a-z ]*?)card with mana value x from a graveyard$/, (m) => ({ type: 'exileGy', n: 1, upTo: false, filter: m[1].trim(), opp: false, mvX: true })); // Sequence Engine
rule(/^exile target creature if its power is less than or equal to the revealed card's power$/, () => ({ type: 'exile', target: parseTarget('target creature'), cond: { k: 'powLeRevealed' } })); // Titan's Presence
rule(/^put all (creatures|artifacts|enchantments|nonland permanents) on the bottom of their owners' libraries$/, (m) => ({ type: 'tuckAll', what: m[1] })); // Terminus
rule(/^put target artifact, creature, or enchantment on the bottom of its owner's library$/, () => ({ type: 'tuck', top: false, target: { types: ['artifact', 'creature', 'enchantment'], controller: null, count: 1, upTo: false } })); // Banishing Stroke
rule(/^return all (land|creature|artifact|enchantment|permanent|artifact and enchantment|artifact and creature|enchantment and creature) cards from all graveyards to the battlefield under their owners' control$/, (m) => ({ type: 'returnAllGy', filter: m[1].replace(' and ', ' or '), allGy: true })); // v1.165: Open the Vaults
rule(/^return all artifact and enchantment cards from your graveyard to the battlefield$/, () => ({ type: 'returnAllGy', filter: 'artifact or enchantment' })); // Redress Fate
// ---- v1.158: two targets in one sentence, and "target X and each other X …" ----
// "Destroy target artifact and target enchantment", "Return target creature you control and target creature you don't control to their owners' hands".
rule(/^destroy target creature if it's (white|blue|black|red|green)$/, (m) => parseOne(`destroy target ${m[1]} creature`)); // Soul Rend
rule(/^(destroy|exile) (target .+?) if its (power|toughness|mana value) is (less than or equal to (?!.*mana spent).+)$/, (m) => parseOne(`${m[1]} ${m[2]} with ${m[3]} ${m[4]}`));
rule(/^(destroy|exile) (up to one target .+?(?:, up to one target .+?)*),? and (up to one (?:other )?target .+)$/, (m) => { const r = [...m[2].split(/, (?=up to one )/), m[3]].map((t) => parseOne(`${m[1]} ${t}`)); return r.every((q) => q?.length === 1 && q[0].target) ? r.flat() : null; }); // Boom Box
rule(/^(destroy|exile) (target artifact or enchantment) and (up to one other target artifact or enchantment)$/, (m) => { const a = parseOne(`${m[1]} ${m[2]}`); const b = parseOne(`${m[1]} ${m[3]}`); return a && b ? [...a, ...b] : null; }); // Relic Crush
rule(/^(?:you may )?tap or untap target permanent, then you may tap or untap another target permanent$/, () => [parseOne('tap or untap target permanent')[0], parseOne('tap or untap another target permanent')[0]]); // Hidden Strings: only the second one was read before
rule(/^create a token that's a copy of (target creature(?: you control)?), except it has haste and "at the beginning of the end step, exile (?:~|this (?:permanent|creature|token))\.?"$/, (m) => [{ type: 'copyToken', target: parseTarget(m[1]), nonLegendary: false, haste: true }, { type: 'atEnd', act: 'exile', onCreated: true }]); // Heat Shimmer
rule(/^create a token that's a copy of target creature card in your graveyard(, except it's an artifact in addition to its other types)?$/, (m) => ({ type: 'copyToken', gy: 'creature', nonLegendary: false, haste: false, ...(m[1] ? { addType: 'Artifact' } : {}) })); // Feldon of the Third Path
rule(/^(destroy|exile|return|untap|tap) (target .+? and target .+?)( to (?:their|its) owners?'?s?'? hands?)?$/, (m) => {
  if (/opponent's choice|\bor target\b/.test(m[2]) || (m[1] === 'return') !== !!m[3]) return m[0] === "tap target creature you control and target creature of an opponent's choice they control" ? parseOne('tap target creature you control') : null; // Arena: the second one is picked for the fight
  const parts = m[2].split(/,? and (?=target )|, (?=target )/).map((t) => parseOne(`${m[1]} ${t}${m[3] ? " to its owner's hand" : ''}`));
  return parts.every((q) => q?.length === 1 && q[0].target) ? parts.flat() : null;
});
rule(/^exile (?:up to )?(one|two|three|four|five|x) target ([a-z ]*?)cards? from (?:a single|an opponent's) graveyard$/, (m) => ({ type: 'exileGy', n: m[1] === 'x' ? 'x' : wordToNum(m[1]), upTo: /^exile up to/.test(m[0]), filter: m[2].trim(), opp: /opponent/.test(m[0]), single: true }));
rule(/^exile (?:(up to (?:one|two|three)) )?target ([a-z ]*?)cards? from (that|defending) player's graveyard$/, (m) => ({ type: 'exileGy', n: m[1] ? wordToNum(m[1].slice(6)) : 1, upTo: !!m[1], filter: m[2].trim(), opp: false, ofThat: true }));
rule(/^return target ([a-z ]*?)card from a graveyard to its owner's hand$/, (m) => ({ type: 'reanimate', filter: m[1].trim() || 'card', dest: 'hand', from: 'any' }));
rule(/^~ deals (\d+|x) damage to target player(?: or planeswalker)? and each creature( and planeswalker)? (?:they control|that player controls|that player or that planeswalker's controller controls)$/, (m) => ({ type: 'damagePlayerAndBoard', n: m[1], target: { types: [], controller: null, count: 1, upTo: false, playersOnly: true, opponentOnly: false }, ...(m[2] ? { pw: true } : {}) }));
// "Destroy target nonland permanent and all other permanents with the same name as that permanent" (Maelstrom Pulse, Echoing Truth).
rule(/^(.*?)(target ((?:nonland )?(?:creature|enchantment|permanent|artifact|land)))( an opponent controls)? and all other (?:nonland )?(?:creatures|enchantments|permanents|artifacts|lands)( that player controls)? with the same name as that (?:creature|permanent|enchantment|artifact|land)( .+)?$/, (m) => {
  if (!!m[4] !== !!m[5]) return null;
  const p = parseOne(`${m[1]}${m[2]}${m[4] || ''}${(m[6] || '').replace(/^ gain /, ' gains ').replace(/^ get /, ' gets ').replace(/ to their owners' hands$/, " to its owner's hand")}`);
  return p?.length === 1 && p[0].target && ['damage', 'destroy', 'pump', 'exile', 'bounce'].includes(p[0].type) ? { type: 'spreadLike', by: 'name', target: p[0].target, effect: { ...p[0], target: null }, ...(m[5] ? { sameCtl: true } : {}) } : null;
});
// Radiance and "with the same name": the effect happens to the target and to every other permanent that matches it.
rule(/^(.*?)(target (creature|enchantment|nonland permanent)) and each other \3 (that shares a color with it|with the same name as that (?:creature|permanent|enchantment))( .+)?$/, (m) => {
  const one = `${m[1]}${m[2]}${(m[5] || '').replace(/^ gain /, ' gains ').replace(/^ get /, ' gets ')}`; const p = parseOne(one);
  return p?.length === 1 && p[0].target && ['damage', 'destroy', 'pump', 'exile', 'bounce', 'untap'].includes(p[0].type) ? { type: 'spreadLike', by: /color/.test(m[4]) ? 'color' : 'name', target: p[0].target, effect: { ...p[0], target: null } } : null;
});
rule(/^untap (target .+?) and gain control of it until end of turn$/, (m) => { const t = parseTarget(m[1]); return t ? [{ type: 'untap', target: t }, { type: 'gainControl', onPrev: true, eot: true }] : null; }); // v1.158: Threaten
rule(/^gain control of (target .+?) until end of turn, untap that (?:creature|permanent|artifact)$/, (m) => { const t = parseTarget(m[1]); return t ? [{ type: 'gainControl', target: t, eot: true, whileSource: false }, { type: 'untap', onPrev: true }] : null; });
rule(/^gain control of (target .+?) for as long as ~ remains on the battlefield$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'gainControl', target: t, eot: false, whileSource: true, remains: true } : null; }); // Sower of Temptation (it used to last forever)
rule(/^gain control of (target .+?) for as long as (?:you control (~|[a-z]+) and )?(?:~|\2) remains tapped$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'gainControl', target: t, eot: false, whileSource: true, whileTapped: true } : null; });
rule(/^gain control of (target .+?)(?: until end of turn| for as long as you control ~)?$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'gainControl', target: t, eot: /until end of turn$/.test(m[0]), whileSource: /for as long as you control ~$/.test(m[0]) } : null; });
rule(/^gain control of all (artifacts|creatures|[a-z]+s) that player controls$/, (m) => ({ type: 'gainControlAll', filter: m[1].replace(/s$/, ''), who: 'that' }));
rule(/^gain control of all ([a-z]+s)$/, (m) => ({ type: 'gainControlAll', filter: m[1].replace(/s$/, ''), who: 'all' }));
rule(/^untap all ([a-z]+s)$/, (m) => ({ type: 'untapAll', who: 'all', types: m[1].replace(/s$/, '') }));
rule(/^(?:you may )?have that player gain control of (equipped|enchanted) creature until end of turn$/, () => ({ type: 'gainControl', attached: true, toThat: true, eot: true }));
// Mystic Sanctuary, Witch's Cottage: "…put target instant or sorcery card from your graveyard on top of your library."
rule(/^(?:you may )?put (?:up to one )?target (.*?)card from your graveyard on top of your library$/, (m) => ({ type: 'gyToTop', filter: m[1].trim() }));
rule(/^put any number of target (.*?)cards from your graveyard on top of your library$/, (m) => ({ type: 'gyToTop', filter: m[1].trim(), many: true })); // v1.132: Bone Harvest
rule(/^(?:you may )?put an? ((?:[a-z]+ )?)card from among them into your hand$/, (m) => ({ type: 'milledToHand', filter: m[1].trim(), text: m.input })); // v1.132: after "Mill N cards." (kept only then)
// The Gitrog Monster: "Sacrifice ~ unless you sacrifice a land."
rule(/^sacrifice ~ unless you sacrifice (?:a|an) (land|creature|artifact|permanent)$/, (m) => ({ type: 'sacUnless', filter: m[1] }));
// Kaldra / "Activate only if ~ is attacking" etc. handled by conditions; Workshop-style animation handled elsewhere.
// Flayer of Loyalties: "Until end of turn, it has base power and toughness 10/10 and gains trample, annihilator 2, and haste."
rule(/^until end of turn, it has base power and toughness (\d+)\/(\d+),? and gains (.+)$/, (m) => { let ann = 0; const rest = m[3].replace(/,? ?annihilator (\d+),?/, (x, k) => { ann = +k; return ','; }).replace(/^,\s*|,\s*$/g, '').replace(/,\s*,/g, ','); const g = rest ? parseGrant(rest.replace(/^and /, '')) : { keywords: [] }; if (!g) return null; return [{ type: 'setBase', p: +m[1], t: +m[2], onPrev: true }, { type: 'pump', p: '+0', t: '+0', keywords: [...g.keywords, ...(ann ? ['annihilator:' + ann] : [])], onPrev: true }]; });
// All Is Dust: "Each player sacrifices all permanents they control that are one or more colors."
rule(/^each player sacrifices all permanents they control that are one or more colou?rs$/, () => ({ type: 'sacAllColored' }));
// Eerie Ultimatum: "Return any number of permanent cards with different names from your graveyard to the battlefield."
rule(/^return any number of permanent cards with different names from your graveyard to the battlefield$/, () => ({ type: 'returnAllGy', filter: 'permanent', distinct: true }));
// ---- v1.54: Spirit Dragons / Ramos ----
// Tiamat, Defense of the Heart, Sarkhan Unbroken, The World Tree: search for several cards at once.
rule(/^search your library for (up to (\w+)|any number of) ([a-z ]+?) cards?( not named ~)?( that each have different names)?,(?: reveal (?:them|those cards),)? put (?:them|those cards) (into your hand|onto the battlefield)( tapped)?, then shuffle$/, (m) => ({ type: 'tutorMany', max: m[2] ? wordToNum(m[2], 1) : 99, filter: m[3].trim(), notSelf: !!m[4], distinct: !!m[5], dest: m[6].includes('hand') ? 'hand' : 'battlefield', tapped: !!m[7] }));
// Defense of the Heart: "sacrifice ~, search your library for …"
rule(/^sacrifice ~, (search your library .+)$/, (m) => { const r = parseOne(m[1]); return r ? [{ type: 'sacSelfNow' }, ...r] : null; });
// Ao, the Dawn Sky
rule(new RegExp(`^put ${NUM} \\+1/\\+1 counters? on each permanent you control that's a creature or (?:a )?vehicle$`), (m) => ({ type: 'counters', n: m[1], who: 'creatureOrVehicle' }));
// Junji, the Midnight Sky
rule(new RegExp(`^each opponent discards ${NUM} cards? and loses ${NUM} life$`), (m) => [{ type: 'discard', n: m[1], who: 'eachOpponent' }, { type: 'loseLife', n: m[2], who: 'eachOpponent' }]);
// Betor: "each opponent loses half their life, rounded up"
rule(/^each opponent loses half their life, rounded (up|down)$/, (m) => ({ type: 'loseHalf', who: 'eachOpponent', down: m[1] === 'down' }));
// Bloom Tender (effect form)
rule(/^for each colou?r among permanents you control, add one mana of that colou?r$/, () => ({ type: 'addMana', colorsAmong: true }));
// Kairi, the Swirling Sky
rule(/^return up to (\w+) instant and\/or sorcery cards from your graveyard to your hand$/, (m) => ({ type: 'regrowMany', max: wordToNum(m[1], 1), filter: 'instant|sorcery' }));
rule(/^return any number of target nonland permanents with total mana value (\d+) or less to their owners' hands$/, (m) => ({ type: 'bounce', target: { types: ['permanent'], controller: null, count: 99, upTo: true, nonland: true, maxTotalMv: +m[1] } }));
// Yosei, the Morning Star
rule(/^target player skips their next untap step$/, () => ({ type: 'skipUntapPlayer', target: { playersOnly: true, count: 1 } }));
// Unite the Coalition: "Target permanent phases out." (it's treated as though it doesn't exist until its controller's next untap step)
rule(/^((?:up to one )?target (?:creature|nonland permanent|artifact|creature you control))(?: of your choice)? phases out$/, (m) => ({ type: 'phaseOut', target: parseTarget(m[1]) })); // v1.122: Talon Gates
// v1.151: Teferi's Protection — "Until your next turn, your life total can't change and you gain protection from everything. All permanents you control phase out."
rule(/^((?:any number of|up to (?:two|three|four)) target (?:creatures|nonland permanents|permanents|artifacts)(?: you control)?) phase out$/, (m) => ({ type: 'phaseOut', target: parseTarget(m[1]) })); // v1.165: Clever Concealment
rule(/^(target player|target opponent) returns each commander they control from the battlefield to the command zone$/, (m) => ({ type: 'commandersHome', who: 'target', target: { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1, types: [] } })); // v1.165: Leadership Vacuum
// v1.165: Voting (701.38) — Will of the council / Council's dilemma with two named choices. "Starting with you, each player votes for death or torture."
rule(/^(?:starting with you, )?each player (?:secretly )?votes for ([a-z' ]+?) or ([a-z' ]+?)(?:, then those votes are revealed)?$/, (m) => (/^(?:a|an|another|up to|target)\b/.test(m[1]) ? null : { type: 'vote', options: [m[1].trim(), m[2].trim()] }));
// Council's dilemma: "Put a +1/+1 counter on ~ for each strength vote and create a 1/1 white Soldier creature token for each numbers vote." / "For each evidence vote, investigate."
rule(/^(.+?) for each ([a-z' ]+?) vote(?:,? and (.+?) for each ([a-z' ]+?) vote)?$/, (m) => { const out = []; const subj = /^(each opponent|each player|target opponent|target player) /.exec(m[1])?.[1]; for (let [txt, opt] of [[m[1], m[2]], [m[3], m[4]]]) { if (!txt) continue; if (subj && txt === m[3] && !/^(each|you|target|put|create|draw|~)\b/.test(txt)) txt = `${subj} ${txt}`; const r = parseEffectText(txt.replace(/^(?:then )?you /, '') + '.'); if (!r.effects.length || r.unhandled.length) return null; out.push({ type: 'repeatVotes', opt: opt.trim(), effects: r.effects }); } return out; });
rule(/^(?:you )?draw cards equal to the number of ([a-z' ]+?) votes$/, (m) => ({ type: 'repeatVotes', opt: m[1].trim(), effects: [{ type: 'draw', n: 'a', who: 'you' }] })); // Truth or Consequences
// v1.165: Magister of Worth — "each player returns each creature card from their graveyard to the battlefield"
rule(/^each player returns each (creature|artifact|enchantment|land|permanent) card from their graveyard to the battlefield$/, (m) => ({ type: 'returnAllGy', filter: m[1], allGy: true }));
rule(/^for each ([a-z' ]+?) vote, (.+)$/, (m) => { const r = parseEffectText(m[2] + '.'); return r.effects.length && !r.unhandled.length ? { type: 'repeatVotes', opt: m[1].trim(), effects: r.effects } : null; });
rule(/^all permanents you control phase out$/, () => ({ type: 'phaseOut', allYours: true }));
rule(/^until your next turn, your life total can't change and you gain protection from everything$/, () => [{ type: 'lifeLockNext' }, { type: 'protEverything' }]);
rule(/^until your next turn, your life total can't change$/, () => ({ type: 'lifeLockNext' }));
rule(/^target permanent phases out$/, () => ({ type: 'phaseOut', target: { types: ['permanent'], controller: null, count: 1 } }));
// Cloudstone Curio
rule(/^return another permanent you control that shares a permanent type with it to its owner's hand$/, () => ({ type: 'bounceSharedType' }));
// Nogi, Draco-Zealot
rule(/^until end of turn, ~ becomes an? ([a-z]+) with base power and toughness (\d+)\/(\d+) and gains ([a-z ]+)$/, (m) => [{ type: 'eotSubtype', sub: m[1], who: 'self' }, { type: 'setBase', p: +m[2], t: +m[3], who: 'self' }, { type: 'pump', p: '+0', t: '+0', keywords: [m[4].trim()], who: 'self' }]);
// Hofri Ghostforge
rule(/^create a token that's a copy of that creature, except it's a ([a-z]+) in addition to its other types and it has "when ~ leaves the battlefield, return the exiled card to its owner's graveyard\.?"\.?$/, (m) => ({ type: 'hofriCopy', sub: m[1] }));
// Lozhan: "~ deals damage equal to that spell's mana value to any target that isn't a commander"
rule(/^~ deals damage equal to that spell's mana value to any target that isn't a commander$/, () => ({ type: 'damage', n: 'x', xCount: '@spellMv', target: { types: ['creature', 'planeswalker', 'battle'], controller: null, count: 1, upTo: false, any: true, players: true, notCommander: true } }));
// Selvala: "its controller may draw a card if its power is greater than each other creature's power"
rule(/^its controller may draw a card if its power is greater than each other creature's power$/, () => ({ type: 'draw', n: 1, forPlayer: 'subjectCtl', mayDraw: true, cond: { k: 'subjectStrictlyBiggest' } }));
// Rivaz: "It gains 'When this creature dies, exile it.'"
rule(/^it gains "when ~ dies, exile it\.?"$/, () => ({ type: 'exileOnDies' }));
// The Kami War: "Exile ~, then return it to the battlefield transformed under your control."
// Nicol Bolas, the Ravager: "Exile ~, then return him to the battlefield transformed under his owner's control."
rule(/^exile (?:~|it|him|her), then return (?:it|him|her|them) to the battlefield transformed under (your|(?:its|his|her|their) owner's) control$/, (m) => ({ type: 'exileReturnTransformed', owner: m[1] !== 'your' }));
// O-Kagachi Made Manifest
rule(/^defending player chooses a nonland card in your graveyard\. return that card to your hand\. ~ gets \+x\/\+0 until end of turn, where x is the mana value of that card$/, () => ({ type: 'okagachi' }));
// Sarkhan, Soul Aflame: "you may have ~ become a copy of it until end of turn, except its name is ~ and it's legendary in addition to its other types."
rule(/^(?:you may )?(?:have )?~ become a copy of (?:it|that creature) until end of turn, except its name is ~(?: and it's legendary in addition to its other types)?$/, (m) => ({ type: 'tempCopy', who: 'subject', keepName: true, legendary: /legendary/.test(m[0]) }));
// Mirage Mirror: "~ becomes a copy of target artifact, creature, enchantment, or land until end of turn."
rule(/^~ becomes a copy of (target [a-z, ]+?) until end of turn$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'tempCopy', target: t } : null; });
// Rhys the Redeemed: "For each creature token you control, create a token that's a copy of that creature."
rule(/^for each creature token you control, create a token that's a copy of that creature$/, () => ({ type: 'copyEachToken' }));
// Scute Swarm: "If you control six or more lands, create a token that's a copy of ~ instead." (replaces the sentence before)
// v1.84 Tragic Slip: "That creature gets -13/-13 until end of turn instead if a creature died this turn."
rule(/^(?:that creature|it) gets ([+-]\d+|[+-]x)\/([+-]\d+|[+-]x) until end of turn instead if (.+)$/, (m) => { const c = parseCond(m[3]); return c ? { type: 'pump', p: m[1], t: m[2], keywords: [], onPrev: true, cond: c, insteadOfPrev: true } : null; });
rule(/^if (.+?), create a token that's a copy of ~ instead$/, (m) => { const c = parseCond(m[1]); return c ? { type: 'copySelfToken', cond: c, insteadOfPrev: true } : null; });
// Endbringer: "Target creature can't attack or block this turn."
rule(/^(target .+?) can't attack or block this turn$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'pump', p: '+0', t: '+0', keywords: ['pacified'], target: t } : null; });
// Geode Golem: "you may cast your commander from the command zone without paying its mana cost"
rule(/^(?:you may )?cast your commander from the command zone without paying its mana cost$/, () => ({ type: 'castCommanderFree' }));
// Matter Reshaper: "Reveal the top card of your library. You may put that card onto the battlefield if it's a permanent card with mana value 3 or less. Otherwise, put that card into your hand."
rule(/^reveal the top card of your library$/, () => ({ type: 'revealTop' }));
rule(/^(?:you may )?put that card onto the battlefield if it's a permanent card with mana value (\d+) or less$/, (m) => ({ type: 'revealedToBattlefield', maxCmc: +m[1] }));
rule(/^otherwise, put that card into your hand$/, () => ({ type: 'revealedToHand' }));
// God-Eternal Bontu: "Sacrifice any number of other permanents, then draw that many cards."
rule(/^sacrifice any number of other permanents, then draw that many cards$/, () => ({ type: 'sacAnyDraw' }));
// Zul Ashur: "You may cast target Zombie creature card from your graveyard this turn."
rule(/^(?:you may )?cast target (.*?)card from your graveyard this turn$/, (m) => ({ type: 'castFromGyThisTurn', filter: m[1].trim() }));
// Consumed by Greed: "Target opponent sacrifices a creature with the greatest power among creatures they control."
rule(/^(target opponent|each opponent) sacrifices a creature with the greatest power among creatures (?:they control|that player controls)$/, (m) => ({ type: 'edict', who: m[1] === 'each opponent' ? 'opponents' : 'target', filter: { types: ['creature'] }, greatest: true, ...(m[1] === 'target opponent' ? { target: { playersOnly: true, opponentOnly: true, count: 1 } } : {}) }));
// Razorlash Transmogrant: "Return ~ from the graveyard to the battlefield with a +1/+1 counter on it."
rule(/^return ~ from (?:the|your) graveyard to the battlefield(?: tapped)? with a \+1\/\+1 counter on it$/, () => ({ type: 'returnSelfGy', dest: 'battlefield', p1p1: 1 }));
// Takenuma, Abandoned Mire (v1.43): "This ability costs {1} less to activate for each legendary creature you control."
rule(/^this ability costs \{1\} less to activate for each (.+? you control)$/, (m) => ({ type: 'abilityCostLess', forEach: m[1] }));
rule(/^this ability costs \{1\} less to activate for each ([a-z]+) counter on ~$/, (m) => ({ type: 'abilityCostLess', counter: m[1] }));
// "You may play lands and cast spells from the top of your library", "Once each turn, you may cast an instant or sorcery
// spell from the top of your library", "As long as an opponent controls more lands than you, you may play lands from …",
// Bolas's Citadel (pay life instead of mana), Elsha (as though it had flash). Returns a castFromTop static or null.
// The Belligerent, Gwenom: "Until end of turn, you may look at the top card of your library any time, and you may play
// lands and cast spells from the top of your library." (v1.43)
rule(/^until end of turn, you may look at the top card of your library any time,? and (you may .+ from the top of your library)$/, (m) => { const st = topPermission(m[1]); return st ? { type: 'tempTop', st } : null; });
rule(/^if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost$/, () => ({ type: 'tempTopCitadel' }));
export function topPermission(l) {
  l = String(l).toLowerCase().replace(/\.$/, '').trim().replace(/^(?:coven|delirium|threshold|[^—]{3,40}) — (?=as long as|you may|once)/, '');
  let m; let cond = null; let condK = null; let once = false; let citadel = false; let flash = false;
  if (/\. if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost$/.test(l)) { citadel = true; l = l.replace(/\. if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost$/, ''); }
  let haste = false; let counter = false;
  if (/\. if you cast a creature spell this way, it gains haste until end of turn$/.test(l)) { haste = true; l = l.replace(/\. if you cast a creature spell this way, it gains haste until end of turn$/, ''); }
  if (/\. if you cast a creature spell this way, that creature enters with an additional \+1\/\+1 counter on it$/.test(l)) { counter = true; l = l.replace(/\. if you cast a creature spell this way, that creature enters with an additional \+1\/\+1 counter on it$/, ''); }
  l = l.replace(/(you may) play the top card of your library$/, '$1 play cards from the top of your library');
  // v1.43: riders and costs on the permission (Galea, The Fourth Doctor, Into the Pit, Falco Spara, "by paying life").
  let equipAttach = false; let onCast = null; let extraCost = null;
  if (/\. when you cast an equipment spell this way, it gains "when ~ enters, attach it to target creature you control\.?"$/.test(l)) { equipAttach = true; l = l.replace(/\. when you cast an equipment spell this way, it gains .+$/, ''); }
  if ((m = /\. when you do, (create (?:a|an|one|two) [a-z ]+ tokens?)$/.exec(l))) { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1) + '.', 2); if (r.unhandled.length) return null; onCast = r.effects; l = l.slice(0, m.index); }
  if ((m = / by (sacrificing a nonland permanent|removing a counter from a creature you control|paying (\d+) life) in addition to paying (?:their|its) other costs$/.exec(l))) { extraCost = m[1].startsWith('sacrificing') ? { cost: 'sacNonland' } : m[1].startsWith('removing') ? { cost: 'removeCounter' } : { cost: 'life', n: +m[2] }; l = l.slice(0, m.index); }
  if (/ by paying life equal to (?:its|their) mana value rather than paying (?:its|their) mana costs?$/.test(l)) { citadel = true; l = l.replace(/ by paying life equal to .+$/, ''); }
  // Trailing condition: "You may cast Dragon spells from the top of your library if you control a Dragon."
  if ((m = /^(you may .+ from the top of your library),? (?:if|as long as) (.+)$/.exec(l))) { const c2 = parseCond(m[2]); if (!c2) return null; cond = c2; l = m[1]; }
  if (/\. if you cast a spell this way, you may cast it as though it had flash$/.test(l)) { flash = true; l = l.replace(/\. if you cast a spell this way, you may cast it as though it had flash$/, ''); }
  if ((m = /^as long as (.+?), (you may .+)$/.exec(l))) {
    const c = m[1]; l = m[2];
    if (/^an opponent controls more lands than you$/.test(c)) condK = 'oppMoreLands';
    else if (/^~ is attached to a creature$/.test(c)) condK = 'attached';
    else if (/^~ attacked this turn$/.test(c)) condK = 'selfAttacked';
    else if (/^you control three or more creatures with different powers$/.test(c)) condK = 'diffPowers3';
    else if (/^there are four or more card types among cards in your graveyard$/.test(c)) condK = 'delirium';
    else if (/^you've cast a spell this turn$/.test(c)) condK = 'castThisTurn';
    else { cond = parseCond(c); if (!cond) return null; }
  }
  if ((m = /^once (?:each turn|during each of your turns), (you may .+)$/.exec(l))) { once = true; l = m[1]; }
  // "cast creature spells and play land cards" / "play land cards and cast …" (play = lands too; cast = spells only).
  l = l.replace(/^you may cast (.+?) and play (?:lands|land cards) from the top of your library$/, 'you may play lands and cast $1 from the top of your library')
    .replace(/^you may play (?:land cards|lands) and cast (.+?) from the top of your library$/, 'you may play lands and cast $1 from the top of your library');
  if ((m = /^you may play (?:a )?([a-z]+) lands? (?:and|or) cast (?:a )?\1 spells? from the top of your library$/.exec(l))) l = `you may play ${m[1]} lands and cast ${m[1]} spells from the top of your library`;
  if (!(m = /^you may (play lands and cast|play|cast) (.+?) from the top of your library$/.exec(l))) return null;
  let lands = false; let what = m[2];
  if (m[1] === 'play lands and cast') lands = true;
  else if (m[1] === 'play') {
    if (/^(?:the top card|cards)$/.test(what)) { lands = true; what = 'spells'; }
    else if (/^lands$/.test(what)) { lands = true; what = null; }
    else if ((m = /^(?:a )?([a-z]+) lands? (?:and|or) cast (?:a )?([a-z]+) spells?$/.exec(what))) { lands = m[1]; what = m[2] + ' spells'; }
    // "play artifact cards", "play Elf cards": spells of that kind, and lands of that kind with your land drop.
    else if ((m = /^(?:an? )?((?:[a-z]+(?:,| and| or)? )*?)(?:permanent )?cards?$/.exec(what))) { const q = m[1].trim(); lands = q || true; what = q ? `${q} spells` : 'spells'; }
    else return null;
  }
  if (what && !/spells?$|spells? with .+$/.test(what)) return null;
  return { kind: 'castFromTop', what, lands, cond, condK, once, citadel, flash, haste, counter, equipAttach, onCast, extraCost };
}

// v1.114: what a permanent's state can be in "as long as ~ is …" / "equipped creature is …" (null if unknown).
const STATE_WORDS = ['equipped', 'enchanted', 'modified', 'tapped', 'untapped', 'attacking', 'blocking', 'monstrous', 'renowned'];
function permState(w) {
  w = w.trim(); let m;
  if (STATE_WORDS.includes(w)) return { is: w };
  if (w === 'attacking or blocking') return { is: 'attackingOrBlocking' };
  if ((m = /^named (.+)$/.exec(w))) return { is: 'named', what: m[1].trim() }; // v1.140: "As long as equipped creature is named Red Ranger" (Power Sword)
  if (w === 'attached to a creature') return { is: 'attachedToCreature' };
  if ((m = /^enchanted by exactly (one|two|three|\d+) auras?$/.exec(w))) return { is: 'auraCount', min: wordToNum(m[1], 1), max: wordToNum(m[1], 1) };
  if ((m = /^enchanted by (one|two|three|\d+) or more auras?$/.exec(w))) return { is: 'auraCount', min: wordToNum(m[1], 1), max: 99 };
  if (/^enchanted, equipped, and has a counter on it$/.test(w)) return { is: 'all', list: ['enchanted', 'equipped', 'counter'] };
  // "legendary", "red", "a creature", "a Vampire", "an artifact creature"
  if (/^(?:legendary|white|blue|black|red|green|colorless|multicolored)$/.test(w)) return { is: 'text', what: w };
  if ((m = /^an? ((?:legendary |white |blue |black |red |green |colorless |artifact |enchantment |land )*)(creature|artifact|enchantment|land|planeswalker|[a-z]+)$/.exec(w)) && !/^(?:copy|token|spell|card|player|opponent|target|number|result|color|type)$/.test(m[2])) return { is: 'text', what: (m[1] + m[2]).trim() };
  return null;
}

// v1.114: "it" in a condition is the equipped / enchanted creature when the ability is about that creature.
function itIs(c, of) {
  if (!c || typeof c !== 'object') return c;
  if (c.k === 'state' && c.of === 'it') return { ...c, of };
  if (c.c) return { ...c, c: itIs(c.c, of) };
  if (c.of && Array.isArray(c.of)) return { ...c, of: c.of.map((q) => itIs(q, of)) };
  return c;
}

// v1.160: "you control …" — only when the game can count it. Two parts joined by "and" / "or" are read one by one: "an artifact and
// an enchantment", "a Desert or there is a Desert card in your graveyard", "another Merfolk or an Island".
function countCond(c) {
  let m; let base = null;
  if ((m = /^you control no (.+)$/.exec(c))) base = { k: 'count', what: m[1], max: 0 };
  else if ((m = /^you control (one|two|three|four|five|six|seven|eight|nine|ten|\d+) or fewer (.+)$/.exec(c))) base = { k: 'count', what: m[2], max: wordToNum(m[1], 1) };
  else if ((m = /^you control (a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?: or more)? (.+)$/.exec(c))) base = { k: 'count', what: m[2], min: m[1] === 'another' ? 2 : wordToNum(m[1], 1), other: m[1] === 'another' };
  if (!base) return null;
  if (countable(`${base.what} you control`)) return base;
  for (const [sep, k] of [[' and ', 'all'], [' or ', 'anyOf']]) for (let i = c.indexOf(sep); i > 0; i = c.indexOf(sep, i + 1)) {
    const right = c.slice(i + sep.length); const L = parseCond(c.slice(0, i)); if (!L) continue;
    const R = (/^(?:an?|another) /.test(right) && countCond(`you control ${right}`)) || (/^(?:an?|there|you|have|it's) /.test(right) && parseCond(right.replace(/^have /, 'you have ')));
    if (R) return { k, of: [L, R] };
  }
  return null;
}
export function parseCond(c) {
  // ---- v1.175 (fixer B, batch 2) ----
  { const dm = /^(\d+) or more damage was dealt to (?:it|~) this turn$/.exec(c); if (dm) return { k: 'dmgOnMe', min: +dm[1] }; } // Rushing-Tide Zubera
  if (/^it had one or more counters on it$/.test(c)) return { k: 'subjHadCounter' }; // Nikara
  if (/^its toughness was less than 1$/.test(c)) return { k: 'subjFlat' }; // Massacre Girl
  // ---- v1.175 (fixer B, batch 1) ----
  { const lm = /^you have (\d+) or more cards in your library$/.exec(c); if (lm) return { k: 'libMin', min: +lm[1] }; } // Battle of Wits
  if (/^a creature not named ~ died this turn$/.test(c)) return { k: 'otherNameDied' }; // Ebondeath
  // ---- v1.175 (fixer B, part 1) ----
  if (/^you have max speed$/.test(c)) return { k: 'maxSpeed' };
  // ---- v1.174 (fixer C) ----
  if (/^you had a land enter the battlefield under your control this turn$/.test(c)) return { k: 'enteredSub', sub: 'land' }; // Searing Blaze
  if (/^it's the first combat phase of the turn$/.test(c)) return { k: 'firstCombat' }; // Finest Hour, Genji Glove
  { const gm = /^there are (\w+) or more creature cards total in all graveyards$/.exec(c); if (gm) return { k: 'gyAll', min: wordToNum(gm[1], 10) }; } // Avatar of Woe
  if (/^an opponent searched their library this turn$/.test(c)) return { k: 'oppSearched' }; // Archive Trap
  { const em = /^an opponent had (two|three|\d+) or more creatures enter the battlefield under their control this turn$/.exec(c); if (em) return { k: 'oppCrowd', min: wordToNum(em[1], 2) }; } // Whiplash Trap
  if (/^(?:it's|~'s|~ is) paired with a creature with soulbond$/.test(c)) return { k: 'pairedSoulbond' }; // v1.172 (fixer A): Flowering Lumberknot
  { const am = /^you don't control another (.+)$/.exec(c.trim()); if (am && countable(`other ${am[1]} you control`)) return { k: 'count', what: am[1], max: 0, other: true }; } // v1.162
  c = c.trim(); let m;
  if ((m = /^([a-z' ]+?) gets more votes( or the vote is tied)?$/.exec(c))) return { k: 'vote', opt: m[1], orTie: !!m[2] }; // v1.165: voting
  if ((m = /^you control an? (?:creature|permanent|artifact) named (.+)$/.exec(c))) return { k: 'controlNames', names: [m[1].trim()] }; // v1.153: one card's name may hold a comma (Rita's Wand: "a creature named Rita Repulsa, Space Witch")
  if ((m = /^you control (?:creatures |permanents |artifacts |a creature |a permanent )?named (.+)$/.exec(c))) return { k: 'controlNames', names: m[1].split(/,\s*(?:and\s+)?|\s+and\s+/).map((x) => x.trim()).filter(Boolean) }; // v1.136: Titanus
  if ((m = /^you control (one|two|three|four|five|six|seven|eight|nine|ten|twenty|\d+) or more ([a-z]+?)s? named ~$/.exec(c))) return { k: 'namedSelf', min: wordToNum(m[1], 1), what: m[2] };
  if ((m = /^a creature named (.+?) crewed (?:it|~) this turn$/.exec(c))) return { k: 'crewedByName', name: m[1] }; // v1.148: Zords
  if (/^you control your commander$|^you control a commander$/.test(c)) return { k: 'commander' };
  if (/^it's your turn$/.test(c)) return { k: 'myTurn' };
  if (/^it's not your turn$/.test(c)) return { k: 'notMyTurn' };
  if (/^(?:~|it|he|she|this spell) was kicked$/.test(c)) return { k: 'kicked' };
  if (/^~ isn't a token$/.test(c)) return { k: 'selfNotToken' }; // v1.174: Progenitor Mimic
  if ((m = /^(?:its|~'s|this spell's) (surge|spectacle|prowl|freerunning|awaken|dash|blitz|sneak|madness|bestow|evoke|emerge) cost was paid$/.exec(c))) return { k: 'altPaid', mode: m[1] }; // v1.131
  if (/^(?:~|it|he|she|this spell) wasn't kicked$/.test(c)) return { k: 'notKicked' };
  if ((m = /^(?:~|it|this spell) was kicked with its ((?:\{[^}]+\})+) kicker$/.exec(c))) return { k: 'kickedWith', cost: m[1] }; // v1.154: Kicker A and/or B
  if (/^(?:~|it|this spell) was foretold$/.test(c)) return { k: 'altPaid', mode: 'foretell' }; // v1.156
  if (/^(?:~|it|this spell) was kicked twice$/.test(c)) return { k: 'kickedTwice' };
  if ((m = /^you have at least (\d+) life more than your starting life total$/.exec(c))) return { k: 'lifeAboveStart', n: +m[1] };
  if (/^you control the creature with the greatest power or tied for the greatest power$/.test(c)) return { k: 'greatestPowerYours' };
  if (/^the gift was promised$/.test(c)) return { k: 'gift' };
  if (/^the gift wasn't promised$/.test(c)) return { k: 'not', c: { k: 'gift' } };
  if ((m = /^x is (\d+) or more$/.exec(c))) return { k: 'x', min: +m[1] };
  if ((m = /^you have (\d+) or more life$/.exec(c))) return { k: 'life', min: +m[1] };
  // Mul Daya Channelers, Vampire Nocturnus: "the top card of your library is a creature card / is black" (v1.43).
  if ((m = /^the top card of your library is (?:an? )?([a-z ]+?)(?: card)?$/.exec(c))) return { k: 'topIs', what: m[1] };
  if ((m = /^you have (\d+) or less life$/.exec(c))) return { k: 'life', max: +m[1] };
  if ((m = /^you have exactly (\w+) cards in (?:your )?hand$/.exec(c)) && (+m[1] || wordToNum(m[1], 0))) { const n = +m[1] || wordToNum(m[1], 0); return { k: 'hand', min: n, max: n }; } // v1.173: Triskaidekaphile
  if ((m = /^you have no cards in hand$/.exec(c))) return { k: 'hand', max: 0 };
  if ((m = /^you have (\w+) or more cards in (?:your )?hand$/.exec(c))) return { k: 'hand', min: wordToNum(m[1], 7) }; // v1.144 (nightly): Jushi Apprentice
  if ((m = /^there are (\w+) or more ([a-z]+) counters on ~$/.exec(c))) return { k: 'selfCounters', kind: m[2], min: wordToNum(m[1], 1) }; // v1.144 (nightly): Budoka Pupil
  { const cc = countCond(c); if (cc) return cc; } // v1.160
  if ((m = /^there are (one|two|three|four|five|six|seven|eight|nine|\d+) or more (.+) in your graveyard$/.exec(c.replace(/^there are (?:ten|eleven|twelve|thirteen|fifteen|twenty)\b/, (z) => `there are ${{ ten: 10, eleven: 11, twelve: 12, thirteen: 13, fifteen: 15, twenty: 20 }[z.slice(10)]}`).replace(/^there are (\d+)/, 'there are $1'))) && countable(`${m[2]} in your graveyard`)) return { k: 'gy', what: m[2], min: wordToNum(m[1], 1) };
  // Padeem: "you control the artifact with the highest mana value or tied for the highest mana value"
  if (/^you control the artifact with the highest mana value or tied for the highest mana value$/.test(c)) return { k: 'highestArtifact' };
  // Y'shtola: "a player lost 4 or more life this turn"; Surrak: "creatures you control have total power 8 or greater".
  if ((m = /^(?:a player|an opponent) lost (\w+) or more life this turn$/.exec(c))) return { k: 'anyLostLife', min: wordToNum(m[1], 1), opp: /opponent/.test(c) };
  if ((m = /^creatures you control have total power (\d+) or greater$/.exec(c))) return { k: 'totalPower', min: +m[1] };
  // Betor, Kin to All
  if ((m = /^creatures you control have total toughness (\d+) or greater$/.exec(c))) return { k: 'totalTough', min: +m[1] };
  // Tiamat: "When ~ enters, if you cast it, …"
  if (/^you cast (?:it|~)$/.test(c)) return { k: 'wasCast' };
  // Lux Artillery: "there are thirty or more counters among artifacts and creatures you control"
  if ((m = /^there are (\w+) or more counters among artifacts and creatures you control$/.exec(c))) return { k: 'countersAmong', min: wordToNum(m[1], 30) };
  // Oversold Cemetery, Pit Keeper: "if you have four or more creature cards in your graveyard" (v1.43).
  if ((m = /^you have (one|two|three|four|five|six|seven|\d+) or more (.+) in your graveyard$/.exec(c))) return { k: 'gy', what: m[2], min: wordToNum(m[1], 1) };
  if (/^you(?:'ve)? created (?:a|one or more) tokens? this turn$/.test(c)) return { k: 'createdToken' };
  if (/^you cast (?:~|this spell) during your main phase$/.test(c)) return { k: 'castMain' };
  if (/^you(?:'ve)? cast a noncreature spell this turn$/.test(c)) return { k: 'castNoncreature' };
  if ((m = /^you've cast (two|three|four|\d+) or more spells this turn$/.exec(c))) return { k: 'castCount', min: wordToNum(m[1], 2) }; // v1.112 (Xerex Strobe-Knight)
  if (/^~ is untapped$/.test(c)) return { k: 'selfUntapped' };
  if (/^~ is tapped$/.test(c)) return { k: 'selfTapped' };
  if (/^no spells were cast last turn$/.test(c)) return { k: 'noSpellsLastTurn' }; // v1.125: werewolves
  if (/^a player cast two or more spells last turn$/.test(c)) return { k: 'twoSpellsLastTurn' }; // v1.125: storage lands
  if (/^you attacked (?:with a creature )?this turn$/.test(c)) return { k: 'attacked' };
  if (/^you're the monarch$/.test(c)) return { k: 'monarch' };
  if ((m = /^an opponent has (\w+) or more poison counters$/.exec(c))) return { k: 'oppPoison', min: wordToNum(m[1], 3) }; // v1.133: Corrupted (activate only if)
  if (/^you cast it from your hand$/.test(c)) return { k: 'castFromHand' }; // v1.133
  if ((m = /^(?:it|~) has power (\d+) or greater$/.exec(c))) return { k: 'selfPower', min: +m[1] };
  if ((m = /^~'s power is (\d+) or greater$/.exec(c))) return { k: 'selfPower', min: +m[1] }; // v1.132: Bloodshot Trainee
  if (/^you controlled that permanent$/.test(c)) return { k: 'controlledPrev' };
  if (/^you (?:win|won)(?: the clash)?$/.test(c)) return { k: 'wonClash' }; // v1.132: "Clash with an opponent. If you win, …" // v1.132: Boomerang Basics
  if ((m = /^you cast it from your hand and there are (\w+) or more other creatures on the battlefield$/.exec(c))) return { k: 'castFromHandCrowd', min: wordToNum(m[1], 5) };
  if (/^that player attacked you during their last turn$/.test(c)) return { k: 'thatAttackedYou' };
  if ((m = /^you revealed an? (\w+) card or controlled an? (\w+) as you cast (?:~|this spell)$/.exec(c))) return { k: 'kindredAtCast', subtype: m[1] };
  if (/^(?:the player|that player|they) can't$/.test(c)) return { k: 'notDid' };
  if (/^~ attacked this turn$/.test(c)) return { k: 'selfAttacked' };
  if (/^you have a full party$/.test(c)) return { k: 'fullParty' };
  if ((m = /^you(?:'ve)? gained (\d+|a|one|two|three|four|five) or more life this turn$/.exec(c))) return { k: 'gainedLife', min: wordToNum(m[1]) };
  if (/^you(?:'ve)? gained life this turn$/.test(c)) return { k: 'gainedLife', min: 1 };
  if ((m = /^(?:an opponent|that player|target opponent|defending player) controls more (creatures|lands) than you$/.exec(c))) return { k: 'behind', what: m[1] };
  if ((m = /^an? ((?:creature |land |artifact )?)card left your graveyard this turn$/.exec(c))) return { k: 'leftGy', what: m[1].trim() };
  if ((m = /^you control (twenty|\d+|[a-z]+) or more (artifacts|creatures|lands|enchantments)$/.exec(c))) return { k: 'count', what: m[2], min: wordToNum(m[1], 1) };
  // v1.121: The Incredible Hulk — "If he's attacking, …" (a pronoun for the card itself).
  if (/^(?:~ is|~'s|he's|he is|she's|she is) attacking$/.test(c)) return { k: 'selfAttacking' };
  if ((m = /^at least (\w+) (colorless|white|blue|black|red|green) mana was spent to cast (?:~|this spell|it)$/.exec(c))) return { k: 'spentAtLeast', n: wordToNum(m[1], 1), color: { colorless: 'C', white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]] };
  if ((m = /^an opponent controls (\w+) or more ([a-z ]+?)s?$/.exec(c))) return { k: 'oppCount', what: m[2], min: wordToNum(m[1], 1) };
  if ((m = /^you have at least (\w+) life more than your starting life total$/.exec(c))) return { k: 'lifeAboveStart', n: wordToNum(m[1], 1) };
  if ((m = /^an? ([a-z]+) died under your control this turn$/.exec(c))) return { k: 'diedThisTurn', what: m[1] };
  if (/^it wasn't cast$/.test(c)) return { k: 'thatNotCast' }; // v1.171: Rapid Augmenter
  if (/^a creature died this turn$/.test(c)) return { k: 'diedThisTurn', what: 'creature', any: true };
  // Guardian Project (v1.84)
  if (/^it doesn't have the same name as another creature you control or a creature card in your graveyard$/.test(c)) return { k: 'uniqueName' };
  if (/^that creature's power is greater than ~'s power or its toughness is greater than ~'s toughness$/.test(c)) return { k: 'evolve' };
  if (/^the amount of mana you spent is greater than ~'s power or toughness$/.test(c)) return { k: 'increment' }; // v1.150 (nightly)
  // The Ozolith (v1.73)
  if (/^(?:it|that creature) had counters on it$/.test(c)) return { k: 'subjectHadCounters' };
  if (/^~ has counters on it$/.test(c)) return { k: 'selfHasCounters' };
  // Dungeons (v1.71): Acererak, "if you haven't completed Tomb of Annihilation"; "if you've completed a dungeon".
  if ((m = /^you haven't completed (a dungeon|[a-z' ]+)$/.exec(c))) return { k: 'not', c: { k: 'completedDungeon', name: m[1] === 'a dungeon' ? null : m[1] } };
  if ((m = /^you(?:'ve)? completed (a dungeon|[a-z' ]+)$/.exec(c))) return { k: 'completedDungeon', name: m[1] === 'a dungeon' ? null : m[1] };
  // The Book of Vile Darkness: "if you lost 2 or more life this turn"
  if ((m = /^you lost (\w+) or more life this turn$/.exec(c))) return { k: 'lostLife', min: wordToNum(m[1], 1) };
  if (/^you lost life this turn$/.test(c)) return { k: 'lostLife', min: 1 };
  if (/^it has mutate$/.test(c)) return { k: 'spellMutate' }; // v1.162: Pollywog Symbiote
  if (/^you have an enduring story$/.test(c)) return { k: 'story' }; // v1.161
  if (/^(?:it|~) entered this turn$/.test(c)) return { k: 'enteredSelf' };
  if (/^you have the city's blessing$/.test(c)) return { k: 'cityBlessing' };
  if (/^you don't have the city's blessing$/.test(c)) return { k: 'not', c: { k: 'cityBlessing' } };
  if ((m = /^~ has (\w+) or more ([a-z]+) counters on it$/.exec(c))) return { k: 'selfCounters', kind: m[2], min: wordToNum(m[1], 1) };
  if (/^~ entered untapped$|^it entered untapped$/.test(c)) return { k: 'selfUntapped' };
  // Avengers Assemble! (v1.110)
  if ((m = /^you attacked with (?:a|an) ([a-z]+) this turn$/.exec(c))) return { k: 'attackedWithSub', sub: m[1] };
  if ((m = /^(?:a|an) ([a-z]+) entered the battlefield under your control this turn$/.exec(c))) return { k: 'enteredSub', sub: m[1] };
  // v1.112: "an opponent has 10 or less life" (Bloodghast), "{W} was spent to cast it" (Court Hussar).
  if ((m = /^an opponent has (\d+) or less life$/.exec(c))) return { k: 'oppLife', max: +m[1] };
  if ((m = /^\{([wubrg])\} was spent to cast (?:it|~|this spell)$/.exec(c))) return { k: 'spentAtLeast', n: 1, color: m[1].toUpperCase() };
  // v1.113: "if no creatures are on the battlefield" (Pestilence), "if your opponents control no creatures" (Kezzerdrix),
  // "if an opponent has more life than you" (Linvala), "if that player has no cards in hand" (Asylum Visitor).
  if ((m = /^no (.+?) are on the battlefield$/.exec(c)) && countable(`${m[1]} on the battlefield`)) return { k: 'countPhrase', phrase: `${m[1]} on the battlefield`, max: 0 };
  if ((m = /^your opponents control no (.+)$/.exec(c)) && countable(`${m[1]} your opponents control`)) return { k: 'countPhrase', phrase: `${m[1]} your opponents control`, max: 0 };
  if (/^an opponent has more life than you$/.test(c)) return { k: 'oppMoreLife' };
  if ((m = /^(?:that creature|it) is (\d+)\/(\d+)$/.exec(c))) return { k: 'subjectPT', p: +m[1], t: +m[2] }; // Sigil Captain
  if ((m = /^you don't control an? (.+)$/.exec(c)) && countable(`${m[1]} you control`)) return { k: 'count', what: m[1], max: 0 }; // Pest Rescuer
  // "as long as it has ten or more +1/+1 counters on it" (Primordial Hydra, Voice of the Blessed)
  if ((m = /^(?:~|it) has an? (\+1\/\+1|-1\/-1|[a-z]+) counter on (?:it|~)$/.exec(c))) return { k: 'selfCounters', kind: m[1] === '+1/+1' ? 'p1p1' : m[1] === '-1/-1' ? 'm1m1' : m[1], min: 1 }; // v1.132: Baloth Pup
  if ((m = /^(?:~|it) has (\w+) or more (\+1\/\+1|-1\/-1|[a-z]+) counters on (?:it|~)$/.exec(c))) return { k: 'selfCounters', kind: m[2] === '+1/+1' ? 'p1p1' : m[2] === '-1/-1' ? 'm1m1' : m[2], min: wordToNum(m[1], 1) };
  // "as long as you control at least two other Merfolk" (Svyelun)
  if ((m = /^you control at least (\w+) (other )?(.+)$/.exec(c)) && countable(`${m[2] || ''}${m[3]} you control`)) return { k: 'countPhrase', phrase: `${m[2] || ''}${m[3]} you control`, min: wordToNum(m[1], 1) };
  if (/^(?:that player|they) (?:has|have) no cards in hand$/.test(c)) return { k: 'thatHand', max: 0 };
  if (/^a noncreature card (?:is|was) exiled this way$/.test(c)) return { k: 'exiledWas', what: 'noncreature' }; // v1.169: Deathgorge Scavenger
  if ((m = /^~ has fewer than (\w+) ([a-z]+) counters on it$/.exec(c))) return { k: 'fewerCounters', n: wordToNum(m[1], 0), kind: m[2] }; // v1.170
  if ((m = /^your devotion to (white|blue|black|red|green) and (white|blue|black|red|green) is (\w+) or greater$/.exec(c))) return { k: 'devotion2', cols: [COLOR_WORDS[m[1]], COLOR_WORDS[m[2]]], min: wordToNum(m[3], 1) }; // March of the Canonized
  if (/^an opponent's life total is less than half their starting life total$/.test(c)) return { k: 'oppBelowHalf' }; // Anya
  if ((m = /^at least one ([a-z]+) card (?:is|was) milled this way$/.exec(c))) return { k: 'milledWas', what: m[1] }; // v1.170: Liliana
  if ((m = /^a player has (\w+) or fewer cards in hand$/.exec(c))) return { k: 'anyHand', max: wordToNum(m[1], 0) }; // v1.169: Naktamun Lorespinner
  if ((m = /^(?:that player|they) (?:has|have) (\w+) or fewer cards in hand$/.exec(c))) return { k: 'thatHand', max: wordToNum(m[1], 0) }; // v1.135: Hellfire Mongrel, Lavaborn Muse
  // ---- v1.115: the turn record ("this turn" conditions) ----
  if ((m = /^you attacked with (\w+) or more creatures this turn$/.exec(c))) return { k: 'attacked', min: wordToNum(m[1], 2) };
  if ((m = /^(an opponent|a player) was dealt (\w+) or more damage this turn$/.exec(c))) return { k: 'dmgTaken', min: wordToNum(m[2], 1), opp: /opponent/.test(m[1]) };
  if ((m = /^(an opponent|a player) (?:was|has been) dealt damage this turn$/.exec(c))) return { k: 'dmgTaken', min: 1, opp: /opponent/.test(m[1]) };
  if ((m = /^a player was dealt combat damage by an? ([a-z]+) this turn$/.exec(c))) return { k: 'combatDmgBy', what: m[1] };
  if ((m = /^(a|an|another) ([a-z]+) entered (?:the battlefield )?under (your|an opponent's) control this turn$/.exec(c)) && filterOk(m[2])) return { k: 'enteredSub', sub: m[2], ...(m[3] !== 'your' ? { opp: true } : {}), ...(m[1] === 'another' ? { other: true } : {}) };
  if ((m = /^(two|three|four|five|\d+) or more ([a-z ]+?) entered (?:the battlefield )?under your control this turn$/.exec(c)) && filterOk(singularW(m[2]))) return { k: 'enteredSub', sub: singularW(m[2]), min: wordToNum(m[1], 2) };
  if ((m = /^an? (permanent|creature|artifact|enchantment|land|nontoken permanent) you controlled left the battlefield this turn$/.exec(c))) return { k: 'leftBf', what: m[1] };
  if ((m = /^(two|three|four|five|six|seven|eight|\d+) or more creatures died this turn$/.exec(c))) return { k: 'diedThisTurn', what: 'creature', any: true, min: wordToNum(m[1], 2) };
  if (/^no creatures died this turn$/.test(c)) return { k: 'not', c: { k: 'diedThisTurn', what: 'creature', any: true } };
  if ((m = /^another ([a-z]+) died under your control this turn$/.exec(c))) return { k: 'diedThisTurn', what: m[1], other: true };
  if ((m = /^(an opponent|a player) lost life this turn$/.exec(c))) return { k: 'anyLostLife', min: 1, opp: /opponent/.test(m[1]) };
  if ((m = /^you've cast (?:an?|one or more) ([a-z ]+?) spells? this turn$/.exec(c)) && filterOk(m[1].replace(/ or | and /g, ' '))) return { k: 'castCount', min: 1, filter: m[1] };
  if ((m = /^you've cast (two|three|four|\d+) or more ([a-z ]+?) spells this turn$/.exec(c)) && filterOk(m[2].replace(/ or | and /g, ' '))) return { k: 'castCount', min: wordToNum(m[1], 2), filter: m[2] };
  if (/^it has greater power than ~$/.test(c)) return { k: 'subjStronger' }; // v1.168: Ensign Kim
  if ((m = /^(\w+) or more ([a-z]+) cards are in your graveyard$/.exec(c)) && wordToNum(m[1], 0)) return { k: 'gy', what: `${m[2]} cards`, min: wordToNum(m[1], 0) }; // v1.167
  if (/^an opponent has cast a spell this turn$/.test(c)) return { k: 'oppCast' };
  if (/^you descended this turn$/.test(c)) return { k: 'descended' };
  if ((m = /^you've sacrificed an? ([a-z ]+?) this turn$/.exec(c)) && filterOk(m[1])) return { k: 'sacrificed', what: m[1] };
  if (/^it attacked this turn$/.test(c)) return { k: 'selfAttacked' };
  if (/^(?:it|~) dealt combat damage to a player this turn$/.test(c)) return { k: 'selfCombatDmgPlayer' };
  if ((m = /^~ has dealt (\w+) or more damage this turn$/.exec(c))) return { k: 'selfDealt', min: wordToNum(m[1], 1) };
  if (/^it's attacking the player with the most life or tied for most life$/.test(c)) return { k: 'dethrone' };
  // Frodo, Adventurous Hobbit: "if ~ is your Ring-bearer and the Ring has tempted you two or more times this game" (game record).
  if (/^~ is your ring-bearer$/.test(c)) return { k: 'ringBearer' };
  if ((m = /^the ring has tempted you (\w+) or more times this game$/.exec(c))) return { k: 'ringTempted', min: wordToNum(m[1], 2) };
  // Rith, Liberated Primeval: "a creature or planeswalker an opponent controlled was dealt excess damage this turn".
  if (/^a creature or planeswalker an opponent controlled was dealt excess damage this turn$/.test(c)) return { k: 'oppExcess' };
  // ---- v1.114: coin flips and die rolls (the last flip / roll of this ability) ----
  if ((m = /^you (win|won|lose|lost) the flip$/.exec(c))) return { k: 'flip', won: /^w/.test(m[1]) };
  if ((m = /^you (?:win|won) (one|two|three|four|five|\d+) or more flips$/.exec(c))) return { k: 'flipsWon', min: wordToNum(m[1], 1) };
  if ((m = /^(?:the result is|you rolled) (?:a )?(\d+)(?: or (higher|greater|more|less|lower))?$/.exec(c))) return { k: 'dieRange', min: m[2] && /less|lower/.test(m[2]) ? 0 : +m[1], max: m[2] ? (/less|lower/.test(m[2]) ? +m[1] : 999) : +m[1] };
  // ---- v1.114: the state of a permanent: "~ is equipped", "equipped creature is legendary", "enchanted permanent is a creature" ----
  {
    const sm = /^(~|it|equipped creature|enchanted (?:creature|permanent|land|artifact))(?: is|'s) (.+)$/.exec(c.replace(/^it's /, 'it is '));
    if (sm) {
      const of = /^(equipped|enchanted) /.test(sm[1]) ? 'attached' : sm[1] === 'it' ? 'it' : 'self';
      const st = permState(sm[2]);
      // "if it's an Angel" about a card that was just moved stays with the older rule (lastExiledType), which reads the card anywhere.
      if (st && !(of === 'it' && st.is === 'text')) return { k: 'state', of, ...st };
    }
    if ((m = /^(two|three|\d+) or more equipment are attached to (?:it|~|equipped creature)$/.exec(c))) return { k: 'state', of: 'attached', is: 'equipCount', min: wordToNum(m[1], 2) };
    if ((m = /^~ has (\w+) or more counters on it$/.exec(c))) return { k: 'selfCountersAny', min: wordToNum(m[1], 1) };
    if (/^~ is in your graveyard$/.test(c)) return { k: 'selfInGy' };
    if ((m = /^(~|it|equipped creature) (?:isn't|is not) (.+)$/.exec(c))) { const st = permState(m[2]); if (st) return { k: 'not', c: { k: 'state', of: m[1] === 'equipped creature' ? 'attached' : m[1] === 'it' ? 'it' : 'self', ...st } }; }
  }
  // "A and B": both conditions (Blood Baron of Vizkopa), only when both halves are known wordings.
  { let i = c.indexOf(' and '); while (i > 0) { const a = parseCond(c.slice(0, i)); const b = a && parseCond(c.slice(i + 5)); if (a && b) return { k: 'all', of: [a, b] }; i = c.indexOf(' and ', i + 1); } }
  // "A or B": either condition (only when both halves are known wordings).
  { let i = c.indexOf(' or '); while (i > 0) { const a = parseCond(c.slice(0, i)); const b = a && parseCond(c.slice(i + 4)); if (a && b) return { k: 'anyOf', of: [a, b] }; i = c.indexOf(' or ', i + 1); } }
  return ifPart(c); // v1.158: js/parts.js
}

// v1.114: "… at random": the same instruction with the cards picked by the game's rng instead of a player
// ("discard a card at random", "return a creature card at random from your graveyard to your hand").
const RANDOM_OK = new Set(['discard', 'loot', 'exileOwnGy', 'reanimate']);
function atRandom(s) {
  let m;
  if ((m = /^return (a|an|one|two|three|four|\d+) ([a-z ]*?)cards? at random from your graveyard to (your hand|the battlefield)( tapped)?$/.exec(s))) {
    const k = wordToNum(m[1], 1);
    return [{ type: 'reanimate', filter: m[2].trim() || 'card', dest: m[3] === 'your hand' ? 'hand' : 'battlefield', from: 'you', random: true, ...(k > 1 ? { count: k } : {}), ...(m[4] ? { tapped: true } : {}) }];
  }
  const plain = s.replace(/ at random(?= from your graveyard)/, '').replace(/ from your graveyard at random$/, ' from your graveyard').replace(/ cards? at random\b/, (z) => z.replace(' at random', ''));
  if (plain === s || /\bat random\b/.test(plain)) return null;
  const r = parseOne(plain);
  if (!r || !r.every((e) => RANDOM_OK.has(e.type) && (!e.target || e.target.playersOnly))) return null;
  return r.map((e) => ({ ...e, random: true }));
}
function parseOne(s) {
  if (/\byou control also (?:gain|get)\b/.test(s)) return parseOne(s.replace(/\byou control also (gain|get)\b/, 'you control $1')); // v1.170: "also" isn't a kind of permanent (Dawn's Truce)
  if (/^create .+ at the beginning of the next end step$/.test(s)) return null; // v1.164: not now (Rukh Egg)
  if (/\bat random\b/.test(s)) { const r = atRandom(s); if (r) return r; }
  // v1.113: "Target player mills twice X cards" (Drown in Dreams), "Create twice X 1/1 … tokens" (Pest Infestation),
  // "Create half X Food tokens, rounded up" (The Goose Mother): the X wording, with X doubled or halved.
  if (/\b(?:twice|half) x\b/.test(s) && !/\bwhere x\b/.test(s)) {
    const half = /\bhalf x\b/.test(s); const up = /, rounded up$/.test(s); const down = /, rounded down$/.test(s);
    const r = half && !up && !down ? null : parseOne(s.replace(/\b(?:twice|half) x\b/, 'x').replace(/, rounded (?:up|down)$/, ''));
    if (r && r.some((e) => e?.n === 'x')) return r.map((e) => (e?.n === 'x' ? { ...e, ...(half ? { xHalf: up ? 'up' : 'down' } : { xTimes: 2 }) } : e));
  }
  for (const [re, fn] of R) {
    const m = re.exec(s);
    if (m) { const e = fn(m); if (e && !(Array.isArray(e) ? e : [e]).some((q) => q && 'target' in q && !q.target && /\btargets?\b/.test(s))) return markOther(s, Array.isArray(e) ? e : [e]); } // v1.158: a rule whose target wasn't understood doesn't count
  }
  // v1.112: "exile another target creature", "regenerate another target Elf": the same as "target …", but not this card.
  if (/\banother target\b/.test(s)) { const r = parseOne(s.replace(/\banother target\b/g, 'target')); if (r && r.some((e) => e?.target && typeof e.target === 'object')) return markOther(s, r); }
  // v1.112: "Untap two target lands", "Return X target nonland permanents …", "Destroy any number of target artifacts …":
  // the one-target wording with a different number of targets.
  const cm = /\b(x|any number of|two|three|four|five) target\b/.exec(s);
  if (cm && (s.match(/\btarget\b/g) || []).length === 1 && !/^(?:up to|for each)\b/.test(s)) {
    const r = parseOne(s.replace(cm[0], 'target'));
    const withT = (r || []).filter((e) => e?.target && typeof e.target === 'object' && !e.target.playersOnly);
    if (withT.length === 1 && withT[0].target.count === 1) { withT[0].target = { ...withT[0].target, count: cm[1] === 'x' ? 'x' : cm[1] === 'any number of' ? 99 : wordToNum(cm[1]), upTo: cm[1] === 'any number of' }; return r; }
  }
  return null;
}
// "another target …" / "other target …" can't be the card itself; plain "target …" can (v1.68). Some rules
// build their target spec by hand, so mark it here from the sentence.
function markOther(s, list) {
  if (/\b(?:another|other) target\b/.test(s)) for (const e of list) if (e?.target && typeof e.target === 'object' && !e.target.other) e.target = { ...e.target, other: true };
  return list;
}
function trySplit(s) {
  const one = parseOne(s);
  if (one) return one;
  if (/^at the beginning of the next end step, /.test(s)) return null; // the whole delayed part waits (Ignorant Bliss)
  for (const sep of [', then ', ' and then ', '. then ', ', and ', ' and ', ', ']) { // ", ": "You gain 2 life, draw two cards, then discard two cards" (v1.113)
    const i = s.indexOf(sep);
    if (i > 0) {
      const a = parseOne(s.slice(0, i)) || (sep === ', then ' ? forEach(s.slice(0, i)) : null); const rest = s.slice(i + sep.length); // v1.115: "draw a card for each …, then create …"
      const rest2 = rest.replace(/^you (return|draw|create|exile|put|search|sacrifice|discard|mill|scry|surveil|untap)\b/, '$1'); // v1.126: "… and you untap all lands you control" (Sword of Feast and Famine) // v1.115: "… and you return …" (Witch of the Moors)
      if (a && / where x is /.test(rest) && a.some((e) => (e.n === 'x' || /^[+-]?x$/.test(String(e.p))) && !e.xCount)) continue; // v1.158: X belongs to both halves; the caller reads the whole sentence
      const b = a && (trySplit(rest) || forEach(rest) || equalToCount(rest) || byAmount(rest) || (rest2 !== rest ? trySplit(rest2) : null)); // v1.113: "Mill three cards, then put a +1/+1 counter on ~ for each …" 
      if (a && b) return [...a, ...b];
    }
  }
  return null;
}

// ---------- Mana abilities ----------
function parseManaProduce(s, ci) {
  s = s.trim().replace(/\.$/, '');
  let m;
  if ((m = /^((?:\{[WUBRGC]\})+)$/i.exec(s))) {
    const syms = m[1].toUpperCase().match(/[WUBRGC]/g);
    return syms.map((c) => [c]);
  }
  if ((m = /^\{([WUBRGC])\} or \{([WUBRGC])\}$/i.exec(s))) return [[m[1].toUpperCase(), m[2].toUpperCase()]];
  if ((m = /^\{([WUBRGC])\}, \{([WUBRGC])\}, or \{([WUBRGC])\}$/i.exec(s))) return [[m[1], m[2], m[3]].map((x) => x.toUpperCase())];
  if ((m = new RegExp(`^${NUM} mana of any (?:one )?colou?r(?: in your commander's color identity)?$`, 'i').exec(s))) {
    const cols = /commander's color identity/i.test(s) ? ['CI'] : COLORS;
    return Array.from({ length: wordToNum(m[1]) }, () => cols);
  }
  if ((m = new RegExp(`^${NUM} mana in any combination of colou?rs$`, 'i').exec(s))) return Array.from({ length: wordToNum(m[1]) }, () => COLORS);
  if ((m = /^\{C\}\{C\}$/i.exec(s))) return [['C'], ['C']];
  // Filter lands: "{W}{W}, {W}{U}, or {U}{U}"
  if ((m = /^\{([WUBRG])\}\{\1\}, \{\1\}\{([WUBRG])\}, or \{\2\}\{\2\}$/i.exec(s))) { const o = [m[1].toUpperCase(), m[2].toUpperCase()]; return [o, o]; }
  // Thriving lands: "{G} or one mana of the chosen color"
  if ((m = /^\{([WUBRG])\} or one mana of the chosen colou?r$/i.exec(s))) return [[m[1].toUpperCase(), 'CI']];
  // Exotic Orchard / Reflecting Pool / Fellwar Stone style: treat as any colour
  if (/^one mana of any (?:colou?r|type) that (?:a|lands?) (?:land )?(?:an opponent|you|your opponents?) controls? could produce$/i.test(s)) return [COLORS];
  if (/^one mana of the chosen colou?r$/i.test(s)) return [['CI']];
  if ((m = /^(one|two|three|\d+) mana in any combination of \{([WUBRG])\} and\/or \{([WUBRG])\}$/i.exec(s))) return Array.from({ length: wordToNum(m[1].toLowerCase(), 1) }, () => [m[2].toUpperCase(), m[3].toUpperCase()]);
  if ((m = /^\{([WUBRGC])\} for each ([a-z]+) counter removed this way$/i.exec(s))) { const r = [[m[1].toUpperCase()]]; r.dynamic = m[2].toLowerCase(); r.removeAll = true; return r; }
  // v1.144 (nightly): the Mana Batteries — "{B}, then add an additional {B} for each charge counter removed this way".
  if ((m = /^\{([WUBRGC])\}, then add an additional \{\1\} for each ([a-z]+) counter removed this way$/i.exec(s))) { const r = [[m[1].toUpperCase()]]; r.dynamic = m[2].toLowerCase(); r.removeAll = true; r.plus = 1; return r; }
  if ((m = /^\{([WUBRGC])\} for each (charge|storage) counter on ~$/i.exec(s))) { const r = [[m[1].toUpperCase()]]; r.dynamic = m[2].toLowerCase(); return r; }
  if (/^x mana of any one colou?r, where x is (?:~|[^.]+?)'s power$/i.test(s)) { const r = [COLORS]; r.dynamic = '@power'; return r; }
  // Selvala, Heart of the Wilds
  if (/^x mana in any combination of colou?rs, where x is the greatest power among creatures you control$/i.test(s)) { const r = [COLORS]; r.dynamic = '@greatestPower'; return r; }
  // Mox Amber, Plaza of Heroes: one mana of a colour among your legendary permanents (none: no mana).
  if (/^one mana of any colou?r among legendary creatures and planeswalkers you control$/i.test(s)) { const r = [COLORS]; r.dynamic = '@amongLegendaryCP'; return r; }
  if (/^one mana of any of the exiled card's colou?rs$/i.test(s)) { const r = [COLORS]; r.dynamic = '@imprintColors'; return r; } // v1.122: Chrome Mox
  if (/^one mana of any colou?r among legendary permanents you control$/i.test(s)) { const r = [COLORS]; r.dynamic = '@amongLegendary'; return r; }
  // v1.113: "Add an amount of {G} equal to the greatest power among creatures you control" (Bighorner Rancher);
  // "Add X mana in any combination of colors, where X is the number of creatures with defender you control" (Axebane Guardian).
  // v1.126: Marwyn, the Nurturer — "Add an amount of {G} equal to Marwyn's power."
  if ((m = /^an amount of \{([WUBRGC])\} equal to (?:~|[^.]+?)'s power$/i.exec(s))) { const r = [[m[1].toUpperCase()]]; r.dynamic = '@power'; return r; }
  if ((m = /^an amount of \{([WUBRGC])\} equal to (.+)$/i.exec(s)) && countable(m[2].toLowerCase())) { const r = [[m[1].toUpperCase()]]; r.dynamic = 'count:' + m[2].toLowerCase(); return r; }
  if ((m = /^x mana in any combination of colou?rs, where x is (.+)$/i.exec(s)) && countable(m[1].toLowerCase())) { const r = [COLORS]; r.dynamic = 'count:' + m[1].toLowerCase(); return r; }
  return null;
}

// v1.112: "Activate only during your upkeep and only once each turn." → { yourTurn, phaseOnly: 'upkeep', oncePerTurn, text }.
// null unless every part is understood (then the sentence stays as a Manual step).
function actRestrictions(body) {
  const mm = /activate (?:only|this ability only|no more than (?:twice|three times) each turn)(?: ([^.]+))?\.?/i.exec(body);
  if (!mm) return null;
  const r = { text: mm[0] };
  const lead = /no more than (twice|three times) each turn/i.exec(mm[0]); if (lead) r.perTurnMax = lead[1].toLowerCase() === 'twice' ? 2 : 3;
  const parts = lead ? (mm[1] ? [] : []) : String(mm[1] || '').toLowerCase().split(/ and only |, (?=before attackers)/);
  if (!lead && !mm[1]) return null;
  for (const p0 of parts) {
    const p = p0.trim();
    if (/^(?:as a sorcery|any time you could cast a sorcery)$/.test(p)) r.sorcery = true;
    else if (p === 'as an instant') { /* the normal timing */ }
    else if (p === 'once each turn') r.oncePerTurn = true;
    else if (p === 'once') r.oncePerGame = true;
    else if (p === 'during your turn') r.yourTurn = true;
    else if (p === 'during your upkeep') { r.yourTurn = true; r.phaseOnly = 'upkeep'; }
    else if (/^during (?:any|each) upkeep(?: step)?$/.test(p)) r.phaseOnly = 'upkeep';
    else if (p === 'during combat') r.phaseOnly = 'combat';
    else if (p === 'before attackers are declared') r.beforeAttackers = true;
    else if (/^if /.test(p)) { const c = parseCond(p.slice(3)); if (!c) return null; r.cond = r.cond ? { k: 'all', of: [r.cond, c] } : c; }
    else return null;
  }
  return r;
}

function parseActivatedCost(costStr) {
  const c = { tap: false, mana: null, sacSelf: false, life: 0, discard: 0, untapSymbol: false, raw: costStr, unhandled: false };
  let m2;
  // v1.170: costs paid with something other than mana, life or a sacrifice (Game.canMore / payMore). Before, an ability with such a
  // cost counted as read but was never offered.
  const more = (x) => { (c.more ||= []).push(x); return true; }; const NW = '(x|an?|one|two|three|four|five|six|seven|eight|nine|ten|thirteen|fifteen|fifty|\\d+)'; const num = (w) => (/^x$/i.test(w) ? 'x' : /^thirteen$/i.test(w) ? 13 : /^fifteen$/i.test(w) ? 15 : /^fifty$/i.test(w) ? 50 : wordToNum(w.toLowerCase(), 1));
  const CK = { '+1/+1': 'p1p1', '-1/-1': 'm1m1' }; const thing = (w) => w.toLowerCase().replace(/ and\/or | and | or /g, ' or ').replace(/s\b/g, '').trim();
  const extra = (p) => { let q;
    if ((q = /^pay ((?:\{e\})+)$/i.exec(p))) return more({ pay: 'energy', n: q[1].length / 3 });
    if ((q = new RegExp(`^pay ${NW} \\{e\\}$`, 'i').exec(p))) return more({ pay: 'energy', n: num(q[1]) });
    if (/^discard ~$/i.test(p)) return more({ pay: 'discardSelf' });
    if (/^reveal ~ from your hand$/i.test(p)) return more({ pay: 'revealSelf' });
    if (/^discard your hand$/i.test(p)) return more({ pay: 'discardHand' });
    if ((q = /^discard (two|three|four) cards$/i.exec(p))) return more({ pay: 'discardN', n: num(q[1]) });
    if (/^return ~ to its owner's hand$/i.test(p)) return more({ pay: 'bounceSelf' });
    if (/^put ~ on the bottom of its owner's library$/i.test(p)) return more({ pay: 'bottomSelf' });
    if ((q = /^mill (a|two|three|four) cards?$/i.exec(p))) return more({ pay: 'mill', n: num(q[1]) });
    if ((q = new RegExp(`^exile ${NW} (?:other )?(?:([a-z]+(?: or [a-z]+)?) )?cards? from (your|a single) graveyard$`, 'i').exec(p))) return more({ pay: 'exileGy', n: num(q[1]), filter: (q[2] || '').toLowerCase(), single: q[3].toLowerCase() !== 'your' });
    if ((q = new RegExp(`^untap ${NW} tapped creatures? you control$`, 'i').exec(p))) return more({ pay: 'untap', n: num(q[1]) });
    if (/^put a card an opponent owns from exile into that player's graveyard$/i.test(p)) return more({ pay: 'process', n: 1 });
    if (/^remove a counter from ~$/i.test(p)) return more({ pay: 'rmFrom', n: 1, self: true });
    if ((q = new RegExp(`^remove ${NW} ([a-z]+|\\+1/\\+1|-1/-1) counters? from ~ and sacrifice it$`, 'i').exec(p)) && !/^x$/i.test(q[1])) { c.removeCounter = { n: num(q[1]), kind: CK[q[2]] || q[2].toLowerCase() }; c.sacSelf = true; return true; }
    if ((q = new RegExp(`^remove ${NW} (?:(\\+1/\\+1|-1/-1|[a-z]+) )?counters? from (among )?(?:an?|another|other)? ?((?:nonland |tapped )?(?:permanent|creature|artifact|artifact or creature|artifact/creature/planeswalker)s?) you control$`, 'i').exec(p))) return more({ pay: 'rmFrom', n: num(q[1]), kind: q[2] ? CK[q[2]] || q[2].toLowerCase() : null, what: q[4].toLowerCase().replace(/s$/, ''), another: /\b(?:another|other) /i.test(p), among: !!q[3] });
    if (/^remove a \+1\/\+1 counter or a charge counter from a permanent you control$/i.test(p)) return more({ pay: 'rmFrom', n: 1, kinds: ['p1p1', 'charge'], what: 'permanent' });
    if (/^discard x cards$/i.test(p)) return more({ pay: 'discardN', n: 'x' }); // v1.171: Gix
    if ((q = new RegExp(`^sacrifice ${NW} nonland permanents$`, 'i').exec(p))) { c.sac = { n: num(q[1]), another: false, filter: 'nonland permanent' }; return true; } // Bolas's Citadel
    if ((q = new RegExp(`^sacrifice ~ and ${NW} ([a-z]+) tokens$`, 'i').exec(p))) { c.sacSelf = true; c.sac = { n: num(q[1]), another: true, filter: q[2].toLowerCase() }; return true; }
    if ((q = new RegExp(`^sacrifice ${NW} (other )?([a-z]+(?:(?: and/or | or | and )[a-z]+)?)$`, 'i').exec(p)) && !/^(?:an?|one)$/i.test(q[1])) { c.sac = { n: num(q[1]), another: !!q[2], filter: thing(q[3]) }; return true; }
    return false; };
  for (let part of costStr.replace(/among other artifacts, creatures, and planeswalkers/i, 'among other artifact/creature/planeswalkers').split(/,\s*/)) {
    part = part.trim();
    if (/^\{T\}$/i.test(part)) c.tap = true;
    else if (/^\{Q\}$/i.test(part)) c.untapSymbol = true;
    else if (/^(\{[^}]+\})+$/.test(part)) c.mana = parseCost(part);
    else if (/^sacrifice (~|this [a-z]+)$/i.test(part)) c.sacSelf = true;
    else if (/^exert (~|this [a-z]+)$/i.test(part)) c.exertSelf = true; // v1.168: Arena of Glory
    else if (/^pay (\d+) life$/i.test(part)) c.life = +/\d+/.exec(part)[0];
    else if (/^discard (a|one) card$/i.test(part)) c.discard = 1;
    else if ((m2 = /^discard an? ([a-z]+) card$/i.exec(part))) c.discardOf = m2[1].toLowerCase(); // v1.156: Putrid Raptor
    else if ((m2 = /^reveal a (white|blue|black|red|green) card in your hand$/i.exec(part))) c.revealColor = COLOR_WORDS[m2[1].toLowerCase()]; // v1.156: Ruthless Ripper
    else if ((m2 = /^return (two|three) ([a-z]+?)s you control to their owner's hand$/i.exec(part))) c.bounce = { filter: m2[2].toLowerCase(), n: wordToNum(m2[1], 2) }; // v1.156: Fathom Seer
    else if (/^sacrifice x other creatures$/i.test(part)) c.sac = { n: 'x', another: true, filter: 'creature' }; // v1.169: Champion of Stray Souls
    else if (/^discard a card with mana value x$/i.test(part)) c.discardMvX = true;
    else if ((m2 = /^remove all (\+1\/\+1|-1\/-1|[a-z]+) counters from ~$/i.exec(part))) c.removeCounter = { n: 0, kind: { '+1/+1': 'p1p1', '-1/-1': 'm1m1' }[m2[1]] || m2[1].toLowerCase(), x: true, all: true }; // v1.159: X = how many were removed
    else if ((m2 = /^remove (a|an|one|two|three|four|five|six|seven|eight|nine|ten|x|\d+|any number of) ([a-z+\/1-]+) counters? from ~$/i.exec(part))) c.removeCounter = { n: /any number/i.test(m2[1]) ? 0 : wordToNum(m2[1].toLowerCase(), 1), kind: m2[2].toLowerCase() === '+1/+1' ? 'p1p1' : m2[2].toLowerCase(), ...(/^x$/i.test(m2[1]) ? { x: true } : {}) };
    else if (/^remove .* counters? from ~$/i.test(part) && !extra(part)) c.unhandled = true;
    else if ((m2 = /^put (?:a|an) ([a-z]+|-1\/-1) counter on ~$/i.exec(part))) c.addCounter = m2[1] === '-1/-1' ? 'm1m1' : m2[1].toLowerCase(); // Devoted Druid (v1.112)
    else if ((m2 = /^sacrifice (a|an|another|two|three) ([a-z ]+?)$/i.exec(part))) c.sac = { n: wordToNum(m2[1] === 'another' ? 'a' : m2[1]), another: m2[1] === 'another' || /^other /i.test(m2[2]), filter: m2[2].toLowerCase().replace(/^other /, '').replace(/s$/, '') }; // v1.167: "two other creatures" could never be paid
    else if ((m2 = /^tap x untapped ([a-z ]+?)s? you control$/i.exec(part))) more({ pay: 'tapN', n: 'x', what: m2[1].toLowerCase() }); // v1.170: Hazel of the Rootbloom
    else if ((m2 = /^tap (an|two|three|\w+) untapped ([a-z ]+?) you control$/i.exec(part))) c.tapOthers = { n: wordToNum(m2[1]), filter: m2[2].toLowerCase().replace(/^other /, '').replace(/s$/, ''), ...(/^another$/i.test(m2[1]) || /^other /i.test(m2[2]) ? { another: true } : {}) };
    // Master Transmuter: "Return an artifact you control to its owner's hand" (may be this permanent itself).
    else if ((m2 = /^return (?:a|an) ([a-z ]+?) you control to its owner's hand$/i.exec(part))) c.bounce = { filter: m2[1].toLowerCase() };
    else if (/^exile ~ from your graveyard$/i.test(part)) c.fromGraveyard = true;
    else if (/^exile ~$/i.test(part)) c.exileSelf = true;
    // The Book of Vile Darkness: "Exile ~ and artifacts you control named Eye of Vecna and Hand of Vecna" (v1.71).
    else if ((m2 = /^exile ~ and artifacts you control named (.+)$/i.exec(part))) { c.exileSelf = true; c.exileNamed = m2[1].split(/ and /i).map((x) => x.trim().toLowerCase()); }
    else if (/^pay life equal to the number of colors in your commanders' color identity$/i.test(part)) c.lifeCI = true;
    else if (!c.more?.some((x) => x.src === part) && !(/^remove .* counters? from ~$/i.test(part)) && !extra(part)) c.unhandled = true;
  }
  return c;
}

// ---------- Card definition ----------
// "Equip {2}", "Equip 2", "Equip Hero {3}" (only onto a Hero, v1.110), "Equip legendary creature {1}".
function equipAbility(arg, raw) {
  const m = /^([a-z][a-z ]*?)\s+(\{.+|\d+)$/i.exec((arg || '').trim());
  const cost = (m ? m[2] : arg || '0').trim();
  const ab = { kind: 'equip', cost: { mana: parseCost(cost.startsWith('{') ? cost : `{${cost || 0}}`) }, text: raw, effects: [], unhandled: [] };
  if (m) { const w = m[1].toLowerCase().replace(/ creature$/, ''); if (w === 'legendary') ab.legendary = true; else if (w === 'commander') ab.commander = true; else if (w === 'worthy') ab.worthy = true; else if (/^[a-z]+$/.test(w) && !['creature', 'planeswalker'].includes(w)) ab.subtype = PLURALS[w] || w; }
  return ab;
}

// v1.168: "~ enters tapped unless …" / "if you control …, ~ enters tapped" / "you may reveal … / pay N life. If you don't, it enters tapped".
function tapRule(l) {
  let m; const land = (w) => w.replace(/^(?:an?|the) /, '').replace(/s$/, '');
  if ((m = /^as ~ enters, you may pay (\d+) life\. if you don't, (?:it|~) enters tapped\.?$/.exec(l))) return { pay: +m[1] };
  if ((m = /^as ~ enters, you may reveal an? ([a-z]+)(?: or (?:an? )?([a-z]+))? card from your hand\. if you don't, ~ enters tapped\.?$/.exec(l))) return { reveal: [m[1], m[2]].filter(Boolean) };
  if ((m = /^as ~ enters, you may reveal an? ([a-z]+) card from your hand\. ~ enters tapped unless you revealed an? \1 card this way or you control an? \1\.?$/.exec(l))) return { reveal: [m[1]], unless: { own: [m[1]], min: 1 } };
  const no = /^if (.+), ~ enters tapped\.?$/.exec(l); const un = /^~ enters tapped unless (.+?)\.?$/.exec(l); const c = (no || un)?.[1]; if (!c) return null; const wrap = (r) => (no ? { ifTrue: r } : { unless: r });
  if ((m = /^you have (\w+) or more opponents$/.exec(c))) return wrap({ opps: wordToNum(m[1], 2) });
  if ((m = /^you control (\w+) or (more|fewer) (other )?(basic )?([a-z]+)$/.exec(c)) && (/^lands?$/.test(m[5]) || isSubtype(land(m[5])))) return wrap({ own: [/^lands?$/.test(m[5]) ? 'land' : land(m[5])], ...(m[4] ? { basic: true } : {}), [m[2] === 'more' ? 'min' : 'max']: wordToNum(m[1], 2) });
  if ((m = /^your opponents control (\w+) or more lands$/.exec(c))) return wrap({ foes: wordToNum(m[1], 8) });
  if ((m = /^you control an? ((?:legendary )?[a-z]+)(?:,? or an? ([a-z]+))?$/.exec(c)) && [m[1], m[2]].filter(Boolean).every((w) => isSubtype(w) || /^(?:legendary )?(?:creature|artifact|planeswalker|enchantment)$/.test(w))) return wrap({ own: [m[1], m[2]].filter(Boolean), min: 1 });
  return null;
}
// v1.168: "As ~ enters, choose Khans or Dragons. • Khans — … • Dragons — …" (the Sieges): the card has only the chosen side's ability.
const ANCHOR = /^As [^.\n]*? enters, choose ([A-Z][\w' ]*?) or ([A-Z][\w' ]*?)\.\s*$/;
const anchorWords = (text) => { const m = String(text || '').split('\n').map((l) => ANCHOR.exec(l.replace(/\([^)]*\)/g, '').trim())).find(Boolean); return m && [m[1], m[2]].every((w) => text.split('\n').some((l) => l.replace(/^•\s*/, '').startsWith(`${w} — `))) ? [m[1], m[2]] : null; };
const anchorCache = new Map();
export function anchorDef(sf, word) {
  const key = `${sf.name}|${sf.oracle_text}|${word || ''}|${sf.id || ''}`; const hit = anchorCache.get(key); if (hit) return hit; const words = anchorWords(sf.oracle_text); const text = []; const say = {};
  for (const l of sf.oracle_text.split('\n')) { if (ANCHOR.test(l.replace(/\([^)]*\)/g, '').trim())) continue; const w = words.find((z) => l.replace(/^•\s*/, '').startsWith(`${z} — `)); if (!w) text.push(l); else { say[w] = l.replace(/^•\s*/, '').slice(w.length + 3); if (w === word) text.push(say[w]); } }
  const d = makeDef({ ...sf, oracle_text: text.join('\n'), _st: true }, { noOverride: true }); d.sf = sf; d.oracle = sf.oracle_text; d.anchor = { words, say, word: word || null };
  if (!word) { const u = words.flatMap((w) => unhandledOf(anchorDef(sf, w))).filter((z) => !unhandledOf(d).includes(z)); if (u.length) d.unhandledOther = [...new Set([...(d.unhandledOther || []), ...u])]; }
  anchorCache.set(key, d); return d;
}
// v1.167: Station (702.184, 721). "STATION 8+" / "8+ | Flying": what follows counts only with that many charge counters; the last level with a
// printed power and toughness makes a Spacecraft an artifact creature. stationDef builds the card as it is with `charge` counters.
const STATION_LEVEL = /^(?:station )?(\d+)\+(?:\s*\|\s*(.*))?$/i;
const stationCache = new Map();
export function stationDef(sf, charge) {
  const lines = String(sf.oracle_text || '').split('\n'); const levels = lines.map((l) => STATION_LEVEL.exec(l.trim())).filter(Boolean).map((m) => +m[1]);
  const at = levels.filter((n) => n <= charge).length; const key = `${sf.name}|${sf.oracle_text}|${sf.power}|${at}|${sf.id || ''}`; const hit = stationCache.get(key); if (hit) return hit;
  let need = 0; const text = []; for (const l of lines) { const m = STATION_LEVEL.exec(l.trim()); if (m) { need = +m[1]; if (m[2] && need <= charge) text.push(m[2]); } else if (need <= charge) text.push(l); }
  const said = /artifact creature at (\d+)\+/i.exec(sf.oracle_text || ''); const hasPT = sf.power != null && sf.power !== '' && sf.toughness != null && sf.toughness !== ''; const creatureAt = /spacecraft/i.test(sf.type_line || '') && hasPT ? (said ? +said[1] : Math.max(...levels)) : null;
  const type_line = creatureAt != null && charge >= creatureAt && !/creature/i.test(sf.type_line) ? String(sf.type_line).replace(/Artifact/, 'Artifact Creature') : sf.type_line;
  const d = makeDef({ ...sf, oracle_text: text.join('\n'), type_line, _st: true }, { noOverride: true }); d.sf = sf; d.oracle = sf.oracle_text; d.station = { levels, at, creatureAt };
  if (charge < 999) { const u = unhandledOf(stationDef(sf, 999)).filter((z) => !unhandledOf(d).includes(z)); if (u.length) d.unhandledOther = [...new Set([...(d.unhandledOther || []), ...u])]; }
  stationCache.set(key, d); return d;
}
// v1.175: the "As ~ enters, …" choices the engine makes by reading the card text itself; every other one is a Manual step.
const AS_ENTERS_OK = /^as ~ enters(?: the battlefield)?, (?:choose (?:a colou?r(?: other than [a-z]+)?)|secretly choose an opponent)\.?(?: \(.*\))?$/;
// ---- v1.175 (fixer B, part 1: speed) ----
// "Max speed — [ability]" (702.178): the object has that ability as long as its controller (or owner, outside the battlefield)
// has speed 4. speedDef builds the card without (on = false) or with those abilities; the engine's syncSpeed switches them.
const speedCache = new Map();
export const speedInfo = { seen: false };
const SPEED_LINE = /^max speed — /i;
export function speedDef(sf, on) {
  speedInfo.seen = true;
  const key = `${sf.name}|${sf.oracle_text}|${sf.type_line}|${sf.power}/${sf.toughness}|${sf.id || ''}|${on ? 1 : 0}`; const hit = speedCache.get(key); if (hit) return hit;
  const text = String(sf.oracle_text).split('\n').flatMap((l) => (SPEED_LINE.test(l.trim()) ? (on ? [l.trim().replace(SPEED_LINE, '')] : []) : [l])).join('\n');
  const d = makeDef({ ...sf, oracle_text: text, _sp: true }, { noOverride: true }); d.sf = sf; d.oracle = sf.oracle_text; d.speed = { on: !!on };
  speedCache.set(key, d);
  if (!on) { const u = unhandledOf(speedDef(sf, true)).filter((z) => !unhandledOf(d).includes(z)); if (u.length) d.unhandledOther = [...new Set([...(d.unhandledOther || []), ...u])]; }
  return d;
}
export function makeDef(sf, opts = {}) {
  // Raw Scryfall objects (e.g. from older saves or caches) are converted so images and faces are found.
  if (sf && !sf._t && (sf.image_uris || sf.object === 'card')) sf = trim(sf);
  // Dev card edits: replace the rules text / type line / P/T before parsing (front face for double-faced cards).
  const ov = sf && !opts.noOverride && cardOverride(sf.name);
  if (ov) {
    const pick = {}; for (const k of ['oracle_text', 'type_line', 'power', 'toughness']) if (ov[k] != null && ov[k] !== '') pick[k] = ov[k];
    sf = sf.card_faces?.length ? { ...sf, ...(pick.type_line ? { type_line: pick.type_line } : {}), card_faces: [{ ...sf.card_faces[0], ...pick }, ...sf.card_faces.slice(1)] } : { ...sf, ...pick };
    sf._edited = true;
  }
  if (sf && /(^|\n)\d\{[WUBRG]\}/.test(sf.oracle_text || '')) sf = { ...sf, oracle_text: sf.oracle_text.replace(/(^|\n)(\d)(\{[WUBRG]\})/g, '$1{$2}$3') }; // v1.171: a typo in the card data ("1{W}{U}{B}", Tawnos)
  if (sf && /\(It's a \{1\}\{G\} Lhurgoyf creature with "/.test(sf.oracle_text || '')) sf = { ...sf, oracle_text: sf.oracle_text.replace(/ ?\(It's a \{1\}\{G\} Lhurgoyf creature with "[^"]*"\)/g, '') }; // v1.173: reminder text with quotes in it (Tarmogoyf Nest, Disa)
  if (sf && /if your control your commander/i.test(sf.oracle_text || '')) sf = { ...sf, oracle_text: sf.oracle_text.replace(/if your control your commander/i, 'if you control your commander') }; // v1.171: a typo in the card data (Ironwill Forger)
  if (sf && !sf._st && !sf.card_faces?.length && / enters, choose /.test(sf.oracle_text || '') && anchorWords(sf.oracle_text)) return anchorDef(sf, null);
  if (sf && !sf._st && !sf.card_faces?.length && /^station\b/im.test(sf.oracle_text || '') && String(sf.oracle_text).split('\n').some((l) => STATION_LEVEL.test(l.trim()))) return stationDef(sf, 0);
  if (sf && !sf._sp && !sf.card_faces?.length && /^max speed — /im.test(sf.oracle_text || '')) return speedDef(sf, false); // v1.175
  // Split cards (Double Jump // Flying Kick): each half is its own spell; fuse casts both from hand.
  if (sf.layout === 'split' && sf.card_faces?.length >= 2) return makeSplitDef(sf, opts);
  const face0 = sf.card_faces && ['transform', 'modal_dfc', 'flip', 'adventure', 'meld', 'reversible_card'].includes(sf.layout) ? sf.card_faces[0] : null;
  const base = face0 || sf;
  const typeLine = base.type_line || sf.type_line || '';
  const [left, right = ''] = typeLine.split(/\s+—\s+/);
  const lw = left.toLowerCase().split(/\s+/);
  const types = lw.filter((w) => MAIN_TYPES.includes(w));
  const def = {
    key: sf.oracle_id || sf.name, name: sf.name, frontName: base.name || sf.name,
    manaCostStr: base.mana_cost ?? sf.mana_cost ?? '',
    cmc: sf.cmc ?? 0, typeLine, types,
    supertypes: lw.filter((w) => ['legendary', 'basic', 'snow', 'world'].includes(w)),
    subtypes: right.split(/\s+/).filter(Boolean).map((s) => s.toLowerCase()),
    oracle: base.oracle_text ?? sf.oracle_text ?? '',
    power: base.power ?? sf.power, toughness: base.toughness ?? sf.toughness,
    loyalty: base.loyalty ?? sf.loyalty,
    colors: base.colors || sf.colors || [], ci: sf.color_identity || [],
    image: base.image || sf.image, imageBack: sf.card_faces?.[1]?.image,
    layout: sf.layout, edhrecRank: sf.edhrec_rank, legal: sf.legalities?.commander,
    tokenParts: sf.all_parts || [],
    scryKeywords: (sf.keywords || []).map((k) => k.toLowerCase()),
    sfId: sf.id, sf, artist: sf.artist,
  };
  def.cost = parseCost(def.manaCostStr);
  def.isLand = types.includes('land');
  def.isCreature = types.includes('creature');
  def.isPermanentCard = !types.includes('instant') && !types.includes('sorcery');
  def.isLegendary = def.supertypes.includes('legendary');
  // A modal double-faced card whose back is a land can be played as that land.
  const back = sf.card_faces?.[1];
  if (sf.layout === 'modal_dfc' && back && /\bLand\b/.test(back.type_line || '') && !def.isLand) {
    def.backLand = makeDef({ ...sf, layout: 'normal', card_faces: undefined, name: back.name, oracle_id: (sf.oracle_id || sf.name) + ':back', type_line: back.type_line, mana_cost: '', oracle_text: back.oracle_text, colors: back.colors || [], image: back.image, cmc: 0 });
    def.backLand.name = back.name; def.backLand.dfcSf = sf; // the whole card, so the preview can flip it (v1.70)
  }
  def.isClass = /\bClass\b/.test(def.typeLine || '') && /:\s*Level \d/i.test(def.oracle || '');
  def.isLeveler = /^LEVEL \d+(?:-\d+|\+)\s*$/m.test(def.oracle || ''); // v1.125: level up (Rise of the Eldrazi)
  if (def.isLeveler && def.level) { const pt = levelerText(def.oracle, def.level).pt; if (pt) { def.power = pt[0]; def.toughness = pt[1]; } }
  if (def.subtypes.includes('case') && /^To solve — /m.test(def.oracle)) { def.isCase = true; def.caseSolved = /:solved$/.test(sf.oracle_id || ''); } // v1.161
  { const lv = /:L(\d+)$/.exec(sf.oracle_id || ''); if (lv && def.isClass) def.classLevel = +lv[1]; }
  parseAbilities(def);
  // v1.125: Prepared (Secrets of Strixhaven) — the card's second face is "its spell": while the permanent is prepared you may
  // cast a copy of that spell, which unprepares it.
  { const f1 = sf.card_faces?.[1];
    if (face0 && /\b(?:enters|becomes) prepared\b/i.test(face0.oracle_text || '') && f1?.name && /\b(?:Instant|Sorcery)\b/.test(f1.type_line || '')) {
      const sp = makeDef({ ...sf, layout: 'normal', card_faces: undefined, name: f1.name, oracle_id: (sf.oracle_id || sf.name) + ':prep', type_line: f1.type_line, mana_cost: f1.mana_cost || '', oracle_text: f1.oracle_text || '', cmc: costTotal(parseCost(f1.mana_cost || '')), power: undefined, toughness: undefined, image: f1.image || sf.image }, { noOverride: true });
      def.preparedSpell = sp; const u = unhandledOf(sp); if (u.length) def.unhandledOther = [...new Set([...(def.unhandledOther || []), ...u])];
    } }
  // v1.172 (fixer A): Omen (720) — the second face is another way to cast the card. v1.173: Adventures (715) too; def.omen holds either one.
  { const f1 = sf.card_faces?.[1]; if (face0 && f1?.name && /\b(?:Instant|Sorcery)\b.*\b(?:Omen|Adventure)\b/i.test(f1.type_line || '') || (sf.layout === 'modal_dfc' && face0 && f1?.name && /\b(?:Instant|Sorcery)\b/i.test(f1.type_line || ''))) def.omen = makeDef({ ...sf, layout: 'normal', card_faces: undefined, name: f1.name, oracle_id: (sf.oracle_id || sf.name) + ':omen', type_line: f1.type_line, mana_cost: f1.mana_cost || '', oracle_text: f1.oracle_text || '', cmc: costTotal(parseCost(f1.mana_cost || '')), colors: f1.colors?.length ? f1.colors : [...new Set((f1.mana_cost || '').match(/[WUBRG]/g) || [])], keywords: [], power: undefined, toughness: undefined, image: f1.image || sf.image }, { noOverride: true }); }
  // v1.173: a half that can only do something to an ability (Dissonant Wave) does nothing here, because abilities resolve at once: a Manual step.
  if (def.omen?.spell?.effects.length && def.omen.spell.effects.every((e) => e.type === 'noop')) def.omen.unhandledOther = [...(def.omen.unhandledOther || []), def.omen.oracle];
  // v1.161: a Case's solve condition, and its Solved part, count as its text too.
  if (def.isCase) {
    def.solveCond = def.toSolve ? parseCond(def.toSolve.replace(/\s*\([^)]*\)\s*$/, '').replace(/\.$/, '').toLowerCase()) : null;
    const extra = def.solveCond ? [] : [`To solve — ${def.toSolve}`];
    if (!def.caseSolved && !opts.noCaseScan) extra.push(...unhandledOf(makeDef({ ...sf, oracle_id: `${sf.oracle_id || sf.name}:solved` }, { ...opts, noCaseScan: true })));
    if (extra.length) def.unhandledOther = [...new Set([...(def.unhandledOther || []), ...extra])];
  }
  // A leveler's higher LEVEL bands count as its text too: their leftovers show as not automated.
  if (def.isLeveler && !def.level && !opts.noLevelScan) {
    const extra = []; for (const m of def.oracle.matchAll(/^LEVEL (\d+)/gm)) { const d = makeDef(sf, { ...opts, noLevelScan: true }); d.level = +m[1]; parseAbilities(d); extra.push(...unhandledOf(d)); }
    if (extra.length) def.unhandledOther = [...new Set([...(def.unhandledOther || []), ...extra])];
  }
  { const ep = /^evoke\s*[—-]\s*exile an? (white|blue|black|red|green) card from your hand/im.exec(def.oracle || ''); if (ep) def.evokePitch = COLOR_WORDS[ep[1].toLowerCase()]; } // v1.174: Solitude, Fury, Grief
  return def;
}

// Every piece of a card's rules text the game doesn't automate (Dev → Decks, deck scans, tools/deckcov.mjs).
export function unhandledOf(d) {
  if (!d) return [];
  // An ability's own leftovers plus those inside its modes ("Choose two — • …").
  const un = (a) => [...(a?.unhandled || []), ...(a?.effects || []).flatMap((e) => (e.type === 'modal' ? e.modes.flatMap((md) => md.unhandled || []) : []))];
  const grants = (d.statics || []).flatMap((s) => (s.grant ? [...(s.grant.triggers || []), ...(s.grant.activated || [])].flatMap(un).concat(s.grant.unhandled || []) : []));
  if (d.omen) d = { ...d, unhandledOther: [...(d.unhandledOther || []), ...unhandledOf(d.omen)] }; // v1.172 (fixer A)
  const spells = d.halves ? d.halves.flatMap((x) => un(x.spell)) : un(d.spell);
  return [...new Set([...spells, ...(d.unhandledStatic || []), ...(d.triggers || []).flatMap(un),
    ...(d.activated || []).flatMap(un), ...(d.activated || []).filter((a) => a.cost?.unhandled && a.text).map((a) => `Cost: ${a.cost.raw}`) /* v1.170: an ability nobody can pay for isn't automated */, ...(d.loyaltyAbilities || []).flatMap(un), ...(d.unhandledOther || []), ...grants])];
}

// v1.172: Rooms (709.5). On the battlefield a Room has only the names, mana cost and abilities of its unlocked doors.
// open: '' (both locked), 'L', 'R' or 'LR'. A locked door gives "[its mana cost]: unlock it" (a special action, as a sorcery).
const roomCache = new Map();
export function roomDef(sf, open = '') {
  const key = `${sf.oracle_id || sf.name}|${sf.name}|${sf.artId || ''}|${open}`; const hit = roomCache.get(key); if (hit) return hit;
  const faces = sf.card_faces.slice(0, 2); const on = [open.includes('L'), open.includes('R')];
  const text = faces.flatMap((f, i) => (on[i] ? [stripReminder(f.oracle_text || '').split('\n').filter((l) => l.trim()).map((l) => l.replace(/unlock this door/gi, `unlock this ${i ? 'right' : 'left'} door`)).join('\n')] : [])).join('\n');
  const d = makeDef({ ...sf, layout: 'split_half', card_faces: undefined, mana_cost: faces.filter((f, i) => on[i]).map((f) => f.mana_cost || '').join(''), oracle_text: text }, { noOverride: true });
  for (const t of d.triggers) if (t.text) t.text = t.text.replace(/this (?:left|right) door/gi, 'this door');
  faces.forEach((f, i) => { if (!on[i]) d.activated.push({ kind: 'ability', cost: parseActivatedCost(f.mana_cost), effects: [{ type: 'unlockDoor', door: i ? 'R' : 'L', name: f.name }], unhandled: [], sorcery: true, text: `${f.mana_cost}: Unlock ${f.name}. Activate only as a sorcery.`, effectText: `Unlock ${f.name}.` }); });
  Object.assign(d, { sf, layout: 'split', room: { open, names: faces.map((f) => f.name) }, cmc: faces.reduce((n, f, i) => n + (on[i] ? costTotal(parseCost(f.mana_cost || '')) : 0), 0), colors: [...new Set(faces.flatMap((f, i) => (on[i] ? f.colors || [] : [])))], oracle: faces.map((f, i) => `${f.name} ${f.mana_cost || ''} (${on[i] ? 'unlocked' : 'locked'})\n${stripReminder(f.oracle_text || '')}`).join('\n//\n') });
  roomCache.set(key, d); return d;
}

function makeSplitDef(sf, opts) {
  const faces = sf.card_faces.slice(0, 2);
  const fuse = (sf.keywords || []).some((k) => /^fuse$/i.test(k)) || faces.some((f) => /^fuse\b/im.test(f.oracle_text || ''));
  const aftermath = /^aftermath\b/im.test(faces[1].oracle_text || ''); // v1.125: the second half is cast only from the graveyard
  const strip = (t) => String(t || '').split('\n').filter((l) => !/^(?:fuse|aftermath)\b/i.test(l.trim())).join('\n');
  const half = (f, i) => makeDef({ ...sf, layout: 'split_half', card_faces: undefined, name: f.name, oracle_id: `${sf.oracle_id || sf.name}:half${i + 1}`, mana_cost: f.mana_cost || '', type_line: f.type_line || sf.type_line, oracle_text: strip(f.oracle_text), colors: f.colors || [], cmc: costTotal(parseCost(f.mana_cost || '')) }, { ...opts, noOverride: true });
  const halves = faces.map(half);
  // The card itself: first half's rules (so ordinary casting works), the whole card's name, colours and mana value.
  const def = makeDef({ ...sf, layout: 'split_half', card_faces: undefined, mana_cost: faces[0].mana_cost || '', type_line: faces[0].type_line || sf.type_line, oracle_text: strip(faces[0].oracle_text) }, opts);
  Object.assign(def, {
    layout: 'split', sf, halves, fuse, cmc: sf.cmc ?? halves.reduce((n, h) => n + h.cmc, 0),
    colors: sf.colors?.length ? sf.colors : [...new Set(halves.flatMap((h) => h.colors))],
    oracle: faces.map((f) => `${f.name} ${f.mana_cost || ''}\n${strip(f.oracle_text)}`).join('\n//\n') + (fuse ? '\nFuse' : ''),
    manaCostStr: faces.map((f) => f.mana_cost || '').join(' // '),
  });
  if (fuse) def.kw = { ...(def.kw || {}), fuse: true };
  if (aftermath) def.aftermath = true;
  if (faces.every((f) => /\bRoom\b/.test(f.type_line || ''))) { // v1.172: the card in any other zone; both doors count for "automated"
    const r = roomDef(sf, 'LR'); def.room = { open: null, names: faces.map((f) => f.name) }; def.unhandledStatic = []; def.triggers = []; def.activated = []; def.statics = []; const u = unhandledOf(r); if (u.length) def.unhandledStatic = u;
  }
  return def;
}

// v1.125: Level up creatures — the abilities and power/toughness of the LEVEL band that holds the number of level counters.
export function levelerText(oracle, level) {
  const out = []; let inBand = false; let ok = false; let wantPT = false; let pt = null;
  for (const l of String(oracle || '').split('\n')) {
    const m = /^LEVEL (\d+)(?:-(\d+)|(\+))\s*$/i.exec(l.trim());
    if (m) { inBand = true; ok = level >= +m[1] && level <= (m[3] ? 1e9 : +m[2]); wantPT = true; continue; }
    if (inBand && wantPT && /^\d+\/\d+$/.test(l.trim())) { if (ok) pt = l.trim().split('/'); wantPT = false; continue; }
    wantPT = false;
    if (!inBand || ok) out.push(l);
  }
  return { text: out.join('\n'), pt };
}

// Class enchantments: the text a Class has at a given level (the next level-up line stays so it can level again).
// v1.161: Cases (702.169) — the "Solved" part only counts once it's solved; "To solve" is checked at your end step.
function caseText(def) {
  return def.oracle.replace(/\bthis Case\b/gi, def.frontName).split('\n').map((l) => {
    let m; if ((m = /^To solve — (.+)$/.exec(l))) { def.toSolve = m[1]; return ''; }
    if ((m = /^Solved — (.+)$/.exec(l))) return def.caseSolved ? m[1] : '';
    return l;
  }).filter(Boolean).join('\n');
}
export function classText(oracle, level) {
  const out = [];
  for (const line of String(oracle || '').split('\n')) {
    const m = /^(\{[^:]+\}):\s*level (\d+)\s*$/i.exec(line.trim());
    if (m) { const n = +m[2]; if (n === level + 1) out.push(line); if (n > level) { if (n > level + 1) break; out.__stop = true; continue; } continue; }
    if (out.__stop) break;
    out.push(line);
  }
  return out.join('\n');
}

// Keywords written out as the rules text they stand for, so the normal parser handles them.
// Approximations are noted; the Dev menu's Keywords tab lists these.
export const KW_EXPAND = [
  // Champion a/an <type> (702.72, v1.43): exile another one you control or sacrifice it; it comes back when this leaves.
  [/^champion an? (.+?)$/, (m) => `When ~ enters, sacrifice it unless you exile another ${m[1]} you control.\nWhen ~ leaves the battlefield, return the exiled card to the battlefield under its owner's control.`],
  // v1.127: Ingest (702.115); Reinforce N—{cost} (702.77: discard this card from your hand for counters on a creature).
  // v1.155: these keywords were recognised but never carried out (Arcbound Worker entered as a 0/0 and died).
  [/^modular (\d+)$/, (m) => `~ enters with ${m[1]} +1/+1 counters on it.\nWhen ~ dies, you may put its +1/+1 counters on target artifact creature.`],
  [/^bloodthirst (\d+)$/, (m) => `If an opponent was dealt damage this turn, ~ enters with ${m[1]} +1/+1 counters on it.`],
  [/^fabricate (\d+)$/, (m) => `When ~ enters, choose one — • Put ${m[1]} +1/+1 counters on ~. • Create ${m[1]} 1/1 colorless Servo artifact creature tokens.`],
  [/^afflict (\d+)$/, (m) => `Whenever ~ becomes blocked, defending player loses ${m[1]} life.`],
  [/^graft (\d+)$/, (m) => `~ enters with ${m[1]} +1/+1 counters on it.\nWhenever another creature enters, you may move a +1/+1 counter from ~ onto it.`],
  [/^unearth ((?:\{[^}]+\})+)$/, (m) => `${m[1].toUpperCase()}: Unearth ~. Activate only as a sorcery.`],
  [/^(embalm|eternalize) ((?:\{[^}]+\})+)$/, (m) => `${m[2].toUpperCase()}, Exile ~ from your graveyard: ${m[1] === 'embalm' ? 'Embalm' : 'Eternalize'} ~. Activate only as a sorcery.`],
  [/^scavenge ((?:\{[^}]+\})+)$/, (m) => `${m[1].toUpperCase()}, Exile ~ from your graveyard: Scavenge ~ onto target creature. Activate only as a sorcery.`],
  [/^ingest$/, () => "Whenever ~ deals combat damage to a player, that player exiles the top card of their library."],
  [/^reinforce (\w+)\s?[—-]\s?(\{.+\})$/, (m) => `${m[2].toUpperCase()}, Discard ~: Put ${m[1]} +1/+1 counter${m[1] === '1' || m[1] === 'one' ? '' : 's'} on target creature.`],
  [/^afterlife (\d+)$/, (m) => `When ~ dies, create ${m[1]} 1/1 white and black Spirit creature tokens with flying.`],
  // Renown N (702.112): only once — the creature becomes renowned (v1.114: "as long as ~ is renowned" reads it).
  [/^renown (\d+)$/, (m) => `Whenever ~ deals combat damage to a player, if ~ isn't renowned, put ${m[1]} +1/+1 counters on ~ and ~ becomes renowned.`],
  [/^station$/, () => '{0}: Station ~. Activate only as a sorcery.'], // v1.167 (702.184): tap another creature, charge counters equal to its power
  [/^exploit$/, () => 'When ~ enters, you may sacrifice a creature. If you do, ~ exploits it.'],
  [/^mobilize (\d+)$/, (m) => `Whenever ~ attacks, create ${m[1]} 1/1 red Warrior creature tokens that are tapped and attacking. Sacrifice them at the beginning of the next end step.`],
  [/^soulshift (\d+)$/, (m) => `When ~ dies, you may return target Spirit card with mana value ${m[1]} or less from your graveyard to your hand.`],
  [/^bushido (\d+)$/, (m) => `Whenever ~ blocks or becomes blocked, ~ gets +${m[1]}/+${m[1]} until end of turn.`],
  [/^rampage (\d+)$/, (m) => `Whenever ~ becomes blocked, ~ gets +${m[1]}/+${m[1]} until end of turn.`, 'gives the bonus once, not per extra blocker'],
  [/^frenzy (\d+)$/, (m) => `Whenever ~ attacks, ~ gets +${m[1]}/+0 until end of turn.`, 'gets the bonus even when blocked'],
  [/^prowess$/, () => 'Whenever you cast a noncreature spell, ~ gets +1/+1 until end of turn.'],
  // v1.38: these follow the reminder text exactly (no approximation).
  [/^extort$/, () => 'Whenever you cast a spell, you may pay {W/B}. If you do, each opponent loses 1 life and you gain life equal to the total life lost this way.'],
  [/^mentor$/, () => 'Whenever ~ attacks, put a +1/+1 counter on target attacking creature with lesser power.'],
  [/^increment$/, () => "Whenever you cast a spell, if the amount of mana you spent is greater than ~'s power or toughness, put a +1/+1 counter on ~."], // v1.150 (nightly)
  [/^evolve$/, () => "Whenever another creature you control enters, if that creature's power is greater than ~'s power or its toughness is greater than ~'s toughness, put a +1/+1 counter on ~."],
  [/^training$/, () => 'Whenever ~ attacks with another creature with greater power, put a +1/+1 counter on ~.'],
  [/^battle cry$/, () => 'Whenever ~ attacks, each other attacking creature gets +1/+0 until end of turn.'],
  [/^melee$/, () => 'Whenever ~ attacks, ~ gets +1/+1 until end of turn for each opponent you attacked this combat.'],
  [/^dethrone$/, () => 'Whenever ~ attacks the player with the most life or tied for most life, put a +1/+1 counter on ~.'],
  [/^riot$/, () => '~ enters with your choice of a +1/+1 counter or haste.'],
  [/^poisonous (\d+)$/, (m) => `Whenever ~ deals combat damage to a player, that player gets ${m[1]} poison counter${m[1] === '1' ? '' : 's'}.`],
  [/^phasing$/, () => '', 'phasing is ignored'],
  [/^provoke$/, () => '', 'provoke is ignored'],
  [/^sunburst$/, () => '~ enters with a +1/+1 counter or charge counter for each color of mana spent to cast it.'],
  [/^read ahead$/, () => '', 'Sagas start at chapter I'],
  [/^enlist$/, () => '', 'enlist is ignored'],
  [/^living metal$/, () => '', 'living metal is ignored'],
  [/^cumulative upkeep \{([^}]+)\}$/, () => '', 'the upkeep cost is not charged'],
  // v1.125: Firebending N (Avatar): mana on attack. Mana empties when the combat phase ends, which is "until end of combat".
  [/^firebending (\d+)$/, (m) => `Whenever ~ attacks, add ${'{R}'.repeat(+m[1])}.`],
  // v1.125: Assist lets another player help pay; opponents here never do, so the card is cast as normal.
  [/^assist$/, () => '', 'no other player helps pay (assist)'],
];
function expandKeyword(para) {
  const lk = stripReminder(para).toLowerCase().replace(/\.$/, '').trim();
  const one = (x) => { for (const [re, fn] of KW_EXPAND) { const m = re.exec(x); if (m) return fn(m); } return null; };
  const whole = one(lk); if (whole != null) return whole;
  // "Flying, prowess": expand the parts that need it and keep the rest as a keyword line.
  const parts = lk.split(/,\s*/); if (parts.length < 2 || parts.some((x) => x.split(' ').length > 3)) return null;
  const done = parts.map(one); if (done.every((x) => x == null)) return null;
  const rest = parts.filter((x, i) => done[i] == null);
  return [rest.join(', '), ...done.filter(Boolean)].filter(Boolean).join('\n');
}

// Ability words and flavour words ("Landfall — …", "Void Shields — …", "Rapid-fire Battle Cannon — …") have no rules
// meaning (207.2c); the text after the dash is the ability. Kept: saga chapters, words that ARE rules (Max speed, Visit,
// Companion, Ward, Case "To solve"/"Solved", Exhaust, Boast) and activated abilities (their cost parser drops the word).
const NOT_ABILITY_WORD = /^(?:(?:I|II|III|IV|V|VI)(?:, (?:I|II|III|IV|V|VI))*|max speed|visit|companion|ward|to solve|solved|exhaust|boast|prize|choose .*|partner.*|level .*|station.*)$/i;
function stripAbilityWord(para) {
  const m = /^([A-Z][A-Za-z0-9'!,\- ]{1,40}?) — (?!•)(.+)$/s.exec(para);
  if (!m || NOT_ABILITY_WORD.test(m[1].trim()) || COST_KW.test(m[1].trim().toLowerCase()) || /•/.test(m[2]) || /^[^."]*:/.test(m[2])) return para;
  return m[2];
}

// v1.110: the trigger a keyword stands for ("prowess", "melee", "evolve"…), for creatures that are GIVEN the keyword
// by another permanent ("Other creatures you control have evolve"). Null if the keyword isn't a known trigger.
const kwTrigCache = new Map();
export function keywordTrigger(kw) {
  if (kwTrigCache.has(kw)) return kwTrigCache.get(kw);
  let t = null;
  try { const d = makeDef({ name: 'Keyword', type_line: 'Creature', oracle_text: kw[0].toUpperCase() + kw.slice(1), mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], power: '0', toughness: '0', legalities: {} }, { noOverride: true }); if (d.triggers.length === 1 && !d.triggers[0].unhandled?.length) t = { ...d.triggers[0], text: kw[0].toUpperCase() + kw.slice(1), grantedKw: kw }; } catch { t = null; }
  kwTrigCache.set(kw, t);
  return t;
}

export function parseAbilities(def) {
  const name = def.frontName;
  const kws = new Set();
  const text = selfRefText(def.isCase ? caseText(def) : def.isClass ? classText(def.oracle, def.classLevel || 1) : def.isLeveler ? levelerText(def.oracle, def.level || 0).text : def.oracle, name).replace(/ \(energy counters\)/gi, '');
  def.mana = []; def.triggers = []; def.activated = []; def.statics = []; def.loyaltyAbilities = [];
  def.spell = null; def.entersTapped = false; def.unhandledStatic = [];
  def.etbCounters = 0; def.kw = {}; def.flags = {};

  const paras = []; let rowM;
  for (const line of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    if (/^•/.test(line) && paras.length) paras[paras.length - 1] += ' ' + line;
    // v1.114: die result tables ("1—9 | Draw a card.") belong to the ability above that rolls the die; each row is
    // kept as an inline marker "⟦1-9⟧" so the whole ability stays one paragraph (parseEffectText reads them).
    else if ((rowM = DIE_ROW.exec(line)) && paras.length) paras[paras.length - 1] += ` ⟦${rowM[1]}${rowM[2] ? '-' + rowM[2] : rowM[3] ? '+' : ''}⟧ ${rowM[4]}`;
    else paras.push(line);
  }
  // Rule fixes (Dev menu / js/rulefixes.js) can rewrite a whole ability into text the parser knows.
  for (let i = paras.length - 1; i >= 0; i--) {
    const f = fixFor(paras[i]);
    if (f == null) continue;
    const rep = selfRefText(f, name).split('\n').map((x) => x.trim()).filter(Boolean)
      // A line of several always-on sentences ("Zombies you control have deathtouch. Skeletons you control get +1/+1.") becomes one ability each.
      .flatMap((line) => { const ss = line.split(/(?<=\.)\s+(?=[A-Z~])/); return ss.length > 1 && ss.every((x) => parseStatic(x.toLowerCase())) ? ss : [line]; });
    paras.splice(i, 1, ...rep);
  }
  for (let i = paras.length - 1; i >= 0; i--) {
    const x = expandKeyword(paras[i]);
    if (x != null) paras.splice(i, 1, ...x.split('\n').filter(Boolean));
  }
  // v1.144 (nightly): Exert (Amonkhet) — "You may exert ~ as it attacks. When you do, <effect>." is read as an attack trigger
  // that exerts it (it won't untap during your next untap step) and, if it was exerted, does the effect.
  for (let i = 0; i < paras.length; i++) {
    const em = /^You may exert (~|this creature) as it attacks\. When you do, (.+?)(?: \(An exerted creature won't untap during your next untap step\.\))?$/.exec(paras[i]);
    if (em) paras[i] = `Whenever ~ attacks, you may exert ~. If you do, ${em[2]}`;
    if (/^If ~ hasn't been exerted this turn, you may exert (?:~|it) as it attacks\. When you do, untap all other creatures you control and after this phase, there is an additional combat phase\./i.test(paras[i])) paras[i] = 'Whenever ~ attacks, celebrate with ~.'; // v1.171: Combat Celebrant
  }
  for (let para of paras) {
    const raw = para;
    para = stripAbilityWord(para);
    let lower = stripReminder(para).toLowerCase();
    // Keyword lines whose cost contains commas ("Flashback—{1}{R}, Pay 3 life").
    let km;
    const lk = lower.replace(/\.$/, '').trim();
    // v1.156: Morph (702.37), Madness (702.35), Commander ninjutsu (702.49d). A cost the game can't charge stays a Manual step.
    if ((km = /^morph\s?[—-]?\s?(.+)$/.exec(lk))) { const cs = km[1].replace(/^./, (z) => z.toUpperCase()); if (!parseActivatedCost(cs).unhandled) { def.kw.morph = cs; continue; } }
    if ((km = /^madness\s?[—-]?\s?(.+)$/.exec(lk))) { const cs = km[1].replace(/^pay (\w+) \{c\}$/, (z, n) => '{c}'.repeat(wordToNum(n, 1))); if (/^(\{[^}]+\})+(?:, pay \d+ life)?$/.test(cs)) { def.kw.madness = cs; continue; } }
    if ((km = /^commander ninjutsu ((?:\{[^}]+\})+)$/.exec(lk))) { def.kw['commander ninjutsu'] = km[1]; continue; }
    if ((km = /^(flashback|escape|overload|echo|mayhem|entwine|disturb)\s?[—-]?\s?(\{.+)$/.exec(lk))) { def.kw[km[1]] = km[2]; continue; } // v1.125: entwine (choose all modes for an extra cost) // v1.115: mayhem (cast from your graveyard if you discarded it this turn)
    if ((km = /^level up (\{.+\})$/.exec(lk))) { def.activated.push({ kind: 'ability', cost: parseActivatedCost(km[1].toUpperCase()), effects: [{ type: 'levelCounter' }], unhandled: [], sorcery: true, text: raw }); continue; } // v1.125
    if (lk === 'daybound' || lk === 'nightbound') { def.flags[lk] = true; continue; } // v1.125: day/night (the engine transforms it)
    if (lk === 'cipher') { def.kw.cipher = true; continue; } // v1.132: encoded on a creature as it resolves (engine: resolve / runCipher)
    // v1.132: a disturbed back face — "If ~ would be put into a graveyard from anywhere, exile it instead."
    { const ft = /^flashback\s*—\s*(tap an untapped (?:(?:white|blue|black|red|green) )?creature you control)\.?$/.exec(lk); if (ft) { def.kw.flashback = ft[1]; continue; } } // v1.174: Prismatic Strands
    if (/^if ~ would be put into a graveyard from anywhere, exile it instead\.?$/.test(lk)) { def.flags.gyToExile = true; continue; }
    // v1.131 (nightly): Awaken N—{cost} — cast it for that cost and a land you control becomes a 0/0 Elemental with N +1/+1 counters.
    if ((km = /^awaken (\d+)\s?[—-]\s?((?:\{[^}]+\})+)$/.exec(lk))) { def.kw.awaken = { n: +km[1], cost: km[2] }; continue; }
    // v1.131: Borderposts — "You may pay {1} and return a basic land you control to its owner's hand rather than pay this spell's mana cost."
    if ((km = /^you may pay ((?:\{[^}]+\})+) and return a basic land you control to its owner's hand rather than pay (?:~'s|this spell's) mana cost$/.exec(lk))) { def.kw.borderpost = km[1]; continue; }
    // v1.131 (nightly): "Cast this spell only during the declare attackers step and only if you've been attacked this step." and other timing limits.
    if ((km = /^cast ~ only (.+)$/.exec(lk))) { const map = { 'during the declare attackers step': 'attackersStep', "if you've been attacked this step": 'attackedMe', 'if a creature is attacking you': 'attackedMe', 'during combat': 'combat', "during combat on an opponent's turn": 'combatOpp', 'during combat before blockers are declared': 'beforeBlocks', 'during the declare blockers step': 'afterBlocks', "during the declare blockers step on an opponent's turn": 'afterBlocksOpp', 'during combat after blockers are declared': 'afterBlocks', "if you've cast another spell this turn": 'castOther', "during an opponent's turn": 'oppTurn', 'after combat': 'afterCombat', 'before the combat damage step': 'beforeDamage', 'before combat or during combat before blockers are declared': 'beforeBlocks2' };
      const parts = km[1].split(/ and only /).map((z) => map[z.trim()]); if (parts.every(Boolean)) { def.castOnly = parts; continue; } }
    // v1.131: Fireblast, Crash — "You may sacrifice two Mountains rather than pay this spell's mana cost."
    if ((km = new RegExp(`^you may sacrifice ${NUM} (plains|island|swamp|mountain|forest)s? rather than pay (?:~'s|this spell's) mana cost$`).exec(lk))) { def.kw.sacAlt = { n: wordToNum(km[1], 1), sub: km[2] }; continue; }
    if (lk === 'retrace') { def.kw.retrace = true; continue; }
    if (lk === 'jump-start') { def.kw['jump-start'] = true; continue; }
    // Gift (702.174): as you cast it you may promise an opponent a gift; they get it when it resolves / enters.
    if ((km = /^gift (a card|a food|a treasure|a clue|a tapped fish|an extra turn|an octopus|a cards?)$/.exec(lk))) { def.kw.gift = km[1].replace(/^an? /, ''); continue; }
    // v1.159: Squad (702.157) — pay it any number of times as you cast the card; that many token copies when it enters.
    if ((km = /^squad\s?[—-]?\s?(.+)$/.exec(lk))) {
      const sq = { mana: (/^(\{[^}]+\})+/.exec(km[1]) || [''])[0], discard: 0, exileGy: 0 }; const restS = km[1].slice(sq.mana.length).replace(/^, /, ''); let sm;
      if (restS === 'discard a card') sq.discard = 1; else if ((sm = new RegExp(`^exile ${NUM} cards from your graveyard$`).exec(restS))) sq.exileGy = wordToNum(sm[1], 1);
      if (!restS || sq.discard || sq.exileGy) { def.kw.squad = km[1]; def.squad = sq; def.triggers.push({ on: [{ event: 'etb', self: true, squad: true }], optional: false, oncePerTurn: false, effects: [{ type: 'squadTokens' }], unhandled: [], text: raw }); continue; }
    }
    // v1.159: cards that give dredge or miracle to other cards (The Necrobloom, Lorehold, Molecule Man, Aminatou).
    if ((km = /^(land|creature|nonland|instant and sorcery|[a-z]+) cards in your graveyard have dredge (\d+)$/.exec(lk))) { def.statics.push({ kind: 'grantDredge', filter: km[1], n: +km[2], text: raw }); continue; }
    if ((km = /^(?:each )?(nonland|land|instant and sorcery|creature|artifact|enchantment|instant|sorcery) cards? in your hand ha(?:s|ve) miracle(?: ((?:\{[^}]+\})+)|\. its miracle cost is equal to its mana cost reduced by \{(\d+)\})$/.exec(lk))) { def.statics.push({ kind: 'grantMiracle', filter: km[1], cost: km[2] || null, reduce: +(km[3] || 0), text: raw }); continue; }
    // v1.162: Impending (702.176), Mutate from the graveyard (Brokkos), Sephara's other cost.
    if ((km = /^impending (\d+)—((?:\{[^}]+\})+)$/.exec(lk))) { def.kw.impending = km[2]; def.impending = +km[1]; continue; }
    if (/^equip abilities you activate that target enchanted creature cost \{\d+\} less to activate\.?$/.test(lk)) { def.unhandledStatic.push(lk); continue; } // v1.173: Strong Back, a Manual step
    if (/^you may cast ~ from your graveyard using its mutate ability$/.test(lk)) { def.mutateGy = true; continue; }
    if ((km = /^you may pay ((?:\{[^}]+\})+) and tap (\w+) untapped creatures you control with ([a-z ]+) rather than pay (?:~'s|this spell's) mana cost$/.exec(lk))) { def.altTap = { cost: km[1], n: wordToNum(km[2], 4), kw: km[3] }; continue; }
    // v1.161: Blitz and Emerge given to your spells (Henzie, Herigast); Blitz with more than mana (Tenacious Underdog, Sabin); Splice.
    if ((km = /^each creature spell you cast with mana value (\d+) or greater has blitz\. the blitz cost is equal to its mana cost$/.exec(lk))) { def.statics.push({ kind: 'grantBlitz', minMv: +km[1], text: raw }); continue; }
    if ((km = /^blitz costs you pay cost \{(\d+)\} less for each time you've cast your commander from the command zone this game$/.exec(lk))) { def.statics.push({ kind: 'blitzLess', n: +km[1], text: raw }); continue; }
    if (/^each creature spell you cast has emerge\. the emerge cost is equal to its mana cost$/.test(lk)) { def.statics.push({ kind: 'grantEmerge', text: raw }); continue; }
    if ((km = /^blitz—((?:\{[^}]+\})+(?:, (?:pay \d+ life|discard a card))+)$/.exec(lk))) { def.kw.blitz = km[1]; continue; }
    if (/^you may cast ~ from your graveyard using its blitz ability$/.test(lk)) { def.blitzGy = true; continue; }
    if ((km = /^splice onto (arcane|instant or sorcery) ((?:\{[^}]+\})+)$/.exec(lk))) { def.splice = { onto: km[1], cost: km[2] }; continue; }
    // Emrakul, the Exigent Doom: exile it from your hand; a land taps for {C}{C} until it's cast.
    if ((km = /^((?:\{[^}]+\})+), exile ~ from your hand: target land gains "\{t\}: add \{c\}\{c\}" until ~ is cast from exile\. you may cast ~ for as long as it remains exiled$/.exec(lk))) { def.handExile = km[1]; continue; }
    // v1.160: cards that give casualty to your spells (Anhelo, Ashad, Silverquill).
    if ((km = /^(?:(the first)|each) (instant or sorcery|instant and sorcery|nonlegendary artifact) spell you cast( each turn)? has casualty (\d+)$/.exec(lk)) && !!km[1] === !!km[3]) { def.statics.push({ kind: 'grantCasualty', filter: km[2], first: !!km[1], n: +km[4], text: raw }); continue; }
    if ((km = /^devour (food|clue|treasure|artifact|land|[a-z]+) (\d+)$/.exec(lk)) && (isSubtype(km[1]) || ['artifact', 'land'].includes(km[1]))) { def.kw.devour = +km[2]; def.kw.devourOf = km[1]; continue; } // v1.173: Feasting Hobbit, Caprichrome
    if ((km = /^(vanishing|backup|dredge|fading|devour) (\d+)((?:, backup \d+)*)$/.exec(lk))) {
      def.kw[km[1]] = +km[2];
      if (km[1] === 'backup') for (let i = 0; i < (km[3] || '').split('backup').length; i++) def.triggers.push({ on: [{ event: 'etb', self: true }], effects: [{ type: 'counters', n: +km[2], target: parseTarget('target creature') }, { type: 'backupGrant' }], unhandled: [], text: raw }); // v1.157: the second part (another creature gets the abilities below)
      continue;
    }
    // Keyword lines: "Flying, vigilance" or "Flying" etc.
    const kwOnly = lower.replace(/\.$/, '').split(/,\s*|; /);
    if (kwOnly.every((k) => KEYWORDS.includes(k.trim()) || COST_KW.test(k.trim()) || /^protection from/.test(k.trim()) || /^(\w+walk|landwalk)$/.test(k.trim()))) {
      for (let k of kwOnly) {
        k = k.trim();
        const cm = COST_KW.exec(k);
        if (cm && !KEYWORDS.includes(k)) {
          const name = cm[1]; const arg = (cm[2] || '').replace(/—.*$/, '').trim();
          def.kw[name.replace(/^(plains|island|swamp|mountain|forest|wastes)cycling$/, (x) => x)] = arg || true;
          if (name === 'ward') kws.add('ward');
          if (name === 'equip') def.activated.push(equipAbility(arg, raw));
          // v1.161: Outlast (702.107) — "{cost}, {T}: Put a +1/+1 counter on ~. Activate only as a sorcery."
          if (name === 'outlast' && typeof def.kw.outlast === 'string') { const g1 = outlastAbility(def.kw.outlast); if (g1) def.activated.push({ ...g1, text: raw }); }
          // v1.160: Reconfigure (702.151) — attach it to another creature you control, or unattach it; not a creature while attached.
          if (name === 'reconfigure') { const en = /pay (\{[^}]+\}) or ((?:\{e\})+)/i.exec(raw); def.activated.push({ ...equipAbility(en ? en[1] : arg, raw), reconfigure: true, ...(en ? { orEnergy: en[2].length / 3 } : {}) }); }
        } else if (/walk$/.test(k)) kws.add(k);
        else if (/^protection from/.test(k)) {
          kws.add('protection');
          for (const [w, c] of Object.entries(COLOR_WORDS)) if (new RegExp(`\\b${w}\\b`).test(k)) kws.add('prot:' + c);
          for (const w of k.replace(/^protection from /, '').split(/,? and from |, from |,? and |, /)) { const sb = singularSub(w.trim()); if (isSubtype(sb)) kws.add(`prot:sub:${sb}`); } // v1.172 (fixer A): Baneslayer Angel — "protection from Demons and from Dragons"
          if (/everything/.test(k)) kws.add('prot:all');
          if (/each color|all colors/.test(k)) for (const c of 'WUBRG') kws.add('prot:' + c);
          if (/creatures/.test(k)) kws.add('prot:creatures');
          if (/artifacts/.test(k)) kws.add('prot:artifacts');
          const pmv = /mana value (\d+) or less/.exec(k); if (pmv) kws.add('prot:mv' + pmv[1]);
        } else kws.add(k);
      }
      continue;
    }
    // Mana abilities (also works inside reminder text of basic/dual lands).
    let m;
    // Bloom Tender: "{T}: For each color among permanents you control, add one mana of that color."
    if (/^\{t\}: for each colou?r among permanents you control, add one mana of that colou?r\.?\s*$/.test(lower.trim())) { def.mana.push({ cost: parseActivatedCost('{T}'), produce: [['W']], dynamic: '@colorsAmong', text: raw }); continue; }
    if (/^\{t\}: add \{c\}\. if ~ has a luck counter on it, instead add one mana of any colou?r\.?\s*$/.test(lower.trim())) { def.mana.push({ cost: parseActivatedCost('{T}'), produce: [['C']], dynamic: '@luck', text: raw }); continue; } // v1.122: Gemstone Caverns
    const manaRe = /(Sacrifice (?:this [a-z]+|~)|\{T\}(?:, [^:]+)?|\{[^}]+\}(?:\{[^}]+\})*, \{T\}(?:, [^:]+)?|\{[0-9WUBRGC]\}(?:\{[^}]+\})*): Add ((?:X mana of any one colou?r, where X is [^.]+?'s power)|[^.]+)\.?/i;
    if ((m = manaRe.exec(raw)) && !/^\[/.test(raw) && raw.slice(0, m.index).split('"').length % 2 === 1) {
      const produce = parseManaProduce(m[2], def.ci);
      const cost = parseActivatedCost(m[1]);
      if (produce && !cost.unhandled && !cost.exertSelf && !cost.more && cost.sac?.n !== 'x') { const rs = /spend this mana only to cast (?:an? )?([a-z]+)(?: creature)? spells?/i.exec(raw); const rs2 = /spend this mana only to cast an? ([a-z]+) or ([a-z]+) spell/i.exec(raw); /* v1.153: "a Monster or Zord spell" (Moon Palace), "a Ranger or Zord spell" (Command Center) */ def.mana.push({ cost, produce, dynamic: produce.dynamic, removeAll: produce.removeAll, plus: produce.plus, text: raw, afterCounter: (/\. put an? ([a-z]+) counter on (?:~|this [a-z]+)\.?$/i.exec(raw) || [])[1]?.toLowerCase(), restrict: /can't be spent to cast (?:a )?nonartifact/i.test(raw) ? 'artifact' : null, restrictSub: rs && !rs2 && !['creature', 'artifact', 'instant', 'sorcery'].includes(rs[1].toLowerCase()) ? rs[1].toLowerCase() : null, ...(rs2 ? { restrictSubs: [rs2[1].toLowerCase(), rs2[2].toLowerCase()] } : {}) }); continue; }
    }
    if (!lower.replace(/[.\s]/g, '')) continue; // reminder text only
    if (/enters (the battlefield )?tapped/.test(lower) && !/unless|if you control|if it's not your turn|you may pay|creatures? (your opponents|you don't|an opponent)|tokens?/.test(lower)) {
      def.entersTapped = true;
      if (/^~ enters (the battlefield )?tapped\.?$/.test(lower)) continue;
    }
    // Hydras: "~ enters with X +1/+1 counters on it" uses the X paid to cast it (v1.43).
    if (/^~ enters (?:the battlefield )?with x \+1\/\+1 counters on it\.?$/.test(lower)) { def.etbX = true; continue; }
    if ((m = /^~ enters (?:the battlefield )?with (\w+) \+1\/\+1 counters? on it\.?$/.exec(lower))) { def.etbCounters = wordToNum(m[1]); continue; }
    // v1.125: "This creature enters prepared." — only when the card has a spell to copy (see makeDef).
    if (/^~ enters prepared\.?$/.test(lower) && def.sf?.card_faces?.[1]?.name) { def.flags.entersPrepared = true; continue; }
    // v1.125: "You may choose not to untap ~ during your untap step." (Amber Prison, the storage lands, Rubinia)
    if (/^you may choose not to untap ~ during your untap step\.?$/.test(lower)) { def.flags.mayNotUntap = true; continue; }
    // v1.125: "~ enters with two -1/-1 counters on it" (Brambleback Brute), "four +1/+0 counters" (Balduvian Hydra: X), and
    // "If ~ was kicked, it enters with two +1/+1 counters on it" (Academy Drake).
    if ((m = /^(if ~ was kicked, it|~) enters (?:the battlefield )?with (a|an|one|two|three|four|five|six|seven|eight|nine|ten|x|\d+) (\+1\/\+1|-1\/-1|\+1\/\+0|\+0\/\+1|\+2\/\+2) counters? on it\.?$/.exec(lower))) {
      const ck = { '+1/+1': 'p1p1', '-1/-1': 'm1m1', '+1/+0': 'p1p0', '+0/+1': 'p0p1', '+2/+2': 'p2p2' }[m[3]];
      def.statics.push({ kind: 'etbCounters', n: m[2] === 'x' ? '@xPaid' : String(wordToNum(m[2], 1)), counter: ck, ...(/kicked/.test(m[1]) ? { cond: { k: 'kicked' } } : {}), text: raw }); continue;
    }
    if (/^~ enters (?:the battlefield )?with your choice of a \+1\/\+1 counter or haste\.?$/.test(lower)) { def.flags.riot = true; continue; }
    if (/^~ enters with a \+1\/\+1 counter or charge counter for each colou?r of mana spent to cast it\.?$/.test(lower)) { def.flags.sunburst = true; continue; }
    // Sower of Discord (v1.43): choose two players; damage to one makes the other lose that much life.
    if (/^as ~ enters(?: the battlefield)?, choose two players\.?$/.test(lower)) { def.flags.choosesTwoPlayers = true; continue; }
    if (/^whenever damage is dealt to one of the chosen players, the other chosen player also loses that much life\.?$/.test(lower)) { def.statics.push({ kind: 'sowerLink', text: raw }); continue; }
    // Strive (v1.43): "This spell costs {1}{G} more to cast for each target beyond the first."
    if ((m = /^(?:strive — )?(?:~|this spell) costs ((?:\{[^}]+\})+) more to cast for each target beyond the first\.?$/.exec(lower))) { def.strive = m[1].toUpperCase(); continue; }
    // Leylines (v1.43): "If ~ is in your opening hand, you may begin the game with it on the battlefield."
    if (/^if ~ is in your opening hand, you may begin the game with it on the battlefield\.?$/.test(lower)) { def.flags.leyline = true; continue; }
    if ((m = /^(\{[^}]+\}(?:\{[^}]+\})*): put ~ from your hand onto the battlefield\.?$/.exec(lower))) { def.handPut = m[1]; continue; } // v1.122: Talon Gates of Madara
    if (/^if ~ is in your opening hand and you're not the starting player, you may begin the game with ~ on the battlefield with a luck counter on it\. if you do, exile a card from your hand\.?$/.test(lower)) { def.flags.gemstone = true; continue; } // v1.122
    // v1.122: Dragon's Fire — the optional reveal/choose is folded into the damage (see '@revealPower').
    if (/^as an additional cost to cast ~, you may reveal an? [a-z]+ card from your hand or choose an? [a-z]+ you control\.?$/.test(lower)) continue;
    // Converge (Crystalline Crawler): a +1/+1 counter for each color of mana spent to cast it (v1.43).
    if (/^(?:converge — )?~ enters with a \+1\/\+1 counter on it for each colou?r of mana spent to cast it\.?$/.test(lower)) { def.flags.sunburst = true; continue; }
    // Suspend N—{cost}: exile it from hand with N time counters; remove one each upkeep; cast it free when the last is removed.
    if ((m = /^suspend (\d+|x)\s*[—-]\s*((?:\{[^}]+\})+)/.exec(lower))) { def.kw.suspend = { n: m[1] === 'x' ? 'x' : +m[1], cost: m[2] }; continue; }
    if ((m = /^as ~ enters(?: the battlefield)?, (look at an opponent's hand, then )?choose (?:a|any) (nonland )?card name\.?$/.exec(lower))) { def.flags.choosesName = { nonland: !!m[2], look: !!m[1] }; continue; } // v1.174: Pithing Needle, Meddling Mage
    if (/^as ~ enters(?: the battlefield)?, choose a creature type\.?$/.test(lower)) { def.flags.choosesType = true; continue; }
    // Cloud Key (v1.71): "As ~ enters, choose artifact, creature, enchantment, instant, or sorcery."
    if ((m = /^as ~ enters(?: the battlefield)?, choose ((?:(?:artifact|creature|enchantment|instant|sorcery|land|planeswalker|battle),? )+or (?:artifact|creature|enchantment|instant|sorcery|land|planeswalker|battle))\.?$/.exec(lower))) { def.flags.choosesCardType = m[1].split(/,? (?:or )?|, /).map((x) => x.trim()).filter(Boolean); continue; }
    // v1.122: Force of Despair — "If it's not your turn, you may exile a black card from your hand rather than pay ~'s mana cost."
    if ((m = /^you may pay (\d+) life and exile an? (white|blue|black|red|green) card from your hand rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.altPitch = { color: COLOR_WORDS[m[2]], life: +m[1] }; continue; } // v1.174: Force of Will
    if ((m = /^you may return an? (plains|island|swamp|mountain|forest) you control to its owner's hand rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.kw.sacAlt = { n: 1, sub: m[1], bounce: true }; continue; } // v1.174: Daze
    if ((m = /^you may pay ((?:\{[^}]+\})+) and tap an untapped (artifact|creature|enchantment|land) you control rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.altTap = { cost: m[1].toUpperCase(), n: 1, type: m[2] }; continue; } // v1.174: Zahid
    if ((m = /^(?:~|this spell) costs \{([wubrg])\} less to cast for each (white|blue|black|red|green) creature you control\.?$/.exec(lower))) { def.selfPipLess = { sym: m[1].toUpperCase(), color: COLOR_WORDS[m[2]] }; continue; } // v1.174: Khalni Hydra
    if ((m = /^(if it's not your turn, )?you may exile an? (white|blue|black|red|green) card from your hand rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.altPitch = { color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]], notYourTurn: !!m[1] }; continue; }
    // ---- v1.174 (fixer C, part 2) ----
    if ((m = /^cast ~ only if (.+?)\.?$/.exec(lower))) { const cg = /^you've cast another (white|blue|black|red|green) spell this turn$/.exec(m[1]); const c = cg ? { k: 'castColor', color: cg[1] } : parseCond(m[1]); if (c) { def.castIf = c; continue; } } // Feast of Blood, Talara's Battalion
    if (/^~ enters with x \+1\/\+1 counters on it, where x is the total number of cards in all players' hands\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@count', count: '@allHands', counter: 'p1p1', text: raw }); continue; } // Realm Seekers
    if (/^~ enters with x \+1\/\+1 counters on it, where x is the total life lost by your opponents this turn\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@count', count: '@oppsLost', counter: 'p1p1', text: raw }); continue; } // Cryptborn Horror
    if ((m = /^~ enters with x \+1\/\+1 counters on it\. if x is 5 or more, it enters with an additional x \+1\/\+1 counters on it\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: '@xPaid', counter: 'p1p1', text: raw }, { kind: 'etbCounters', n: '@xPaid5', counter: 'p1p1', text: 'If X is 5 or more, it enters with an additional X +1/+1 counters on it.' }); continue; } // Apocalypse Hydra
    if ((m = /^~ enters with (two|three|four|five|six|seven|\d+) ([a-z]+) counters on it\.?$/.exec(lower)) && !/^(?:loyalty|lore|shield|stun|finality|time)$/.test(m[2])) { def.statics.push({ kind: 'etbCounters', n: String(wordToNum(m[1], 1)), counter: m[2], text: raw }); continue; } // Gemstone Mine
    if (/^if a spell or ability an opponent controls causes you to discard ~, put it onto the battlefield instead of putting it into your graveyard\.?$/.test(lower)) { def.flags.discardToBf = true; continue; } // Loxodon Smiter, Wilt-Leaf Liege, Obstinate Baloth
    if ((m = /^~ enters with your choice of two different counters on it from among ([a-z ,]+?)\.?$/.exec(lower))) { const k = kwList(m[1].replace(/,? and /, ', ')); if (k.length > 2) { def.flags.pickCounters = k; continue; } } // Grimdancer
    if ((m = /^if you control an? ([a-z]+), rather than pay ~'s mana cost, you may have an opponent gain (\d+) life\.?$/.exec(lower)) && isSubtype(m[1])) { def.altLife = { n: 0, need: m[1], oppGain: +m[2] }; continue; } // v1.174 (fixer C): Invigorate
    // Snuff Out (v1.71): "If you control a Swamp, you may pay 4 life rather than pay this spell's mana cost."
    // v1.129: the Bringers — "You may pay {W}{U}{B}{R}{G} rather than pay this spell's mana cost." (cast like Fist of Suns)
    if ((m = /^you may pay ((?:\{[wubrgc0-9]\})+) rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.altMana = m[1].toUpperCase(); continue; }
    // v1.129: Raid — "This creature enters with a +1/+1 counter on it if you attacked this turn." Escape — "~ escapes with a +1/+1 counter on it."
    if ((m = /^(?:raid — )?~ enters with (a|an|one|two|three) (\+1\/\+1) counters? on it if you attacked this turn\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: String(wordToNum(m[1], 1)), counter: 'p1p1', cond: { k: 'attacked' }, text: raw }); continue; }
    // v1.133: "~ enters with a divinity counter on it if you cast it from your hand" (Myojins), Morbid "… two +1/+1 counters on it if a
    // creature died this turn", "… a +1/+1 counter on it if an opponent lost life this turn".
    if ((m = /^(?:[a-z]+ — )?~ enters with (a|an|one|two|three|four|five|\d+) (\+1\/\+1|-1\/-1|[a-z]+) counters? on it if (.+?)\.?$/.exec(lower))) { const cond = parseCond(m[3]); if (cond) { def.statics.push({ kind: 'etbCounters', n: String(wordToNum(m[1], 1)), counter: { '+1/+1': 'p1p1', '-1/-1': 'm1m1' }[m[2]] || m[2], cond, text: raw }); continue; } }
    // v1.133: Ripple N — when you cast it, reveal the top N; cast any with the same name free, the rest go to the bottom.
    if ((m = /^ripple (\d+)\.?$/.exec(lower))) { def.ripple = +m[1]; continue; }
    if ((m = /^~ escapes with (a|an|one|two|three|four|five|six|\d+) (\+1\/\+1) counters? on it\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: String(wordToNum(m[1], 1)), counter: 'p1p1', cond: { k: 'escaped' }, text: raw }); continue; }
    if ((m = /^(?:if you control an? ([a-z]+), )?you may pay (\d+) life rather than pay (?:~|this spell)'s mana cost\.?$/.exec(lower))) { def.altLife = { n: +m[2], need: m[1] || null }; continue; }
    // Defiler of Flesh (v1.71) and its cycle: pay 2 life instead of one coloured pip of matching permanent spells.
    if ((m = /^as an additional cost to cast ([a-z ]+?) spells, you may pay (\d+) life\. those spells cost \{([wubrg])\} less to cast if you paid life this way\. this effect reduces only the amount of [a-z]+ mana you pay\.?$/.exec(lower))) { def.statics.push({ kind: 'lifeForPip', filter: m[1], life: +m[2], color: m[3].toUpperCase(), text: raw }); continue; }
    if (/^(?:[a-z' ]+ — )?you may look at the top (?:card )?of your library (?:any time|at any time)\.?$/.test(lower)) { def.flags.peekTop = true; continue; }
    // Radha: "You may look at the top card of your library any time, and you may play lands from the top of your library."
    if ((m = /^you may look at the top (?:card )?of your library (?:any time|at any time),? and ((?:once each turn, )?you may .+ from the top of your library)\.?$/.exec(lower))) { const st2 = topPermission(m[1]); if (st2) { def.flags.peekTop = true; def.statics.push({ ...st2, text: raw }); continue; } }
    if (/^whenever an opponent taps a land for mana, that land doesn't untap during its controller's next untap step\.?$/.test(lower)) { def.statics.push({ kind: 'oppLandsLock', text: raw }); continue; } // Vorinclex, Voice of Hunger
    if ((m = /^when ~ has (\w+) or more ([a-z]+) counters on it, you win the game\.?$/.exec(lower)) && wordToNum(m[1], 0)) { def.statics.push({ kind: 'winAtCounters', n: wordToNum(m[1], 0), counter: m[2], text: raw }); continue; } // Darksteel Reactor
    // ---- v1.168: lands that enter tapped unless something is true, and other "As this enters" choices (all of these were skipped) ----
    { const tr = tapRule(lower); if (tr) { def.tapRule = tr; def.entersTapped = false; continue; } }
    if (/^\{t\}: add four mana of the chosen colou?r\. spend this mana only to cast monocolou?red spells of that colou?r\.?$/.test(lower)) { def.mana.push({ cost: parseActivatedCost('{T}'), produce: [['CI'], ['CI'], ['CI'], ['CI']], restrict: 'monoChosen', text: raw }); continue; } // Throne of Eldraine
    if (/^\{3\}, \{t\}: draw two cards\. spend only mana of the chosen colou?r to activate this ability\.?$/.test(lower)) { def.activated.push({ kind: 'ability', cost: parseActivatedCost('{3}, {T}'), chosenPips: true, text: raw, effectText: 'Draw two cards.', ...parseEffectText('Draw two cards.') }); continue; }
    if (/^\{r\}, \{t\}, exert ~: add \{r\}\{r\}\. if any of that mana is spent on a creature spell, it gains haste until end of turn\.?$/.test(lower)) { def.activated.push({ kind: 'ability', cost: parseActivatedCost('{R}, {T}, Exert ~'), text: raw, effectText: 'Add {R}{R}.', effects: [{ type: 'addMana', symbols: ['R', 'R'], hasteMark: true }], unhandled: [] }); continue; } // Arena of Glory
    if (/^you may have ~ enter as a copy of any creature card in your graveyard that was put there from the battlefield this turn, except (?:her|his|its) name is ~ and (?:she's|he's|it's) a legendary trill in addition to (?:her|his|its) other types\.?$/.test(lower)) { def.statics.push({ kind: 'cloneEnter', what: 'gyDied', except: { legendary: true, subs: ['Trill'], keepName: true }, text: raw }); continue; } // Ezri Dax
    if (/^as ~ enters, you may have it become a copy of any creature on the battlefield until end of turn, except it has haste\.?$/.test(lower)) { def.statics.push({ kind: 'cloneEnter', what: 'creature', eot: true, except: { kws: ['haste'] }, text: raw }); continue; } // Cursed Mirror
    if (/^as ~ enters, you may exile two creature cards from graveyards\. if you do, it enters as a copy of one of those cards with a number of additional \+1\/\+1 counters on it equal to the power of the other card\.?$/.test(lower)) { def.statics.push({ kind: 'cloneEnter', what: 'mimeoplasm', text: raw }); continue; }
    if (/^as ~ enters, remove all counters from all permanents\. ~ enters with a \+1\/\+1 counter on it for each counter removed this way\.?$/.test(lower)) { def.flags.eatCounters = true; continue; } // Thief of Blood
    if (/^as ~ enters, roll x (?:d6|six-sided dice)\. (?:it|~) enters with a number of \+1\/\+1 counters on it equal to the total of those results\.?$/.test(lower)) { def.flags.rollXd6 = true; continue; } // Neverwinter Hydra
    if (/^as ~ enters, each player chooses war or peace\.?$/.test(lower)) { def.flags.sides = ['war', 'peace']; continue; } // Archangel of Strife
    if (/^as ~ enters, choose left or right\.?$/.test(lower)) { def.flags.direction = true; continue; } // Pramikon
    if (/^as ~ enters, choose two colou?rs\.?$/.test(lower)) { def.flags.twoColors = true; continue; } // Seal of the Guildpact
    if (/^as ~ enters, exile an instant or sorcery card from your graveyard\.?$/.test(lower)) { def.flags.exileSpellIn = true; continue; } // Living Lore
    if (/^as ~ enters, choose (?:a player|an opponent)\.?$/.test(lower)) { def.flags.choosesPlayer = /opponent/.test(lower) ? 'opp' : 'any'; continue; }
    if (/^as ~ enters or is turned face up, you may choose another creature on the battlefield\. if you do, until ~ is turned face down, it becomes a copy/.test(lower)) { def.unhandledStatic.push(raw); continue; } // Vesuvan Shapeshifter: a Manual step (it was skipped)
    if (/^as ~ enters, pay any amount of life\.?$/.test(lower)) { def.flags.payLifeIn = true; continue; } // Phyrexian Processor
    { const act = /^as ~ enters, discard your hand\.?$/.test(lower) ? 'discardHand' : /^as ~ enters, sacrifice all lands you control\.?$/.test(lower) ? 'sacLands' : /^as ~ enters, roll a six-sided die\. ~ enters with a number of \+1\/\+1 counters on it equal to the result\.?$/.test(lower) ? 'd6' : null; if (act) { def.statics.push({ kind: 'asIn', act, text: raw }); continue; } } // v1.175: Heightened Awareness, Overlaid Terrain, Hammer Jammer
    if ((m = /^as ~ enters, put an? ([a-z]+) counter on an artifact you control\.?$/.exec(lower))) { def.statics.push({ kind: 'etbMark', counter: m[1], text: raw }); continue; } // Phylactery Lich
    if (/^~ enters (the battlefield )?tapped/.test(lower) || (/^as ~ enters/.test(lower) && AS_ENTERS_OK.test(lower)) || /^you may pay 2 life/.test(lower)) continue;
    if (/^as ~ enters, choose a basic land type\.?$/.test(lower)) { def.flags.chooseLandType = true; continue; } // v1.175: the choice was never made (Convincing Mirage)
    if (/^as ~ enters/.test(lower)) { def.unhandledStatic.push(raw); continue; } // v1.175: these were skipped without a word, so the card looked automated

    // Cost changes and restrictions that apply to casting this card.
    if (/^(?:~|this spell) costs \{x\} less to cast, where x is the total power of creatures you control\.?$/.test(lower)) { def.selfReducePower = true; continue; }
    if (/^(?:~|this spell) costs \{x\} less to cast, where x is the greatest power among creatures you control\.?$/.test(lower)) { def.selfReduceGreatest = true; continue; } // v1.128: The Great Henge
    if ((m = /^as an additional cost to cast ~, reveal an? ([a-z]+) card from your hand or pay \{(\d+)\}\.?$/.exec(lower))) { def.revealOrPay = { sub: m[1], n: +m[2] }; continue; } // v1.128: Thunderherd Migration
    if ((m = /^each other ([a-z]+) you control enters with an additional \+1\/\+1 counter on it for each \1 you already control\.?$/.exec(lower))) { def.statics.push({ kind: 'etbBonus', subtype: m[1], text: raw }); continue; }
    if ((m = /^(?:~|this spell) costs \{(\d+)\} less to cast for each (.+?)\.?$/.exec(lower))) { def.selfReduce = { per: m[2], n: +m[1] }; continue; }
    // ---- v1.38 (Eldrazi / Slivers) ----
    if (/^(?:~|this spell) costs \{x\} less to cast, where x is the total mana value of noncreature artifacts you control\.?$/.test(lower)) { def.selfReduceArtifactMv = true; continue; }
    if ((m = /^(?:~|this spell) costs \{(\d+)\} less to cast if it targets a spell or ability that targets a creature you control with power (\d+) or greater\.?$/.exec(lower))) { def.selfReduceBigTarget = { n: +m[1], power: +m[2] }; continue; }
    if (/^~ enters with a number of \+1\/\+1 counters on it equal to the greatest mana value among cards in exile\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@count', count: '@greatestExiledMv', counter: 'p1p1', text: raw }); continue; } // v1.154: Ulamog, the Defiler
    if ((m = /^~ enters with a number of ([a-z]+) counters on it equal to the greatest number of creatures a player controls\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: '@count', count: '@greatestCreatures', counter: m[1], text: raw }); continue; }
    // Unbreathing Horde (v1.88): "~ enters with a +1/+1 counter on it for each other Zombie you control and each Zombie card in your graveyard."
    if ((m = /^~ enters (?:the battlefield )?with an? \+1\/\+1 counter on it for each (.+?)\.?$/.exec(lower)) && countable(m[1])) { def.statics.push({ kind: 'etbCounters', n: '@count', count: m[1], counter: 'p1p1', text: raw }); continue; }
    // v1.115: "~ enters with a number of +1/+1 counters on it equal to the number of creatures that died this turn" (Bone Devourer,
    // Thought Sponge); "~ enters with two +1/+1 counters on it for each time you've cast your commander …" (The Swarmlord).
    if ((m = /^~ enters (?:the battlefield )?with (twice )?x \+1\/\+1 counters on it, where x is (.+?)\.?$/.exec(lower)) && countable(m[2])) { def.statics.push({ kind: 'etbCounters', n: '@count', count: m[2], ...(m[1] ? { mul: 2 } : {}), counter: 'p1p1', text: raw }); continue; } // v1.164: Custodi Soulbinders
    if (/^as an additional cost to cast ~, you may sacrifice one or more creatures\. when you do, copy ~ for each creature sacrificed this way\.?$/.test(lower)) { def.sacCopies = true; continue; } // v1.167: Plumb the Forbidden
    if (/^reveal the player you chose: exile target creature that's attacking you if it's controlled by the chosen player\. activate only once\.?$/.test(lower)) { def.activated.push({ cost: parseActivatedCost('{0}'), effects: [{ type: 'exile', target: { types: ['creature'], controller: null, count: 1, upTo: false, lim: [{ k: 'attackingYou' }, { k: 'secretCtl' }] } }], unhandled: [], oncePerGame: true, text: raw }); continue; } // v1.166: Stalking Leonin
    if ((m = /^\{t\}: choose a colou?r\. add one mana of that colou?r for each ([a-z]+) counter on ~\.?$/.exec(lower))) { def.mana.push({ cost: parseActivatedCost('{T}'), produce: [COLORS], dynamic: m[1], text: raw }); continue; } // v1.164: Astral Cornucopia
    if ((m = /^~ enters (?:the battlefield )?with a number of \+1\/\+1 counters on it equal to (.+?)\.?$/.exec(lower)) && countable(m[1])) { def.statics.push({ kind: 'etbCounters', n: '@count', count: m[1], counter: 'p1p1', text: raw }); continue; }
    if ((m = /^~ enters (?:the battlefield )?with (two|three|four) \+1\/\+1 counters on it for each (.+?)\.?$/.exec(lower)) && countable(m[2])) { def.statics.push({ kind: 'etbCounters', n: '@count', count: m[2], mul: wordToNum(m[1], 2), counter: 'p1p1', text: raw }); continue; }
    if ((m = /^if an opponent was dealt damage this turn, ~ enters with (\d+) \+1\/\+1 counters? on it\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: m[1], counter: 'p1p1', cond: { k: 'oppDamagedTurn' }, text: raw }); continue; } // v1.155: Bloodthirst
    if ((m = /^if ~ was kicked, it enters with a \+1\/\+1 counter on it for each (.+?)\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: '@count', count: m[1], counter: 'p1p1', cond: { k: 'kicked' }, text: raw }); continue; }
    if ((m = /^when there are (\w+) or more ([a-z]+) counters on ~, (.+)$/.exec(lower))) { const r = parseEffectText(m[3][0].toUpperCase() + m[3].slice(1)); if (!r.unhandled.length) { def.statics.push({ kind: 'counterThreshold', n: wordToNum(m[1], 1), counter: m[2], effects: r.effects, text: raw }); continue; } }
    if ((m = /^equipped creature gets \+(\d+)\/\+(\d+) and has ([a-z ,]+?),? and "(whenever ~ deals combat damage to a creature, exile that creature)\.?"\.?$/.exec(lower.replace(/\bthis creature\b/g, '~')))) {
      const tr = parseTrigger(m[4]);
      if (tr && !tr.unhandled.length) { def.statics.push({ kind: 'attached', p: +m[1], t: +m[2], keywords: kwList(m[3]), grant: { ...tr, text: m[4] }, text: raw }); continue; }
    }
    if ((m = /^(?:~|this spell) costs \{(\d+)\} less to cast if (.+?)\.?$/.exec(lower))) { def.selfReduceIf = { cond: m[2], n: +m[1], c: parseCond(m[2]) }; continue; } // v1.174 (fixer C): c — the condition is really checked now
    if ((m = /^(?:[a-z]+ — )?if (.+?), (?:~|this spell) costs \{(\d+)\} less to cast\.?$/.exec(lower)) && (km = parseCond(m[1]))) { def.selfReduceIf = { cond: m[1], n: +m[2], c: km }; continue; } // Avatar of Woe
    if ((m = /^as an additional cost to cast (?:~|this spell), (tap an untapped [a-z]+ you control)\.?$/.exec(lower))) { def.addCost = m[1]; continue; } // v1.170: New Blood
    if ((m = /^as an additional cost to cast (?:~|this spell), (sacrifice a creature with power \d+ or greater|discard a card or pay \d+ life|(?:sacrifice a creature|discard a card) or pay (?:\{[0-9wubrgc]\})+|discard (?:a|one|two) cards?|sacrifice (?:a|an|another) [a-z ]+|sacrifice (?:two|three|four|five) (?:creatures|artifacts|lands|permanents)|pay (\d+|x) life|reveal (?:a|an) [a-z ]+ card from your hand|discard x cards|sacrifice x creatures|discard a card at random|exile x cards from your graveyard|exile (?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:[a-z]+ )?cards? from your graveyard)\.?$/.exec(lower))) { def.addCost = m[1]; continue; } // v1.129: discard X; exile a creature card from your graveyard
    if (/^(?:~|this spell) can't be countered\.?$/.test(lower)) { def.flags.uncounterable = true; continue; }
    if (/^(?:~ can be your commander|partner with .*|you have no maximum hand size)\.?$/.test(lower)) { if (/no maximum/.test(lower)) def.flags.noMaxHand = true; continue; }
    if (/^~ attacks each (combat|turn) if able\.?$/.test(lower)) { def.flags.mustAttack = true; continue; }
    if (/^each player may play an additional land on each of their turns\.?$/.test(lower)) { def.statics.push({ kind: 'extraLand', each: true, text: raw }); continue; } // v1.165: Rites of Flourishing, Dictate of the Twin Gods style
    if (/^you may play an additional land on each of your turns\.?$/.test(lower)) { def.statics.push({ kind: 'extraLand', text: raw }); continue; }
    // v1.126: Thranduil's Company — "As long as you control another Elf, you may play an additional land on each of your turns."
    if ((m = /^as long as (.+?), you may play an additional land on each of your turns\.?$/.exec(lower)) && parseCond(m[1])) { def.statics.push({ kind: 'extraLand', cond: parseCond(m[1]), text: raw }); continue; }
    if ((m = /^you may play (two|three) additional lands on each of your turns\.?$/.exec(lower))) { for (let i = 0; i < wordToNum(m[1], 2); i++) def.statics.push({ kind: 'extraLand', text: raw }); continue; }
    if (/^if you control a commander, you may cast (?:~|this spell) without paying its mana cost\.?$/.test(lower)) { def.freeIfCommander = true; continue; }
    if (/^partner(?:—| - |\s—\s)[a-z' ]+$/.test(lower.replace(/\.$/, ''))) { kws.add('partner'); continue; }
    if ((m = /^creature spells you cast with power (\d+) or greater cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: '@power' + m[1], n: +m[2], text: raw }); continue; }
    if ((m = /^(?:eminence — )?as long as ~ is in the command zone or on the battlefield, other ([a-z]+?)s? spells you cast cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: m[1], n: +m[2], eminence: true, other: true, text: raw }); continue; }
    if (/^you may pay \{w\}\{u\}\{b\}\{r\}\{g\} rather than pay the mana cost for spells (?:that )?you cast\.?$/.test(lower)) { def.statics.push({ kind: 'altCostAll', cost: '{W}{U}{B}{R}{G}', text: raw }); continue; }
    if (/^as an additional cost to cast (?:this spell|~), you may reveal an? [a-z]+ card from your hand\.?$/.test(lower)) continue; // Orator of Ojutai: checked when it enters (kindredAtCast)
    // Twinflame Tyrant (v1.84): double damage your sources deal to opponents and their permanents.
    if (/^if a source you control would deal damage to an opponent or a permanent an opponent controls, it deals (double|triple) that damage instead\.?$/.test(lower)) { def.statics.push({ kind: 'dmgToOppMult', mult: /triple/.test(lower) ? 3 : 2, text: raw }); continue; }
    // Rhythm of the Wild (v1.84): "Creature spells you control can't be countered." (also "Dragon spells …").
    if ((m = /^([a-z]+) spells you control can't be countered\.?$/.exec(lower)) && !['white', 'blue', 'black', 'red', 'green', 'colorless', 'multicolored'].includes(m[1])) { def.statics.push({ kind: 'uncounterable', filter: [m[1]], text: raw }); continue; }
    if ((m = /^instant, sorcery, and ([a-z]+?)s? spells you control can't be countered\.?$/.exec(lower))) { def.statics.push({ kind: 'uncounterable', filter: ['instant', 'sorcery', m[1]], text: raw }); continue; }
    if ((m = /^(?:lieutenant — )?as long as you control your commander, ~ gets \+(\d+)\/\+(\d+) and has "(.+?)\.?"\.?$/.exec(lower))) {
      const gr = grantedAbilities(m[3].replace(/\b(?:tyrant's familiar|~)\b/g, '~'));
      if (gr) { def.statics.push({ kind: 'selfIf', p: +m[1], t: +m[2], keywords: [], cond: { k: 'commander' }, text: raw }, { kind: 'groupGrant', selfOnly: true, cond: { k: 'commander' }, filter: { types: ['creature'] }, grant: gr, text: raw }); continue; }
    }
    // v1.115: "The first creature spell you cast each turn costs {2} less to cast" (Conduit of Ruin), "The second spell you cast each turn
    // costs {2} less" (Alisaie): only that spell of the turn (the turn record counts your earlier spells).
    if ((m = /^the (first|second|third) ([a-z ]*?)spell you cast each turn costs \{(\d+)\} less to cast\.?$/.exec(lower)) && (!m[2].trim() || filterOk(m[2].trim()))) { def.statics.push({ kind: 'costReduce', filter: m[2].trim() || null, nth: { first: 1, second: 2, third: 3 }[m[1]], n: +m[3], text: raw }); continue; }
    if ((m = /^creature spells you cast of the chosen type cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: '@chosen', n: +m[1], text: raw }); continue; }
    // v1.71: Cloud Key, Semblance Anvil, Helm of Awakening.
    if ((m = /^spells you cast of the chosen type cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: '@chosenCardType', n: +m[1], text: raw }); continue; }
    if ((m = /^spells you cast that share a card type with the exiled card cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: '@imprintShare', n: +m[1], text: raw }); continue; }
    if ((m = /^(?:([a-z ,]+?) )?spells cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: (m[1] || '').trim(), n: +m[2], all: true, text: raw }); continue; }
    // v1.154: It That Heralds the End — "Colorless spells you cast with mana value 7 or greater cost {1} less to cast."
    if ((m = /^(?:([a-z ,]+?) )?spells you cast with mana value (\d+) or (greater|less) cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: (m[1] || '').trim(), [m[3] === 'less' ? 'maxMv' : 'minMv']: +m[2], n: +m[4], text: raw }); continue; }
    // v1.154: Herald of War — "Angel spells and Human spells you cast cost {1} less to cast for each +1/+1 counter on ~."
    if ((m = /^([a-z]+) spells and ([a-z]+) spells you cast cost \{(\d+)\} less to cast for each \+1\/\+1 counter on ~\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: `${m[1]} or ${m[2]}`, n: +m[3], perCounter: 'p1p1', text: raw }); continue; }
    if (/^(?:~|this spell) costs \{x\} less to cast, where x is the total mana value of historic permanents you control\.?$/.test(lower.replace(/\s*\([^)]*\)/g, ''))) { def.selfReduceHistoricMv = true; continue; } // Excalibur
    // v1.154: Serra Avenger — "You can't cast ~ during your first, second, or third turns of the game."
    if (/^you can't cast (?:~|this spell) during your first, second, or third turns of the game\.?$/.test(lower)) { def.notFirstTurns = 3; continue; }
    if ((m = /^~ enters (?:the battlefield )?with an? ([a-z]+) counter on it\.?$/.exec(lower)) && !/^(?:loyalty|lore|shield|stun|finality)$/.test(m[1])) { def.statics.push({ kind: 'etbCounters', n: '1', counter: m[1], text: raw }); continue; } // Tome of Legends
    if ((m = /^(?:([a-z ,]+?) )?spells you cast that have an adventure cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: (m[1] || '').trim(), hasAdventure: true, n: +m[2], text: raw }); continue; } // v1.173: Beluna
    // v1.173: "Spells you cast that target a creature / ~ / enchanted creature cost {2} less", "… that share a creature type with ~" (the limit used to be ignored).
    if ((m = /^(?:([a-z ,]+?) )?spells you cast that (target (?:a creature|~|enchanted (?:creature|player))|share a creature type with ~) cost \{(\d+)\} less to cast\.?$/.exec(lower))) { const w = m[2].replace(/^target /, ''); def.statics.push({ kind: 'costReduce', filter: (m[1] || '').trim(), ...(/^share/.test(w) ? { shareSelf: true } : { tgt: w === '~' ? 'self' : w }), n: +m[3], text: raw }); continue; }
    if ((m = /^(?:([a-z ,]+?) )?spells you cast cost \{(\d+)\} less to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costReduce', filter: (m[1] || '').trim().replace(/^([a-z]+) and ([a-z]+)$/, '$1 or $2'), n: +m[2], text: raw }); continue; }
    // v1.122: Thorn of Amethyst "Noncreature spells cost {1} more to cast." (everyone); Defense Grid "Each spell costs {3} more to cast except during its controller's turn."
    if ((m = /^(?:([a-z ,]+?) )?spells cost \{(\d+)\} more to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costTax', all: true, filter: (m[1] || '').trim(), n: +m[2], text: raw }); continue; }
    if ((m = /^each spell costs \{(\d+)\} more to cast except during its controller's turn\.?$/.exec(lower))) { def.statics.push({ kind: 'costTax', all: true, offTurn: true, filter: '', n: +m[1], text: raw }); continue; }
    if ((m = /^(?:([a-z ,]+?) )?spells your opponents cast cost \{(\d+)\} more to cast\.?$/.exec(lower))) { def.statics.push({ kind: 'costTax', filter: (m[1] || '').trim(), n: +m[2], text: raw }); continue; }
    if (/^(this spell|~) can't be copied|^~ can block only creatures with flying/.test(lower)) continue;

    // Planeswalker loyalty abilities: "[+1]: ...", "[−2]: ...", "[0]: ..."
    if ((m = /^\[([+−\-]?\d+|[+−\-]?X)\]:\s*(.+)$/.exec(para)) || (def.types.includes('planeswalker') && (m = /^([+−\-]\d+|0|[+−\-]X):\s*(.+)$/.exec(para)))) {
      const n = m[1].replace('−', '-');
      def.loyaltyAbilities.push({ cost: n === 'X' || n === '-X' ? 'X' : parseInt(n, 10), text: m[2], ...parseEffectText(m[2]) });
      continue;
    }
    // Equip
    if ((m = /^equip((?: [a-z]+(?: creature)?)? (?:\{[^}]+\}(?:\{[^}]+\})*|\d+))/i.exec(stripReminder(para)))) {
      def.activated.push(equipAbility(m[1].trim(), raw));
      continue;
    }
    // Saga chapters (v1.54): "I — …", "II, III — …". Each is a trigger on the lore counter reaching that number.
    if ((m = /^((?:I|II|III|IV|V|VI)(?:, (?:I|II|III|IV|V|VI))*) — (.+)$/.exec(stripReminder(para).trim()))) {
      const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
      const ns = m[1].split(', ').map((r) => ROMAN[r]);
      def.sagaMax = Math.max(def.sagaMax || 0, ...ns);
      def.triggers.push({ on: [{ event: 'chapter', self: true, n: ns }], optional: false, oncePerTurn: false, ...parseEffectText(m[2]), text: raw });
      continue;
    }
    // v1.123 (Alpha): older Aura wordings, said the modern way.
    { const ALIAS = [[/^enchanted creature has protection from (white|blue|black|red|green)\. this effect doesn't remove ~\.?$/, 'enchanted creature has protection from $1.'],
        [/^enchanted creature can attack as though it had haste\.?$/, 'enchanted creature has haste.'],
        [/^enchanted land has indestructible and can't be enchanted by other auras\.?$/, 'enchanted land has indestructible.']];
      for (const [re, to] of ALIAS) if (re.test(lower)) { lower = lower.replace(re, to); break; } }
    if (/^enchanted wall can attack as though it didn't have defender\.?$/.test(lower)) { def.statics.push({ kind: 'attached', p: 0, t: 0, keywords: ['attacksDespiteDefender'], text: raw }); continue; }
    if ((m = /^enchanted creature can't be blocked except by ([a-z]+?)s\.?$/.exec(lower))) { def.statics.push({ kind: 'attached', p: 0, t: 0, keywords: ['evadeExcept:' + m[1]], text: raw }); continue; }
    if (/^all creatures able to block enchanted creature do so\.?$/.test(lower)) { def.statics.push({ kind: 'attached', p: 0, t: 0, keywords: ['lure'], text: raw }); continue; }
    if (/^you control enchanted (creature|artifact|permanent|land)\.?$/.test(lower)) { def.statics.push({ kind: 'auraControl', text: raw }); continue; }
    // v1.135: the Zendikons — "Enchanted land is a 2/2 blue Elemental creature with flying. It's still a land." Tezzeret's Touch:
    // "Enchanted artifact is a creature with base power and toughness 5/5 in addition to its other types."
    if ((m = /^enchanted (?:land|artifact) is an? (\d+)\/(\d+) ((?:(?:white|blue|black|red|green|colorless|and),? )*)([a-z ]+?) creature(?: with ([a-z, ]+?))?(?:\. it's still a land| in addition to its other types)?\.?$/.exec(lower)) || (m = /^enchanted (?:land|artifact) is a creature with base power and toughness (\d+)\/(\d+)()()(?: and ([a-z, ]+?))? in addition to its other types\.?$/.exec(lower))) {
      const cols = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }; const kws = kwList(m[5]);
      if (!m[5] || kws.length) { def.statics.push({ kind: 'animateAttachedPT', pt: [+m[1], +m[2]], colors: (m[3] || '').split(/[ ,]+/).map((w) => cols[w]).filter(Boolean), subtypes: (m[4] || '').split(' ').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)), text: raw }, { kind: 'attached', p: 0, t: 0, keywords: kws, text: raw }); continue; }
    }
    if ((m = /^enchanted land is an? (swamp|island|forest|mountain|plains)\.?$/.exec(lower))) { def.statics.push({ kind: 'attachedLandType', sub: m[1], text: raw }); continue; }
    if (/^enchanted land is the chosen type\.?$/.test(lower)) { def.statics.push({ kind: 'attachedLandType', sub: '@chosen', text: raw }); continue; }
    if (/^as ~ enters, choose a basic land type\.?$/.test(lower)) { def.flags.chooseLandType = true; continue; }
    if (/^as long as enchanted artifact isn't a creature, it's an artifact creature with power and toughness each equal to its mana value\.?$/.test(lower)) { def.statics.push({ kind: 'animateAttached', text: raw }); continue; }
    if ((m = /^you may have ~ enter as a copy of any (creature|artifact|equipment|artifact or creature) on the battlefield(, except it's an? ([a-z]+) in addition to its other types)?\.?$/.exec(lower))) { def.statics.push({ kind: 'cloneEnter', what: m[1], addType: m[3] || null, text: raw }); continue; }
    // ---- v1.174 (fixer A, part 1) ---- the other "enter as a copy" cards
    { const CLONES = [
      [/^you may have ~ enter as a copy of any creature on the battlefield, except it's an illusion in addition to its other types and it has "when ~ becomes the target of a spell or ability, sacrifice it\.?"$/, { kinds: ['creature'], except: { subs: ['Illusion'], text: 'When ~ becomes the target of a spell or ability, sacrifice it.' } }], // Phantasmal Image
      [/^you may have ~ enter as a copy of any nonland permanent on the battlefield$/, { kinds: ['nonland'] }], // Clever Impersonator
      [/^you may have ~ enter tapped as a copy of any land on the battlefield$/, { kinds: ['land'], tapped: true }], // Vesuva
      [/^you may have ~ enter as a copy of any artifact or enchantment on the battlefield$/, { kinds: ['artifact', 'enchantment'] }], // Mirrormade
      [/^you may have ~ enter as a copy of any enchantment on the battlefield$/, { kinds: ['enchantment'] }], // Copy Enchantment
      [/^you may have ~ enter as a copy of any creature card in a graveyard$/, { gyAny: true }], // Body Double
      [/^you may have ~ enter as a copy of any creature on the battlefield, except it's a ninja in addition to its other creature types$/, { kinds: ['creature'], except: { subs: ['Ninja'] } }], // Sakashima's Student
      [/^you may have ~ enter as a copy of any creature on the battlefield, except it enters with x additional \+1\/\+1 counters on it$/, { kinds: ['creature'], plusX: true }], // Altered Ego
      [/^you may have ~ enter as a copy of any creature on the battlefield, except it has "at the beginning of your upkeep, if ~ isn't a token, create a token that's a copy of ~\.?"$/, { kinds: ['creature'], except: { text: "At the beginning of your upkeep, if ~ isn't a token, create a token that's a copy of ~." } }], // Progenitor Mimic
      [/^you may have ~ enter as a copy of a creature or planeswalker you control, except it enters with an additional \+1\/\+1 counter on it if it's a creature, it enters with an additional loyalty counter on it if it's a planeswalker, and it isn't legendary if that permanent is legendary$/, { kinds: ['creature', 'planeswalker'], own: true, except: { nonLegendary: true }, plus: 1, plusLoy: 1 }], // Spark Double
      [/^you may have ~ enter as a copy of a permanent you control, except it's legendary and snow in addition to its other types and, if it's a creature, it enters with two additional \+1\/\+1 counters on it and has changeling$/, { kinds: ['permanent'], own: true, except: { legendary: true, types: ['Snow'] }, plus: 2, ling: true }], // Moritte of the Frost
    ]; const hit = CLONES.find(([re]) => re.test(lower.replace(/\.$/, '').replace(/\."$/, '"'))); if (hit) { def.statics.push({ kind: 'cloneEnter', what: 'copy', ...hit[1], text: raw }); continue; } }
    // ---- v1.172 (fixer B, part 1) ----
    if ((m = /^~ can't attack unless (you control .+?)\.?$/.exec(lower))) { const o = /^you control (\w+) or more other (.+)$/.exec(m[1]); const c = o ? { k: 'countPhrase', phrase: `other ${o[2]} you control`, min: wordToNum(o[1], 1) } : parseCond(m[1]); if (c?.k === 'count' || o) { def.statics.push({ kind: 'attackUnless', cond: c, text: raw }); continue; } } // Gadrak
    if ((m = /^you may have ~ enter as a copy of a creature you control with power (\d+) or greater, except it's an? ([a-z]+) in addition to its other types and it has ([a-z ,]+?)\.?$/.exec(lower)) && isSubtype(m[2]) && kwList(m[3]).length) { def.statics.push({ kind: 'cloneEnter', what: 'creature', own: true, minPower: +m[1], except: { subs: [m[2][0].toUpperCase() + m[2].slice(1)], kws: kwList(m[3]) }, text: raw }); continue; } // Deceptive Frostkite
    if ((m = /^as long as ~ isn't on the battlefield, it's an? (\d+)\/(\d+) ([a-z]+) creature in addition to its other types\.?$/.exec(lower))) { def.offBf = { p: m[1], t: m[2], sub: m[3] }; continue; } // Grist
    if ((m = /^~ can't attack unless defending player controls an? ([a-z]+)\.?$/.exec(lower))) { def.statics.push({ kind: 'attackIfDefLand', sub: m[1], text: raw }); continue; }
    if ((m = /^when you control no ([a-z]+?)s, sacrifice ~\.?$/.exec(lower))) { def.statics.push({ kind: 'sacIfNoLand', sub: m[1], text: raw }); continue; }
    // v1.122 (Alpha): Manabarbs, Mana Flare, Gauntlet of Might — handled by the mana payer, not as triggers.
    if (/^whenever an ability of equipped creature is activated, if it isn't a mana ability, you may pay/.test(lower)) { const st0 = parseStatic(lower.replace(/\.$/, '')); if (st0) { def.statics.push({ ...st0, text: raw }); continue; } }
    if (/^whenever (?:a player taps a land for mana|you tap a land for mana while you're the monarch|an? (?:mountain|forest|island|swamp|plains) is tapped for mana), /.test(lower)) { const st0 = parseStatic(lower.replace(/\.$/, '')); if (st0) { def.statics.push({ ...st0, text: raw }); continue; } }
    // v1.121: Unbound Flourishing's lines are handled in the cast step (always-on), not as triggers.
    if (/^whenever you cast (?:a permanent spell with a mana cost|an instant or sorcery spell or activate an ability, if that spell's mana cost)/.test(lower)) { const st0 = parseStatic(lower); if (st0) { def.statics.push({ ...st0, text: raw }); continue; } }
    // v1.130: Armor of Thorns, Lightning Reflexes — cast as though it had flash; if cast when a sorcery couldn't be, it's sacrificed at cleanup.
    if (/^you may cast ~ as though it had flash\. if you cast it any time a sorcery couldn't have been cast, the controller of the permanent it becomes sacrifices it at the beginning of the next cleanup step\.?$/.test(lower)) { def.flashSac = true; continue; }
    // v1.130: Ghitu Fire, Asinine Antics — "You may cast ~ as though it had flash if you pay {2} more to cast it."
    if ((m = /^you may cast ~ as though it had flash if you pay \{(\d+)\} more to cast it\.?$/.exec(lower))) { def.flashTax = +m[1]; continue; }
    // v1.130: Glorious End — "At the beginning of your next end step, you lose the game." on an instant is a delayed trigger of the spell.
    if (!def.isPermanentCard && /^at the beginning of your next end step, you lose the game\.?$/.test(lower)) { def.loseNextEnd = true; continue; }
    // v1.168: Glimpse the Impossible — a second paragraph that belongs to the spell, not a trigger of a permanent.
    if (!def.isPermanentCard && /^at the beginning of the next end step, if any of those cards remain exiled, /.test(lower)) { def.spellText = (def.spellText ? def.spellText + '\n' : '') + raw; continue; }
    // ---- v1.175 (fixer B, batch 2) ----
    if ((m = /^as an additional cost to cast (?:~|this spell), (return a (?:land|creature) you control to its owner's hand)\.?$/.exec(lower))) { def.addCost = m[1]; continue; } // Deprive, Familiar's Ruse
    if ((m = /^whenever an opponent draws a card, if you control a red permanent, you may have ~ deal (\d+) damage to that player\.?$/.exec(lower))) { def.triggers.push({ on: [{ event: 'draw', scope: 'opponent' }], optional: true, oncePerTurn: false, effects: [{ type: 'damage', n: m[1], who: 'that', cond: parseCond('you control a red permanent') }], unhandled: [], text: raw }); continue; } // Kederekt Parasite
    if ((m = /^whenever a creature dies or a creature card is put into a graveyard from a library, (.+)$/.exec(lower))) { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1)); if (r.effects.length && !r.unhandled.length) { def.triggers.push({ on: [{ event: 'dies', scope: 'any', types: ['creature'] }, { event: 'cardToGy', scope: 'any', types: ['creature'], fromZone: 'library' }], optional: false, oncePerTurn: false, effects: r.effects, unhandled: [], text: raw }); continue; } } // Dreadhound
    if (/^whenever a gate you control enters, you may put ~ from your graveyard on top of your library\.?$/.test(lower)) { def.triggers.push({ on: [{ event: 'etb', scope: 'you', types: ['land'], subtype: "gate", fromGy: true }], optional: true, oncePerTurn: false, effects: [{ type: 'gySelfTop' }], unhandled: [], text: raw }); continue; } // Gate Colossus
    if ((m = /^whenever ~ attacks while you have the most life or are tied for most life, (.+)$/.exec(lower))) { const r = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1)); if (r.effects.length && !r.unhandled.length) { def.triggers.push({ on: [{ event: 'attacks', self: true, topLife: true }], optional: false, oncePerTurn: false, effects: r.effects, unhandled: [], text: raw }); continue; } } // Preacher of the Schism
    // ---- v1.175 (fixer B, batch 1) ----
    if ((m = /^(?:protection )?from ([a-z]+),(?: and)? from ([a-z]+)(?:,? and from ([a-z]+))?\.?$/.exec(lower)) && /^protection/.test(lower)) { const w = m.slice(1).filter(Boolean); const ks = w.map((z) => (COLOR_WORDS[z] ? 'prot:' + COLOR_WORDS[z] : isSubtype(singularSub(z)) ? `prot:sub:${singularSub(z)}` : null)); if (ks.every(Boolean)) { kws.add('protection'); for (const k of ks) kws.add(k); continue; } } // Elite Inquisitor
    if ((m = /^~ enters with your choice of an? ([a-z ]+?) counter or an? ([a-z ]+?) counter on it\.?$/.exec(lower)) && KEYWORDS.includes(m[1]) && KEYWORDS.includes(m[2])) { def.flags.pickCounters = [m[1], m[2]]; def.flags.pickN = 1; continue; } // Boot Nipper
    if ((m = /^~ enters with a \+1\/\+1 counter on it for each other (white|blue|black|red|green) creature you control and a \+1\/\+1 counter on it for each other (white|blue|black|red|green) creature you control\.?$/.exec(lower))) { for (const c of [m[1], m[2]]) def.statics.push({ kind: 'etbCounters', n: '@colorMates', color: COLOR_WORDS[c], counter: 'p1p1', text: raw }); continue; } // Ulasht
    if ((m = /^(?:[a-z]+ — )?if (.+?), you may cast ~ as though it had flash\.?$/.exec(lower)) && parseCond(m[1])) { def.flashIf = parseCond(m[1]); continue; } // Dragon Grip
    if (/^whenever you cast a spell, if it's the second creature spell you cast this turn, you may return ~ from your graveyard to the battlefield\.?$/.test(lower)) { const t = parseTrigger('Whenever you cast your second creature spell each turn, draw a card.') || {}; def.triggers.push({ optional: true, oncePerTurn: false, unhandled: [], ...t, on: [{ event: 'cast', scope: 'you', castFilter: 'creature', nthOf: 2, fromGy: true }], effects: [{ type: 'gySelfBack' }], text: raw }); if (def.triggers[def.triggers.length - 1]) def.triggers[def.triggers.length - 1].optional = true; continue; } // Vengevine
    if ((m = /^whenever ~ blocks or becomes blocked by a creature with power (\d+) or less, (destroy ~ at end of combat)\.?$/.exec(lower))) { def.triggers.push({ on: [{ event: 'blocks', self: true, foePow: +m[1] }, { event: 'blockedBy', self: true, foePow: +m[1] }], optional: false, oncePerTurn: false, effects: [{ type: 'ownEoc' }], unhandled: [], text: raw }); continue; } // Arrogant Bloodlord
    if (/^whenever a creature deals combat damage to you, if ~ entered this turn, exile that creature until ~ leaves the battlefield\.?(?: \(.*\))?$/.test(lower)) { def.triggers.push({ on: [{ event: 'playerDamaged', scope: 'you', srcCreature: true, combatOnly: true, freshSrc: true }], optional: false, oncePerTurn: false, effects: [{ type: 'jailSubject' }], unhandled: [], text: raw }); continue; } // Hixus
    if (/^start your engines!(?: \(.*\))?$/.test(lower)) { speedInfo.seen = true; kws.add('start your engines!'); continue; } // v1.175 (702.179)
    if (/^affinity for equipment(?: \(.*\))?\.?$/.test(lower)) { def.selfReduceSub = 'equipment'; continue; } // v1.170: Goldwardens' Gambit
    if (/^~ enters with a number of \+1\/\+1 counters on it equal to the amount of mana spent to cast it\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@manaSpent', counter: 'p1p1', text: raw }); continue; } // v1.170: Gyrus
    if (/^reveal the player you chose: choose new targets for target spell or ability if it's controlled by the chosen player and if it targets you or a permanent you control\. activate only once\.?$/.test(lower)) { def.activated.push({ cost: parseActivatedCost('{0}'), effects: [{ type: 'grudges' }], unhandled: [], oncePerGame: true, text: raw }); continue; } // v1.170: Emissary of Grudges
    if ((m = /^((?:\{[^}]+\})+): put a \+1\/\+1 counter on ~, then you may reselect which player ~ is attacking\. only the player ~ is attacking may activate this ability and only during the declare attackers step\.?$/.exec(lower.replace(/\s*\([^)]*\)\s*$/, '')))) { def.activated.push({ cost: parseActivatedCost(m[1].toUpperCase()), effects: [{ type: 'counters', n: 1, who: 'self', kind: "p1p1" }, { type: 'capriMove' }, { type: 'anyPlayerMay' }], unhandled: [], onlyAttacked: true, text: raw }); continue; } // v1.171: Capricopian
    if ((m = /^~ enters (?:the battlefield )?with (\w+) \+1\/\+1 counters on it if you didn't cast it from your hand\.?$/.exec(lower))) { def.statics.push({ kind: 'etbCounters', n: String(wordToNum(m[1], 1)), counter: 'p1p1', cond: { k: 'not', c: { k: 'castFromHand' } }, text: raw }); continue; } // v1.171: Epochrasite
    // v1.172 (fixer A): Soulbond (702.95) — two triggered abilities, alone or in a list ("Flying, soulbond").
    if ((m = /^((?:[a-z ]+, )*)soulbond((?:, [a-z ]+)*)(?: \(.*\))?\.?$/.exec(lower)) && (m[1] + m[2]).split(/,\s*/).filter(Boolean).every((k) => KEYWORDS.includes(k.trim()))) {
      for (const k of (m[1] + m[2]).split(/,\s*/).filter(Boolean)) kws.add(k.trim());
      kws.add('soulbond');
      def.triggers.push({ on: [{ event: 'etb', self: true, soulbond: true }], optional: false, oncePerTurn: false, effects: [{ type: 'soulbond' }], unhandled: [], text: 'Soulbond: when this enters, you may pair it with another unpaired creature you control.' });
      def.triggers.push({ on: [{ event: 'etb', scope: 'you', types: ['creature'], other: true, soulbond: true }], optional: false, oncePerTurn: false, effects: [{ type: 'soulbond', entering: true }], unhandled: [], text: 'Soulbond: when another creature you control enters, you may pair it with this creature.' });
      continue;
    }
    if (/^affinity for artifact creatures(?: \(.*\))?\.?$/.test(lower)) { def.selfReduceArtCre = true; continue; } // v1.171: Urza, Chief Artificer
    if (/^~ enters with twice x \+1\/\+1 counters on it\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@twiceX', counter: 'p1p1', text: raw }); continue; } // v1.173: Banquet Guests
    if (/^~ enters with x \+1\/\+1 counters on it, where x is the total mana value of all cards revealed this way\.?$/.test(lower)) { def.statics.push({ kind: 'etbCounters', n: '@revealed', counter: 'p1p1', text: raw }); continue; }
    if ((m = /^pay (\d+) life: add \{c\}\. spend this mana only to cast a spell from your graveyard\.?$/.exec(lower))) { def.mana.push({ cost: parseActivatedCost(`Pay ${m[1]} life`), produce: [['C']], restrict: 'fromGy', text: raw }); continue; } // v1.171: Lord of the Forsaken
    if (/^as an additional cost to cast (?:~|this spell), discard a land card\.?$/.test(lower)) { def.addCost = 'discard a land card'; continue; } // v1.171: Magmatic Insight
    if (/^(?:~|this spell) costs \{x\} less to cast, where x is the amount of life you gained this turn\.?$/.test(lower)) { def.selfReduceLife = true; continue; } // v1.171: Sproutback Trudge
    if (/^at the beginning of your end step, if you gained life this turn, you may cast ~ from your graveyard\.?$/.test(lower)) { def.triggers.push({ on: [{ event: 'endstep', scope: 'you', fromGy: true }], optional: false, oncePerTurn: false, effects: [{ type: 'trudge' }], unhandled: [], text: raw }); continue; } // v1.171: Sproutback Trudge
    if (/^artifact offering(?: \(.*\))?\.?$/.test(lower)) { def.kw.emerge = `from artifact ${def.sf?.mana_cost || def.manaCostStr || ''}`; def.flags.offering = true; continue; } // v1.171: Blast-Furnace Hellkite
    if (/^you may have ~ enter as a copy of any creature on the battlefield, except it's an artifact and it has "\{t\}: add \{u\}\.?"\.?(?: \(.*\))?\.?$/.test(lower)) { def.statics.push({ kind: 'cloneEnter', what: 'creature', effigy: true, text: raw }); continue; } // v1.171: Machine God's Effigy
    if (/^you may have ~ enter as a copy of any creature on the battlefield, except if ~ was embalmed, the token has no mana cost, it's white, and it's a zombie in addition to its other types\.?$/.test(lower)) { def.statics.push({ kind: 'cloneEnter', what: 'creature', vizier: true, addType: null, text: raw }); continue; } // v1.171: Vizier of Many Faces
    if ((m = /^at the beginning of your upkeep, if ~ is in the command zone, (.+)$/.exec(lower))) { const f = parseEffectText(m[1][0].toUpperCase() + m[1].slice(1)); if (f.effects.length && !f.unhandled.length) { def.triggers.push({ on: [{ event: 'upkeep', scope: 'you', eminence: true, onlyCmd: true }], optional: false, oncePerTurn: false, effects: f.effects, unhandled: [], text: raw }); continue; } } // v1.171: Oloro
    // v1.170: Tiller Engine — "Whenever a land you control enters tapped, choose one — • Untap that land. • Tap target nonland permanent an opponent controls."
    if (/^whenever a land you control enters tapped, choose one —/.test(lower) && /untap that land/.test(lower) && /tap target nonland permanent an opponent controls/.test(lower)) { def.triggers.push({ on: [{ event: 'etb', scope: 'you', types: ['land'], enteredTapped: true }], optional: false, oncePerTurn: false, effects: [{ type: 'tiller' }], unhandled: [], text: raw }); continue; }
    // v1.170: the Traps — a cheaper cost when the condition holds (Cobra Trap, Nemesis Trap).
    if ((m = /^if (.+?), you may pay ((?:\{[^}]+\})+) rather than pay ~'s mana cost\.?$/.exec(lower))) { const c = /^a noncreature permanent under your control was destroyed this turn by a spell or ability an opponent controlled$/.test(m[1]) ? { k: 'lostToOpp' } : (km = /^a (white|blue|black|red|green) creature is attacking$/.exec(m[1])) ? { k: 'colorAttacking', color: COLOR_WORDS[km[1]] } : ((km = parseCond(m[1])) && ['oppSearched', 'oppCrowd'].includes(km.k)) ? km : null; if (c) { def.trapCost = { cond: c, mana: m[2] }; continue; } }
    if (/^cast ~ only before attackers are declared\.?$/.test(lower)) { def.castBeforeAttack = true; continue; }
    // v1.170: Hostility — the damage is prevented (always-on) and the tokens are a trigger.
    if ((m = /^if a spell you control would deal damage to an opponent, prevent that damage\. (create an? .+? token(?: with [a-z, ]+)?) for each 1 damage prevented this way\.?$/.exec(lower))) { const f = [parseOne(m[1])].flat(); if (f.length === 1 && f[0]?.type === 'token') { def.statics.push({ kind: 'spellDmgPrevent', text: raw }); def.triggers.push({ on: [{ event: 'spellDmgPrevented', scope: 'you' }], optional: false, oncePerTurn: false, effects: [{ ...f[0], n: 'x', xCount: '@amount' }], unhandled: [], text: raw }); continue; } }
    // Triggers
    const trig = parseTrigger(stripReminder(para).replace(/^[A-Z][a-z'!]+(?: [a-zA-Z0-9'!]+)*(?: \([^)]*\))?\s+—\s+/, ''));
    if (trig) { def.triggers.push({ ...trig, text: raw }); continue; }
    // Static buffs
    const st = parseStatic(lower);
    if (st) { for (const one of [].concat(st)) { def.statics.push({ ...one, text: raw }); if (one.unhandled) def.unhandledStatic.push(raw); } continue; }
    // Activated abilities "Cost: Effect"
    if ((m = /^([^:"]+?):\s*(.+)$/.exec(stripReminder(para))) && /\{|sacrifice|pay|discard|remove|return a land you control|tap (?:an|one|two|three|four|\w+) untapped|exile |^put an? (?:-1\/-1|[a-z]+) counter on ~$/i.test(m[1]) && !/^(enchant|equip)/i.test(m[1])) {
      // Ability words in front of the cost ("Boast — {1}{B}", "Exhaust — {2}") aren't part of it.
      const cost = parseActivatedCost(m[1].replace(/^[A-Za-z' ]+?\s*[—–]\s*(?=\{|[A-Z]?[a-z]*\s*\{|sacrifice|pay|discard|remove|tap|exile)/i, ''));
      // v1.112: the whole "Activate only …" sentence, several restrictions joined by "and only" / ", " ("Activate only during
      // your turn, before attackers are declared", "… during your upkeep", "… as a sorcery and only once each turn", "… once").
      const rx = actRestrictions(m[2]);
      if (rx) m[2] = m[2].replace(rx.text, '');
      const onlyIf = rx ? null : /activate (?:only|this ability only) if ([^.]+)\.?/i.exec(m[2]);
      const abCond = rx ? rx.cond : onlyIf ? parseCond(onlyIf[1].toLowerCase()) : null;
      if (abCond && onlyIf) m[2] = m[2].replace(onlyIf[0], '');
      const restrictions = /activate (?:only|this ability only) (as a sorcery|once each turn|during your turn|any time you could cast a sorcery)/ig;
      let body = m[2].replace(restrictions, '').replace(/\s+\./g, '.').replace(/\.\s*\./g, '.').trim();
      if (cost.removeCounter?.all) body = body.replace(/, where x is the number of counters removed this way/i, '').replace(/\bdamage equal to the number of counters removed this way\b/i, 'X damage');
      const eff = parseEffectText(body || '.');
      // "Exile the top card of your library." with no play permission (Mystic Forge) only exiles it.
      if (!/\b(?:play|cast)\b/i.test(body)) for (const e of eff.effects || []) if (e.type === 'impulse') e.noPlay = true;
      def.activated.push({ kind: 'ability', cost, text: raw, effectText: body, ...eff, sorcery: rx?.sorcery || /activate (only|this ability only) (as a sorcery|any time you could cast a sorcery)/i.test(m[2]), oncePerTurn: rx?.oncePerTurn || (/once each turn/i.test(m[2]) && !/^boast\b/i.test(raw)), boast: /^boast\s*[—–-]/i.test(raw) || undefined, yourTurn: rx?.yourTurn || /during your turn/i.test(m[2]), cond: abCond || undefined, ...(rx?.phaseOnly ? { phaseOnly: rx.phaseOnly } : {}), ...(rx?.beforeAttackers ? { beforeAttackers: true } : {}), ...(rx?.oncePerGame ? { oncePerGame: true } : {}), ...(rx?.perTurnMax ? { perTurnMax: rx.perTurnMax } : {}) });
      continue;
    }
    if (/^enchant /.test(lower)) { def.enchant = lower.replace(/^enchant /, '').replace(/\.$/, ''); continue; }
    if (def.isPermanentCard) def.unhandledStatic.push(raw);
    else {
      // Instants / sorceries: the whole text is the spell effect.
      def.spellText = (def.spellText ? def.spellText + '\n' : '') + raw;
    }
  }
  if (!def.isPermanentCard) def.spell = parseEffectText(def.spellText || '');
  if (def.loseNextEnd && def.spell) def.spell.effects.unshift({ type: 'loseNextEnd' }); // before "End the turn" (which stops the rest)
  // Scryfall keyword list covers abilities we did not see in text (e.g. granted by type).
  for (const k of (def.scryKeywords || [])) if (KEYWORDS.includes(k)) kws.add(k);
  def.keywords = kws;
  if (def.kw.overload && def.spell) {
    const lines = selfRefText(stripReminder(def.oracle || ''), def.name).split('\n').filter((x) => !/^overload/i.test(x.trim()));
    def.overloadSpell = parseEffectText(lines.join('\n').replace(/\btargets?\b /gi, 'each ').replace(/\beach (\w+) you don't control\b/gi, 'each $1 you don\'t control'));
  }
  for (const a of def.activated) if ((a.effects || []).some((e) => e.type === 'returnSelfGy' || e.type === 'gySelfTop' || e.type === 'unearth')) a.fromGy = true;
  for (const a of def.activated) if (a.cost?.fromGraveyard) a.fromGy = true;
  for (const a of def.activated) if (a.cost?.more?.some((x) => x.pay === 'discardSelf' || x.pay === 'revealSelf')) a.fromHand = true; // v1.170: Channel, Bloodrush, Forecast
  // v1.170: "Whenever …, you may discard your hand. If you do, …": the step itself asks, and stops the rest when the answer is no.
  for (const t of def.triggers) if (t.optional && t.effects[0]?.type === 'sacOwn' && t.effects[0].may) { // v1.173: "sacrifice which one, or none?" is the only question
    if (t.effects.slice(1).every((e) => ['didIt', 'notDid'].includes(e.cond?.k) || e.type === 'noop')) t.optional = false; else delete t.effects[0].may; }
  for (const t of def.triggers) if (t.optional && t.effects[0]?.type === 'mayMillPick') t.optional = false; // it asks by itself
  for (const t of def.triggers) if (t.optional && t.effects[0]?.type === 'untapNoCast') t.optional = false; // v1.173: the effect itself asks
  for (const t of def.triggers) if (t.optional && t.effects[0]?.type === 'payEnergy') t.optional = false; // v1.172 (fixer A): "how much energy?" is the only question
  for (const t of def.triggers) if (t.optional && t.effects[0]?.type === 'discardHandOpt') { t.optional = false; t.effects[0] = { type: 'discardHandOpt', asked: true }; }
  for (const t of def.triggers) for (const o of t.on || []) if (/^(?:desert|gate|cave|locus|lair|sphere|plains|island|swamp|mountain|forest)$/.test(o.subtype || '') && o.types?.length === 1 && o.types[0] === 'creature') o.types = ['land']; // v1.171: Hazezon — a Desert is a land
  if (def.triggers.some((t) => t.effects.some((e) => e.entersRevealed))) def.statics.push({ kind: 'etbCounters', n: '@revealed', counter: 'p1p1', text: 'Enters with X +1/+1 counters.' }); // v1.171: Naya Soulbeast
  if (def.statics.some((st) => st.kind === 'theater')) for (const t of def.triggers) for (const e of t.effects) if (e.type === 'impulse') e.noPlay = true; // v1.171: the static says when
  for (const a of def.activated) if ((a.effects || []).some((e) => e.type === 'cmdToBf')) a.fromCmd = true; // v1.170: Derevi
  // v1.156: a face-down card (Morph): a 2/2 with no text; its owner may turn it face up for the morph cost.
  if (def.sf?.morphCost && !def.activated.some((x) => x.effects?.[0]?.type === 'unmorph')) def.activated.push({ kind: 'ability', cost: parseActivatedCost(def.sf.morphCost), effects: [{ type: 'unmorph' }], unhandled: [], text: 'Turn face up' });
  // v1.114: die table rows that stay a Manual step are shown as printed ("1—9 | …"), not as the inline markers.
  const dec = (u) => (typeof u === 'string' && u.includes('⟦') ? u.replace(/\s*⟦(\d+)(?:-(\d+)|(\+))?⟧\s*/g, (z, a, b, pl) => `\n${a}${pl ? '+' : b ? '—' + b : ''} | `) : u);
  const fix = (o) => { if (o?.unhandled?.length) o.unhandled = o.unhandled.map(dec); };
  // v1.160: "permanents named ~" in an ability this card gives to others means this card's name, not theirs (Food Fight).
  for (const st of def.statics) if (st.kind === 'groupGrant' && !st.selfOnly && / named ~/.test(JSON.stringify(st.grant))) st.grant = JSON.parse(JSON.stringify(st.grant).split(' named ~').join(` named ${JSON.stringify(def.name.toLowerCase()).slice(1, -1)}`));
  def.unhandledStatic = def.unhandledStatic.map(dec); [...def.triggers, ...def.activated, ...def.loyaltyAbilities, def.spell].forEach(fix);
  // v1.172: Grist — a creature card everywhere except on the battlefield. The card's usual definition is the creature; the engine
  // (put) swaps it for bfDef, the plain planeswalker, on the battlefield and back again when it leaves.
  if (def.offBf) {
    const o = def.offBf; const bf = { ...def }; const [l2, r2 = ''] = String(def.typeLine || sf.type_line || '').split(' — ');
    Object.assign(def, { types: [...def.types, 'creature'], subtypes: [...def.subtypes, o.sub], isCreature: true, power: o.p, toughness: o.t, typeLine: `${l2} Creature — ${[r2, o.sub[0].toUpperCase() + o.sub.slice(1)].filter(Boolean).join(' ')}` });
    Object.defineProperty(def, 'bfDef', { value: bf }); Object.defineProperty(bf, 'awayDef', { value: def });
  }
  return def;
}

const SELF = '(?:~|this creature)';
const TYPE_WORDS = ['creature', 'land', 'artifact', 'enchantment', 'planeswalker', 'permanent', 'token', 'nonland permanent'];

// "a creature you control", "another nontoken creature you control", "a dragon you control with power 4 or greater",
// "a creature an opponent controls", "~ or another creature you control", "one or more other creatures"
export function parseSubject(phrase) {
  let p = phrase.trim();
  const f = { scope: 'any', types: [] };
  if (/^~ or another /.test(p)) { f.includeSelf = true; f.other = true; p = p.replace(/^~ or another /, 'a '); }
  let m;
  if ((m = / with power (\d+) or greater$/.exec(p))) { f.minPower = +m[1]; p = p.slice(0, m.index); }
  if ((m = / with power (\d+) or less$/.exec(p))) { f.maxPower = +m[1]; p = p.slice(0, m.index); }
  if ((m = / you control with (flying|haste|trample|deathtouch|lifelink|vigilance|reach|menace)$/.exec(p))) { f.withKw = m[1]; p = p.slice(0, m.index) + ' you control'; }
  if ((m = / you control with a counter on it$/.exec(p))) { f.withCounter = true; p = p.slice(0, m.index) + ' you control'; }
  if ((m = / you control with (?:a|one or more) \+1\/\+1 counters? on (?:it|them)$/.exec(p))) { f.withP1P1 = true; p = p.slice(0, m.index) + ' you control'; }
  if (/ you control$| under your control$/.test(p)) { f.scope = 'you'; p = p.replace(/ (you control|under your control)$/, ''); }
  else if (/ an opponent controls$| your opponents control$| you don't control$/.test(p)) { f.scope = 'opponent'; p = p.replace(/ (an opponent controls|your opponents control|you don't control)$/, ''); }
  p = p.replace(/^(one or more|a|an)\s+/, '');
  if (/^another /.test(p) || /^other /.test(p)) { f.other = true; p = p.replace(/^(another|other) /, ''); }
  // v1.158: describing words, one after the other ("another nontoken legendary permanent", "non-Human creature", "artifact creature",
  // "equipped creature"). They used to be read as a creature type nothing has, so those triggers never happened.
  { const st = { enchanted: 'enchanted', equipped: 'equipped', attacking: 'attacking', blocking: 'blocking', goaded: 'goaded', renowned: 'renowned', 'face-down': 'faceDown', tapped: 'tapped' }; let w;
    while ((w = /^(nontoken|legendary|nonlegendary|multicolored|nonbasic|nonland|nonartifact|noncreature|non(?:white|blue|black|red|green)|non-[a-z]+|enchanted|equipped|attacking|blocking|goaded|renowned|face-down|tapped|\d+\/\d+|(?:artifact|enchantment|land)(?= creature)) (?=[a-z])/.exec(p))) {
      const k = w[1]; const pt = /^(\d+)\/(\d+)$/.exec(k);
      if (k === 'nontoken') f.nontoken = true; else if (k === 'legendary') f.legendary = true; else if (st[k]) (f.isAll ||= []).push(st[k]);
      else if (pt) f.pt = [+pt[1], +pt[2]]; else if (/^(?:artifact|enchantment|land)$/.test(k)) (f.alsoType ||= []).push(k);
      else if (/^non(?:white|blue|black|red|green)$/.test(k)) f.notColor = COLOR_WORDS[k.slice(3)]; else if (/^non-/.test(k)) { if (!TARGET_SUBS.has(k.slice(4))) return null; f.notSubtype = k.slice(4); } else (f.traits ||= []).push(k);
      p = p.slice(w[0].length);
    }
    if (/^outlaws?$/.test(p)) { f.types = ['creature']; f.subtype = 'assassin|mercenary|pirate|rogue|warlock'; return f; }
    if (/^commanders?$/.test(p)) { f.types = ['permanent']; f.anyCommander = true; return f; }
    const two = /^([a-z]+) or ([a-z]+) creatures?$/.exec(p); if (two && TARGET_SUBS.has(two[1]) && TARGET_SUBS.has(two[2])) { f.types = ['creature']; f.subtype = `${two[1]}|${two[2]}`; return f; } }
  if (/^another /.test(p) || /^other /.test(p)) { f.other = true; p = p.replace(/^(another|other) /, ''); }
  if (/^legendary /.test(p)) { f.legendary = true; p = p.replace(/^legendary /, ''); } // v1.154: "another legendary Elf" (Thranduil)
  if (/^nontoken /.test(p)) { f.nontoken = true; p = p.replace(/^nontoken /, ''); }
  if (/^modified /.test(p)) { f.modified = true; p = p.replace(/^modified /, ''); }
  { const cm = /^(white|blue|black|red|green|colorless) (?=creature|permanent|artifact|enchantment|land|[a-z]+$|[a-z]+ creature)/.exec(p); if (cm) { if (cm[1] === 'colorless') f.colorless = true; else f.color = COLOR_WORDS[cm[1]]; p = p.slice(cm[0].length); } } // v1.158: a colour used to be read as a creature type
  if (/ creature tokens?$|^creature tokens?$/.test(p)) { f.token = true; p = p.replace(/ tokens?$/, ''); }
  if (/^token /.test(p)) { f.token = true; p = p.replace(/^token /, ''); }
  // A list of card types: "a creature or planeswalker you control".
  { const ws = p.replace(/s$/, '').split(/,? or |,? and\/or |, /).map((w) => w.trim().replace(/s$/, '')); if (ws.length > 1 && ws.every((w) => TYPE_WORDS.includes(w) && w !== 'permanent')) { f.types = ws; return f; } }
  // A list of creature types: "a Mutant, Ninja, or Turtle you control" (matches any of them).
  { const lm = /^([a-z'-]+(?:, [a-z'-]+)*),? (?:or|and\/or) ([a-z'-]+)$/.exec(p);
    if (lm) { const ws = [...lm[1].split(', '), lm[2]]; if (!ws.some((w) => TYPE_WORDS.includes(w.replace(/s$/, '')))) { f.types = ['creature']; f.subtype = ws.map((w) => PLURALS[w] || w.replace(/s$/, '')).join('|'); return f; } } }
  p = (PLURALS[p] || p.replace(/s$/, '')).trim();
  if (!p) return null;
  if (TYPE_WORDS.includes(p)) { if (p !== 'permanent' && p !== 'token') f.types = [p === 'nonland permanent' ? 'nonland' : p]; if (p === 'token') f.token = true; return f; }
  const words = p.split(' ');
  const t = words.pop();
  const known = (w) => TARGET_SUBS.has(w) || TARGET_SUBS.has(singular(w));
  if (TYPE_WORDS.includes(t)) { f.types = [t]; if (words.length) { if (words[0] === 'historic' || words[0] === 'snow') { f[words.shift()] = true; if (!words.length) return f; } if (globalThis.SW && !words.every(known)) globalThis.SW[phrase] = 1; if (!words.every(known)) return null; f.subtype = words.join(' '); } return f; }
  // A creature type on its own ("a Dragon you control")
  if (/^[a-z'-]+$/.test(p)) { if (globalThis.SW && !known(p)) globalThis.SW[phrase] = 1; if (!known(p)) return null; f.types = ['creature']; f.subtype = p; return f; }
  return null;
}

function trig(on, body, extra = {}) {
  const eff = parseEffectText(body.charAt(0).toUpperCase() + body.slice(1) + '.');
  // v1.114: "At the beginning of your upkeep, if ~ is in your graveyard, …" (Genesis, Arden Angel) triggers from the graveyard.
  if (/^if ~ is in your graveyard, /.test(body)) on = (Array.isArray(on) ? on : [on]).map((o) => ({ ...o, fromGy: true }));
  // v1.115: a phase trigger whose effect returns this card "from your graveyard" works from the graveyard (Lightning Phoenix).
  if (/\breturn ~ from your graveyard\b/.test(body)) on = (Array.isArray(on) ? on : [on]).map((o) => (['upkeep', 'endstep', 'drawstep', 'combat', 'main1', 'main2'].includes(o.event) ? { ...o, fromGy: true } : o));
  // v1.115: an intervening "if" (603.4) covers the whole ability, not just its first sentence ("if an opponent was dealt 3 or more damage
  // this turn, you may pay {R}. If you do, return ~ …"). Effects with their own condition keep it ("Otherwise, …" stays as written).
  { const im = /^if ([^,]+), /.exec(body); const ic = im && parseCond(im[1]);
    if (ic && eff.effects.length > 1 && !JSON.stringify(eff.effects).includes('"k":"not","c":' + JSON.stringify(ic))) for (const e of eff.effects) if (!e.cond) e.cond = ic;
    if (ic?.k === 'hand' && !/\botherwise\b/.test(body)) on = (Array.isArray(on) ? on : [on]).map((o) => (o.while ? o : { ...o, while: ic })); } // v1.173: true as it triggers too (Triskaidekaphile)
  if (/^(?:you may )?draw cards equal to its power\b/.test(body)) for (const e of eff.effects) if (e.type === 'draw' && e.xCount === '@sacPower') { e.xCount = '@selfPower'; delete e.cond; } // v1.155: Champion of Wits
  if (!/\b(?:play|cast)\b/i.test(body)) for (const e of eff.effects) if (e.type === 'impulse') e.noPlay = true; // v1.167: just "exile the top card of your library" (Evendo Brushrazer) doesn't let you play it
  return { on: Array.isArray(on) ? on : [on], optional: /^you may /.test(body) && !/^you may pay \{/.test(body), oncePerTurn: /triggers only once each turn/.test(body), ...(/\bdo this only once each turn\b/.test(body) ? { doOnce: true } : {}), ...extra, ...eff, ...(extra.effects0 ? { effects0: undefined, effects: [{ type: 'exileVictim' }], unhandled: [] } : {}) };
}

// v1.158: first the whole-sentence rules; if none fits, the "when" part is read on its own (js/parts.js) and the rest is an
// ordinary effect. `strict` = only the whole-sentence rules (parts.js uses it to ask what they know).
export function parseTrigger(p, strict = false) {
  // v1.164: "combat damage to a player or planeswalker" — the player version, which also listens to planeswalkers being hit.
  if (/^(?:[^,]+ — )?whenever [^,]*combat damage to (?:a player|an opponent) or planeswalker,/i.test(p)) {
    const t = parseTrigger(p.replace(/(combat damage to (?:a player|an opponent)) or planeswalker,/i, '$1,').replace(/that player or that planeswalker's controller/gi, 'that player').replace(/that player or planeswalker's controller/gi, 'that player'), strict);
    if (!t || !t.on.some((o) => o.event === 'combatDamage')) return null;
    return { ...t, on: t.on.map((o) => (o.event === 'combatDamage' ? { ...o, orPw: true } : o)) };
  }
  { const bm = /^((?:[^,]+ — )?)whenever ~ and at least (one|two|three|four|five) other creatures? attack, (.+)$/i.exec(p.replace(/\.$/, '')); // Battalion: never triggered before
    if (bm) return trig({ event: 'attacks', self: true, minAttackers: wordToNum(bm[2].toLowerCase(), 2) + 1 }, bm[3].toLowerCase());
    const em = /^whenever (equipped|enchanted) creature and at least (one|two|three|four|five) other creatures? attack, (.+)$/i.exec(p.replace(/\.$/, '')); // v1.159: Glimmer Lens
    if (em) return trig({ event: 'attacks', attached: true, minAttackers: wordToNum(em[2].toLowerCase(), 1) + 1 }, em[3].toLowerCase());
    const eq = /^whenever ~ or (equipped|enchanted) creature (attacks|deals combat damage to a player), (.+)$/i.exec(p.replace(/\.$/, ''));
    if (eq && !/^(?:it|you may sacrifice it)\b/i.test(eq[3])) { const ev = /attacks/i.test(eq[2]) ? 'attacks' : 'combatDamage'; return trig([{ event: ev, self: true }, { event: ev, attached: true }], eq[3].toLowerCase()); } }
  const whole = parseTriggerWhole(p); if (whole || strict) return strict ? whole : fixIt(whole, p);
  const l = p.toLowerCase().replace(/\.$/, '').replace(/ — /g, ' — ');
  if (!/^when(?:ever)? /.test(l)) return null;
  for (let i = l.indexOf(', '); i > 0; i = l.indexOf(', ', i + 2)) {
    let clause = l.slice(0, i); const body = l.slice(i + 2);
    const once = / for the first time each turn$/.test(clause); if (once) clause = clause.replace(/ for the first time each turn$/, '');
    const on = whenPart(clause); if (!on) continue;
    if (!whenFits(on, body)) return null;
    // "is turned face up, if it's a creature, …": only creatures
    const cr = on.every((o) => o.event === 'turnedFaceUp') && /^if it's a creature, /.test(body);
    const t = trig(cr ? on.map((o) => ({ ...o, types: ['creature'] })) : on, cr ? body.replace(/^if it's a creature, /, '') : body); if (once) t.oncePerTurn = true;
    for (const e of t.effects) {
      if (e.xCount === '@attackingSubtype') e.xCount = '@amount'; // "that many" = this trigger's amount
      if (e.fromSubject && !on.every((o) => o.self)) delete e.fromSubject;
    }
    if (t.effects[0]?.cond?.k === 'lastExiledType') t.effects[0].cond = { k: 'subjectType', what: t.effects[0].cond.what }; // "if it was historic": the card the trigger is about
    return fixIt(t, p);
  }
  return null;
}
// v1.158: who "that creature" / "it" is when the event has two creatures in it, and where a card that returns itself works from.
function fixIt(t, p) {
  if (!t?.on?.length || !t.effects) return t;
  const l = p.toLowerCase();
  // "Whenever one or more artifact creatures you control attack": at least one attacker has to fit (it used to be any attack).
  t.on = t.on.map((o) => { const { event, scope, types, countSubtype, minAttackers, oncePerTurn, ...z } = o; const keys = ['alsoType', 'notSubtype', 'color', 'colorless', 'notColor', 'isAll', 'traits', 'legendary', 'nontoken', 'token', 'subtype', 'minPower', 'withKw']; return event === 'youAttack' && !o.atkWith && !o.self && keys.some((k) => o[k] != null) ? { event, scope: 'you', atkWith: { ...z, types: types?.length ? types : ['creature'], scope: 'you' }, atkMin: 1, ...(minAttackers ? { minAttackers } : {}) } : o; });
  // "Whenever ~ blocks or becomes blocked by a creature, … that creature …": the other creature in the fight (it used to be this card).
  if (t.on.every((o) => o.self && ['blocks', 'blockedBy'].includes(o.event)) && /, .*\bthat creature\b/.test(l) && !/, .*\btarget\b/.test(l)) {
    let hit = false;
    t.effects = t.effects.map((e) => { if (e.who === 'subject' && ['counters', 'pump', 'destroy', 'tap', 'bounce', 'exile', 'addCounter'].includes(e.type)) { hit = true; const { who, ...z } = e; return { ...z, onPrev: true }; } if (/^@subject(Toughness|Power)$/.test(String(e.n))) { hit = true; return { ...e, n: 'x', xCount: e.n.replace('@subject', '@its') }; } if (e.onPrev) hit = true; return e; });
    if (hit) t.useThat = true;
  }
  // "Whenever you gain life, you may pay {R}. If you do, return ~ from your graveyard to your hand": it triggers from the graveyard (113.6k).
  if (/\breturn (?:~|this card) from your graveyard\b/.test(l) && !/^when(?:ever)? ~|\bor ~|\bit dies\b/.test(l) && !t.on.some((o) => o.self || o.fromGy)) t.on = t.on.map((o) => ({ ...o, fromGy: true }));
  if (t.on.every((o) => o.event === 'dieRolled')) for (const e of t.effects) if (e.onPrev && !e.target) { delete e.onPrev; e.who = 'self'; }
  return t;
}
function parseTriggerWhole(p) {
  let l = p.toLowerCase().replace(/\.$/, '');
  let m;
  if (/^whenever ~ attacks, you may transform it$/.test(l)) return { ...trig({ event: 'attacks', self: true }, 'draw a card'), optional: true, effects: [{ type: 'transformSelf' }] }; // Vincent Valentine
  // v1.126: Daxos, Blessed by the Sun — "Whenever another creature you control enters or dies, …": the enters and the dies trigger together.
  if ((m = /^whenever (.+?) enters or dies, (.+)$/.exec(l))) { const a = parseTrigger(`whenever ${m[1]} enters, ${m[2]}`); const b = a && parseTrigger(`whenever ${m[1]} dies, ${m[2]}`);
    if (a && b && a.on?.length && b.on?.length) return { ...a, on: [...a.on, ...b.on] }; }
  // v1.115: Wave of Rats — "When ~ dies, if it dealt combat damage to a player this turn, return it to the battlefield under its owner's control."
  if ((m = /^when ~ dies, if it dealt combat damage to a player this turn, return it to the battlefield under its owner's control$/.exec(l))) return { ...trig({ event: 'dies', self: true }, 'draw a card'), effects: [{ type: 'returnDiedToBf', cond: { k: 'selfCombatDmgPlayer' } }] };
  // "When a Dragon you control enters, …" (the Dragonstorms): "when" and "whenever" trigger the same way (rule 603.1).
  // "Whenever you cast an Adventure spell or Dragon spell" = "an Adventure or Dragon spell" (Lozhan).
  l = l.replace(/^(whenever (?:you|a player|an opponent) casts? (?:an?|your first) )([a-z]+) spell or (?:an? )?([a-z]+) spell, /, '$1$2 or $3 spell, ');
  // Cloudstone Curio: "Whenever a nonartifact permanent you control enters, …" (the "may" is chosen as it resolves)
  if ((m = /^whenever a nonartifact permanent you control enters, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['permanent'], nonartifact: true }, m[1], { optional: false });
  // Hofri Ghostforge: exile the creature card, then the Spirit token copy (one effect does both).
  if ((m = /^whenever another nontoken creature you control dies, exile it\. if you do, (create a token that's a copy of that creature, except it's a [a-z]+ in addition to its other types and it has ".+")$/.exec(l))) return trig({ event: 'dies', scope: 'you', types: ['creature'], other: true, nontoken: true }, m[1]);
  // "Whenever a nontoken creature you control of the chosen type enters" (Molten Echoes).
  if ((m = /^whenever a nontoken creature you control of the chosen type enters, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['creature'], chosenOf: true, nontoken: true }, m[1]);
  if (/^when (?:a|an|another|one or more) /.test(l) && !/^when (?:a|an|another|one or more) [^,]*\b(?:~|this (?:creature|permanent|enchantment|artifact|spell))\b/.test(l)) l = l.replace(/^when /, 'whenever ');
  // ---- v1.114: coin flips and dice ----
  if ((m = /^whenever you (win|lose) a coin flip, (.+)$/.exec(l))) return trig({ event: m[1] === 'win' ? 'coinWon' : 'coinLost', scope: 'you' }, m[2]);
  if ((m = /^whenever you roll (?:a die|one or more dice), (.+)$/.exec(l))) return trig({ event: 'dieRolled', scope: 'you', ...(/one or more/.test(l) ? { perInstruction: true } : {}) }, m[1]);
  if ((m = /^whenever you roll (?:a|an) (\d+) or higher, (.+)$/.exec(l))) return trig({ event: 'dieRolled', scope: 'you', minRoll: +m[1] }, m[2]);
  if ((m = /^whenever you roll (?:a|an) (\d+), (.+)$/.exec(l))) return trig({ event: 'dieRolled', scope: 'you', minRoll: +m[1], maxRoll: +m[1] }, m[2]);
  // ---- this permanent ----
  if ((m = new RegExp(`^when ${SELF} is put into a graveyard from anywhere, (.+)$`).exec(l))) return trig({ event: 'cardToGy', self: true, fromGy: true }, m[1]); // v1.174: from anywhere, not only the battlefield
  // Misleading Signpost (v1.87): "When ~ enters during the declare attackers step, …" — the game gives a short window after
  // attackers are declared to cast a card with this trigger (Game.attackersWindow); the condition is checked as it resolves.
  if ((m = /^when ~ enters during the declare attackers step, (.+)$/.exec(l))) { const t = trig({ event: 'etb', self: true }, m[1]); t.duringAttackers = true; t.effects.forEach((e) => { e.cond = { k: 'declareAttackersStep' }; }); return t; }
  if ((m = new RegExp(`^when(?:ever)? ${SELF} enters(?: the battlefield)?(?: under your control)?(?: or (attacks|dies|is put into a graveyard from the battlefield))?, (.+)$`).exec(l))) {
    const on = [{ event: 'etb', self: true }];
    if (m[1] === 'attacks') on.push({ event: 'attacks', self: true });
    if (m[1] === 'dies') on.push({ event: 'dies', self: true });
    // Ichor Wellspring: "enters or is put into a graveyard from the battlefield" (also for noncreature permanents).
    if (m[1]?.startsWith('is put')) on.push({ event: 'toGy', self: true });
    return trig(on, m[2]);
  }
  if ((m = new RegExp(`^when(?:ever)? ${SELF} (dies|leaves the battlefield|is put into a graveyard from the battlefield), (.+)$`).exec(l))) return trig({ event: m[1] === 'dies' ? 'dies' : m[1].startsWith('leaves') ? 'leaves' : 'toGy', self: true }, m[2]);
  if ((m = new RegExp(`^whenever ${SELF} attacks or blocks, (.+)$`).exec(l))) return trig([{ event: 'attacks', self: true }, { event: 'blocks', self: true }], m[1]);
  if ((m = /^whenever one or more creatures an opponent controls attack you and aren't blocked, (.+)$/.exec(l))) return trig({ event: 'unblockedGroup', scope: 'opponent', attacksYou: true }, m[1]); // v1.163: Coveted Jewel
  if ((m = /^whenever a creature an opponent controls attacks, if you're the defending player, (.+)$/.exec(l))) return trig({ event: 'attacks', scope: 'opponent', types: ['creature'], attacksYou: true }, m[1]); // v1.163: Kazuul
  if ((m = new RegExp(`^whenever ${SELF} attacks and isn't blocked, (.+)$`).exec(l))) return trig({ event: 'unblocked', self: true }, m[1]); // v1.113 (Guiltfeeder)
  // v1.129: "blocks a creature with flying" (Ezuri's Archers); "becomes blocked by a creature" triggers once per blocker, with
  // that blocker as "that creature" (Ashmouth Hound: "Whenever ~ blocks or becomes blocked by a creature, ~ deals 1 damage to that creature").
  if ((m = new RegExp(`^whenever ${SELF} blocks a creature with (flying|first strike|trample|deathtouch|menace|horsemanship|shadow), (.+)$`).exec(l))) return trig({ event: 'blocks', self: true, thatKw: m[1] }, m[2]);
  if ((m = new RegExp(`^whenever ${SELF} (blocks or becomes blocked by a creature|becomes blocked by a creature), (.+)$`).exec(l))) { const tr = trig(m[1].startsWith('blocks or') ? [{ event: 'blocks', self: true }, { event: 'blockedBy', self: true }] : { event: 'blockedBy', self: true }, m[2]); for (const e of tr.effects || []) { if (e.type === 'damage' && e.who === 'subject') e.who = 'thatPerm'; if (e.who === 'prevController') e.who = 'thatPermCtl'; } if (!(tr.effects || []).some((e) => e.who === 'subject' || e.onPrev)) return tr; }
  if ((m = new RegExp(`^whenever ${SELF} (blocks or becomes blocked|blocks(?: a creature)?|becomes blocked(?: by a creature)?), (.+)$`).exec(l))) return trig(m[1].startsWith('blocks or') ? [{ event: 'blocks', self: true }, { event: 'blocked', self: true }] : m[1].startsWith('blocks') ? { event: 'blocks', self: true } : { event: 'blocked', self: true }, m[2]);
  if ((m = new RegExp(`^whenever ${SELF} attacks(?: or blocks)?, (.+)$`).exec(l))) return trig({ event: 'attacks', self: true }, m[1]);
  if ((m = new RegExp(`^whenever ${SELF} deals? combat damage to a player(?: or battle)?, (.+)$`).exec(l))) return trig({ event: 'combatDamage', self: true }, m[1]);
  // ---- Captain America, Team Leader deck (v1.110) ----
  if ((m = new RegExp(`^whenever ${SELF} is dealt damage for the first time each turn, (.+)$`).exec(l))) return trig({ event: 'dealtDamage', self: true, firstTime: true }, m[1]);
  if ((m = /^whenever your commander deals combat damage to a player, (.+)$/.exec(l))) return trig({ event: 'combatDamage', scope: 'you', commander: true }, m[1]);
  // Jocasta: returns from the graveyard tapped and attacking when your commander attacks.
  if ((m = /^whenever you attack with your commander, if ~ is in your graveyard, (?:you may )?return (?:it|~) to the battlefield tapped and attacking$/.exec(l))) return { on: [{ event: 'attacks', scope: 'you', commander: true, fromGy: true }], optional: true, oncePerTurn: false, effects: [{ type: 'returnSelfAttacking' }], unhandled: [] };
  if ((m = /^whenever an opponent draws their second card each turn, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'opponent', nth: 2 }, m[1]);
  if ((m = /^whenever (a [^,]+?) becomes blocked, (.+)$/.exec(l)) && !/\b~\b/.test(m[1])) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'blocked', ...subj, types: subj.types.length ? subj.types : ['creature'] }, m[2]); }
  if ((m = /^whenever (a [^,]+?) becomes tapped during your turn, if it's the first time that creature has become tapped this turn, (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'tapped', ...subj, types: subj.types.length ? subj.types : ['creature'], yourTurn: true, firstTap: true }, m[2]); }
  if ((m = /^when the (tenth|fifth|third|second|\w+th) \+1\/\+1 counter is put on ~, (.+)$/.exec(l))) return trig({ event: 'nthCounter', self: true, n: wordToNum({ tenth: 'ten', fifth: 'five', third: 'three', second: 'two' }[m[1]] || m[1].replace(/th$/, ''), 10) }, m[2]);
  if ((m = /^whenever you put one or more counters on another creature, if it's not an? ([a-z]+), (?:you may )?put the same number and kind of counters on ~$/.exec(l))) return { on: [{ event: 'counterAny', scope: 'you', types: ['creature'], other: true, notSubtype: m[1] }], optional: true, oncePerTurn: false, effects: [{ type: 'copyCountersToSelf' }], unhandled: [] };
  // v1.162: Firemane Commando; "one or more Dragons you control deal combat damage to an opponent" with "that opponent" in it (Parapet Thrasher).
  if ((m = /^whenever another player attacks with (\w+) or more creatures, they draw a card if none of those creatures attacked you$/.exec(l))) return { on: [{ event: 'youAttack', scope: 'opponent', minAttackers: wordToNum(m[1], 1) }], optional: false, oncePerTurn: false, effects: [{ type: 'draw', n: 1, who: 'that', cond: { k: 'noneAttackedYou' } }], unhandled: [], text: l };
  if ((m = /^whenever one or more ([a-z]+?)s you control deal combat damage to an opponent, (choose one\b.*)$/s.exec(l)) && isSubtype(m[1])) return trig({ event: 'combatDamage', scope: 'you', types: ['creature'], subtype: m[1], batch: true }, m[2].replace(/\bthat opponent\b/g, 'that player'));
  if ((m = /^whenever you attack with (\w+) or more creatures, (.+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'you', minAttackers: wordToNum(m[1], 1) }, m[2].replace(/^those creatures get /, 'attacking creatures you control get '));
  if ((m = /^when you cast ~, (.+)$/.exec(l))) return trig({ event: 'cast', self: true }, m[1]);
  if ((m = /^when you cast an? (creature|artifact|enchantment|instant|sorcery|noncreature|instant or sorcery|multicolored|blue|black|red|green|white) spell, (sacrifice ~)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castFilter: m[1] }, m[2]); // v1.135: Skittering Horror
  if ((m = new RegExp(`^whenever ${SELF} is dealt damage, (.+)$`).exec(l))) return trig({ event: 'dealtDamage', self: true }, m[1]);
  if ((m = new RegExp(`^whenever ${SELF} becomes crewed, (.+)$`).exec(l))) return trig({ event: 'crewed', self: true }, m[1]); // v1.148: Zords
  if ((m = new RegExp(`^whenever ${SELF} becomes tapped, (.+)$`).exec(l))) return trig({ event: 'tapped', self: true }, m[1]);
  if ((m = new RegExp(`^whenever ${SELF} becomes tapped during your turn, (.+)$`).exec(l))) return trig({ event: 'tapped', self: true, yourTurn: true }, m[1]); // v1.115: Dionus's granted ability
  if ((m = new RegExp(`^whenever ${SELF} attacks a player, (.+)$`).exec(l))) return trig({ event: 'attacks', self: true, atPlayer: true }, m[1]);
  if ((m = /^whenever you put one or more \+1\/\+1 counters on a creature you control, (.+)$/.exec(l))) return trig({ event: 'countersPut', scope: 'you', types: ['creature'] }, m[1]);
  if ((m = /^whenever a player draws their second card each turn, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'any', nth: 2 }, m[1]);
  if ((m = /^whenever you draw your second card each turn, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'you', nth: 2 }, m[1]);
  if ((m = /^whenever (~ or another .+?|another .+?) leaves the battlefield, (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) { const on = [{ event: 'leaves', ...subj, types: subj.types.length ? subj.types : /\bpermanents?\b/.test(m[1]) ? [] : ['creature'], includeSelf: false }]; if (subj.includeSelf) on.push({ event: 'leaves', self: true }); return trig(on, m[2]); } }
  if ((m = /^when you cycle ~, (.+)$/.exec(l))) return trig({ event: 'cycled', self: true }, m[1]);
  // ---- v1.78 (Turtle Power! deck) ----
  // The Red Terror: "Whenever a red source you control deals damage to one or more permanents and/or players, …" (once per source per batch of damage).
  if ((m = /^whenever a (white|blue|black|red|green) source you control deals damage(?: to one or more permanents and\/or players)?, (.+)$/.exec(l))) return trig({ event: 'sourceDamageOnce', scope: 'you', color: COLOR_WORDS[m[1]] }, m[2]);
  // ---- v1.73 (Mutagen Man deck) ----
  if ((m = new RegExp(`^whenever one or more \\+1/\\+1 counters are put on ${SELF}, (.+)$`).exec(l))) return trig({ event: 'countersPut', self: true }, m[1]);
  if ((m = /^whenever one or more nontoken creatures attack, (create that many .+)$/.exec(l))) { const t = trig({ event: 'youAttack', scope: 'any' }, m[1]); for (const e of t.effects) if (e.xCount === '@amount') e.countAtk = true; return t; } // v1.174: Basri Ket
  if ((m = /^whenever you attack a player, (.+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'you' }, m[1]);
  if ((m = /^whenever (a [^,]+?|one or more [^,]+?) leaves the battlefield, (.+)$/.exec(l)) && !/\b~\b/.test(m[1])) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'leaves', ...subj, types: subj.types.length ? subj.types : /\bpermanents?\b/.test(m[1]) ? [] : ['creature'] }, m[2]); }
  if ((m = /^whenever (a [^,]+?) deals combat damage to (?:an opponent|one of your opponents), (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'combatDamage', ...subj, types: subj.types.length ? subj.types : ['creature'], toOpponent: true }, m[2]); }
  if ((m = /^whenever one or more creatures you control become the target of an activated ability, (.+)$/.exec(l))) return trig({ event: 'targetedByAbility', scope: 'you', types: ['creature'] }, m[1]);
  // ---- v36 (The Ur-Dragon) ----
  if ((m = /^whenever one or more ([a-z]+?)s? you control attack, (.+)$/.exec(l)) && !TYPE_WORDS.includes(m[1])) { const t = trig({ event: 'youAttack', scope: 'you', countSubtype: m[1] }, m[2]); for (const e of t.effects) if (e.maxCmc === '@theirPower') e.powSub = m[1]; return t; }
  if ((m = /^whenever (.+?) dies while ~ is in your graveyard, (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'dies', ...subj, types: subj.types.length ? subj.types : ['creature'], fromGy: true }, m[2]); }
  if ((m = /^whenever enchanted player is attacked, (.+)$/.exec(l))) return trig({ event: 'playerAttacked', enchanted: true }, m[1]);
  // v1.114: Curses — "Whenever a creature attacks enchanted player, …", "Whenever a player attacks enchanted player with one or
  // more creatures, that attacking player may …", "Whenever enchanted player draws a card, …".
  if ((m = /^whenever a creature attacks enchanted player, (.+)$/.exec(l))) return trig({ event: 'attacks', enchanted: true }, m[1]);
  if (/^whenever a player attacks enchanted player with one or more creatures, that attacking player may tap or untap target permanent of their choice$/.test(l)) return { on: [{ event: 'playerAttacked', enchanted: true }], optional: false, oncePerTurn: false, effects: [{ type: 'attackerTaps' }], unhandled: [] }; // v1.164: Curse of Inertia
  if ((m = /^whenever an? (artifact|land|enchantment|creature|permanent) is put into your graveyard from the battlefield, (.+)$/.exec(l))) return trig({ event: 'toGy', types: [m[1]], ownerYou: true }, m[2]); // v1.164: Daretti's emblem
  if ((m = /^whenever an? (land|creature|artifact|enchantment|instant or sorcery) card is put into a graveyard from anywhere, (.+)$/.exec(l))) return trig({ event: 'cardToGy', scope: 'any', types: m[1].split(' or ') }, m[2]); // v1.164: Centaur Vinecrasher
  if ((m = /^whenever a player attacks enchanted player with one or more creatures, that attacking player may (.+)$/.exec(l))) {
    const body = m[1].replace(/\. if the player does, they draw a card$/, ', then draw a card'); const looted = body !== m[1];
    const t = trig({ event: 'playerAttacked', enchanted: true }, looted ? 'discard a card' : body);
    if (looted && t.effects.length === 1) t.effects = [{ type: 'loot', draw: 1, discard: 1, discardFirst: true, may: true }];
    t.effects = t.effects.map((e) => ({ ...e, forPlayer: 'attacker', attackerMay: !looted }));
    if (t.effects.some((e) => e.target)) t.unhandled = [...t.unhandled, p]; // the attacking player would choose the target
    t.optional = false; return t;
  }
  if ((m = /^whenever enchanted player draws a card, (.+)$/.exec(l))) return trig({ event: 'draw', enchantedP: true }, m[1].replace(/^they lose (\w+) life/, 'that player loses $1 life'));
  if ((m = /^whenever a creature you control of the chosen type (enters|attacks|enters or attacks), (.+)$/.exec(l))) return trig(m[1].split(' or ').map((w) => ({ event: w === 'enters' ? 'etb' : 'attacks', scope: 'you', types: ['creature'], chosenOf: true })), m[2]);
  if ((m = new RegExp(`^whenever ${SELF} deals damage to a player, (.+)$`).exec(l))) return trig({ event: 'dealsDamagePlayer', self: true }, m[1]);
  if ((m = /^whenever ~ becomes the target of a spell or ability an opponent controls, (.+)$/.exec(l)) && !/counter that spell or ability/.test(m[1])) return trig({ event: 'becameTarget', self: true }, m[1]); // v1.135: Altanak, Ruric Thar
  if ((m = /^whenever (.+?) becomes the target of a spell or ability an opponent controls, (.+)$/.exec(l)) && !/counter that spell or ability unless/.test(m[2])) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'becameTarget', ...subj }, m[2]); }
  // v1.135: Magecraft — "Whenever you cast or copy an instant or sorcery spell, …" (copies fire a 'copySpell' event).
  if ((m = /^(?:magecraft — )?whenever you cast or copy an instant or sorcery spell, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castFilter: 'instant or sorcery', orCopy: true }, m[1]);
  if ((m = /^whenever you cast an instant or sorcery spell from your hand, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castFilter: 'instant or sorcery', fromHand: true }, m[1]);
  // ---- equipped / enchanted creature ----
  // v1.114: "attacks alone" (Bilbo's Ring; also "Whenever ~ attacks alone").
  if ((m = /^whenever (equipped creature|enchanted creature|~) attacks alone, (.+)$/.exec(l))) return trig({ event: 'attacks', alone: true, ...(m[1] === '~' ? { self: true } : { attached: true }) }, m[2]);
  if ((m = /^when(?:ever)? (?:equipped|enchanted) (?:creature|land|artifact|permanent) (dies|is put into a graveyard), (.+)$/.exec(l))) return trig({ event: 'dies', attached: true }, m[2]); // v1.135: Zendikons, Tezzeret's Touch
  if ((m = /^when(?:ever)? (?:equipped|enchanted) creature (dies|attacks|deals combat damage to a player), (.+)$/.exec(l))) {
    const t = trig({ event: m[1] === 'dies' ? 'dies' : m[1] === 'attacks' ? 'attacks' : 'combatDamage', attached: true }, m[2]);
    // v1.140: "…attacks, if it's named Megazord, it deals damage … to target creature" — "it" is the equipped creature, not the target.
    if (t && m[1] !== 'dies') for (const e of t.effects || []) if (e.cond) e.cond = itIs(e.cond, 'attached');
    return t;
  }
  // ---- phases ----
  l = l.replace(/^at the beginning of each of your (postcombat|precombat) main phases, /, 'at the beginning of your $1 main phase, '); // v1.112: Kirri
  if ((m = /^at the beginning of (your|each|each opponent's|each player's|the) (upkeep|end step|draw step|precombat main phase|first main phase|second main phase|postcombat main phase|next end step), (.+)$/.exec(l))) {
    const ev = { 'upkeep': 'upkeep', 'end step': 'endstep', 'next end step': 'endstep', 'draw step': 'drawstep', 'precombat main phase': 'main1', 'first main phase': 'main1', 'second main phase': 'main2', 'postcombat main phase': 'main2' }[m[2]];
    return trig({ event: ev, scope: m[1] === 'your' ? 'you' : m[1] === "each opponent's" ? 'opponent' : 'any' }, m[3]);
  }
  if ((m = /^at the beginning of (?:combat on your turn|each combat), (.+)$/.exec(l))) return trig({ event: 'combat', scope: /your turn/.test(l) ? 'you' : 'any' }, m[1]);
  // ---- others entering, dying, attacking, dealing damage ----
  if ((m = /^whenever you attack, (.+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'you' }, m[1]);
  if ((m = /^whenever (?:a creature|one or more creatures) attacks? you(?: or a planeswalker you control)?, (.+)$/.exec(l))) return trig({ event: 'attacks', attacksYou: true, scope: 'opponent' }, m[1]);
  if ((m = /^whenever an opponent plays a land, (.+)$/.exec(l))) return trig({ event: 'landPlayed', scope: 'opponent' }, m[1]);
  if ((m = /^whenever ~ attacks with another creature with greater power, (.+)$/.exec(l))) { const t = trig({ event: 'attacks', self: true }, m[1]); t.effects.forEach((e) => { e.cond = { k: 'training' }; }); return t; }
  if ((m = /^whenever ~ attacks the player with the most life or tied for most life, (.+)$/.exec(l))) { const t = trig({ event: 'attacks', self: true }, m[1]); t.effects.forEach((e) => { e.cond = { k: 'dethrone' }; }); return t; }
  if ((m = /^whenever (?:a|an|another) ([a-z]+) deals damage, (.+)$/.exec(l)) && !TYPE_WORDS.includes(m[1])) return trig({ event: 'dealsDamage', subtype: m[1], scope: 'any' }, m[2]);
  if ((m = /^whenever ~ deals combat damage to a creature, (.+)$/.exec(l))) return trig({ event: 'combatDamageCreature', self: true }, m[1]);
  if ((m = /^whenever an opponent sacrifices (?:a|an) (nontoken )?(permanent|creature|artifact|land|enchantment), (.+)$/.exec(l))) return trig({ event: 'sacrificed', scope: 'opponent', nontoken: !!m[1], ...(m[2] === 'permanent' ? {} : { types: [m[2]] }) }, m[3]);
  // ---- v1.171 (seventh part) ----
  if (/^at the beginning of your end step, if you gained life this turn, you may cast ~ from your graveyard$/.test(l)) return { on: [{ event: 'endstep', scope: 'you', fromGy: true }], optional: false, oncePerTurn: false, effects: [{ type: 'trudge' }], unhandled: [], text: p }; // Sproutback Trudge
  // ---- v1.174 (fixer A, part 2) ----
  if ((m = /^whenever you copy an instant spell, (.+)$/.exec(l))) return trig({ event: 'copySpell', scope: 'you', types: ['instant'] }, m[1]); // Kalamax
  if (/^whenever a card is put into your graveyard from anywhere, you may return it to your hand$/.test(l)) return { ...trig({ event: 'cardToGy', scope: 'you' }, 'draw a card'), optional: true, effects: [{ type: 'subjectGyToHand' }] }; // Tamiyo, the Moon Sage
  if ((m = /^whenever you cast a spell that targets one or more permanents, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castAt: 'permanent' }, m[1]); // Dack Fayden
  if ((m = /^whenever an opponent casts their first spell each turn, counter that spell$/.exec(l))) return { ...trig({ event: 'cast', scope: 'opponent', nth: 1 }, 'draw a card'), effects: [{ type: 'counterSubject' }] }; // Jace, Unraveler of Secrets
  if ((m = /^whenever equipped creature blocks or becomes blocked by a creature, that creature loses all abilities until end of turn$/.exec(l))) return { ...trig({ event: 'blocks', attached: true }, 'draw a card'), on: [{ event: 'blocks', attached: true }, { event: 'blockedBy', attached: true }], effects: [{ type: 'thatMute' }] }; // Barrow-Blade
  if ((m = /^whenever equipped creature is dealt damage, (it deals damage equal to its power to .+)$/.exec(l))) return trig({ event: 'dealtDamage', attached: true }, m[1]); // Fiendlash
  // ---- v1.174 (fixer A, part 1) ----
  if (/^whenever an equipment you control enters, you may attach it to target creature you control$/.test(l)) return { ...trig({ event: 'etb', scope: 'you', types: ['artifact'], subtype: "equipment" }, 'you may attach that equipment to target creature you control') }; // Sigarda's Aid
  if ((m = /^whenever ~ or another equipment you control enters, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['artifact'], includeSelf: true, other: true, subtype: "equipment" }, m[1]); // Hammer of Nazahn
  if ((m = /^whenever you tap ~ for mana, (.+)$/.exec(l))) return trig({ event: 'tapMana', self: true }, m[1]); // Forbidden Orchard
  if ((m = /^whenever a nontoken creature is put into your graveyard from the battlefield, (.+)$/.exec(l))) return trig({ event: 'dies', scope: 'any', types: ['creature'], nontoken: true, ownGy: true }, m[1]); // Field of Souls
  if ((m = /^whenever ~ blocks a creature, (.+)$/.exec(l)) && /that's blocking that creature$/.test(m[1])) return trig({ event: 'blocks', self: true }, m[1]); // Brimaz
  // ---- v1.174 (fixer B, part 2) ----
  if ((m = /^at the beginning of the chosen player's upkeep, ~ deals x damage to that player, where x is the number of cards in their hand minus (\d+)$/.exec(l))) return { ...trig({ event: 'upkeep', scope: 'any', byChosen: true }, 'draw a card'), effects: [{ type: 'handOver', k: +m[1], act: 'damage' }] }; // Black Vise
  if ((m = /^when ~ is put into your graveyard from your library, (.+)$/.exec(l))) { const may = /^you may /.test(m[1]); const b = m[1].replace(/^you may /, ''); const on = { event: 'cardToGy', self: true, fromZone: 'library', fromGy: true, ownerYou: true }; if (b === 'put it onto the battlefield') return { ...trig(on, 'draw a card'), optional: may, effects: [{ type: 'gySubjToBf' }] }; { const t = trig(on, m[1]); for (const e of t.effects) if (e.type === 'exile' && e.onPrev) { e.type = 'exileSelfNow'; e.gyToo = true; } return t; } } // Narcomoeba, Gaea's Blessing
  if ((m = /^when ~ is put into your graveyard from the battlefield, (?:put it (into your library \w+ from the top)|(.+))$/.exec(l))) return trig({ event: 'toGy', self: true, ownerYou: true }, m[1] ? `put ~ ${m[1].replace('your library', "its owner's library")}` : m[2]); // Enigma Sphinx
  if ((m = /^when ~ is put into your hand from your graveyard, (.+)$/.exec(l))) return trig({ event: 'gyToHand', self: true, ownerYou: true }, m[1]); // Golgari Brownscale
  if (/^whenever one or more land cards are put into your graveyard from your library, put them onto the battlefield tapped$/.test(l)) return { ...trig({ event: 'cardToGy', scope: 'you', fromZone: 'library', types: ['land'] }, 'draw a card'), effects: [{ type: 'gySubjToBf', tapped: true }] }; // Hedge Shredder
  if (/^whenever a permanent you control enters tapped, untap it$/.test(l)) return { ...trig({ event: 'etb', scope: 'you', types: ['permanent'], enteredTapped: true }, 'draw a card'), effects: [{ type: 'untapSubj' }] }; // Amulet of Vigor
  if ((m = /^whenever another creature you own dies, return it to your hand unless target opponent pays (\d+) life$/.exec(l))) return { ...trig({ event: 'dies', scope: 'any', types: ['creature'], other: true, ownerYou: true }, 'draw a card'), effects: [{ type: 'athreos', n: +m[1], target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }] }; // Athreos
  if ((m = /^whenever an opponent (shuffles|searches) their library, (.+)$/.exec(l))) { const own = /^that player sacrifices a creature and loses (\d+) life$/.exec(m[2]); return trig({ event: m[1] === 'shuffles' ? 'shuffled' : 'searched', scope: 'opponent' }, own ? `that player sacrifices a creature. That player loses ${own[1]} life` : m[2]); } // Cosi's Trickster, Ob Nixilis
  if ((m = /^whenever a spell or ability you control counters a spell, (.+)$/.exec(l))) return trig({ event: 'spellCountered', scope: 'you' }, m[1]); // Baral
  if ((m = /^whenever you get one or more \{e\}(?: \(energy counters\))?, (.+)$/.exec(l))) return trig({ event: 'gotEnergy', scope: 'you' }, m[1]); // Fabrication Module
  if ((m = /^whenever an opponent casts a creature or planeswalker spell with the same name as a card in their graveyard, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'opponent', castFilter: 'creature or planeswalker', nameInGy: true }, m[1]); // Dragonlord Kolaghan
  if (/^whenever ~ or another nonland permanent you control is put into a graveyard from the battlefield, each opponent sacrifices a permanent that shares a card type with it$/.test(l)) return { ...trig({ event: 'toGy', scope: 'you', types: ['nonland'] }, 'draw a card'), effects: [{ type: 'bondEdict' }] }; // Martyr's Bond
  if ((m = /^whenever you tap ~ for mana, (?:it|~) deals (\d+) damage to each opponent$/.exec(l))) return trig({ event: 'tappedMana', self: true }, `~ deals ${m[1]} damage to each opponent`); // Zhur-Taa Druid
  if (/^whenever ~ or another creature enters from your graveyard, that creature deals damage equal to its power to any target$/.test(l)) { const tr = parseTriggerWhole('Whenever ~ or another Bear creature you control enters, that creature deals damage equal to its power to any target.'); return tr && { ...tr, on: [{ event: 'etb', scope: 'any', types: ['creature'], viaGy: true, ownerYou: true, includeSelf: true }] }; } // Flayer of the Hatebound
  // ---- v1.174 (fixer B, part 1) ----
  if ((m = /^whenever an? (creature|permanent|[a-z]+) deals (combat )?damage to you, (destroy it|return it to its owner's hand)$/.exec(l)) && (['creature', 'permanent'].includes(m[1]) || isSubtype(m[1]))) return { ...trig({ event: 'playerDamaged', scope: 'you', srcIs: m[1], ...(m[2] ? { combatOnly: true } : {}) }, 'draw a card'), effects: [{ type: 'hitSource', act: m[3] === 'destroy it' ? 'destroy' : 'bounce' }] }; // No Mercy, Mikaeus, Dissipation Field
  if ((m = /^whenever a source deals damage to ~, that source's controller (sacrifices that many permanents|mills that many cards|gets a poison counter)$/.exec(l))) return { ...trig({ event: 'dealtDamage', self: true }, 'draw a card'), effects: [{ type: 'hitSourceCtl', act: m[1].split(' ')[0] }] }; // Phyrexian Obliterator, Belltower Sphinx, Reaper of Sheoldred
  if ((m = /^whenever a source deals damage to you, (.+)$/.exec(l))) return trig({ event: 'playerDamaged', scope: 'you' }, m[1]); // Azor's Elocutors
  if ((m = /^whenever an opponent is dealt (\d+) or more damage by a single source, (.+)$/.exec(l))) return trig({ event: 'playerDamaged', scope: 'opponent', minAmt: +m[1] }, m[2]); // Pain Magnification
  if ((m = /^whenever a source you control deals (\d+) or more damage to (a player|an opponent), (.+)$/.exec(l))) return trig({ event: 'playerDamaged', scope: m[2] === 'a player' ? 'any' : 'opponent', srcCtl: 'you', minAmt: +m[1] }, m[3]); // Dragonborn Champion
  if (/^whenever an instant or sorcery spell you control deals damage to an opponent, ~ deals that much damage to target creature that player controls$/.test(l)) return { ...trig({ event: 'playerDamaged', scope: 'opponent', srcCtl: 'you', srcIs: 'spell' }, 'draw a card'), effects: [{ type: 'damage', n: 'x', xCount: '@amount', target: { types: ['creature'], controller: 'that', count: 1 } }] }; // Satyr Firedancer
  if ((m = /^whenever (an opponent|a player) activates an ability(?: of an artifact, creature, or land on the battlefield, if it isn't a mana ability| that isn't a mana ability), (.+)$/.exec(l))) return trig({ event: 'abilityActivated', scope: m[1] === 'a player' ? 'any' : 'opponent', notMana: true, ...(/battlefield/.test(l) ? { onAcl: true } : {}) }, m[2]); // Harsh Mentor, Burning-Tree Shaman
  if ((m = /^whenever an opponent casts a spell from anywhere other than their hand, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'opponent', notFromHand: true }, m[1]); // Ghostly Pilferer
  if ((m = /^whenever a creature you control deals combat damage, (.+)$/.exec(l))) return trig({ event: 'combatHit', scope: 'you', types: ['creature'] }, m[1]); // Five-Alarm Fire
  // ---- v1.173 (fixer A, part 2: Graveyard Overdrive) ----
  if ((m = /^whenever an? ([a-z]+) permanent card is put into your graveyard from anywhere other than the battlefield, put it onto the battlefield\.?$/.exec(l)) && isSubtype(m[1])) return { ...trig({ event: 'cardToGy', scope: 'you', subtype: m[1], notFromBf: true, permCard: true }, 'draw a card'), effects: [{ type: 'subjectGyToBf' }] }; // Disa
  if ((m = /^whenever ~ or another ([a-z]+) creature you control enters, that creature deals damage equal to its power to any target\.?$/.exec(l)) && isSubtype(m[1])) { const tr = trig({ event: 'etb', scope: 'you', types: ['creature'], includeSelf: true, other: true, subtype: m[1] }, 'draw a card'); return { ...tr, effects: [{ type: 'subjectDealsPower', target: parseTarget('any target') }] }; } // Pyrogoyf
  if (/^whenever you cast an instant or sorcery spell that targets only a single nonland permanent an opponent controls, if another opponent controls one or more nonland permanents that spell could target, choose one of those permanents\. copy that spell\. the copy targets the chosen permanent\.?$/.test(l)) return { ...trig({ event: 'cast', scope: 'you', castFilter: 'instant or sorcery', castAtOnly: true, castAtTheirs: true }, 'draw a card'), effects: [{ type: 'magmarch' }] }; // Exterminator Magmarch
  // ---- v1.173 (fixer B, part 3: Food and Fellowship) ----
  if ((m = /^whenever (two|three|four|five) or more creatures you control attack a player, (.+)$/.exec(l))) return trig({ event: 'attackedN', mineMin: wordToNum(m[1], 2) }, m[2]); // Landroval
  // ---- v1.173 (fixer B, part 2: Peace Offering) ----
  if ((m = /^whenever an opponent sacrifices a noncreature token, (.+)$/.exec(l))) return trig({ event: 'sacrificed', scope: 'opponent', token: true, wasNotCreature: true }, m[1]); // Bloodroot Apothecary
  if ((m = /^whenever you give a gift, (.+)$/.exec(l))) return trig({ event: 'giftGiven', scope: 'you' }, m[1]); // Jolly Gerbils
  if ((m = /^at the beginning of your upkeep, (if you have exactly (\w+) cards in (?:your )?hand), you win the game$/.exec(l))) { const c = parseCond(m[1].slice(3)); return c && trig({ event: 'upkeep', scope: 'you', while: c }, `${m[1]}, you win the game`); } // Triskaidekaphile: checked twice (603.4)
  if ((m = /^at the beginning of enchanted (?:opponent|player)'s end step, (.+)$/.exec(l))) return trig({ event: 'endstep', enchantedP: true }, m[1]); // Tenuous Truce
  if ((m = /^when you attack enchanted opponent or a planeswalker they control or when they attack you or a planeswalker you control, (.+)$/.exec(l))) return trig({ event: 'attackedN', truce: true }, m[1]); // Tenuous Truce
  if ((m = /^whenever enchanted opponent draws a card, (.+)$/.exec(l))) return trig({ event: 'draw', enchantedP: true }, m[1]); // Psychic Possession
  // ---- v1.173 (fixer B, part 1: Deep Clue Sea) ----
  if ((m = /^whenever another player casts a spell from anywhere other than their hand, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'opponent', notFromHand: true }, m[1]); // Aerial Extortionist
  if ((m = /^whenever you investigate( for the first time each turn)?, (.+)$/.exec(l))) return trig({ event: 'investigated', scope: 'you', ...(m[1] ? { firstTime: true } : {}) }, m[2]); // Erdwal Illuminator
  // ---- v1.172 (fixer A, part 1: Soulbond) ----
  if ((m = /^whenever (an? [a-z ]+?) you control is put into a graveyard, (.+)$/.exec(l))) return parseTriggerWhole(`whenever ${m[1]} you control is put into a graveyard from the battlefield, ${m[2]}`); // Aetherworks Marvel
  if ((m = /^whenever (~|donna) or a creature it's paired with is dealt damage, (?:~|donna) (deals .+)$/.exec(l))) return trig({ event: 'dealtDamage', self: true, orPaired: true }, `~ ${m[2]}`); // Donna Noble
  // ---- v1.172 (fixer B, part 2: Rooms) ----
  if ((m = /^when you unlock this (left|right) door, (.+)$/.exec(l))) return trig({ event: 'doorOpened', self: true, door: m[1] === 'right' ? 'R' : 'L' }, m[2]);
  if ((m = /^(?:eerie — )?whenever (~ or another|an) enchantment you control enters and whenever you fully unlock a room, (.+)$/.exec(l))) return trig([{ event: 'etb', scope: 'you', types: ['enchantment'] }, ...(m[1] === 'an' ? [] : [{ event: 'etb', self: true }]), { event: 'roomFull', scope: 'you' }], m[2]);
  if ((m = /^whenever you fully unlock a room, (.+)$/.exec(l))) return trig({ event: 'roomFull', scope: 'you' }, m[1]);
  // ---- v1.172 (fixer B, part 1) ----
  if ((m = /^when ~ enters and whenever you play a card with two or more card types, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'cast', scope: 'you', twoTypes: true }, { event: 'landPlayed', scope: 'you', twoTypes: true }], m[1]); // Rendmaw
  if ((m = /^whenever one or more ([a-z]+)s you control attack a player, (.+)$/.exec(l)) && isSubtype(m[1])) return trig({ event: 'subAttack', scope: 'you', groupSub: m[1] }, m[2]); // Demonic Covenant
  if ((m = /^whenever one or more cards are put into your graveyard from your library, each opponent loses 1 life for each card type among those cards$/.exec(l))) return { on: [{ event: 'libToGy', scope: 'you' }], optional: false, oncePerTurn: false, effects: [{ type: 'loseLife', n: 'x', who: 'eachOpponent', xCount: '@amount' }], unhandled: [], text: p }; // Polluted Cistern
  // ---- v1.171 (eleventh part) ----
  if ((m = /^whenever ~ or another creature you control dies, if it had a \+1\/\+1 counter on it, (.+)$/.exec(l))) return trig({ event: 'dies', scope: 'you', types: ['creature'], hadP1: true }, m[1]); // Slurrk
  // ---- v1.171 (tenth part) ----
  if ((m = /^at the beginning of your upkeep, if ~ is in the command zone, (.+)$/.exec(l))) return trig({ event: 'upkeep', scope: 'you', eminence: true, onlyCmd: true }, m[1]); // Oloro
  if ((m = /^whenever an opponent activates an ability of a permanent that isn't a mana ability, (.+?)(\. this ability triggers only once each turn)?$/.exec(l))) { const r = trig({ event: 'abilityActivated', scope: 'opponent', notMana: true }, m[1].replace(/^you create /, 'create ')); return r && m[2] ? { ...r, oncePerTurn: true } : r; } // Wizened Mentor
  // ---- v1.171 (ninth part) ----
  if ((m = /^whenever a creature is exiled from the battlefield, (.+)$/.exec(l))) return trig({ event: 'creExiled', scope: 'any' }, m[1]); // Soulherder
  if ((m = /^whenever one or more cards are put into exile from your hand or a spell or ability you control exiles one or more permanents from the battlefield, put that many \+1\/\+1 counters on ~$/.exec(l))) return { on: [{ event: 'bretExile', scope: 'you' }], optional: false, oncePerTurn: false, effects: [{ type: 'counters', n: 'x', xCount: '@amount', who: 'self', kind: "p1p1" }], unhandled: [], text: p }; // Hero of Bretagard
  if (/^whenever you activate an ability of an artifact or creature that isn't a mana ability, if one or more permanents were sacrificed to activate it, you may copy that ability\. you may choose new targets for the copy$/.test(l)) return { on: [{ event: 'ashnod', scope: 'you' }], optional: false, oncePerTurn: false, effects: [{ type: 'noop' }], unhandled: [], text: p }; // Ashnod the Uncaring (the engine copies it as it is activated)
  // ---- v1.171 (eighth part) ----
  if ((m = /^whenever an opponent attacks with one or more creatures, if ~ is tapped, (.+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'opponent' }, m[1]); // Tahngarth (the effect checks that it's tapped)
  if ((m = /^whenever a creature of the chosen type dies, (.+)$/.exec(l))) return trig({ event: 'dies', scope: 'any', types: ['creature'], chosenOf: true }, m[1]); // Species Specialist
  if (/^whenever one or more creatures attack one of your opponents or a planeswalker they control, those creatures gain menace until end of turn$/.test(l)) return { on: [{ event: 'youAttack', scope: 'any' }], optional: false, oncePerTurn: false, effects: [{ type: 'warmonger' }], unhandled: [], text: p }; // Frontier Warmonger
  // ---- v1.171 (sixth part) ----
  if ((m = /^whenever an? ([a-z]+) card is put into your graveyard from anywhere, (.+)$/.exec(l)) && isSubtype(m[1])) return trig({ event: 'cardToGy', scope: 'you', subtype: m[1] }, m[2]); // Yuma
  if ((m = /^whenever a creature you control without flying dies, (.+)$/.exec(l))) return trig({ event: 'dies', scope: 'you', types: ['creature'], hadNoFlying: true }, m[1]); // Luminous Broodmoth
  if ((m = /^whenever an opponent casts a noncreature spell with mana value less than ~'s power, (.+)$/.exec(l))) { const r = parseTriggerWhole(`whenever an opponent casts a noncreature spell, ${m[1]}`); return r && { ...r, on: r.on.map((o) => ({ ...o, mvLtPower: true })) }; } // Pollywog Prodigy
  if ((m = /^whenever another creature you control with base power (\d+) enters, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['creature'], other: true, basePower: +m[1] }, m[2]); // Rapid Augmenter
  // ---- v1.171 (fifth part) ----
  if ((m = /^when you attack with ~ and\/or your commander, (.+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'you', selfOrCmdr: true }, m[1]); // Ainok Strike Leader
  if ((m = /^whenever your opponents are dealt combat damage, if any of that damage was dealt by an? ([a-z]+), (.+)$/.exec(l))) return trig({ event: 'combatDamage', scope: 'any', types: ['creature'], subtype: m[1], hitsOpp: true, batch: true, batchAll: true }, m[2]); // Mindblade Render
  if ((m = /^whenever one or more creatures you control enter, if one or more of them entered from a graveyard or was cast from a graveyard, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['creature'], viaGy: 'cast', batch: true }, m[1]); // Kotis
  if ((m = /^whenever ~ or another permanent enters from a graveyard, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'any', viaGy: 'zone' }, m[1]); // River Kelpie
  if ((m = /^whenever one or more creature cards are put into your graveyard from your library, (.+)$/.exec(l))) return trig({ event: 'milledCre', scope: 'you' }, m[1]); // Colossal Grave-Reaver
  // ---- v1.171 (fourth part) ----
  if ((m = /^when(?:ever)? ~ enters (?:and|or) at the beginning of your upkeep, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'upkeep', scope: 'you' }], m[1]); // Wildfire Devils, Mystic Barrier
  if ((m = /^whenever a creature attacks one of your opponents or a planeswalker an opponent controls, (.+)$/.exec(l))) return trig({ event: 'attacks', scope: 'any', types: ['creature'], defOpp: true }, m[1]); // Gahiji
  // ---- v1.171 (third part) ----
  if ((m = /^whenever an opponent taps an artifact for mana, (.+)$/.exec(l))) return trig({ event: 'artifactMana', scope: 'opponent' }, m[1]); // Treasure Nabber
  if ((m = /^whenever enchanted player casts a spell, (.+)$/.exec(l))) return trig({ event: 'cast', enchantedP: true }, m[1]); // Curse of Vengeance
  if ((m = /^when enchanted player loses the game, (.+)$/.exec(l))) return trig({ event: 'enchantedLost', self: true }, m[1]);
  // ---- v1.171 (first part) ----
  if ((m = /^whenever a creature you control explores an? (land|nonland) card, (.+)$/.exec(l))) return trig({ event: 'explored', scope: 'you', exploreLand: m[1] === 'land' }, m[2]); // Nicanzil
  // ---- v1.170 (eighth part) ----
  if ((m = /^whenever an opponent draws a card except the first one they draw in each of their draw steps, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'opponent', notDrawStepFirst: true }, m[1]); // Xyris
  // ---- v1.170 (seventh part) ----
  if (/^whenever one or more tokens you control attack a player, exile the top card of your library\. during any turn you attacked with a token, you may play that card$/.test(l)) return { ...trig({ event: 'youAttack', scope: 'you', atkWith: { scope: 'you', token: true }, atkMin: 1 }, 'draw a card'), effects: [{ type: 'neyali' }] };
  if ((m = /^whenever one or more creatures attack, (you may pay .+ creatures attacking your opponents .+)$/.exec(l))) return trig({ event: 'youAttack', scope: 'any' }, m[1]); // Roar of Resistance
  // ---- v1.170 (sixth part) ----
  if ((m = /^whenever you cast a spell with one or more targets, draw that many cards$/.exec(l))) return { ...trig({ event: 'cast', scope: 'you', castFilter: null, hasTargets: true }, 'draw a card'), effects: [{ type: 'draw', n: 'x', who: 'you', xCount: '@spellTargets' }] }; // Voracious Bibliophile
  if ((m = /^whenever an artifact or creature enters untapped and under an opponent's control, they may tap that permanent\. if they don't, you (create an? .+? token(?: with [a-z, ]+)?)$/.exec(l))) { const f = [parseOne(m[1])].flat(); return f[0]?.type === 'token' ? { ...trig({ event: 'etb', scope: 'opponent', artOrCre: true }, 'draw a card'), effects: [{ type: 'tapOrToken', token: f[0] }] } : null; } // Charismatic Conqueror
  // ---- v1.170 (fifth part) ----
  if ((m = /^whenever a creature you control fights, put (two|three|four|an?) \+1\/\+1 counters? on it at the beginning of the next end step$/.exec(l))) return { ...trig({ event: 'fought', scope: 'you', types: ['creature'] }, 'draw a card'), effects: [{ type: 'endCounters', n: wordToNum(m[1], 1) }] }; // Foe-Razer Regent
  // ---- v1.170 (third part) ----
  if ((m = /^whenever ~ attacks an opponent, you may put an? ([a-z, ]+?) creature card from your hand onto the battlefield tapped and attacking that opponent$/.exec(l))) { const subs = m[1].split(/,? or |, /).map((w) => w.trim()).filter(Boolean); return subs.every((w) => isSubtype(w)) ? { ...trig({ event: 'attacks', self: true }, 'draw a card'), effects: [{ type: 'kaalia', subs }] } : null; } // Kaalia of the Vast
  // ---- v1.170 (second part) ----
  if ((m = /^whenever another creature you control of the chosen type enters, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', types: ['creature'], chosenOf: true, other: true }, m[1]); // Bloodline Pretender
  if ((m = /^whenever ~ becomes untapped, (.+)$/.exec(l))) return trig({ event: 'becameUntapped', self: true }, m[1]); // Key to the City
  if (/^whenever a creature you control dies or is put into the command zone, if it had one or more \+1\/\+1 counters on it, you may put that many \+1\/\+1 counters on target creature$/.test(l)) return { ...trig([{ event: 'dies', scope: 'you', types: ['creature'], hadP1p1: true }], 'draw a card'), optional: true, effects: [{ type: 'counters', n: 'x', xCount: '@subjectP1P1', target: parseTarget('target creature') }] }; // Reyhan
  if ((m = /^whenever another nontoken ([a-z]+) is put into your graveyard from the battlefield, (.+)$/.exec(l)) && isSubtype(m[1])) return trig({ event: 'toGy', scope: 'any', subtype: m[1], other: true, nontoken: true, ownYours: true }, m[2]); // Prowess of the Fair
  if ((m = /^whenever an? ([a-z]+) you control dies, exile it$/.exec(l)) && isSubtype(m[1])) return { ...trig({ event: 'dies', scope: 'you', types: ['creature'], subtype: m[1] }, 'draw a card'), effects: [{ type: 'exileDeadWith' }] }; // Serpent's Soul-Jar
  // ---- v1.170 ----
  if (/, if ~ is in the command zone or on the battlefield, /.test(l)) { const t = parseTrigger(l.replace(/, if ~ is in the command zone or on the battlefield, /, ', ')); return t && t.on?.length ? { ...t, on: t.on.map((o) => ({ ...o, eminence: true })) } : null; }
  if ((m = /^whenever ~ enters or a creature you control deals combat damage to a player, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'combatDamage', scope: 'you', types: ['creature'] }], m[1]); // Derevi
  if ((m = /^whenever an opponent becomes the monarch, if you were the monarch as the turn began, (.+)$/.exec(l))) return trig({ event: 'becameMonarch', scope: 'opponent', wasMonarch: true }, m[1]);
  if (/^when(?:ever)? ~ deals combat damage to a player who controls more lands than you, return it to its owner's hand\. if you do, you may search your library for a plains card, put it onto the battlefield tapped, then shuffle$/.test(l)) return { ...trig({ event: 'combatDamage', self: true }, 'draw a card'), effects: [{ type: 'hawkHome', filter: 'plains' }] }; // Cartographer's Hawk
  if ((m = /^whenever an opponent attacks, if they attacked you and\/or a planeswalker you control, (.+)$/.exec(l))) return trig({ event: 'attackedN', min: 1 }, m[1]); // Ever-Watching Threshold
  if ((m = /^whenever you attack with (two|three) or more creatures with ([a-z ]+?), (.+)$/.exec(l)) && KEYWORDS.includes(m[2])) return trig({ event: 'youAttack', scope: 'you', atkWith: { scope: 'you', types: ['creature'], withKw: m[2] }, atkMin: wordToNum(m[1], 2) }, m[3]); // Tide Skimmer
  if ((m = /^whenever a creature with ([a-z ]+?) attacks, (.+)$/.exec(l)) && KEYWORDS.includes(m[1])) return trig({ event: 'attacks', scope: 'any', types: ['creature'], withKw: m[1] }, m[2]); // Windreader Sphinx
  if (/^~ has bushido x, where x is the number of attacking creatures$/.test(l)) return { ...trig([{ event: 'blocks', self: true }, { event: 'blocked', self: true }], 'draw a card'), effects: [{ type: 'pump', p: '+x', t: '+x', keywords: [], who: 'self', n: 'x', xCount: '@attackersAll' }] }; // Fumiko
  // ---- v1.169 ----
  if ((m = /^whenever one or more cards leave your graveyard, (put a \+1\/\+1 counter on ~, then you may have ~ become a copy of .+)$/.exec(l))) return trig({ event: 'cardLeftGy', scope: 'you', batch: true }, m[1]);
  if ((m = /^whenever you discard one or more nonland cards, you may (exile one of them from your graveyard\. if you do, you may cast it this turn)$/.exec(l))) return trig({ event: 'discarded', scope: 'you', batch: true, cardIs: ['nonland'] }, m[1]);
  if ((m = /^whenever one or more creatures you control with trample deal combat damage to a player, (.+ those creatures dealt to that player)$/.exec(l))) return trig({ event: 'combatDamage', scope: 'you', types: ['creature'], withKw: 'trample', batch: true }, m[1]);
  if ((m = /^whenever a creature deals combat damage to you, destroy that creature\. (.+)$/.exec(l))) { const r = trig({ event: 'playerDamaged', scope: 'you', srcCreature: true, combatOnly: true }, m[1]); return r && { ...r, effects: [{ type: 'destroySubject' }, ...r.effects] }; } // Teysa, Envoy of Ghosts
  if ((m = /^when the creature put onto the battlefield with ~ dies, (.+)$/.exec(l))) return trig({ event: 'dies', putWith: true }, m[1]);
  if ((m = /^whenever a spell or ability an opponent controls destroys a noncreature permanent you control, (you may )?destroy target permanent that opponent controls$/.exec(l))) { const r = trig({ event: 'destroyedByOpp', scope: 'you' }, 'destroy target permanent that player controls'); return r && { ...r, optional: true }; }
  if ((m = /^whenever one or more cards are put into exile from your library and\/or your graveyard, (.+)$/.exec(l))) return trig({ event: 'exiledFromLG', scope: 'you', batch: true }, m[1]); // Laelia
  if ((m = /^whenever you create one or more creature tokens, (.+)$/.exec(l))) return trig({ event: 'etb', scope: 'you', token: true, types: ['creature'], batch: true }, m[1]); // Staff of the Storyteller
  // ---- v1.168 ----
  if ((m = /^whenever the chosen player casts a spell, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'any', castFilter: null, byChosen: true }, m[1]); // Sewer Nemesis
  if (/^whenever ~ deals combat damage, you may sacrifice it\. if you do, you may cast the exiled card without paying its mana cost$/.test(l)) return { on: [{ event: 'combatDamage', self: true, orPw: true }, { event: 'combatDamageCreature', self: true }], optional: true, oncePerTurn: false, effects: [{ type: 'livingLore' }], unhandled: [] };
  if ((m = /^at the beginning of combat on each opponent's turn, (.+)$/.exec(l))) return trig({ event: 'combat', scope: 'opponent' }, m[1]); // Citadel Siege
  if ((m = /^at the beginning of each of your main phases, (.+)$/.exec(l))) return trig([{ event: 'main1', scope: 'you' }, { event: 'main2', scope: 'you' }], m[1]); // Frontier Siege
  if ((m = /^whenever a creature with flying enters under your control, you may have it (fight target creature you don't control)$/.exec(l))) { const t = parseTrigger('whenever a creature you control with flying enters, draw a card'); return t && { ...t, optional: true, effects: [{ type: 'fight', who: 'subject', target: parseTarget("target creature you don't control") }], unhandled: [], text: p }; }
  if (/^whenever a player attacks you with one or more creatures, that player gets twice that many rad counters$/.test(l)) return trig({ event: 'attackedN', min: 1 }, 'draw a card').on && { on: [{ event: 'attackedN', min: 1 }], optional: false, oncePerTurn: false, effects: [{ type: 'rad', who: 'that', twice: true }], unhandled: [] }; // Struggle for Project Purity
  // ---- v1.167 ----
  if (/^whenever you attack with exactly two creatures, those creatures gain first strike until end of turn, then draw a card\. whenever either of those creatures deals combat damage to a player this combat, put a \+1\/\+1 counter on it$/.test(l)) { // Love on the Battlefield
    const t = trig({ event: 'youAttack', scope: 'you', minAttackers: 2, maxAttackers: 2 }, 'draw a card'); const trigger = quotedTrigger('whenever ~ deals combat damage to a player, put a +1/+1 counter on ~'); if (!trigger) return null;
    t.effects = [{ type: 'watchTrig', who: 'attackers', combat: true, trigger, keywords: ['first strike'] }, ...t.effects]; return t; }
  if ((m = /^whenever another creature is put into your graveyard from the battlefield, (.+)$/.exec(l))) return trig({ event: 'toGy', types: ['creature'], ownerYou: true, other: true, ...(/return ~ from your graveyard/.test(m[1]) ? { fromGy: true } : {}) }, m[1]); // Nether Traitor
  if ((m = /^whenever a creature an opponent controls dies, if ~ dealt damage to it this turn, (.+)$/.exec(l))) return trig({ event: 'dies', scope: 'opponent', types: ['creature'], dmgBySelf: true }, m[1]); // Hawkeye
  if ((m = /^whenever you cast a spell that's one or more colors, (.+)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castFilter: null, colored: true }, m[1]); // Ancient Cornucopia
  if ((m = /^whenever ~ (attacks or )?becomes the target of a spell an opponent controls, (.+)$/.exec(l))) { const t = trig({ event: 'becameTargetSpell', self: true, oppSpell: true }, m[2]); if (t && m[1]) t.on.unshift({ event: 'attacks', self: true }); return t; } // v1.166: Tectonic Giant
  if ((m = /^whenever an opponent attacks with creatures, if two or more of those creatures are attacking you(?: and\/or planeswalkers you control)?, (.+)$/.exec(l))) return trig({ event: 'attackedN', min: 2 }, m[1]); // v1.166: Mangara
  if ((m = /^whenever damage that would be dealt to you is prevented, (.+)$/.exec(l))) return trig({ event: 'dmgPrevented', scope: 'you' }, m[1]); // v1.166: Selfless Squire
  if ((m = /^when(?:ever)? ~ becomes the target of a spell, (.+)$/.exec(l))) return trig({ event: 'becameTargetSpell', self: true }, m[1]);
  if ((m = /^when(?:ever)? ~ becomes the target of a spell or ability, (.+)$/.exec(l))) return trig({ event: 'becameTargetAny', self: true }, m[1]); // v1.125: Illusions
  // v1.128 (Pantlaza deck): Runic Armasaur, Wrathful Raptors.
  if ((m = /^whenever an opponent activates an ability of a creature or land that isn't a mana ability, (.+)$/.exec(l))) return trig({ event: 'abilityActivated', scope: 'opponent', notMana: true, creatureOrLand: true }, m[1]);
  if ((m = /^whenever (an? [a-z]+ you control) is dealt damage, it deals that much damage to any target that isn't an? ([a-z]+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'dealtDamage', ...subj }, `deal that much to a non-${m[2]} target`); }
  // v1.123 (Alpha): Cursed Land, Warp Artifact, Wanderlust, Feedback; Psychic Venom; Kudzu; Earthbind.
  if ((m = /^at the beginning of the upkeep of enchanted (?:land|artifact|creature|enchantment|permanent)'s controller, (.+)$/.exec(l))) return trig({ event: 'upkeep', scope: 'any', attachedCtl: true }, m[1]);
  if ((m = /^whenever enchanted (?:land|creature|artifact|permanent) becomes tapped, ~ deals (\d+) damage to that (?:land|creature|artifact|permanent)'s controller$/.exec(l))) return trig({ event: 'tapped', attached: true }, `~ deals ${m[1]} damage to that land's controller`);
  if (/^when enchanted land becomes tapped, destroy it\. that land's controller may attach ~ to a land of their choice$/.test(l)) return trig({ event: 'tapped', attached: true }, 'kudzu moves');
  if (/^when ~ enters, if enchanted creature has flying, ~ deals 2 damage to that creature and ~ gains "enchanted creature loses flying\.?"$/.test(l)) return trig({ event: 'etb', self: true }, 'earthbind it');
  // v1.122 (Alpha): Lifetap — "Whenever a Forest an opponent controls becomes tapped, …"; Cockatrice / Thicket Basilisk.
  if ((m = /^whenever (an? [a-z]+ an opponent controls) becomes tapped, (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'tapped', ...subj }, m[2]); }
  if (/^whenever ~ blocks or becomes blocked by a non-wall creature, destroy that creature at end of combat$/.test(l)) return trig([{ event: 'blocks', self: true }, { event: 'blocked', self: true }], 'destroy the creatures in combat with it at end of combat');
  // v1.135: Deathgazer, Dread Specter, Gorgon Recluse: "… blocks or becomes blocked by a nonblack creature, destroy that creature at end of combat".
  if ((m = /^whenever ~ blocks or becomes blocked by a non(white|blue|black|red|green|artifact) creature, destroy that creature at end of combat$/.exec(l))) { const t = trig([{ event: 'blocks', self: true }, { event: 'blocked', self: true }], 'destroy the creatures in combat with it at end of combat'); for (const e of t.effects || []) if (e.type === 'basilisk') e.except = m[1]; return t; }
  // v1.122: Orcish Bowmasters — "When ~ enters and whenever an opponent draws a card except the first one they draw in each of their draw steps, …"
  if ((m = /^when ~ enters and whenever an opponent draws a card except the first one they draw in each of their draw steps, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'draw', scope: 'opponent', notDrawStepFirst: true }], m[1]);
  // v1.122: Chalice of the Void / Vexing Bauble — counter the spell that was just cast.
  if ((m = /^whenever a player casts a spell with mana value equal to the number of ([a-z]+) counters on ~, counter that spell$/.exec(l))) return trig({ event: 'cast', scope: 'any', castFilter: null, mvEqCounters: m[1] }, 'counter the triggering spell');
  if (/^whenever a player casts a spell, if no mana was spent to cast it, counter that spell$/.test(l)) return trig({ event: 'cast', scope: 'any', castFilter: null, noManaSpent: true }, 'counter the triggering spell');
  // v1.155: the Staffs of the Magi — "Whenever you cast a white spell or a Plains you control enters, …"
  if ((m = /^whenever you cast an? ([a-z]+) spell (?:or|and whenever) an? (plains|island|swamp|mountain|forest) you control enters, (.+)$/.exec(l))) return trig([{ event: 'cast', scope: 'you', castFilter: m[1] }, { event: 'etb', scope: 'you', types: ['land'], subtype: m[2] }], m[3]);
  // ---- v1.154 ----
  if (/^whenever an opponent casts a spell, if no mana was spent to cast it, counter that spell$/.test(l)) return trig({ event: 'cast', scope: 'opponent', castFilter: null, noManaSpent: true }, 'counter the triggering spell'); // Boromir
  if ((m = /^whenever you cast a spell with mana value equal to the number of ([a-z]+) counters on ~, ~ deals that much damage to any target\. then put an? \1 counter on ~$/.exec(l))) { const t = trig({ event: 'cast', scope: 'you', castFilter: null, mvEqCounters: m[1] }, `~ deals x damage to any target. put a ${m[1]} counter on ~`); for (const e of t.effects) if (e.type === 'damage') { e.xCount = `${m[1]} counter on ~`; delete e.fromSubject; } return t; } // Imminent Doom
  if ((m = /^when you cast ~ and whenever ~ attacks, (.+)$/.exec(l))) return trig([{ event: 'cast', self: true }, { event: 'attacks', self: true }], m[1]); // Titans' Vanguard
  l = l.replace(/^(whenever you cast (?:a|an) [a-z ]*?spell with mana value )(\d+), (\d+), or (\d+), /, (z, a, lo, mid, hi) => (+mid === +lo + 1 && +hi === +mid + 1 ? `${a}${lo} to ${hi}, ` : z)); // Kozilek's Unsealing: 4, 5, or 6
  if ((m = /^whenever (~|equipped creature|enchanted creature) deals damage to a creature, exile that creature$/.exec(l))) return trig({ event: 'damageToCreature', ...(m[1] === '~' ? { self: true } : { attached: true }) }, 'exile that creature', { effects0: true }); // Sword of Kaldra
  if ((m = /^whenever another creature dies, or a creature card is put into a graveyard from anywhere other than the battlefield, or a creature card leaves your graveyard, (.+)$/.exec(l))) return trig([{ event: 'dies', types: ['creature'], other: true, scope: 'any' }, { event: 'cardToGy', types: ['creature'], notFromBf: true, scope: 'any' }, { event: 'cardLeftGy', types: ['creature'], scope: 'you' }], m[1]); // Syr Konrad
  if ((m = /^when the (twelfth|tenth|fifth|third|second) ([a-z]+) counter is put on ~, (.+)$/.exec(l))) return trig({ event: 'nthCounter', self: true, kind: m[2], n: { twelfth: 12, tenth: 10, fifth: 5, third: 3, second: 2 }[m[1]] }, m[3]); // Midnight Clock
  if ((m = /^whenever you choose a creature as your ring-bearer, (.+)$/.exec(l))) return trig({ event: 'ringTempts', scope: 'you', needSubj: true }, m[1]); // Call of the Ring
  if ((m = /^whenever you cast (?:a|an) (.*?)spell with mana value (\d+) or greater, (you may exile ~ from your graveyard\. (?:if|when) you do, .+)$/.exec(l))) return trig({ event: 'cast', scope: 'you', castFilter: m[1].trim() || null, castMvMin: +m[2], fromGy: true }, m[3]); // Kozilek's Return, Ugin's Binding
  if ((m = /^whenever (your commander|a commander you control) enters or attacks, (.+)$/.exec(l))) return trig(['etb', 'attacks'].map((event) => ({ event, scope: 'you', ...(m[1] === 'your commander' ? { commander: true } : { anyCommander: true }), ...(/\breturn (?:~|this card) from your graveyard\b/.test(m[2]) ? { fromGy: true } : {}) })), m[2]); // Tome of Legends, Norn's Choirmaster
  if ((m = /^whenever you put one or more \+1\/\+1 counters on ~, (.+)$/.exec(l))) { const t = trig({ event: 'countersPut', self: true }, m[1]); for (const e of t.effects) if (/\bthat many\b/.test(m[1]) && e.n === 'x') e.xCount = '@amount'; return t; } // Exemplar of Light, Chekov and McCoy
  // v1.122: City of Traitors — "When you play another land, sacrifice ~."
  if ((m = /^when(?:ever)? you play another land, (.+)$/.exec(l))) return trig({ event: 'landPlayed', scope: 'you', other: true }, m[1]);
  // v1.121: Gargos, Vicious Watcher — "Whenever a creature you control becomes the target of a spell, …".
  if ((m = /^whenever (.+?) becomes the target of a spell, (.+)$/.exec(l))) { const subj = parseSubject(m[1]); if (subj) return trig({ event: 'becameTargetSpell', ...subj }, m[2]); }
  // Goldspan Dragon (v1.84): "Whenever ~ attacks or becomes the target of a spell, …"
  if ((m = /^whenever ~ attacks or becomes the target of a spell, (.+)$/.exec(l))) return trig([{ event: 'attacks', self: true }, { event: 'becameTargetSpell', self: true }], m[1]);
  // The Gitrog Monster (v1.43): "Whenever one or more land cards are put into your graveyard from anywhere, …"
  if ((m = /^whenever one or more land cards are put into your graveyard from anywhere, (.+)$/.exec(l))) return trig({ event: 'landToGy', scope: 'you' }, m[1]);
  // Simic Ascendancy (v1.43): "Whenever one or more +1/+1 counters are put on a creature you control, …"
  if ((m = /^whenever one or more \+1\/\+1 counters are put on (a|another) creature you control, (.+)$/.exec(l))) return trig({ event: 'countersPut', scope: 'you', types: ['creature'], other: m[1] === 'another' }, m[2]);
  if ((m = /^whenever you put one or more \+1\/\+1 counters on another colorless creature, (.+)$/.exec(l))) return trig({ event: 'countersPut', scope: 'you', types: ['creature'], other: true, colorless: true }, m[1]);
  if ((m = /^whenever you attack with creatures with total power (\d+) or greater, (.+)$/.exec(l))) { const t = trig({ event: 'youAttack', scope: 'you' }, m[2]); t.effects.forEach((e) => { e.cond = { k: 'attackPower', min: +m[1] }; }); return t; }
  if ((m = /^when ~ dies or is put into exile from the battlefield, (.+)$/.exec(l))) return trig([{ event: 'dies', self: true }, { event: 'leaves', self: true, toZone: 'exile' }], m[1]);
  if ((m = /^when ~ enters untapped, (.+)$/.exec(l))) { const t = trig({ event: 'etb', self: true }, m[1]); t.effects.forEach((e) => { e.cond = { k: 'selfUntapped' }; }); return t; }
  if ((m = /^whenever (.+?) enters?(?: the battlefield)?(?: under your control)?, (.+)$/.exec(l))) {
    const subj = parseSubject(m[1] + (/under your control/.test(l.split(',')[0]) ? ' you control' : ''));
    if (subj) return trig({ event: 'etb', ...subj }, m[2]);
  }
  if ((m = /^whenever (.+?) (?:dies|die), (.+)$/.exec(l))) {
    const subj = parseSubject(m[1]);
    if (subj) return trig({ event: 'dies', ...subj, types: subj.types.length ? subj.types : ['creature'] }, m[2]);
  }
  if ((m = /^whenever (one or more )?(.+?) deals? combat damage to a player, (.+)$/.exec(l))) {
    const subj = parseSubject(m[2]);
    if (subj) return trig({ event: m[1] ? 'combatDamageOnce' : 'combatDamage', ...subj }, m[3]);
  }
  if ((m = /^whenever (one or more )?(.+?) attacks?, (.+)$/.exec(l))) {
    const subj = parseSubject(m[2]);
    if (subj) return trig({ event: m[1] && subj.scope === 'you' && !subj.subtype ? 'youAttack' : 'attacks', ...subj }, m[3]);
  }
  // ---- spells ----
  // Up the Beanstalk (v1.43): "When ~ enters and whenever you cast a spell with mana value 5 or greater, …"
  if ((m = /^when ~ enters and whenever you cast (?:an|a) (.*?)spell with mana value (\d+) or greater, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'cast', scope: 'you', castFilter: m[1].trim() || null, castMvMin: +m[2] }], m[3]);
  // v1.115: "Whenever an opponent casts their second spell each turn" (Monologue Tax), "Whenever you cast your second spell each
  // turn" (Flurry: Alphinaud, Eris, Aligned Heart, Stella Lee), "your third spell", "your first instant or sorcery spell each turn":
  // the nth matching spell that player cast this turn (the turn record).
  if ((m = /^whenever (you|an opponent|a player) casts? (?:your|their) (first|second|third|fourth|fifth) (.*?)spell each turn, (.+)$/.exec(l))) {
    const nth = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }[m[2]]; const f = m[3].trim();
    if (f && !/^(?:(?:non)?(?:creature|artifact|enchantment|instant|sorcery|planeswalker|legendary|white|blue|black|red|green|multicolored|colorless|kindred|outlaw)(?:,? or | and |, |\s|$))+$/.test(f + ' ')) return null;
    return trig({ event: 'cast', scope: m[1] === 'you' ? 'you' : m[1] === 'an opponent' ? 'opponent' : 'any', castFilter: f || null, nth }, m[4]);
  }
  if ((m = /^whenever (you|an opponent|a player) casts? (an|a|your first|their first) ?(.*?)spell( [^,]*)?, (.+)$/.exec(l))) {
    // v1.43: the words after "spell" used to be ignored; the common ones now count.
    const tail = (m[4] || '').trim(); const extra = {};
    let mm;
    if ((mm = /with mana value (\d+) or (greater|less)/.exec(tail))) extra[mm[2] === 'greater' ? 'castMvMin' : 'castMvMax'] = +mm[1];
    if ((mm = /with mana value (\d+) to (\d+)$/.exec(tail))) { extra.castMvMin = +mm[1]; extra.castMvMax = +mm[2]; } // v1.154
    if ((mm = /^(?:with|that has) (infect|cascade|flash|convoke|flying|morph|kicker|cycling|flashback|storm|affinity|prowess|devoid)$/.exec(tail))) extra.castKw = mm[1]; // v1.154: "a spell with cascade" (The First Doctor) used to mean any spell
    if (/from your hand/.test(tail)) extra.fromHand = true;
    // Reflections of Littjara: "Whenever you cast a spell of the chosen type" — only that type, not every spell.
    if (/of the chosen type/.test(tail)) extra.castChosen = true;
    if (/^from (?:your |a )?graveyard/.test(tail)) extra.castFromGy = true;
    if (/during each opponent's turn|during an opponent's turn/.test(tail)) extra.oppTurn = true;
    if (/during (?:each of )?your turns?$/.test(tail)) extra.myTurn = true;
    if (/each turn|during each (?:opponent's turn|of your turns)/.test(tail) && /first/.test(m[2])) /* v1.171 */ extra.firstEachTurn = true;
    // v1.155: "a spell that targets ~" (heroic) used to trigger on every spell. A tail that can't be read is a Manual step now.
    if ((mm = /^that targets (~|a creature you control|a creature|(?:one or more|a permanent or player|a permanent|one or more creatures) ?(?:you control)?|~ or [a-z ]+)$/.exec(tail))) { const w = mm[1].trim(); if (w === '~') extra.castAt = 'self'; else if (/^(?:a creature|one or more creatures) you control$/.test(w)) extra.castAt = 'yourCreature'; else if (w === 'a creature' || w === 'one or more creatures') extra.castAt = 'creature'; else if (w === 'a permanent you control') extra.castAt = 'yourPermanent'; else if (w === '~ or another creature you control') extra.castAt = 'yourCreature'; else return null; }
    else if (/^that targets (?:one or more permanents|a permanent)$/.test(tail)) extra.castAt = 'permanent';
    else if ((mm = /^that targets only (~|a single creature you control)$/.exec(tail))) { extra.castAt = mm[1] === '~' ? 'self' : 'yourCreature'; extra.castAtOnly = true; }
    else if (/^that targets a creature (?:you don't control|an opponent controls)$/.test(tail)) extra.castAt = 'theirCreature';
    else if (/^from exile$/.test(tail)) extra.castFrom = 'exile';
    else if (/^from (?:your|the top of your) library$/.test(tail)) extra.castFrom = 'library';
    else if (/^of the chosen colou?r$/.test(tail)) extra.castChosenColor = true;
    else if (/^from anywhere other than your hand$/.test(tail)) extra.notFromHand = true;
    else if (/^that has an adventure$/.test(tail)) extra.castAdventure = true;
    else if (/^with \{x\} in its mana cost(?: each turn)?$/.test(tail)) extra.castX = true;
    else if ((mm = /^with power (\d+) or greater$/.exec(tail))) extra.castPow = +mm[1];
    else if (/^other than (?:your first spell|the first spell you cast) each turn$/.test(tail)) extra.notFirstCast = true;
    else if (tail && !Object.keys(extra).length && !/^(?:each turn|this turn)$/.test(tail)) return null;
    return trig({ event: 'cast', scope: m[1] === 'you' ? 'you' : m[1] === 'an opponent' ? 'opponent' : 'any', castFilter: m[3].trim() || null, ...extra }, m[5]);
  }
  if ((m = /^whenever you draw a card, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'you' }, m[1]);
  // v1.115: only the second (third …) card you draw this turn, not every card (was every draw before).
  if ((m = /^whenever (you|an opponent|a player) draws? (?:your|their) (second|third|fourth|fifth) card each turn, (.+)$/.exec(l))) return trig({ event: 'draw', scope: m[1] === 'you' ? 'you' : m[1] === 'an opponent' ? 'opponent' : 'any', nth: { second: 2, third: 3, fourth: 4, fifth: 5 }[m[2]] }, m[3]);
  // v1.115: Elrond, Moon-Reader — "Whenever you activate an ability of a creature, …" (mana abilities too); "an ability of an artifact".
  if ((m = /^whenever you activate an ability of (?:a|an) (creature|artifact|land|permanent)(?: you control)?, (.+)$/.exec(l))) return trig({ event: 'abilityActivated', scope: 'you', ...(m[1] !== 'permanent' ? { types: [m[1]] } : {}) }, m[2]);
  // v1.115: "Whenever you gain life for the first time each turn" (Vanguard Seraph): only the first life gain of the turn.
  if ((m = /^whenever you gain life for the first time each turn, (.+)$/.exec(l))) return trig({ event: 'gainLife', scope: 'you', firstTime: true }, m[1]);
  // v1.115: "Whenever one or more land cards are put into your graveyard from anywhere for the first time each turn" (Crawling Sensation).
  if ((m = /^whenever one or more land cards are put into your graveyard from anywhere for the first time each turn, (.+)$/.exec(l))) return trig({ event: 'landToGy', scope: 'you', firstTime: true }, m[1]);
  // v1.115: "Whenever you discard one or more nonland cards for the first time each turn" (Veronica, Dissident Scribe).
  if ((m = /^whenever you discard one or more ((?:non)?[a-z]+ )?cards for the first time each turn, (.+)$/.exec(l))) return trig({ event: 'discarded', scope: 'you', firstTurn: true, ...(m[1] ? { cardIs: [m[1].trim()] } : {}) }, m[2]);
  // v1.115: "Whenever a creature dealt damage by ~ this turn dies" (Sengir Vampire, Vein Drinker, Vampiric Dragon).
  if ((m = /^whenever a creature dealt damage by ~ this turn dies, (.+)$/.exec(l))) return trig({ event: 'dies', types: ['creature'], dmgBySelf: true }, m[1]);
  // v1.115: "Whenever ~ attacks for the first time each turn" — only its first attack this turn (extra combats).
  // An intervening "if" (603.4) covers the whole ability (Scourge of the Throne: no extra combat unless it attacks the player with the most life).
  if ((m = /^whenever ~ attacks for the first time each turn, (.+)$/.exec(l))) { const t = trig({ event: 'attacks', self: true, firstAttack: true }, m[1]); const im = /^if ([^,]+), /.exec(m[1]); const ic = im && parseCond(im[1]); if (ic) t.effects.forEach((e) => { if (!e.cond) e.cond = ic; }); return t; }
  // Smothering Tithe (v1.84)
  if ((m = /^whenever an opponent draws a card, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'opponent' }, m[1]);
  if ((m = /^whenever you gain life, (.+)$/.exec(l))) return trig({ event: 'gainLife', scope: 'you' }, m[1]);
  if ((m = /^whenever you (?:activate a boast ability|boast), (.+)$/.exec(l))) return trig({ event: 'boast', scope: 'you' }, m[1]);
  // Kothophed: "Whenever a permanent owned by another player is put into a graveyard from the battlefield, …"
  if ((m = /^whenever a permanent owned by another player is put into a graveyard from the battlefield, (.+)$/.exec(l))) return trig({ event: 'toGy', ownerOther: true }, m[1]);
  // Exquisite Blood: "Whenever an opponent loses life, you gain that much life."
  if ((m = /^whenever (an opponent|a player|you) loses? life, (.+)$/.exec(l))) return trig({ event: 'loseLife', scope: m[1] === 'you' ? 'you' : m[1] === 'an opponent' ? 'opponent' : 'any' }, m[2]);
  // v1.158: a cycled card is discarded too, so "cycle or discard" is the discard event; plain "discard" was only seen when cycling before.
  if ((m = /^whenever you (cycle|discard|cycle or discard) (?:a|another) card, (.+)$/.exec(l))) return trig({ event: m[1] === 'cycle' ? 'cycled' : 'discarded', scope: 'you' }, m[2]);
  // The Ring (v1.66): "Whenever the Ring tempts you, …" (Nazgûl, Call of the Ring, Frodo…).
  if ((m = /^whenever the ring tempts you, (.+)$/.exec(l))) return trig({ event: 'ringTempts', scope: 'you' }, m[1]);
  // Mirkwood Bats (v1.84): "Whenever you create or sacrifice a token, …" (a token entering under your control = one you created).
  if ((m = /^whenever you (create|sacrifice|create or sacrifice) (?:a|one or more) tokens?, (.+)$/.exec(l))) return trig([...(/create/.test(m[1]) ? [{ event: 'etb', scope: 'you', token: true }] : []), ...(/sacrifice/.test(m[1]) ? [{ event: 'sacrificed', scope: 'you', token: true }] : [])], m[2]);
  if ((m = /^whenever you sacrifice (?:a|an|another|one or more) (.+?), (.+)$/.exec(l))) {
    const real = /^nontoken /.test(m[1]) ? { nontoken: true } : {}; const mine = / during your turn$/.test(m[1]); if (mine) real.yourTurn = true; let w = m[1].replace(/ during your turn$/, '').replace(/^nontoken /, '').replace(/s$/, '').replace(/ tokens?$/, ''); // v1.167: "nontoken" was read as part of the type, so these never triggered
    const TYPES = ['creature', 'artifact', 'enchantment', 'land', 'permanent', 'planeswalker'];
    // "an artifact or creature" (Ravenous Squirrel): either type; "a Clue or Food" (Astrid Peth): either subtype.
    const two = /^([a-z]+) or ([a-z]+)$/.exec(w);
    if (two && TYPES.includes(two[1]) && TYPES.includes(two[2])) return trig({ event: 'sacrificed', scope: 'you', types: [two[1], two[2]], ...real, other: /another/.test(l) }, m[2]);
    if (two) w = `${two[1]}|${two[2]}`;
    return trig({ event: 'sacrificed', scope: 'you', ...real, ...(TYPES.includes(w) ? (w === 'permanent' ? {} : { types: [w] }) : { subtype: w }), other: /another/.test(l) }, m[2]);
  }
  return trigger112(l);
}

// ---- v1.112: simple precon trigger wordings ----
function trigger112(l) {
  let m; let subj;
  // "Whenever ~ deals damage to an opponent, …" (Charnelhoard Wurm, Looter il-Kor); "Whenever ~ deals damage, …" (Phantom Nishoba).
  if ((m = new RegExp(`^whenever ${SELF} deals damage to an opponent, (.+)$`).exec(l))) return trig({ event: 'dealsDamagePlayer', self: true, toOpp: true }, m[1]);
  if ((m = new RegExp(`^whenever ${SELF} deals damage, (.+)$`).exec(l))) return trig({ event: 'dealsDamage', self: true }, m[1]);
  if ((m = /^whenever (?:enchanted|equipped) creature deals (combat )?damage, (.+)$/.exec(l))) return trig({ event: 'dealsDamage', attached: true, ...(m[1] ? { combat: true } : {}) }, m[2]); // v1.132: Spirit Link, Armadillo Cloak
  if (/^when enchanted land becomes tapped, destroy it$/.test(l)) return trig({ event: 'tapped', attached: true }, 'destroy enchanted land'); // v1.132: Blight
  // v1.133: Contaminated Ground, Corrupted Roots — "Whenever enchanted land becomes tapped, its controller loses 2 life."
  if ((m = /^whenever enchanted land becomes tapped, its controller loses (\d+) life$/.exec(l))) return { ...trig({ event: 'tapped', attached: true }, 'gain 0 life'), effects: [{ type: 'loseLife', n: +m[1], who: 'attachedCtl' }], unhandled: [] };
  // v1.133: Curiosity, Keen Sense — "Whenever enchanted creature deals damage to an opponent, you may draw a card."
  if ((m = /^whenever (?:enchanted|equipped) creature deals damage to an opponent, (.+)$/.exec(l))) return trig({ event: 'dealsDamagePlayer', attached: true, toOpp: true }, m[1]);
  // v1.133: Frozen Solid, Mire Blight — "When enchanted creature is dealt damage, destroy it."
  if (/^when(?:ever)? enchanted creature is dealt damage, destroy it$/.test(l)) return trig({ event: 'dealtDamage', attached: true }, 'destroy enchanted creature');
  // v1.133: Fog Elemental — "When ~ attacks or blocks, sacrifice it at end of combat."
  if (/^when(?:ever)? ~ blocks a creature, destroy that creature and ~$/.test(l)) return { ...trig({ event: 'blocks', self: true }, 'destroy ~'), effects: [{ type: 'destroyThatCombatant' }, { type: 'destroySelf' }] }; // v1.135: Alaborn Zealot, Loyal Sentry
  if (/^when ~ attacks or blocks, return it to its owner's hand at end of combat\.(?: \(return it only if it's on the battlefield\.\))?$|^when ~ attacks or blocks, return it to its owner's hand at end of combat$/.test(l)) return trig([{ event: 'attacks', self: true }, { event: 'blocks', self: true }], 'return ~ to its owner\'s hand at end of combat'); // v1.135: Phantom Whelp
  if (/^when ~ attacks or blocks, sacrifice it at end of combat$/.test(l)) return trig([{ event: 'attacks', self: true }, { event: 'blocks', self: true }], 'sacrifice ~ at end of combat');
  // v1.133: Acid-Spewer Dragon & co. — "When ~ is turned face up, put a +1/+1 counter on each other Dragon creature you control."
  // ---- v1.157 ----
  if ((m = /^when ~ enters or is turned face up, (.+)$/.exec(l))) return trig([{ event: 'etb', self: true }, { event: 'turnedFaceUp', self: true }], m[1]); // Gadget Technician
  if ((m = /^whenever (?:~ or )?(another )?(creature|permanent) you control is turned face up, (.+)$/.exec(l))) { const cr = /^if it's a creature, /.test(m[3]); const t = trig({ event: 'turnedFaceUp', scope: 'you', types: cr || m[2] === 'creature' ? ['creature'] : [], ...(m[1] && !/^whenever ~ or/.test(l) ? { other: true } : {}) }, m[3].replace(/^if it's a creature, /, '')); for (const e of t.effects) if (e.type === 'counters' && (e.onPrev || e.who === 'self') && /\bon it\b/.test(m[3])) { delete e.onPrev; e.who = 'subject'; } return t; } // Printlifter Ooze, Salt Road Ambushers
  if ((m = /^when ~ becomes plotted, (.+)$/.exec(l))) return trig({ event: 'plotted', self: true }, m[1]); // Aloe Alchemist
  if ((m = /^when ~ is turned face up, (.+)$/.exec(l))) return trig({ event: 'turnedFaceUp', self: true }, m[1]);
  if ((m = new RegExp(`^whenever ${SELF} deals combat damage to an opponent, (.+)$`).exec(l))) return trig({ event: 'combatDamage', self: true, toOpp: true }, m[1]);
  // "Whenever a player draws a card, …" (Spiteful Visions)
  if ((m = /^whenever a player draws a card, (.+)$/.exec(l))) return trig({ event: 'draw', scope: 'any' }, m[1]);
  // "Whenever a player sacrifices a permanent / another permanent / a creature, …" (Mayhem Devil, Mazirek, Thraximundar)
  if ((m = /^whenever a player sacrifices (a|an|another) (permanent|creature|artifact|land|enchantment), (.+)$/.exec(l))) return trig({ event: 'sacrificed', scope: 'any', ...(m[2] === 'permanent' ? {} : { types: [m[2]] }), ...(m[1] === 'another' ? { other: true } : {}) }, m[3]);
  // "Whenever a land enters under an opponent's control, …" (Shattered Angel, Nightshade Harvester)
  if ((m = /^whenever (an? [a-z ]+?) enters under an opponent's control, (.+)$/.exec(l)) && (subj = parseSubject(m[1]))) return trig({ event: 'etb', ...subj, scope: 'opponent' }, m[2]);
  // "Whenever an enchantment you control is put into a graveyard from the battlefield, …" (Starfield Mystic, Marionette Master)
  if ((m = /^whenever (~ or another [a-z ]+?|an? [a-z ]+?) is put into a graveyard from the battlefield( or is put into exile from the battlefield)?, (.+)$/.exec(l)) && (subj = parseSubject(m[1]))) {
    const base = { ...subj, types: subj.types.length ? subj.types : ['permanent'] };
    const on = [{ event: 'toGy', ...base }]; if (m[2]) on.push({ event: 'leaves', ...base, toZone: 'exile' });
    if (subj.includeSelf) { on.push({ event: 'toGy', self: true }); if (m[2]) on.push({ event: 'leaves', self: true, toZone: 'exile' }); }
    return trig(on, m[3]);
  }
  // "Whenever a creature with a -1/-1 counter on it dies, …" (The Scorpion God), "… an opponent controls with a -1/-1 counter on it".
  if ((m = /^whenever (a creature(?: an opponent controls| you control)?) with a -1\/-1 counter on it dies, (.+)$/.exec(l)) && (subj = parseSubject(m[1]))) return trig({ event: 'dies', ...subj, types: ['creature'], withM1M1: true }, m[2]);
  // "Whenever a creature attacks one of your opponents, …" (Calculating Lich)
  if ((m = /^whenever a creature attacks one of your opponents, (.+)$/.exec(l))) return trig({ event: 'attacks', scope: 'any', types: ['creature'], attacksOpp: true }, m[1]);
  // "Whenever a land card is put into your graveyard from anywhere" (Skola Grovedancer), "Whenever a card is put into an
  // opponent's graveyard from anywhere" (Vulturous Zombie): one trigger per card.
  if ((m = /^whenever (a|an) ([a-z]+ )?card is put into (your|an opponent's) graveyard from anywhere, (.+)$/.exec(l)) && (!m[2] || TYPE_WORDS.includes(m[2].trim()))) return trig({ event: 'cardToGy', scope: m[3] === 'your' ? 'you' : 'opponent', ...(m[2] ? { types: [m[2].trim()] } : {}) }, m[4]);
  // "Whenever you discard a creature card, …" (Bone Miser, Wharf Infiltrator); "Whenever an opponent discards a card" (Sangromancer).
  if ((m = /^whenever (you|an opponent|a player) discards? (a|an) ((?:non)?[a-z]+(?:, non[a-z]+)? )?card, (.+)$/.exec(l))) {
    const f = (m[3] || '').trim(); const ws = f ? f.split(/, /) : [];
    if (!ws.every((w) => ['creature', 'land', 'artifact', 'enchantment', 'instant', 'sorcery', 'noncreature', 'nonland', 'nonartifact'].includes(w))) return null;
    return trig({ event: 'discarded', scope: m[1] === 'you' ? 'you' : m[1] === 'an opponent' ? 'opponent' : 'any', ...(ws.length ? { cardIs: ws } : {}) }, m[4]);
  }
  // "Whenever you surveil, …" (Dimir Spybug, Mirko); "… for the first time each turn" (Whispering Snitch).
  if ((m = /^whenever you surveil( for the first time each turn)?, (.+)$/.exec(l))) { const t = trig({ event: 'surveil', scope: 'you' }, m[2]); if (m[1]) t.oncePerTurn = true; return t; }
  // "Whenever a +1/+1 counter is put on ~, …" (Fathom Mage): once for each counter.
  if ((m = new RegExp(`^whenever a \\+1/\\+1 counter is put on ${SELF}, (.+)$`).exec(l))) return trig({ event: 'countersPut', self: true, each: true }, m[1]);
  return null;
}

// The abilities inside quotes in "Sliver creatures you control have '{T}: Add one mana of any color.'", parsed as if
// printed on the creature that gets them. null if any part isn't understood.
const grantCache = new Map();
export const outlastAbility = (cost) => { const g = grantedAbilities(`${cost.toUpperCase()}, {T}: Put a +1/+1 counter on ~. Activate only as a sorcery.`); return g?.activated[0] ? { ...g.activated[0], outlast: true } : null; };
export function grantedAbilities(text) {
  const t = text.replace(/\bthis (?:creature|permanent|artifact|token)\b/g, '~').replace(/^(.)/, (c) => c.toUpperCase());
  if (grantCache.has(t)) return grantCache.get(t);
  let out = null;
  try {
    const d = makeDef({ name: 'Granted ability', oracle_text: t, type_line: 'Creature', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], power: '0', toughness: '0', legalities: {} }, { noOverride: true });
    const un = [...(d.unhandledStatic || []), ...d.triggers.flatMap((x) => x.unhandled || []), ...d.activated.flatMap((x) => x.unhandled || [])];
    if (!un.length && !d.spell && (d.triggers.length || d.activated.length || d.mana.length || d.statics.length)) out = { triggers: d.triggers, activated: d.activated, mana: d.mana, keywords: d.statics.filter((x) => x.kind === 'selfKeyword').flatMap((x) => x.keywords), statics: d.statics.filter((x) => x.kind !== 'selfKeyword'), text: t };
  } catch { out = null; }
  grantCache.set(t, out);
  return out;
}
// v1.114: the clauses of "Equipped creature …" / "Enchanted creature …" (null unless every clause is understood).
function attachedClauses(l) {
  const m = /^(?:equipped creature|enchanted (?:creature|land|permanent|artifact)) (.+)$/.exec(l); if (!m) return null;
  const parts = []; let cur = ''; let q = false; const body = m[1].replace(/power and toughness/g, 'power&toughness');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') q = !q;
    if (!q) { const sep = /^(?:,? and |, )/.exec(body.slice(i)); if (sep) { parts.push(cur); cur = ''; i += sep[0].length - 1; continue; } }
    cur += ch;
  }
  parts.push(cur);
  const st = { kind: 'attached', p: 0, t: 0, keywords: [] }; let verb = null; let mm;
  for (let c of parts.map((x) => x.trim().replace(/,$/, '')).filter(Boolean)) {
    if ((mm = /^gets ([+-]\d+)\/([+-]\d+)$/.exec(c))) { st.p += +mm[1]; st.t += +mm[2]; verb = 'gets'; continue; }
    if (c === "can't be blocked") { st.keywords.push('unblockable'); verb = null; continue; }
    if (c === "can't block") { st.keywords.push('cantblock'); verb = null; continue; }
    if (c === "can't be sacrificed") { st.noSac = true; verb = null; continue; } // v1.163: Assault Suit
    if (c === "can't attack you or planeswalkers you control" || c === "can't attack you") { st.noAttackYou = true; verb = null; continue; } // v1.154: the Vows
    if ((mm = /^is (?:a|an) ([a-z]+) in addition to its other types$/.exec(c))) { (st.addSub ||= []).push(mm[1]); verb = null; continue; }
    if ((mm = /^(?:has )?base power&toughness (\d+)\/(\d+)$/.exec(c))) { st.base = [+mm[1], +mm[2]]; verb = null; continue; }
    if ((mm = /^can't be blocked by creatures with power (\d+) or less$/.exec(c))) { st.keywords.push('evade:' + mm[1]); verb = null; continue; }
    if ((mm = /^loses ([a-z ,]+)$/.exec(c)) && kwList(mm[1]).length) { (st.loseKw ||= []).push(...kwList(mm[1])); verb = 'loses'; continue; }
    if ((mm = /^(?:has|have) (.+)$/.exec(c))) { verb = 'has'; c = mm[1]; }
    else if (verb === 'loses' && kwList(c).length) { st.loseKw.push(...kwList(c)); continue; }
    else if (verb !== 'has') return null;
    if ((mm = /^"(.+)"$/.exec(c))) {
      const gr = grantedAbilities(mm[1].replace(/[.,]$/, '') + '.');
      if (!gr || gr.keywords?.length) return null;
      st.abilities = st.abilities ? null : gr; if (!st.abilities) return null; continue;
    }
    if ((mm = /^ward \{(\d+)\}$/.exec(c))) { st.keywords.push('ward'); st.ward = +mm[1]; continue; }
    if (c === 'nonbasic landwalk') { st.keywords.push('nonbasic landwalk'); continue; }
    if (c === "protection from each color that's not in your commander's color identity") { st.keywords.push('prot:nonCI'); continue; } // Commander's Plate
    const g = parseGrant(c); if (!g || g.choice || g.protChoice || g.p !== '+0' || g.t !== '+0' || !g.keywords.length) return null;
    st.keywords.push(...g.keywords);
  }
  return st.noAttackYou || st.noSac || st.p || st.t || st.keywords.length || st.addSub || st.loseKw || st.abilities || st.base ? st : null;
}
// v1.172 (fixer A): "+N/+N", "have flying", 'have "…"' — anything not fully understood returns null (Manual step).
function pairGive(what) {
  let m; const st = { kind: 'pairGive', p: 0, t: 0, keywords: [] };
  if ((m = /^\+(\d+)\/\+(\d+)(?: and (have .+))?$/.exec(what))) { st.p = +m[1]; st.t = +m[2]; if (!m[3]) return st; what = m[3]; }
  if ((m = /^have "(.+?)"$/.exec(what))) { const g = grantedAbilities(m[1]); return g && !g.statics?.length && !g.keywords?.length ? { ...st, grant: g } : null; }
  if ((m = /^have protection from ([a-z]+)$/.exec(what)) && isSubtype(singularSub(m[1]))) return { ...st, keywords: ['protection', `prot:sub:${singularSub(m[1])}`] };
  const g = /^have (.+)$/.exec(what) && parseGrant(what.slice(5)); return g && g.keywords.length && !g.choice && !g.protChoice && g.p === '+0' ? { ...st, keywords: g.keywords } : null;
}
function singularSub(w) { for (const s of [w, w.replace(/s$/, ''), w.replace(/ies$/, 'y'), w.replace(/ves$/, 'f'), w.replace(/men$/, 'man')]) if (isSubtype(s)) return s; return w; }
function parseStatic(l) {
  l = l.replace(/\.$/, '');
  let m;
  // v1.136: "… get +1/+1 and have flying, trample, and ward {2}" (Megazord): ward ends a keyword list — read the rest, then add ward.
  // v1.142: also ward alone after a pump — "Other Zords you control get +1/+1 and have ward {2}" (Mastodon Zord).
  if ((m = /^(.+ get [+-]\d+\/[+-]\d+) and have ward \{(\d+)\}$/.exec(l))) {
    const r = parseStatic(m[1]); const arr = [].concat(r || []);
    if (arr.length && arr.every((x) => x.kind === 'anthem' && !x.unhandled)) { for (const x of arr) { x.keywords = [...(x.keywords || []), 'ward']; x.ward = +m[2]; } return r; }
  }
  if ((m = /^(.+ (?:have|has) [a-z ,]+?),? and ward \{(\d+)\}$/.exec(l))) {
    const r = parseStatic(m[1]); const arr = [].concat(r || []);
    if (arr.length && arr.every((x) => x.kind === 'anthem' && !x.unhandled)) { for (const x of arr) { x.keywords = [...(x.keywords || []), 'ward']; x.ward = +m[2]; } return r; }
  }
  if ((m = /^(other )?creatures you control of the chosen colou?r get ([+-]\d+)\/([+-]\d+)(?: and have ([a-z ,]+))?$/.exec(l))) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', chosenColor: true, ...(m[1] ? { other: true } : {}) }, p: +m[2], t: +m[3], keywords: kwList(m[4]) }; // v1.155: Heraldic Banner
  if ((m = /^each other colorless creature you control has bloodthirst (\d+)$/.exec(l))) return { kind: 'grantBloodthirst', n: +m[1] }; // v1.155: Twins of Discord
  if (/^once each turn, you may cast a spell with mana value less than or equal to the number of elves and faeries you control from among cards exiled with ~ this turn without paying its mana cost$/.test(l)) return { kind: 'castExiledTurn', count: 'elves and faeries you control' }; // Maralen, Fae Ascendant
  // ---- v1.154 ----
  if ((m = /^(?:lieutenant — )?as long as you control your commander, (~ gets .+?) and ((?:other )?creatures you control (?:have [a-z ,]+|get \+\d+\/\+\d+(?: and have [a-z ,]+)?))$/.exec(l))) { const a = parseStatic(`as long as you control your commander, ${m[1]}`); const b = parseStatic(`as long as you control your commander, ${m[2]}`); if (a && b) return [].concat(a, b); } // Angelic Field Marshal
  if ((m = /^creatures you control that are enchanted or equipped (have|get) (.+)$/.exec(l))) { const r = parseStatic(`equipped creatures you control ${m[1]} ${m[2]}`); if (r?.kind === 'anthem' && r.filter?.equipped) { const f = { ...r.filter, equippedOrEnchanted: true }; delete f.equipped; return { ...r, filter: f }; } } // Halvar
  if (/^you may activate abilities of creatures you control as though those creatures had haste$/.test(l)) return { kind: 'abilityHaste' }; // Thousand-Year Elixir, Tyvar
  if (/^whenever you tap a land for mana, add one mana of any type that land produced$/.test(l)) return { kind: 'yourManaFlare' }; // Mirari's Wake, Zendikar Resurgent
  if ((m = /^(?:metalcraft — )?equipment you control have equip (\{\d+\})(?: as long as (.+))?$/.exec(l)) && (!m[2] || parseCond(m[2]))) return { kind: 'grantEquip', cost: m[1], ...(m[2] ? { cond: parseCond(m[2]) } : {}) }; // Puresteel Paladin
  if (/^during your turn, you may activate equip abilities any time you could cast an instant$/.test(l)) return { kind: 'equipInstant' }; // Forge Anew
  if (/^you may pay \{0\} rather than pay the equip cost of the first equip ability you activate during each of your turns$/.test(l)) return { kind: 'equipFreeFirst' };
  if (/^if a triggered ability of a colorless spell you control or another colorless permanent you control triggers, that ability triggers an additional time$/.test(l)) return { kind: 'colorlessTwice' }; // Echoes of Eternity
  if (/^as long as ~ is equipped, if an ability of ~ or an equipment attached to it triggers, that ability triggers an additional time$/.test(l)) return { kind: 'equippedTwice' }; // Cloud
  if (/^you can't lose the game and your opponents can't win the game$/.test(l)) return { kind: 'cantLose' }; // Platinum Angel
  if (/^equipped creature has flying and "you can't lose the game and your opponents can't win the game\.?"$/.test(l)) return [{ kind: 'attached', p: 0, t: 0, keywords: ['flying'] }, { kind: 'cantLose', whileAttached: true }]; // Cloudsteel Kirin
  if (/^equipped creature has base power and toughness x\/x, where x is your life total$/.test(l)) return { kind: 'attached', p: 0, t: 0, keywords: [], base: '@life' }; // Aettir and Priwen
  if ((m = /^~ has all activated abilities of all ([a-z]+) cards in your graveyard$/.exec(l))) return { kind: 'gyAbilities', sub: PLURALS[m[1]] || m[1] }; // Thranduil
  if ((m = /^during each of your turns, you may cast one ([a-z ]+?) spell with mana value (\d+) or less from your graveyard$/.exec(l))) return { kind: 'castFromGyOnce', filter: m[1], maxMv: +m[2] }; // Lurrus
  if ((m = /^you may cast (white|blue|black|red|green|colorless) creature spells as though they had flash$/.exec(l))) return { kind: 'flashFor', castFilter: `${m[1]} creature` }; // Yeva
  // v1.126: Long-Lost Lances — "During your turn, creatures you control that are equipped have first strike and vigilance."
  // → "As long as it's your turn, equipped creatures you control have …" (a group that gets or has something, during your turn).
  l = l.replace(/^((?:during your turn, )?)((?:other )?creatures you control) that are (equipped|enchanted|tapped|untapped|attacking) (?=(?:have|get) )/, (z, pre, g, st) => `${pre}${st} ${g} `)
    .replace(/^during your turn, (?=(?:other )?(?:[a-z]+ )?creatures you control (?:have|get) )/, "as long as it's your turn, ");
  // v1.114: "As long as ~ is attached to a creature, your opponents can't cast spells during your turn" (Conqueror's Flail),
  // "As long as ~ is untapped, creatures can't attack you …unless their controller pays {1}…": the same ability, only while the condition holds.
  if ((m = /^as long as ([^,]+), (.+)$/.exec(l))) { const c = parseCond(m[1]); const r = c && /^(?:your opponents can't cast spells during your turn|creatures can't attack you)/.test(m[2]) ? parseStatic(m[2]) : null; if (r && !Array.isArray(r) && !r.cond && ['noOppCastMyTurn', 'attackTax'].includes(r.kind)) return { ...r, cond: c }; }
  // v1.114: Thunderstaff — "[As long as ~ is untapped, ]if a creature would deal combat damage to you, prevent 1 of that damage."
  if ((m = /^(?:as long as ([^,]+), )?if a (creature|source) would deal (combat )?damage to you, prevent (\w+) of that damage$/.exec(l))) { const c = m[1] ? parseCond(m[1]) : null; if (!m[1] || c) return { kind: 'preventToYou', n: wordToNum(m[4], 1), creature: m[2] === 'creature', combat: !!m[3], ...(c ? { cond: c } : {}) }; }
  // v1.114: Thoughtbound Phantasm "As long as ~ has three or more +1/+1 counters on it, it can attack as though it didn't have defender."
  if ((m = /^as long as (.+?), (?:~|it) can attack as though it didn't have defender$/.exec(l))) { const c = parseCond(m[1]); if (c) return { kind: 'selfIf', p: 0, t: 0, keywords: ['attacksDespiteDefender'], cond: c }; }
  // v1.114: Krark's Thumb; Pixie Guide / Barbarian Class ("… roll that many dice plus one and ignore the lowest roll").
  if (/^if you would flip a coin, instead flip two coins and ignore one$/.test(l)) return { kind: 'krarkThumb' };
  if (/^if you would roll one or more dice, instead roll that many dice plus one and ignore the lowest roll$/.test(l)) return { kind: 'extraDie' };
  // v1.113: "You have hexproof." (Leyline of Sanctity, Metropolis Reformer); "You have shroud." (Ivory Mask).
  // v1.165: Avatar of Slaughter — "All creatures have double strike and attack each combat if able." (two always-on abilities in one sentence)
  if ((m = /^(.+?) (have|has) ([a-z ]+?) and (attacks?) each combat if able$/.exec(l))) { const a = parseStatic(`${m[1]} ${m[2]} ${m[3]}`); const b = parseStatic(`${m[1]} ${m[4]} each combat if able`); if (a && b && ![].concat(a, b).some((z) => z.unhandled)) return [...[].concat(a), ...[].concat(b)]; }
  if (/^while voting, you (?:get an additional vote|may vote an additional time)$/.test(l)) return { kind: 'extraVote' }; // v1.165: Brago's Representative, Ballot Broker
  if (/^you have hexproof$/.test(l)) return { kind: 'playerHexproof', youHexproof: true };
  // v1.165: Shalai, Voice of Plenty — "You, planeswalkers you control, and other creatures you control have hexproof." (also "You and other creatures you control …", "You and permanents you control …")
  if ((m = /^you(?:,| and) (.+?) have (hexproof|shroud|indestructible)$/.exec(l)) && m[2] === 'hexproof') { const parts = m[1].replace(/,? and /g, ', ').split(/, /); const out = [{ kind: 'playerHexproof', youHexproof: true }]; for (const q of parts) { const r = parseStatic(`${q} have ${m[2]}`); if (!r || [].concat(r).some((z) => z.unhandled || z.kind !== 'anthem')) return null; out.push(...[].concat(r)); } return out; }
  if (/^you have shroud$/.test(l)) return { kind: 'playerShroud', youShroud: true };
  // ---- Sliver Swarm / Turtle Power! review (v35) ----
  if (/^each nonland permanent you control is all colors$/.test(l)) return { kind: 'allColors' };
  if (/^~ is all colors$/.test(l)) return { kind: 'selfAllColors' };
  // Kira, Great Glass-Spinner
  if (/^creatures you control have "whenever (?:~|this creature) becomes the target of a spell or ability for the first time each turn, counter that spell or ability\.?"$/.test(l)) return { kind: 'kira' };
  // Rivaz of the Claw
  if ((m = /^once during each of your turns, you may cast an? ([a-z ]+?) spell from your graveyard$/.exec(l))) return { kind: 'castFromGyOnce', filter: m[1] };
  // The World Tree
  if ((m = /^as long as you control (\w+) or more lands, lands you control have "\{t\}: add one mana of any color\.?"$/.exec(l))) return { kind: 'landsAnyColor', minLands: wordToNum(m[1], 6) };
  // "All Sliver creatures have poisonous 1" (Virulent Sliver): each one gets the poisonous trigger.
  if ((m = /^(?:all )?(.+?) have poisonous (\d+)(?: \(.*)?$/.exec(l))) { const f = parseGroup(m[1]); const gr = f && grantedAbilities(`Whenever ~ deals combat damage to a player, that player gets ${m[2]} poison counter${m[2] === '1' ? '' : 's'}.`); if (gr) return { kind: 'groupGrant', filter: f, grant: gr }; }
  if ((m = /^(?:all )?(.+?) have afflict (\d+)$/.exec(l))) { const f = parseGroup(m[1]); const gr = f && grantedAbilities(`Whenever ~ becomes blocked, defending player loses ${m[2]} life.`); if (gr) return { kind: 'groupGrant', filter: f, grant: gr }; }
  if ((m = /^whenever (?:a |an )?(.+?) becomes the target of a spell or ability an opponent controls, counter that spell or ability unless its controller pays \{(\d+)\}$/.exec(l))) { const f = parseGroup(m[1]); if (f) return { kind: 'targetTax', filter: f, n: +m[2] }; }
  if ((m = /^the "legend rule" doesn't apply to (.+?) you control$/.exec(l))) return { kind: 'noLegendRule', subtype: m[1].replace(/s$/, '') };
  if ((m = /^each (\w+) creature card in your graveyard has encore \{x\}, where x is its mana value$/.exec(l))) return { kind: 'grantEncore', subtype: m[1] };
  if ((m = /^each (\w+) spell you cast has replicate\. the replicate cost is equal to its mana cost$/.exec(l))) return { kind: 'grantReplicate', subtype: m[1] };
  if ((m = /^(any player|you) may cast (\w+) spells as though they had flash$/.exec(l))) return { kind: 'flashFor', subtype: m[2].replace(/s$/, ''), any: m[1] === 'any player' };
  // v1.126: Sigarda's Aid — "You may cast Aura and Equipment spells as though they had flash."
  if ((m = /^(any player|you) may cast (\w+) and (\w+) spells as though they had flash$/.exec(l))) return { kind: 'flashFor', subtype: m[2].replace(/s$/, ''), subtypes: [m[2], m[3]].map((w) => w.replace(/s$/, '')), any: m[1] === 'any player' };
  if (/^you may cast creature spells of the chosen type from the top of your library$/.test(l)) return { kind: 'castFromTop', chosen: true, types: ['creature'] };
  if (/^you may look at the top card of your library any time$/.test(l)) return { kind: 'lookTop' };
  // Dracogenesis (v1.43): "You may cast Dragon spells without paying their mana costs."
  if ((m = /^you may cast ([a-z]+) spells without paying their mana costs$/.exec(l))) return { kind: 'freeCastType', subtype: m[1] };
  // Thalia and The Gitrog Monster: "Creatures and nonbasic lands your opponents control enter tapped."
  if (/^creatures and nonbasic lands your opponents control enter tapped$/.test(l)) return { kind: 'oppEnterTapped' };
  // ---- Captain America, Team Leader deck (v1.110) ----
  // Spider-Woman: "Artifacts and creatures your opponents control enter tapped."
  if (/^artifacts and creatures your opponents control enter tapped$/.test(l)) return { kind: 'oppEnterTapped', what: ['artifact', 'creature'] };
  // v1.162: "Enchanted creature loses all abilities and is a green Elk creature with base power and toughness 3/3": the engine swaps
  // its definition while the Aura is on it (Game.syncChanged). More than one part ("… and doesn't untap …") = more than one ability.
  if ((m = /^enchanted (?:creature|permanent) loses all abilities and (.+)$/.exec(l))) {
    const r = m[1].replace(/\s*\([^)]*\)\.?$/, '').replace(/\.$/, ''); let q;
    if (/^(?:doesn't untap during its controller's untap step|can't attack or block)$/.test(r)) { const st2 = parseStatic(`enchanted creature ${r}`); return st2 && [{ kind: 'transmute' }, st2].flat(); }
    if ((q = /^has base power and toughness (\d+)\/(\d+)$/.exec(r))) return { kind: 'transmute', pt: [q[1], q[2]] };
    if ((q = /^is an? ((?:(?:white|blue|black|red|green)(?: and )?)+ |colorless )?([a-z~]+)( artifact)?(?: creature)? with base power and toughness (\d+)\/(\d+)(?: and "([^"]+)")?( in addition to its other types)?(?: named ([a-z ]+))?$/.exec(r))) {
      const sub = q[2]; if (sub !== '~' && !isSubtype(sub)) return null;
      return { kind: 'transmute', pt: [q[4], q[5]], sub, ...(q[1] ? { colors: /colorless/.test(q[1]) ? [] : (q[1].match(/white|blue|black|red|green/g) || []).map((w) => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })[w]) } : {}), ...(q[3] ? { artifact: true } : {}), ...(q[7] ? { add: true } : {}), ...(q[6] ? { text: undefined, gives: q[6] } : {}), ...(q[8] ? { named: q[8] } : {}) };
    }
    return null;
  }
  // Goddric: while the condition holds it's something else (it keeps its own text).
  if ((m = /^(?:[a-z]+ — )?as long as (.+?), ~ is an? ([a-z]+) with base power and toughness (\d+)\/(\d+), ([a-z ,]+?),? and "([^"]+)"(?: \([^)]*\))?$/.exec(l)) && isSubtype(m[2])) { const c = parseCond(m[1]); const g = c && grantedAbilities(m[6]); if (g) return { kind: 'becomeWhile', cond: c, sub: m[2], pt: [m[3], m[4]], kws: m[5].split(/,\s*/).filter(Boolean), gives: m[6] }; }
  if ((m = /^~ can't attack or block unless (.+)$/.exec(l)) && !/ or more lands$/.test(m[1])) { const c = parseCond(m[1]); if (c) return { kind: 'selfIf', p: 0, t: 0, keywords: ['pacified'], cond: { k: 'not', c } }; } // Rhonas
  if (/^as long as ~ is attacking, creatures can't block unless their controller pays \{(\d+)\} for each of those creatures$/.test(l)) return { kind: 'blockTax', n: +/\{(\d+)\}/.exec(l)[1] }; // Archangel of Tithes
  if ((m = /^you don't lose unspent (white|blue|black|red|green) mana as steps and phases end$/.exec(l))) return { kind: 'keepMana', color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]] };
  if (/^each creature spell you cast costs \{1\} less to cast if it has mutate$/.test(l)) return { kind: 'costReduce', filter: '@mutate', n: 1 };
  // v1.161: Outlast given to others (Enduring Sliver, Arcus Acolyte); Kíli's first equip each turn is free.
  if ((m = /^(each other creature|other [a-z]+ creatures) you control( without a \+1\/\+1 counter on it)? (?:has|have) outlast ((?:\{[^}]+\})+)$/.exec(l))) { const f = parseGroup(`${m[1].replace(/^each other creature$/, 'other creatures')} you control`); const ab = f && outlastAbility(m[3]); if (ab) return { kind: 'groupGrant', filter: { ...f, ...(m[2] ? { noP1p1: true } : {}) }, grant: { triggers: [], activated: [ab], mana: [], keywords: [] } }; }
  if (/^as long as you have an enduring story, you may pay \{0\} rather than pay the equip cost of the first equip ability you activate each turn$/.test(l)) return { kind: 'equipFreeFirst', anyTurn: true, cond: { k: 'story' } };
  // v1.126: Shield of Kaldra — "Equipment named Sword of Kaldra, ~, and Helm of Kaldra have indestructible."
  if ((m = /^(equipment) named (.+?) have ([a-z ,]+)$/.exec(l))) { const g = parseGrant(m[3]); if (g && g.keywords.length && !g.choice && !g.protChoice) return { kind: 'namedKw', sub: m[1].replace(/s$/, ''), names: m[2].split(/,? and |, /).map((x) => x.trim()), keywords: g.keywords }; }
  // v1.126: any list — Authority of the Consuls "Creatures your opponents control enter tapped", Kismet "Artifacts, creatures, and lands …".
  { const OET = 'creatures|artifacts|lands|nonbasic lands|enchantments|planeswalkers|permanents';
    if ((m = new RegExp(`^((?:${OET})(?:(?:,|,? and|,? or) (?:${OET}))*) your opponents control enter(?: the battlefield)? tapped$`).exec(l))) return { kind: 'oppEnterTapped', what: m[1].split(/,? and |,? or |, /).map((w) => w.replace(/s$/, '')) }; }
  // Ant-Man: "~ can't be blocked by creatures with greater power."
  if (/^~ can't be blocked by creatures with greater power$/.test(l)) return { kind: 'evadeGreater' };
  // Thor, Asgard's Avenger (Torbran-style): "If another source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus 1 instead."
  if ((m = /^if (another|a) source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus (\d+) instead$/.exec(l))) return { kind: 'dmgToOppPlus', plus: +m[2], other: m[1] === 'another' };
  // Quicksilver: "As long as ~ is tapped, you may cast spells as though they had flash."
  if (/^as long as ~ is tapped, you may cast spells as though they had flash$/.test(l)) return { kind: 'flashFor', all: true, whileTapped: true };
  if (/^you may cast spells as though they had flash$/.test(l)) return { kind: 'flashFor', all: true };
  // Metallic Mimic: "Each other creature you control of the chosen type enters with an additional +1/+1 counter on it."
  if (/^each other creature you control of the chosen type enters(?: the battlefield)? with an additional \+1\/\+1 counter on it$/.test(l)) return { kind: 'etbExtra', subtype: '@chosen' };
  // Door of Destinies: "Creatures you control of the chosen type get +1/+1 for each charge counter on ~."
  if ((m = /^creatures you control of the chosen type get \+(\d+)\/\+(\d+) for each ([a-z]+) counter on ~$/.exec(l))) return { kind: 'anthem', subtype: '@chosen', p: +m[1], t: +m[2], keywords: [], perCounter: m[3] };
  // Captain America, Super-Soldier: "As long as ~ has a shield counter on him, you and other Heroes you control have hexproof."
  if ((m = /^as long as ~ has an? ([a-z]+) counter on (?:it|him|her), you and other ([a-z]+) you control have hexproof$/.exec(l))) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', other: true, subtype: PLURALS[m[2]] || m[2].replace(/s$/, '') }, p: 0, t: 0, keywords: ['hexproof'], cond: { k: 'selfCounters', kind: m[1], min: 1 }, youHexproof: true };
  // Folk Hero: commander creatures you own draw a card (once each turn) when you cast a spell sharing a creature type.
  if (/^commander creatures you own have "whenever you cast a spell that shares a creature type with (?:~|this creature), draw a card\. this ability triggers only once each turn\.?"$/.test(l)) return { kind: 'folkHero' };
  // Terror of the Peaks: "Spells your opponents cast that target ~ cost an additional 3 life to cast."
  if ((m = /^spells your opponents cast that target ~ cost an additional (\d+) life to cast$/.exec(l))) return { kind: 'targetLifeTax', n: +m[1] };
  // v1.144 (nightly): Boreal Elemental, Charix — "Spells your opponents cast that target ~ cost {2} more to cast."
  if ((m = /^spells your opponents cast that target ~ cost \{(\d+)\} more to cast$/.exec(l))) return { kind: 'targetSpellTax', n: +m[1] };
  if (/^your life total can't change$/.test(l)) return { kind: 'lifeLocked' }; // v1.151: Platinum Emperion
  // v1.150 (nightly): Derelor, Andradite Leech — "Black spells you cast cost {B} more to cast." (your own spells, a coloured pip)
  if ((m = /^(white|blue|black|red|green) spells you cast cost \{([wubrg])\} more to cast$/.exec(l))) return { kind: 'costTaxYou', filter: m[1], sym: m[2].toUpperCase() };
  // v1.150 (nightly): Doran, Belligerent Brontodon, Bedrock Tortoise — combat damage equal to toughness rather than power.
  if ((m = /^each creature( you control)?( with toughness greater than its power)? assigns combat damage equal to its toughness rather than its power$/.exec(l))) return { kind: 'toughDamage', who: m[1] ? 'you' : 'all', greater: !!m[2] };
  // Valgavoth, Terror Eater (v1.43).
  if (/^if a card you didn't control would be put into an opponent's graveyard from anywhere, exile it instead$/.test(l)) return { kind: 'valgavoth' };
  if (/^during your turn, you may play cards exiled with ~\. if you cast a spell this way, pay life equal to its mana value rather than pay its mana cost$/.test(l)) return { kind: 'valgaPlay' };
  // v1.165: Grumgully — "Each other non-Human creature you control enters with an additional +1/+1 counter on it."; Dearly Departed — "As long as ~ is in your graveyard, each Human creature you control enters …"
  if ((m = /^(as long as ~ is in your graveyard, )?each (?:other )?(non-?)?((?!other\b)[a-z]+) creature you control enters(?: the battlefield)? with an additional \+1\/\+1 counter on it$/.exec(l))) return { kind: 'etbExtra', subtype: m[2] ? 'creature' : m[3], ...(m[2] ? { notSub: m[3] } : {}), ...(m[1] ? { fromGy: true } : {}) };
  // Dragonstorm Globe (v1.43): "Each Dragon you control enters with an additional +1/+1 counter on it."
  if ((m = /^each (?:other )?([a-z]+?) you control enters(?: the battlefield)? with an additional \+1\/\+1 counter on it$/.exec(l))) return { kind: 'etbExtra', subtype: m[1] };
  // Maelstrom Nexus: "The first spell you cast each turn has cascade."
  if (/^the first spell you cast each turn has cascade$/.test(l)) return { kind: 'grantCascade', filter: '@first', firstEachTurn: true };
  // Progenitus: "If ~ would be put into a graveyard from anywhere, reveal ~ and shuffle it into its owner's library instead."
  if (/^if ~ would be put into a graveyard from anywhere, (?:reveal ~ and )?shuffle it into its owner's library instead$/.test(l)) return { kind: 'shuffleInsteadOfGy' };
  // Vizier of the Menagerie / Chromatic Orrery (v1.43).
  if ((m = /^you may spend mana as though it were mana of any (type|colou?r)(?: to cast (creature|[a-z]+) spells)?$/.exec(l))) return { kind: 'spendAny', anyType: m[1] === 'type', spells: m[2] || null };
  // Maskwood Nexus: "Creatures you control are every creature type. The same is true for creature spells you control and
  // creature cards you own that aren't on the battlefield."
  if ((m = /^creatures you control are every creature type(\. the same is true for creature spells you control and creature cards you own that aren't on the battlefield)?$/.exec(l))) return { kind: 'everyCreatureType', all: !!m[1] };
  if (/^slivers you control and nontoken creatures you control are the chosen type in addition to their other (?:creature )?types/.test(l)) return { kind: 'typeAdd', chosen: true };
  if (/^the same is true for (?:sliver spells you control and nontoken creature spells you control|creature spells you control and creature cards you own that aren't on the battlefield)$/.test(l)) return { kind: 'noteOnly' };
  if (/^~ is the chosen type in addition to its other types$/.test(l)) return { kind: 'selfChosenType' };
  // Graaz, Unstoppable Juggernaut (v1.87): group "attack each combat if able", "can't be blocked by Walls",
  // and "Other creatures you control have base power and toughness 5/3 and are Juggernauts in addition to their other creature types."
  if ((m = /^(.+?) attack each combat if able$/.exec(l)) && !/\b(?:have|has|gets?|and)\b/.test(m[1])) { const f = parseGroup(m[1]); if (f) return { kind: 'groupMustAttack', filter: f }; }
  // v1.121: Protean Hydra — damage removes that many +1/+1 counters; each removed counter comes back as two at the next end step
  // (counted when damage removes them, which is how they almost always come off).
  if (/^if damage would be dealt to ~, prevent that damage and remove that many \+1\/\+1 counters from (?:it|~)$/.test(l)) return { kind: 'phantom', many: true };
  if ((m = /^whenever a \+1\/\+1 counter is removed from ~, put (\w+) \+1\/\+1 counters on it at the beginning of the next end step$/.exec(l))) return { kind: 'regrowOnRemove', n: wordToNum(m[1], 2) };
  // v1.121: Unbound Flourishing — doubles X on permanent spells; copies instant and sorcery spells with {X}
  // (copying activated abilities with {X} is not done yet).
  if (/^whenever you cast a permanent spell with a mana cost that contains \{x\}, double the value of x$/.test(l)) return { kind: 'doubleXPermanent' };
  if (/^whenever you cast an instant or sorcery spell or activate an ability, if that spell's mana cost or that ability's activation cost contains \{x\}, copy that spell or ability(?:\. you may choose new targets for the copy)?$/.test(l)) return { kind: 'copyXSpell' };
  if ((m = /^your maximum hand size is (\w+)$/.exec(l))) return { kind: 'maxHand', n: wordToNum(m[1], 7) }; // v1.122: Necrodominance
  // v1.135: Thought Devourer, Gnat Miser, Spellbook-style raises: "Your / Each opponent's maximum hand size is reduced / increased by N."
  if (/^your opponents play with their hands revealed$/.test(l)) return { kind: 'oppHandsRevealed' }; // v1.135: Telepathy, Seer's Vision
  if ((m = /^(your|each opponent's) maximum hand size is (reduced|increased) by (\w+)$/.exec(l))) return { kind: 'maxHandMod', who: m[1] === 'your' ? 'you' : 'opponents', n: (m[2] === 'reduced' ? -1 : 1) * wordToNum(m[3], 1) };
  if (/^spells you cast from exile have convoke$/.test(l)) return { kind: 'convokeFromExile' }; // v1.122: Hoarding Broodlord
  if (/^if a land is tapped for mana, it produces \{b\} instead of any other type$/.test(l)) return { kind: 'landsMakeB' }; // v1.122: Infernal Darkness
  if ((m = /^cumulative upkeep\s*[—-]\s*pay ((?:\{[^}]+\})+)(?: and (\d+) life)?$/.exec(l))) return { kind: 'cumUpkeep', mana: m[1], life: m[2] ? +m[2] : 0 };
  if ((m = /^cumulative upkeep ((?:\{[0-9wubrgc]\})+)(?: \(at the beginning of your upkeep, put an age counter on (?:~|this permanent), then sacrifice it unless you pay its upkeep cost for each age counter on it\.\))?$/.exec(l))) return { kind: 'cumUpkeep', mana: m[1], life: 0 }; // v1.135: Yavimaya Ants, Mystic Might
  // v1.144 (nightly): Arctic Nishoba, Earthen Goo — "Cumulative upkeep {G} or {W}": each age counter is paid with either one (a hybrid {G/W}).
  if ((m = /^cumulative upkeep \{([wubrg])\} or \{([wubrg])\}(?: \(at the beginning of your upkeep, put an age counter on (?:~|this permanent), then sacrifice it unless you pay its upkeep cost for each age counter on it\.\))?$/.exec(l))) return { kind: 'cumUpkeep', mana: `{${m[1]}/${m[2]}}`, life: 0 };
  // v1.144 (nightly): Ali from Cairo, Fortune Thief — "Damage that would reduce your life total to less than 1 reduces it to 1 instead."
  if ((m = /^damage that would reduce your life total to less than (\d+) reduces it to \1 instead$/.exec(l))) return { kind: 'lifeFloor', n: +m[1] };
  // v1.144 (nightly): Cloudspire Captain — "~ saddles Mounts and crews Vehicles as though its power were 2 greater."
  if ((m = /^~ (?:saddles mounts and )?crews vehicles as though its power were (\w+) greater$/.exec(l))) return { kind: 'crewBonus', n: wordToNum(m[1], 1) };
  // v1.146: Zord Vehicles — "A creature you control named Red Ranger crews this Vehicle as though its power were 3 greater." (on the Vehicle)
  if ((m = /^(?:a creature|creatures) you control named (.+?) crews? ~ as though (?:its|their) power were (\w+) greater$/.exec(l))) return { kind: 'crewedByBonus', name: m[1], n: wordToNum(m[2], 1) };
  if (/^creatures entering (?:the battlefield )?don't cause abilities to trigger$/.test(l)) return { kind: 'noCreatureEtbTriggers' }; // v1.144 (nightly): Torpor Orb
  if (/^activated abilities of artifacts your opponents control can't be activated$/.test(l)) return { kind: 'karnLock' }; // v1.122: Karn
  if (/^activated abilities of artifacts can't be activated$/.test(l)) return { kind: 'nullRod' }; // v1.133: Null Rod, Collector Ouphe (everyone's)
  // v1.133: damage prevention on the card itself or on the enchanted creature (Dawn Elemental, Champion Lancer, Guard Gomazoa, Muzzle, Gaseous Form).
  if (/^prevent all combat damage that would be dealt to and dealt by ~$/.test(l)) return { kind: 'fogBank' };
  if ((m = /^prevent all (combat )?damage that would be dealt (to|by|to and dealt by) (~|enchanted creature)( by creatures)?$/.exec(l))) return { kind: 'preventDmg', combat: !!m[1], to: /to/.test(m[2]), by: /by/.test(m[2]), onAttached: m[3] !== '~', fromCreatures: !!m[4] };
  // v1.133: "If a creature an opponent controls would die, exile it instead." (Misery's Shadow) / "If ~ would die, exile it instead." (Gloomshrieker)
  if (/^if a creature an opponent controls would die, exile it instead$/.test(l)) return { kind: 'exileOppDying' };
  if (/^if ~ would die, exile it instead$/.test(l)) return { kind: 'exileSelfDying' };
  if (/^~ can't be blocked as long as it's attacking alone$/.test(l)) return { kind: 'selfKeyword', keywords: ['aloneUnblock'] }; // v1.133: Dream Prowler
  if (/^~ can't be blocked by creatures with flying$/.test(l)) return { kind: 'selfKeyword', keywords: ['evadeBy:flying'] }; // v1.133: Gnat Alley Creeper
  // v1.122: Opposition Agent (spending mana as though it were any color isn't done).
  if (/^you control your opponents while they're searching their libraries$/.test(l)) return { kind: 'oppAgent' };
  if (/^while an opponent is searching their library, they exile each card they find\. you may play those cards for as long as they remain exiled, and you may spend mana as though it were mana of any colou?r to cast them$/.test(l)) return { kind: 'noop' };
  if ((m = /^each ([a-z]+) card in your graveyard has escape\. the escape cost is equal to the card's mana cost plus exile (\w+) other cards from your graveyard$/.exec(l))) return { kind: 'grantEscape', sub: m[1], others: wordToNum(m[2], 3) }; // v1.128: Jurassic Park
  // v1.128 (Pantlaza deck): Temple Altisaur, Topiary Stomper, Hunting Velociraptor.
  if ((m = /^if a source would deal damage to another ([a-z]+) you control, prevent all but 1 of that damage$/.exec(l))) return { kind: 'preventAllBut1', sub: m[1] };
  if ((m = /^~ can't attack or block unless you control (\w+) or more lands$/.exec(l))) return { kind: 'needLands', n: wordToNum(m[1], 7) };
  if ((m = /^([a-z]+) spells you cast have prowl ((?:\{[^}]+\})+)$/.exec(l))) return { kind: 'grantProwl', sub: m[1], cost: m[2] };
  if (/^whenever you tap a land for mana while you're the monarch, add an additional one mana of any colou?r$/.test(l)) return { kind: 'monarchMana' };
  // v1.122 (Alpha): Conversion, Juggernaut, Stasis, Ironclaw Orcs, Living Lands, Kormus Bell, Sunglasses of Urza, Gloom, Smoke, Winter Orb, Meekstone, Plague Rats.
  if ((m = /^all (mountains|forests|islands|swamps|plains) are (plains|islands|swamps|mountains|forests)$/.exec(l))) { const to = { forests: 'forest', swamps: 'swamp', islands: 'island', mountains: 'mountain', plains: 'plains' }[m[2]]; return { kind: 'landBecomes', from: { forests: 'forest', swamps: 'swamp', islands: 'island', mountains: 'mountain', plains: 'plains' }[m[1]], to, color: { forest: 'G', swamp: 'B', island: 'U', mountain: 'R', plains: 'W' }[to] }; }
  if ((m = /^~ can't be blocked by ([a-z]+?)s$/.exec(l))) return { kind: 'selfEvadeBy', by: m[1] };
  if (/^players skip their untap steps$/.test(l)) return { kind: 'stasis' };
  if ((m = /^~ can't block creatures with power (\d+) or greater$/.exec(l))) return { kind: 'cantBlockPowerGE', n: +m[1] };
  if ((m = /^all (forests|swamps|islands|mountains|plains) are 1\/1 (?:(white|blue|black|red|green) )?creatures that are still lands$/.exec(l))) return { kind: 'landsAreCreatures', sub: { forests: 'forest', swamps: 'swamp', islands: 'island', mountains: 'mountain', plains: 'plains' }[m[1]], color: m[2] ? { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[2]] : null };
  if (/^you may spend white mana as though it were red mana$/.test(l)) return { kind: 'whiteAsRed' };
  if ((m = /^activated abilities of (white|blue|black|red|green) (enchantment|artifact|creature)s cost \{(\d+)\} more to activate$/.exec(l))) return { kind: 'abilityTax', color: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[1]], type: m[2], n: +m[3] };
  if ((m = /^players can't untap more than one (creature|land) during their untap steps$/.exec(l))) return { kind: 'untapOne', what: m[1] };
  if (/^as long as ~ is untapped, players can't untap more than one land during their untap steps$/.test(l)) return { kind: 'untapOne', what: 'land', whileUntapped: true };
  if ((m = /^creatures with power (\d+) or greater don't untap during their controllers' untap steps$/.exec(l))) return { kind: 'meekstone', n: +m[1] };
  if (/^~'s power and toughness are each equal to the number of creatures named ~ on the battlefield$/.test(l)) return { kind: 'cdaNamed' };
  if (/^whenever a player taps a land for mana, ~ deals 1 damage to that player$/.test(l)) return { kind: 'manabarbs', n: 1 };
  if (/^whenever a player taps a land for mana, that player adds one mana of any type that land produced$/.test(l)) return { kind: 'manaFlare' };
  if ((m = /^whenever an? (mountain|forest|island|swamp|plains) is tapped for mana, its controller adds an additional \{([wubrg])\}$/.exec(l))) return { kind: 'extraLandManaAll', sub: m[1], color: m[2].toUpperCase() };
  // v1.122: Mox Diamond / Lake of the Dead.
  if ((m = /^if ~ would enter, (?:you may )?(discard|sacrifice) an? ([a-z ]+?)(?: card)? instead\. if you do, put ~ onto the battlefield\. if you don't, put it into its owner's graveyard$/.exec(l))) return { kind: 'etbOrElse', act: m[1], what: m[2].replace(/ card$/, '') };
  // v1.122: Necrodominance / Dauthi Voidwalker graveyard replacements.
  if (/^if a card or token would be put into your graveyard from anywhere, exile it instead$/.test(l)) return { kind: 'gyToExileYours' };
  if (/^if a card would be put into an opponent's graveyard from anywhere, instead exile it with a void counter on it$/.test(l)) return { kind: 'voidExile' };
  // v1.121: Hooded Hydra — "As ~ is turned face up, put five +1/+1 counters on it." (face up from a manifest)
  if ((m = /^as ~ is turned face up, put (\w+) \+1\/\+1 counters? on (?:it|~)$/.exec(l))) return { kind: 'faceUpCounters', n: wordToNum(m[1], 1) };
  // v1.121: Herald of Secret Streams — "Creatures you control with +1/+1 counters on them can't be blocked."
  if ((m = /^((?:other )?creatures you control(?: with .+?)?) can't be blocked$/.exec(l))) { const f = parseGroup(m[1]); if (f) return { kind: 'anthem', filter: f, p: 0, t: 0, keywords: ['unblockable'] }; }
  if ((m = /^(.+? you control) can't be blocked by ([a-z]+?)s$/.exec(l))) { const f = parseGroup(m[1]); if (f) return { kind: 'groupEvadeBy', filter: f, by: m[2] }; }
  if ((m = /^other creatures you control have base power and toughness (\d+)\/(\d+)(?: and are ([a-z]+?)s in addition to their other creature types)?$/.exec(l))) return { kind: 'groupBase', base: [+m[1], +m[2]], ...(m[3] ? { addSub: m[3] } : {}) };
  if ((m = /^(\w+?)s can't be blocked except by (\w+?)s$/.exec(l))) return { kind: 'blockOnlyBy', subtype: m[1], by: m[2] };
  if (/^if one or more tokens would be created under your control, those tokens plus (?:an additional|a|an) mutagen token are created instead$/.test(l)) return { kind: 'plusMutagen' };
  // ---- v1.38 ----
  if ((m = /^if one or more tokens would be created under your control, those tokens plus (that many|an additional|a|an) (.+? tokens?(?: with .+)?) are created instead$/.exec(l))) { const e = parseOne(`create a ${m[2].replace(/tokens$/, 'token')}`); if (e?.length === 1 && e[0].type === 'token') return { kind: 'plusTokens', token: e[0], thatMany: m[1] === 'that many' }; }
  if (/^your opponents can't cast spells during your turn$/.test(l)) return { kind: 'noOppCastMyTurn' };
  // Kalitas: "If a nontoken creature an opponent controls would die, instead exile that card and create a 2/2 black Zombie creature token."
  if ((m = /^if a nontoken creature an opponent controls would die, instead exile that card and create (a|an) (.+? token)$/.exec(l))) { const e = parseOne(`create a ${m[2]}`); if (e?.length === 1) return { kind: 'exileInsteadDie', token: e[0] }; }
  // Theros gods: "As long as your devotion to red and green is less than seven, ~ isn't a creature."
  if ((m = /^as long as your devotion to (white|blue|black|red|green)(?: and (white|blue|black|red|green))? is less than (\w+), ~ isn't a creature$/.exec(l))) return { kind: 'devotionNotCreature', colors: [COLOR_WORDS[m[1]], ...(m[2] ? [COLOR_WORDS[m[2]]] : [])], n: wordToNum(m[3], 5) };
  if (/^(?:rulebreaker — )?a deck with this commander has no maximum deck size$/.test(l)) return { kind: 'noteOnly' };
  if (/^untap ~ during each other player's untap step$/.test(l)) return { kind: 'untapOthers' };
  { const um = /^untap all (.+?) during each other player's untap step$/.exec(l.replace(/^untap each creature you control /, 'untap all creatures you control ')) /* Prop Room (v1.172) */; const g = um && parseGroup(um[1]); if (g && g.controller === 'you') return { kind: 'untapOthers', group: g }; } // v1.165: Seedborn Muse, Murkfiend Liege
  if (/^each creature gets \+1\/\+1 for each other creature on the battlefield that shares at least one creature type with it$/.test(l)) return { kind: 'coatOfArms' };
  if ((m = /^all ([a-z]+) creatures get \+1\/\+1 for each other \1 on the battlefield$/.exec(l))) return { kind: 'legion', subtype: m[1] };
  if ((m = /^(?:[a-z' ]+ — )?as long as you control your commander, activated abilities of cards in your graveyard cost \{(\d+)\} less to activate\. this effect can't reduce the mana in that ability's activation cost to less than one mana$/.exec(l))) return { kind: 'gyAbilityDiscount', n: +m[1], cond: { k: 'commander' } };
  if ((m = /^each ([a-z]+) card in each player's hand has ([a-z]+cycling) \{(\d+)\}$/.exec(l))) return { kind: 'grantCycling', subtype: m[1], cycling: m[2], cost: `{${m[3]}}` };
  if (/^spells of the chosen type you cast cost \{w\}\{u\}\{b\}\{r\}\{g\} less to cast\. this effect reduces only the amount of colored mana you pay$/.test(l)) return { kind: 'costReduceColored', filter: '@chosen' };
  if ((m = /^([a-z]+) spells you cast(?: from your hand)?(?: with mana value (\d+) or greater)? have "?(cascade(?:, cascade)?)\.?"?$/.exec(l))) return { kind: 'grantCascade', filter: m[1], fromHand: /from your hand/.test(l), minMv: m[2] ? +m[2] : 0, times: m[3].split(',').length };
  if (/^once each turn, you may pay \{0\} rather than pay the mana cost for a colorless spell (?:that )?you cast from your hand$/.test(l)) return { kind: 'monolithAlt' };
  if (/^as long as a card exiled with ~ is a creature card, ~ has the power, toughness, and creature types of the last creature card exiled with ~\. it's still a shapeshifter$/.test(l)) return { kind: 'duplicant' };
  if (/^whenever you tap a permanent for \{c\}, add an additional \{c\}$/.test(l)) return { kind: 'extraColorless' };
  // Crypt Ghast, Nirkana Revenant, Mana Flare-style: "Whenever you tap a Swamp for mana, add an additional {B}."
  if ((m = /^whenever you tap an? (swamp|forest|island|mountain|plains) for mana, add an additional \{([wubrg])\}$/.exec(l))) return { kind: 'extraLandMana', sub: m[1], color: m[2].toUpperCase() };
  if ((m = /^each land is an? (swamp|forest|island|mountain|plains) in addition to its other land types$/.exec(l))) return { kind: 'allLandsType', sub: m[1] };
  // K'rrik: "For each {B} in a cost, you may pay 2 life rather than pay that mana."
  if (/^for each \{b\} in a cost, you may pay 2 life rather than pay that mana$/.test(l)) return { kind: 'blackForLife' };
  if (/^skip your draw step$/.test(l)) return { kind: 'skipDraw' };
  if (/^creatures you control can boast twice during each of your turns rather than once$/.test(l)) return { kind: 'boastTwice' };
  if (/^you can't play lands or cast spells from your hand$/.test(l)) return { kind: 'noHandPlay' };
  if (/^your opponents can't gain life$/.test(l)) return { kind: 'oppNoLifeGain' };
  if (/^players can't gain life$/.test(l)) return { kind: 'noLifeGain' }; // Erebos, Everlasting Torment
  if (/^if an opponent would lose life during your turn, they lose twice that much life instead$/.test(l)) return { kind: 'doubleOppLoss' };
  if (/^~ can't attack or block unless you have the city's blessing$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['pacified'], cond: { k: 'not', c: { k: 'cityBlessing' } } };
  { const tp = topPermission(l); if (tp) return tp; }
  if ((m = /^you may cast ((?:creature|artifact|colorless|instant|sorcery)(?: spells)?(?: and (?:creature|artifact|colorless) spells)?) spells? from the top of your library$|^you may cast (artifact spells and colorless) spells from the top of your library$/.exec(l))) return { kind: 'castFromTop', filter: (m[1] || m[2]).replace(/ spells/g, '').split(/ and /) };
  if ((m = /^creature spells of the chosen type cost \{(\d+)\} less to cast$/.exec(l))) return { kind: 'costReduce', filter: '@chosen', n: +m[1] };
  if (/^you may cast ~ from your graveyard$/.test(l)) return { kind: 'castSelfFromGy' }; // v1.135: Skaab Ruinator, Syrix
  if ((m = /^you may cast ~ from your graveyard as long as you control (?:a|an) ([a-z]+)$/.exec(l))) return { kind: 'castSelfFromGy', cond: { k: 'count', what: m[1], min: 1 } };
  // v1.115: Oathsworn Vampire "You may cast ~ from your graveyard if you gained life this turn."
  if ((m = /^you may cast ~ from your graveyard (?:if|as long as) (.+)$/.exec(l)) && parseCond(m[1])) return { kind: 'castSelfFromGy', cond: parseCond(m[1]) };
  if (/^if damage would be dealt to another creature you control, prevent that damage/.test(l)) return { kind: 'vigor' };
  if (/^put a \+1\/\+1 counter on that creature for each 1 damage prevented this way$/.test(l)) return { kind: 'noteOnly' };
  if (/^double all damage that creatures you control with counters on them would deal$/.test(l)) return { kind: 'doubleDamage', withCounters: true };
  if (/^if a player drawing a card causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.test(l)) return { kind: 'drawTriggersTwice' };
  // v1.73: Mutagen Man ("Activated abilities of artifact tokens you control cost {1} less to activate").
  if ((m = /^activated abilities of (.+?) cost \{(\d+)\} less to activate$/.exec(l))) { const f = parseGroup(m[1]); if (f) return { kind: 'abilityCostLessGroup', filter: f, n: +m[2] }; }
  // Professor Hojo
  if ((m = /^the first activated ability you activate during your turn that targets a creature you control costs \{(\d+)\} less to activate$/.exec(l))) return { kind: 'hojo', n: +m[1] };
  // Michelangelo, Mutant BFF
  if (/^~ can't be blocked by more than one creature$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['maxoneblock'] }; // v1.112
  if ((m = /^(.+?) can't be blocked by more than one creature$/.exec(l)) && m[1] !== '~') { const st = parseStatic(`${m[1]} has flying`); if (st?.kind === 'anthem') return { ...st, keywords: ['maxoneblock'] }; }
  // Horizon Explorer
  if (/^lands you control enter untapped$/.test(l)) return { kind: 'landsUntapped' };
  // Loading Zone: any kind of counter on a creature you control is doubled.
  if (/^if one or more counters would be put on a creature(?:, spacecraft, or planet)? you control, twice that many of each of those kinds of counters are put on it instead$/.test(l)) return { kind: 'counterMult', mult: 2, any: true, creatureOnly: true };
  // Primal Vigor: every creature, whoever controls it.
  if (/^if one or more \+1\/\+1 counters would be put on a creature, twice that many \+1\/\+1 counters are put on that creature instead$/.test(l)) return { kind: 'counterMult', mult: 2, global: true };
  // Ozolith, the Shattered Spire: artifacts too.
  if (/^if one or more \+1\/\+1 counters would be put on an artifact or creature you control, (?:that many plus one|twice that many) \+1\/\+1 counters are put on it instead$/.test(l)) return { kind: 'counterMult', plus: /plus one/.test(l) ? 1 : 0, mult: /twice/.test(l) ? 2 : 1, artifacts: true };
  // Panharmonicon (v1.71); Yarok and friends say "a permanent entering".
  if ((m = /^if (?:an? )?(artifact or creature|creature|permanent|artifact|land) entering(?: the battlefield)? causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.exec(l))) return { kind: 'etbTriggersTwice', types: m[1] === 'permanent' ? [] : m[1].split(' or ') };
  // The Darkness Crystal (v1.71)
  if ((m = /^if a nontoken creature an opponent controls would die, instead exile it(?: and you gain (\d+) life)?$/.exec(l))) return { kind: 'exileInsteadDie', gain: m[1] ? +m[1] : 0, track: true };
  if (/^this spell costs \{1\} less to cast for each opponent you attacked this turn$/.test(l)) return { kind: 'costLessPerOppAttacked' };
  if (/^each creature you control enters with an additional \+1\/\+1 counter on it for each mana from an artifact source spent to cast it$/.test(l)) return { kind: 'coinOfMastery' };
  // "Sliver creatures you control have '…'", "All Slivers have '…'", "Foods you control have '…'".
  if ((m = /^(?:all |each )?(.+?) (?:have|has) "(.+?)\.?"$/.exec(l)) && !/^(equipped|enchanted) creature$|^~$/.test(m[1])) {
    const f = parseGroup(m[1]); const gr = f && grantedAbilities(m[2]);
    if (f && gr) return { kind: 'groupGrant', filter: f, grant: gr };
  }
  if ((m = /^(?:enchanted|equipped) creature gets ([+-]\d+)\/([+-]\d+) and is goaded$/.exec(l))) return { kind: 'attachedIf', p: +m[1], t: +m[2], keywords: ['goadedAura'] };
  if ((m = /^(creatures with (?:flying|trample|haste)|creatures without (?:flying|defender)|creatures with power (?:\d+) or (?:greater|less)) can't attack you(?: or planeswalkers you control)?$/.exec(l))) { const f = parseGroup(m[1]); if (f) return { kind: 'groupNoAttackYou', filter: f }; } // v1.165: Sandwurm Convergence
  if ((m = /^creatures named ([a-z' ]+) can't attack you(?: or planeswalkers you control)?$/.exec(l))) return { kind: 'namedNoAttackYou', name: m[1] }; // v1.164: Rite of the Raging Storm
  if (/^if you would draw a card, you may instead choose land or nonland and reveal cards from the top of your library until you reveal a card of the chosen kind\. put that card into your hand and put all other cards revealed this way on the bottom of your library in any order$/.test(l)) return { kind: 'abundance' };
  { const nm = /^noncreature spells you cast cost \{(\d+)\} less to cast as long as (.+)$/.exec(l); const c = nm && parseCond(nm[2]); if (c) return { kind: 'costReduce', filter: 'noncreature', n: +nm[1], cond: c }; } // v1.174 (fixer C): Gran-Gran
  // ---- v1.174 (fixer C, part 3) ----
  if (/^blue creatures you control can't be blocked$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', color: 'U' }, p: 0, t: 0, keywords: ['unblockable'] }; // Deepchannel Mentor
  if (/^~'s power is equal to the number of \+1\/\+1 counters on lands you control$/.test(l)) return { kind: 'cdaPT', count: '@landCounters', which: 'power' }; // Toph, the Blind Bandit
  // ---- v1.174 (fixer C, part 1) ----
  if (/^combat damage that would be dealt by creatures you control can't be prevented$/.test(l)) return { kind: 'sureCombat' }; // Questing Beast
  if (/^instant and sorcery spells you control can't be countered$/.test(l)) return { kind: 'uncounterable', filter: ['instant', 'sorcery'] }; // Sphinx of the Final Word
  if (/^during each of your turns, you may play a land and cast a spell from among cards in graveyards that were put there from libraries this turn$/.test(l)) return { kind: 'playMilled' }; // v1.173 (fixer A, part 2): Coram
  // ---- v1.174 (fixer A, part 2) ----
  if (/^if damage would be dealt to ~ while it has a \+1\/\+1 counter on it, prevent that damage and remove a \+1\/\+1 counter from ~$/.test(l)) return { kind: 'phantom', needs: true }; // Undergrowth Champion
  if (/^all damage that would be dealt to you is dealt to enchanted creature instead$/.test(l)) return { kind: 'pariah' };
  if ((m = /^enchanted creature gets \+(\d+)\/\+(\d+) and can't attack alone$/.exec(l))) return { kind: 'attached', p: +m[1], t: +m[2], keywords: ['cantattackalone'] }; // Sightless Brawler
  if ((m = /^~ has ([a-z ,]+?) if it devoured a creature$/.exec(l)) && kwList(m[1]).length) return { kind: 'selfIf', p: 0, t: 0, keywords: kwList(m[1]), cond: { k: 'devoured' } }; // Hellkite Hatchling
  if ((m = /^enchanted creature gets \+(\d+)\/\+(\d+) as long as it's an? ([a-z]+)\. otherwise, it can't attack or block$/.exec(l)) && isSubtype(m[3])) return [{ kind: 'attachedIf', p: +m[1], t: +m[2], keywords: [], cond: { k: 'attachedSub', sub: m[3] } }, { kind: 'attachedIf', p: 0, t: 0, keywords: ['pacified'], cond: { k: 'not', c: { k: 'attachedSub', sub: m[3] } } }]; // Bonds of Faith
  if ((m = /^as long as the top card of your library is (black|white|blue|red|green), ~ and other ([a-z]+) creatures you control get \+(\d+)\/\+(\d+) and have ([a-z ,]+)$/.exec(l)) && isSubtype(m[2]) && kwList(m[5]).length) { const c = { k: 'topIs', what: m[1] }; return [{ kind: 'selfIf', p: +m[3], t: +m[4], keywords: kwList(m[5]), cond: c }, { kind: 'anthem', filter: parseGroup(`other ${m[2]} creatures you control`), p: +m[3], t: +m[4], keywords: kwList(m[5]), cond: c }]; } // Vampire Nocturnus
  if (/^face-down creatures you control get \+0\/\+1$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', downOnly: true }, p: 0, t: 1, keywords: [] }; // Secret Plans
  if (/^prevent all combat damage that would be dealt to equipped creature$/.test(l)) return { kind: 'preventDmg', onAttached: true, combat: true, to: true, by: false }; // General's Kabuto
  if (/^whenever ~ becomes the target of a spell or ability for the first time each turn, counter that spell or ability$/.test(l)) return { kind: 'kiraSelf' }; // Shimmering Glasskite, Jetting Glasskite, Glyph Keeper
  // ---- v1.174 (fixer A, part 1) ----
  if ((m = /^creatures your opponents control lose ([a-z ]+) and can't have or gain \1$/.exec(l)) && kwList(m[1]).length === 1) return { kind: 'archetype', kw: kwList(m[1])[0] }; // the Archetypes
  if (/^if you would draw a card while your library has no cards in it, you win the game instead$/.test(l)) return { kind: 'labManiac' };
  if (/^if you would draw a card while your library has no cards in it, instead return a creature card from your graveyard to the battlefield\. if you can't, you lose the game$/.test(l)) return { kind: 'tombDraw' };
  if (/^if a card or token would be put into a graveyard from anywhere, exile it instead$/.test(l)) return { kind: 'gyToExileAll' }; // Rest in Peace
  if (/^if a player would gain life, that player gains no life instead$/.test(l)) return { kind: 'noLifeGain' }; // Sulfuric Vortex
  if ((m = /^~ and enchanted creature each get \+(\d+)\/\+(\d+) for each (.+?) and \+\1\/\+\2 for each (.+)$/.exec(l)) && countable(m[3]) && countable(m[4])) return [m[3], m[4]].flatMap((c) => [{ kind: 'perEach', p: +m[1], t: +m[2], count: c }, { kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: +m[1], t: +m[2], count: c } }]); // Eidolon of Countless Battles
  if (/^each instant and sorcery spell you cast has replicate\. the replicate cost is equal to its mana cost$/.test(l)) return { kind: 'grantReplicate', types: ['instant', 'sorcery'] }; // Djinn Illuminatus
  if ((m = /^enchanted creature is an? ([a-z]+) with base power and toughness (\d+)\/(\d+) and loses all abilities$/.exec(l)) && isSubtype(m[1])) return { kind: 'transmute', pt: [m[2], m[3]], sub: m[1] }; // Lignify
  if (/^enchanted creature's controller may have it assign its combat damage as though it weren't blocked$/.test(l)) return { kind: 'attached', p: 0, t: 0, keywords: ['asunblocked'] }; // Indomitable Might
  if (/^~ gets \+1\/\+1 for each unspent green mana you have$/.test(l)) return { kind: 'perEach', p: 1, t: 1, count: '@greenPool' }; // Omnath, Locus of Mana
  if (/^~ gets \+1\/\+1 for each other creature on the battlefield named ~$/.test(l)) return { kind: 'perEach', p: 1, t: 1, count: '@sameNamed' }; // Relentless Rats
  if (/^~ gets -x\/-x, where x is your life total$/.test(l)) return { kind: 'perEach', p: -1, t: -1, count: '@myLife' }; // Death's Shadow
  if (/^each creature you control has vigilance if it's white, hexproof if it's blue, lifelink if it's black, first strike if it's red, and trample if it's green$/.test(l)) return [['white', 'vigilance'], ['blue', 'hexproof'], ['black', 'lifelink'], ['red', 'first strike'], ['green', 'trample']].map(([c, k]) => ({ kind: 'anthem', filter: parseGroup(`${c} creatures you control`), p: 0, t: 0, keywords: [k] })); // Scion of Draco
  if (/^as long as ~ has a counter on it, it can attack as though it didn't have defender$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['attacksDespiteDefender'], cond: { k: 'selfAnyCounter' } }; // Demon Wall
  if (/^whenever ~ becomes the target of a spell or ability an opponent controls, counter that spell or ability unless its controller pays \{\d+\}$/.test(l)) return { kind: 'wardLike', n: +/\{(\d+)\}/.exec(l)[1] }; // Frost Titan
  if (/^(?:delirium — )?as long as there are four or more card types among cards in your graveyard, ~ gets \+2\/\+2, has flying, and attacks each combat if able$/.test(l)) return { kind: 'selfIf', p: 2, t: 2, keywords: ['flying', 'mustattack'], cond: parseCond('there are four or more card types among cards in your graveyard') }; // Dragon's Rage Channeler
  if ((m = /^as long as an opponent has (\w+) or more cards in their graveyard, ~ gets \+(\d+)\/\+(\d+) and has ([a-z ,]+)$/.exec(l)) && kwList(m[4]).length) return { kind: 'selfIf', p: +m[2], t: +m[3], keywords: kwList(m[4]), cond: { k: 'oppGyN', n: wordToNum(m[1], 8) } }; // Thieves' Guild Enforcer
  if ((m = /^as long as you've drawn two or more cards this turn, ~ has ([a-z ,]+)$/.exec(l)) && kwList(m[1]).length) return { kind: 'selfIf', p: 0, t: 0, keywords: kwList(m[1]), cond: { k: 'drewN', n: 2 } }; // Foggy Swamp Hunters
  if (/^creatures of the chosen type your opponents control get -1\/-1$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'opponent', chosenSub: true }, p: -1, t: -1, keywords: [] }; // Plague Engineer
  if ((m = /^other ([a-z]+) you control get \+(\d+)\/\+(\d+) and have protection from ([a-z]+)$/.exec(l)) && isSubtype(singularSub(m[1])) && isSubtype(singularSub(m[4]))) return { kind: 'anthem', filter: parseGroup(`other ${m[1]} you control`), p: +m[2], t: +m[3], keywords: ['protection', `prot:sub:${singularSub(m[4])}`] }; // Feline Sovereign
  if (/^each untapped creature you control gets \+0\/\+2 as long as it's not attacking$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', untapped: true, notAttacking: true }, p: 0, t: 2, keywords: [] }; // Arcades Sabboth
  if (/^enchanted creature gets \+x\/\+y, where x is half the number of forests you control, rounded down, and y is half the number of forests you control, rounded up$/.test(l)) return [{ kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: 1, t: 0, count: '@forestsDown' } }, { kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: 0, t: 1, count: '@forestsUp' } }]; // Aspect of Wolf
  if (/^if you would create one or more treasure tokens, instead create those tokens plus an additional treasure token$/.test(l)) return { kind: 'plusTreasure' }; // Xorn
  // ---- v1.174 (fixer B, part 2) ----
  if (/^nonbasic lands are (mountain|island|swamp|forest|plains)s?$/.test(l)) return { kind: 'moon', sub: /mountain/.test(l) ? 'mountain' : /island/.test(l) ? 'island' : /swamp/.test(l) ? 'swamp' : /forest/.test(l) ? 'forest' : 'plains' }; // Blood Moon, Magus of the Moon, Harbinger of the Seas
  if (/^creature spells you cast cost \{1\} less to cast for each \+1\/\+1 counter on ~$/.test(l)) return { kind: 'costReduce', filter: 'creature', n: 1, perCounter: 'p1p1' }; // Animar
  if ((m = /^you may pay \{0\} rather than pay the mana cost for ([a-z]+) creature spells you cast$/.exec(l)) && isSubtype(m[1])) return { kind: 'freeCastType', subtype: m[1], creature: true }; // Rooftop Storm
  if ((m = /^spells you cast from your graveyard cost \{(\d+)\} less to cast$/.exec(l))) return { kind: 'awayLess', n: +m[1], zone: 'graveyard' }; // Gravebreaker Lamia
  if ((m = /^activated abilities of creatures you control cost \{(\d+)\} less to activate\. this effect can't reduce the mana in that cost to less than one mana$/.exec(l))) return { kind: 'abilityCostLessGroup', filter: { types: ['creature'], controller: 'you' }, n: +m[1], min1: true }; // Training Grounds
  if ((m = /^activated abilities of creature cards in your graveyard cost \{(\d+)\} less to activate$/.exec(l))) return { kind: 'gyAbilityDiscount', n: +m[1] }; // Embalmer's Tools
  if (/^each other creature you control enters with a number of additional \+1\/\+1 counters on it equal to ~'s toughness$/.test(l)) return { kind: 'etbExtra', subtype: "creature", perToughness: true }; // Arwen
  if ((m = /^each other creature you control enters with an additional ([a-z ]+) counter on it$/.exec(l)) && KEYWORDS.includes(m[1])) return { kind: 'etbExtra', subtype: "creature", ckind: `kw:${m[1]}` }; // Tayam
  if (/^each planeswalker you control enters with an additional loyalty counter on it$/.test(l)) return { kind: 'etbLoyalty' }; // Oath of Gideon
  if (/^if a card would be put into an opponent's graveyard from anywhere, exile it instead$/.test(l)) return { kind: 'gyVoid', who: 'opps' }; // Leyline of the Void
  if (/^if an instant or sorcery card would be put into a graveyard from anywhere, exile it instead$/.test(l)) return { kind: 'gyVoid', who: 'all', what: ['instant', 'sorcery'] }; // Dryad Militant
  if (/^if a nontoken creature an opponent owns would die or a creature card not on the battlefield would be put into an opponent's graveyard, exile that card instead$/.test(l)) return { kind: 'gyVoid', who: 'opps', what: ['creature'] }; // Anafenza
  if (/^if an opponent would mill one or more cards, they mill twice that many cards instead$/.test(l)) return { kind: 'millTwice' }; // Bruvac
  if (/^spells and abilities your opponents control can't cause their controller to search their library$/.test(l)) return { kind: 'oppsCantSearch', own: true }; // Ashiok, Dream Render
  if (/^if an opponent would search a library, that player searches the top four cards of that library instead$/.test(l)) return { kind: 'searchTop4' }; // Aven Mindcensor
  if ((m = /^whenever you tap a creature for mana, add an additional \{([wubrgc])\}$/.exec(l))) return { kind: 'creatureMana', color: m[1].toUpperCase() }; // Badgermole Cub, Leyline of Abundance
  if (/^whenever you tap a nonland permanent for mana, add one mana of any type that permanent produced$/.test(l)) return { kind: 'nonlandFlare' }; // Kinnan
  if (/^creatures don't untap during their controllers' untap steps$/.test(l)) return { kind: 'creaturesStayTapped' }; // Intruder Alarm
  if (/^~ can't be the target of black or red spells your opponents control$/.test(l)) return { kind: 'targetLimit', colors: ['B', 'R'], spells: true, opps: true }; // Fiendslayer Paladin
  if (/^~ can't be the target of nongreen spells or abilities from nongreen sources$/.test(l)) return { kind: 'targetLimit', only: 'G' }; // Gaea's Revenge
  // ---- v1.175 (fixer B, batch 2) ----
  if (/^if a source you control would deal damage to a permanent or player, it deals triple that damage to that permanent or player instead$/.test(l)) return { kind: 'dmgRule', op: 'mult', k: 3, by: 'you', to: 'any' }; // Fiery Emancipation
  if (/^untap all creatures and lands you control during each other player's untap step$/.test(l)) return ['creature', 'land'].map((ty) => ({ kind: 'untapOthers', group: { types: [ty], controller: 'you' } })); // Prophet of Kruphix
  if ((m = /^spells your opponents cast that target (one or more commanders|a creature or planeswalker) you control cost \{(\d+)\} more to cast$/.exec(l))) return { kind: 'targetSpellTax', n: +m[2], all: true, only: /commander/.test(m[1]) ? 'commander' : 'crePw' }; // Esior, Kasmina
  if (/^~ can't attack during extra turns$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['noattack'], cond: { k: 'extraNow' } }; // Medomai
  // ---- v1.175 (fixer B, batch 1) ----
  if (/^you may cast ~ from your graveyard or from exile$/.test(l)) return { kind: 'castSelfFromGy', exile: true }; // Squee, the Immortal
  if (/^spells and abilities your opponents control can't cause you to sacrifice permanents$/.test(l)) return { kind: 'noForcedSac' }; // Sigarda, Host of Herons
  if (/^you may activate equip abilities any time you could cast an instant$/.test(l)) return { kind: 'equipInstant', always: true }; // Leonin Shikari
  if ((m = /^when you control (\w+) or more ([a-z]+), sacrifice ~$/.exec(l)) && parseCond(`you control ${m[1]} or more ${m[2]}`)) return { kind: 'sacWhen', cond: parseCond(`you control ${m[1]} or more ${m[2]}`) }; // Endrek Sahr
  if ((m = /^when you control no permanents with ([a-z]+) counters on them, sacrifice ~$/.exec(l))) return { kind: 'sacWhen', noCounter: m[1] }; // Phylactery Lich
  if (/^if a wizard entering under your control causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.test(l)) return { kind: 'etbTriggersTwice', types: [], sub: "wizard", yours: true }; // Naban
  if (/^permanents entering don't cause abilities of permanents your opponents control to trigger$/.test(l)) return { kind: 'etbMute' }; // Elesh Norn, Mother of Machines
  // ---- v1.175 (fixer B, part 1: speed) ----
  if (/^~ can't attack or block unless you have max speed$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['pacified'], cond: { k: 'not', c: { k: 'maxSpeed' } } }; // Hazoret, Godseeker
  if (/^other creatures you control get \+x\/\+0, where x is your speed$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', other: true }, p: 1, t: 0, keywords: [], perCount: 'your speed' }; // Samut
  if (/^noncreature spells you cast cost \{x\} less to cast, where x is your speed$/.test(l)) return { kind: 'costReduce', filter: 'noncreature', n: 1, perSpeed: true };
  if ((m = /^~ has ([a-z ]+) and other creatures you control have ([a-z ]+)$/.exec(l)) && KEYWORDS.includes(m[1]) && KEYWORDS.includes(m[2])) return [{ kind: 'selfIf', p: 0, t: 0, keywords: [m[1]] }, { kind: 'anthem', filter: { types: ['creature'], controller: 'you', other: true }, p: 0, t: 0, keywords: [m[2]] }]; // Tsagan
  // ---- v1.174 (fixer B, part 1) ---- casting, activating, drawing, attacking and blocking limits
  if (/^spells with the chosen name can't be cast$/.test(l)) return { kind: 'castBan', who: 'all', named: true }; // Meddling Mage, Nevermore
  if (/^your opponents can't cast spells with the same name as the exiled card$/.test(l)) return { kind: 'castBan', who: 'opps', linked: true }; // Ixalan's Binding
  if (/^your opponents can't cast spells of the chosen color$/.test(l)) return { kind: 'castBan', who: 'opps', color: true }; // Iona
  if (/^players can't cast spells of the chosen type$/.test(l)) return { kind: 'castBan', who: 'all', chosenType: true }; // Archon of Valor's Reach
  if (/^your opponents can't cast spells from anywhere other than their hands$/.test(l)) return { kind: 'castBan', who: 'opps', notHand: true }; // Drannith Magistrate
  if (/^each opponent can't cast noncreature spells with mana value greater than the number of lands that player controls$/.test(l)) return { kind: 'castBan', who: 'opps', overLands: true }; // Lavinia
  if ((m = /^each player can't cast more than one (noncreature|nonartifact|creature) spell each turn$/.exec(l))) return { kind: 'castBan', who: 'all', cap: m[1] }; // Deafening Silence
  if (/^activated abilities of sources with the chosen name can't be activated(?: unless they're mana abilities)?$/.test(l)) return { kind: 'actBan', named: true, kw: /mana/.test(l) ? 'nonmanalock' : 'noactivate' }; // Pithing Needle, Phyrexian Revoker, Sorcerous Spyglass
  if ((m = /^activated abilities of (creatures|artifacts|enchantments|planeswalkers)( your opponents control)? can't be activated( unless they're mana abilities)?$/.exec(l))) return { kind: 'actBan', types: [m[1].slice(0, -1)], opps: !!m[2], kw: m[3] ? 'nonmanalock' : 'noactivate' }; // Linvala, Cursed Totem
  if (/^players can't activate planeswalkers' loyalty abilities$/.test(l)) return { kind: 'actBan', types: ['planeswalker'], kw: 'noloyalty' }; // The Immortal Sun
  if ((m = /^each (opponent|player) can't draw more than (one|two) cards? each turn$/.exec(l))) return { kind: 'drawCap', who: m[1] === 'player' ? 'all' : 'opps', n: wordToNum(m[2], 1) }; // Narset, Spirit of the Labyrinth
  if (/^if an opponent would draw a card except the first one they draw in each of their draw steps, instead that player skips that draw and you draw a card$/.test(l)) return { kind: 'drawThief' }; // Notion Thief
  if (/^if an opponent would draw two or more cards, instead you and that player each draw a card$/.test(l)) return { kind: 'almsDraw' }; // Alms Collector
  if (/^if you would draw a card, draw two cards instead$/.test(l)) return { kind: 'drawDouble', all: true }; // Thought Reflection
  if (/^if you would draw a card, instead look at the top three cards of your library, then put one into your hand and the rest into your graveyard$/.test(l)) return { kind: 'lichDraw' }; // Underrealm Lich
  if (/^creatures can't attack you$/.test(l)) return { kind: 'groupNoAttackYou', filter: { types: ['creature'] }, youOnly: true }; // Blazing Archon
  if (/^creatures with power greater than the number of cards in your hand can't attack$/.test(l)) return { kind: 'bridge' }; // Ensnaring Bridge
  if (/^creatures can't attack you or planeswalkers you control unless their controller pays \{x\} for each of those creatures, where x is the number of enchantments you control$/.test(l)) return { kind: 'attackTax', n: 0, per: 'enchantments you control' }; // Sphere of Safety
  if ((m = /^~ can't (block|attack) unless (you control .+)$/.exec(l))) { const c = parseCond(m[2]); if (c) return { kind: 'selfIf', p: 0, t: 0, keywords: [m[1] === 'block' ? 'cantblock' : 'noattack'], cond: { k: 'not', c } }; } // Marauding Boneslasher, Olog-hai Crusher
  if (/^~ can't attack or block unless you have one or fewer cards in hand$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['pacified'], cond: { k: 'not', c: { k: 'hand', max: 1 } } }; // Hazoret
  if (/^creatures your opponents control with counters on them can't attack or block$/.test(l)) return { kind: 'counterLock' }; // Kulrath Knight
  if ((m = /^creatures your opponents control without flying or reach can't block creatures with power (\d+) or less$/.exec(l))) return { kind: 'blockRule', r: 'kondo', n: +m[1] }; // Sidar Kondo
  if (/^creatures you control can't be blocked except by legendary creatures$/.test(l)) return { kind: 'blockRule', r: 'legends' }; // Midnight Pathlighter
  if (/^creatures with power greater than ~'s power can't block it$/.test(l)) return { kind: 'evadeGreater' }; // Silumgar Assassin
  if (/^~ can't be blocked except by walls and\/or creatures with flying$/.test(l)) return { kind: 'blockRule', r: 'riders' }; // Elven Riders
  if (/^~ can't be blocked if you've cast a historic spell this turn$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['unblockable'], cond: { k: 'castHistoric' } }; // Relic Runner
  if (/^spells you control can't be countered$/.test(l)) return { kind: 'uncounterAll' }; // Chimil
  // damage that changes ("dmgRule"): op + where it comes from (by) + where it goes (to)
  if ((m = /^prevent all (combat )?damage that would be dealt to attacking creatures you control$/.exec(l))) return { kind: 'dmgRule', op: 'prevent', to: 'attackers', combat: !!m[1] }; // Iroas, Dolmen Gate
  if (/^prevent all noncombat damage that would be dealt to you and other permanents you control$/.test(l)) return { kind: 'dmgRule', op: 'prevent', to: 'youOthers', noncombat: true }; // The Wanderer
  if (/^if a source you control would deal damage to a permanent or player, it deals double that damage to that permanent or player instead$/.test(l)) return { kind: 'dmgRule', op: 'mult', k: 2, by: 'you', to: 'any' }; // Angrath's Marauders
  if ((m = /^if a source you control with an (odd|even) mana value would deal damage to a permanent or player, it deals double that damage to that permanent or player instead$/.exec(l))) return { kind: 'dmgRule', op: 'mult', k: 2, by: 'you', mv: m[1], to: 'any' }; // Obosh
  if (/^if a source would deal damage to an opponent, it deals double that damage to that player instead$/.test(l)) return { kind: 'dmgRule', op: 'mult', k: 2, to: 'opp' }; // Fiendish Duo
  if ((m = /^if a (white|blue|black|red|green) source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus (\d+) instead$/.exec(l))) return { kind: 'dmgRule', op: 'plus', k: +m[2], by: 'you', color: COLOR_WORDS[m[1]], to: 'oppAll' }; // Torbran
  if (/^if ~ would deal combat damage to a player, it deals double that damage to that player instead$/.test(l)) return { kind: 'dmgRule', op: 'mult', k: 2, by: 'self', to: 'player', combat: true }; // Charging Tuskodon
  if ((m = /^if a (white|blue|black|red|green) instant or sorcery spell you control would deal damage, it deals double that damage instead$/.exec(l))) return { kind: 'dmgRule', op: 'mult', k: 2, by: 'you', color: COLOR_WORDS[m[1]], spell: true, to: 'any' }; // Fire Servant
  if (/^if damage would be dealt to ~, put that many \+1\/\+1 counters on it instead$/.test(l)) return { kind: 'dmgRule', op: 'grow', to: 'self' }; // Phytohydra
  if (/^if a source you control would deal noncombat damage to a creature an opponent controls, put that many -1\/-1 counters on that creature instead$/.test(l)) return { kind: 'dmgRule', op: 'shrink', by: 'you', to: 'oppCreature', noncombat: true }; // Soul-Scar Mage
  if (/^if ~ would deal combat damage to a player, instead put that many \+1\/\+1 counters on ~ and that player mills that many cards$/.test(l)) return { kind: 'dmgRule', op: 'szadek', by: 'self', to: 'player', combat: true }; // Szadek
  if ((m = /^if a source would deal damage to a planeswalker you control, prevent (\d+) of that damage$/.exec(l))) return { kind: 'dmgRule', op: 'less', k: +m[1], to: 'yourPw' }; // Djeru
  if (/^if a source would deal damage to you, prevent that damage and put an incarnation counter on ~$/.test(l)) return { kind: 'dmgRule', op: 'lives', counter: "incarnation", to: 'you' }; // Nine Lives
  if (/^if you control a creature, damage that would reduce your life total to less than 1 reduces it to 1 instead$/.test(l)) return { kind: 'lifeFloor', n: 1, creature: true }; // Worship
  // ---- v1.173 (fixer B, part 3: Food and Fellowship) ----
  if (/^~ can't be sacrificed$/.test(l)) return { kind: 'selfNoSac' }; // Hithlain Rope
  // ---- v1.173 (fixer B, part 2: Peace Offering) ----
  if (/^you may cast spells from your hand without paying their mana costs$/.test(l)) return { kind: 'freeCastHand' }; // Omniscience
  if ((m = /^if you would create an? ([a-z]+) token, (create an? .+? creature token) instead$/.exec(l)) && isSubtype(m[1])) { const e = [parseOne(m[2])].flat(); return e.length === 1 && e[0]?.type === 'token' ? { kind: 'tokenSwap', sub: m[1], token: e[0] } : null; } // Fisher's Talent
  // ---- v1.173 (fixer B, part 1: Deep Clue Sea) ----
  if ((m = /^the first activated ability of an artifact you activate each turn costs \{(\d+)\} less to activate$/.exec(l))) return { kind: 'firstArtActLess', n: +m[1] }; // Tezzeret, Betrayer of Flesh
  if ((m = /^as long as ([^,]+), ([a-z]+) you control can't be blocked$/.exec(l)) && isSubtype(singularSub(m[2]))) { const c = parseCond(m[1]); const f = parseGroup(`${m[2]} you control`); if (c && f) return { kind: 'anthem', filter: f, p: 0, t: 0, keywords: ['unblockable'], cond: c }; } // Detective of the Month
  if (/^clues you control are equipment in addition to their other types and have "equipped creature gets \+2\/\+0" and equip \{2\}$/.test(l)) return { kind: 'bloodEquip', sub: 'clue' }; // Armed with Proof
  // ---- v1.172 (fixer A, part 1: Soulbond) ---- what both creatures of a pair get while they're paired (702.95)
  if ((m = /^you may pay (\w+) \{e\} rather than pay the mana cost for permanent spells you cast$/.exec(l))) return { kind: 'energyAlt', n: wordToNum(m[1], 8) }; // Nissa, Worldsoul Speaker
  if (/^if you would get one or more \{e\}, you get twice that many \{e\} instead$/.test(l)) return { kind: 'energyTwice' }; // Aether Refinery
  if ((m = /^if one or more artifact tokens would be created under your control, those tokens plus an additional (.+? tokens?(?: with .+)?) are created instead$/.exec(l))) { const e = [parseOne(`create a ${m[1]}`)].flat(); return e.length === 1 && e[0]?.type === 'token' ? { kind: 'plusArtTokens', token: e[0] } : null; } // Stridehangar Automaton
  if (/^if a nontoken creature would enter and it wasn't cast, exile it instead$/.test(l)) return { kind: 'containPriest' }; // Containment Priest
  if (/^during your turn, your opponents can't cast spells or activate abilities of artifacts, creatures, or enchantments$/.test(l)) return [{ kind: 'noOppCastMyTurn' }, { kind: 'abolisher' }]; // Grand Abolisher
  if ((m = /^equipped creature gets \+(\d+)\/\+(\d+) for each land on the battlefield with the same name as the exiled card$/.exec(l))) return { kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: +m[1], t: +m[2], count: '@exiledTwins' } }; // Strata Scythe
  if ((m = /^as long as ~ is paired with another creature, (?:each of those creatures|both creatures) (gets?|has|have) (.+?)\.?$/.exec(l))) return pairGive(/^get/.test(m[1]) ? m[2] : `have ${m[2]}`);
  // ---- v1.172 (fixer B, part 1) ----
  if (/^~ can't attack or block$/.test(l)) return { kind: 'selfKeyword', keywords: ['pacified'] };
  if ((m = /^you may cast (\w+) spells and (\w+) spells as though they had flash$/.exec(l))) return { kind: 'flashFor', subtype: m[1], subtypes: [m[1], m[2]] }; // Whirlwing Stormbrood
  if ((m = /^you may play (plains|islands|swamps|mountains|forests) from your graveyard$/.exec(l))) return { kind: 'landsFromGy', sub: m[1] === 'plains' ? 'plains' : m[1].slice(0, -1) }; // Titania
  // ---- v1.171 (eleventh part) ----
  if (/^creature spells you cast cost \{1\} less to cast for each creature you control with a \+1\/\+1 counter on it$/.test(l)) return { kind: 'costReduce', filter: 'creature', n: 1, perP1: true }; // Hamza
  if (/^if a creature you control with a \+1\/\+1 counter on it would deal damage to a permanent or player, it deals double that damage instead$/.test(l)) return { kind: 'dmgSwing', mine: true, p1: true }; // Uncivil Unrest
  // ---- v1.171 (tenth part) ----
  if (/^no more than two creatures can attack you each combat$/.test(l)) return { kind: 'crawlspace' }; // Crawlspace
  if (/^~ can't be blocked as long as defending player controls the most creatures or is tied for the most$/.test(l)) return { kind: 'hooded' }; // Hooded Horror
  if ((m = /^each creature card in your hand has cycling ((?:\{[^}]+\})+)$/.exec(l))) return { kind: 'handCycling', cost: m[1] }; // Rhet-Tomb Mystic
  if (/^creatures you control that are zombies and\/or tokens get \+1\/\+1 and have flying$/.test(l)) return { kind: 'wingsOfGold' }; // On Wings of Gold
  // ---- v1.171 (ninth part) ----
  if ((m = /^as long as ~ has (five|ten) or more counters on it, it has (flying|indestructible) and is an? ([a-z]+) in addition to its other types$/.exec(l))) return { kind: 'bret', n: wordToNum(m[1], 5), kw: m[2], sub: m[3] }; // Hero of Bretagard
  if ((m = /^spells you cast from anywhere other than your hand cost \{(\d+)\} less to cast$/.exec(l))) return { kind: 'awayLess', n: +m[1] }; // Sage of the Beyond
  if (/^creatures attacking your opponents have double strike$/.test(l)) return { kind: 'atkFoesKw', kw: 'double strike' }; // Blast-Furnace Hellkite
  // ---- v1.171 (eighth part) ----
  if ((m = /^([a-z]+?)s you control can't attack or block$/.exec(l)) && isSubtype(m[1])) return { kind: 'ownSubLock', sub: m[1] }; // Doomed Artisan
  if (/^prevent all damage that would be dealt to creature tokens you control$/.test(l)) return { kind: 'tokenShield' }; // Emmara Tandris
  if (/^your opponents can't cast spells during combat$/.test(l)) return { kind: 'noOppCastCombat' }; // Marisi
  if ((m = /^([a-z]+) creatures you control have protection from creatures of the chosen type$/.exec(l)) && isSubtype(m[1])) return { kind: 'subProtChosen', sub: m[1] }; // Riders of Gavony
  if (/^as ~ becomes attached to a creature, choose a color$/.test(l)) return { kind: 'askColorOnAttach' }; // Sanctuary Blade
  if ((m = /^equipped creature gets \+(\d+)\/\+(\d+) and has protection from the last chosen color$/.exec(l))) return { kind: 'attached', p: +m[1], t: +m[2], keywords: ['prot:@srcColor'] };
  // ---- v1.171 (seventh part) ----
  if (/^creature spells you cast cost \{x\} less to cast, where x is the amount of life you gained this turn$/.test(l)) return { kind: 'costReduce', filter: 'creature', n: 1, perLife: true }; // Ezzaroot Channeler
  if (/^nonartifact spells you cast have improvise$/.test(l)) return { kind: 'nonArtImprovise' }; // Inspiring Statuary
  // ---- v1.171 (sixth part) ----
  if (/^lands you control and land cards you own that aren't on the battlefield are deserts in addition to their other types$/.test(l)) return { kind: 'desertLands' }; // Dune Chanter
  if ((m = /^you may play ([a-z]+) lands from your graveyard$/.exec(l))) return { kind: 'landsFromGy', sub: m[1] }; // Hazezon
  if (/^you may play land cards from your graveyard$/.test(l)) return { kind: 'landsFromGy' }; // Perennial Behemoth
  if ((m = /^creature spells you cast have offspring ((?:\{[^}]+\})+)$/.exec(l))) return { kind: 'grantOffspring', cost: m[1] }; // Zinnia
  if (/^creatures you control with power or toughness 1 or less can't be blocked$/.test(l)) return { kind: 'tetsuko' }; // Tetsuko Umezawa
  // ---- v1.171 (fifth part) ----
  if (/^if one or more creature tokens would be created under your control, that many 4\/4 white angel creature tokens with flying and vigilance are created instead$/.test(l)) return { kind: 'visitation' }; // Divine Visitation
  if (/^once during each of your turns, you may cast a creature spell from your graveyard by exiling three other cards from your graveyard in addition to paying its other costs$/.test(l)) return { kind: 'castFromGyOnce', filter: 'creature', exileOthers: 3 }; // Kotis
  if (/^creatures you control have all activated abilities of all land cards exiled with ~$/.test(l)) return { kind: 'stewardAbilities' }; // Steward of the Harvest
  // ---- v1.171 (fourth part) ----
  if (/^if a source would deal damage to a permanent or player, it deals double that damage to that permanent or player instead$/.test(l)) return { kind: 'dmgSwing', all: true }; // Dictate of the Twin Gods
  if (/^during your turn, if an opponent lost life this turn, you may play lands and cast spells from among cards exiled with ~$/.test(l)) return { kind: 'theater' }; // Theater of Horrors
  if (/^as long as an artifact creature you control is attacking, prevent all damage that would be dealt to ~$/.test(l)) return { kind: 'sanwellShield' };
  if (/^each artifact creature card in your graveyard has encore\. its encore cost is equal to its mana cost$/.test(l)) return { kind: 'artEncore' }; // Wire Surgeons
  if (/^each player may attack only the nearest opponent in the last chosen direction and planeswalkers controlled by that opponent$/.test(l)) return { kind: 'attackDirection' }; // Mystic Barrier
  if (/^~ enters with x \+1\/\+1 counters on it, where x is the total mana value of all cards revealed this way$/.test(l)) return { kind: 'etbCounters', n: '@revealed', counter: 'p1p1' }; // Naya Soulbeast
  if ((m = /^creature spells you control with power (\d+) or greater can't be countered$/.exec(l))) return { kind: 'bigUncounter', n: +m[1] }; // Spellbreaker Behemoth
  // ---- v1.171 (third part) ----
  if (/^if a source controlled by one of the chosen players would deal damage to the other chosen player or a permanent that player controls, that source deals double that damage to that player or permanent instead$/.test(l)) return { kind: 'dmgSwing', feud: true }; // Bitter Feud
  if (/^whenever a land's ability causes you to add one or more mana of the chosen color, add an additional one mana of that color$/.test(l)) return { kind: 'cagedSun' }; // Caged Sun
  if (/^survivors your opponents control can't block, and they can't attack you or planeswalkers you control$/.test(l)) return { kind: 'subLock', sub: 'survivor' }; // Varchild
  if (/^artifact spells you cast have convoke$/.test(l)) return { kind: 'artifactConvoke' }; // Chief Engineer
  // ---- v1.171 (second part) ----
  if (/^blood tokens you control are equipment in addition to their other types and have "equipped creature gets \+2\/\+0" and equip \{2\}$/.test(l)) return { kind: 'bloodEquip' }; // Arterial Alchemy
  if (/^each vampire creature card you own that isn't on the battlefield has madness\. the madness cost is equal to its mana cost$/.test(l)) return { kind: 'vampMadness' }; // Falkenrath Gorger
  if (/^~ has all activated abilities of all lands on the battlefield$/.test(l)) return { kind: 'allLandAbilities' }; // Manascape Refractor
  if (/^you may spend mana as though it were mana of any color to pay the activation costs of ~'s abilities$/.test(l)) return { kind: 'anyColorAbilities' };
  if ((m = /^enchanted creature gets ([+-]\d+)\/([+-]\d+), must be blocked if able, and is goaded$/.exec(l))) return { kind: 'attachedIf', p: +m[1], t: +m[2], keywords: ['mustbeblocked', 'goadedAura'] }; // Predatory Impetus
  if (/^no more than one creature can attack each combat$/.test(l)) return { kind: 'oneAttacker' }; // Silent Arbiter
  if (/^no more than one creature can block each combat$/.test(l)) return { kind: 'oneBlocker' };
  if (/^any player may cast spells as though they had flash$/.test(l)) return { kind: 'flashFor', all: true, any: true }; // Tidal Barracuda
  // ---- v1.171 (first part) ----
  if (/^you can't win the game and your opponents can't lose the game$/.test(l)) return { kind: 'oppsCantLose' }; // Abyssal Persecutor
  if ((m = /^([a-z]+) and ([a-z]+) cards in your graveyard have retrace$/.exec(l))) return { kind: 'gyRetrace', subs: [m[1], m[2]].map((w) => PLURALS[w] || w.replace(/s$/, '')) }; // Deeproot Historian
  if ((m = /^spells your opponents cast that target an? ([a-z]+) you control cost \{(\d+)\} more to cast$/.exec(l))) return { kind: 'targetSpellTax', n: +m[2], all: true, sub: m[1] }; // Kopala
  if ((m = /^abilities your opponents activate that target an? ([a-z]+) you control cost \{(\d+)\} more to activate$/.exec(l))) return { kind: 'targetAbilityTax', n: +m[2], sub: m[1] };
  if (/^if a creature you control would explore, instead it explores, then it explores again$/.test(l)) return { kind: 'exploreTwice' }; // Topography Tracker
  // ---- v1.170 (ninth part) ----
  if (/^~ enters under the control of an opponent of your choice$/.test(l)) return { kind: 'enterOpp' }; // Xantcha
  if (/^~ attacks each combat if able and can't attack its owner or planeswalkers its owner controls$/.test(l)) return { kind: 'xantchaAttack' };
  // ---- v1.170 (eighth part) ----
  if ((m = /^as long as ~ is (tapped|untapped), other permanents enter (tapped|untapped)$/.exec(l)) && m[1] === m[2]) return { kind: 'archelos', tapped: m[1] === 'tapped' };
  if (/^~ is all colors\. this ability doesn't affect its color identity$/.test(l)) return { kind: 'selfAllColors' }; // Fallaji Wayfarer
  if (/^multicolored spells you cast have convoke$/.test(l)) return { kind: 'multiConvoke' };
  if (/^each other multicolored creature you control gets \+1\/\+1 for each of its colors$/.test(l)) return { kind: 'alaraKnight' }; // Knight of New Alara
  if (/^if ~ would enter and it wasn't cast or no mana was spent to cast it, exile it instead$/.test(l)) return { kind: 'mustBePaid' }; // Primeval Spawn
  // ---- v1.170 (seventh part) ----
  if (/^~ has all activated abilities of all creature cards exiled with it$/.test(l)) return { kind: 'ownExiledAbilities' }; // Dark Impostor
  if (/^you may look at cards exiled with ~, and you may play lands and cast spells from among those cards$/.test(l)) return { kind: 'playMindEater' };
  if ((m = /^non-([a-z]+) creatures have base power and toughness (\d+)\/(\d+)$/.exec(l)) && isSubtype(m[1])) return { kind: 'allBase', not: m[1], base: [+m[2], +m[3]] }; // Harmonious Archon
  if ((m = /^during your turn, (creature tokens you control get \+\d+\/\+\d+)$/.exec(l))) return parseStatic(`as long as it's your turn, ${m[1]}`); // Prava of the Steel Legion
  // ---- v1.170 (sixth part) ----
  if (/^spells can't be countered$/.test(l)) return { kind: 'noCounters' }; // Lier, Disciple of the Drowned
  if (/^each instant and sorcery card in your graveyard has flashback\. the flashback cost is equal to that card's mana cost$/.test(l)) return { kind: 'lierFlashback' };
  if (/^~'s power is equal to 1 plus the number of card types among cards in your opponents' graveyards$/.test(l)) return { kind: 'cdaPT', count: '@oppGyTypes1', which: 'power' }; // Nighthawk Scavenger
  if ((m = /^creatures you control of the chosen type get \+(\d+)\/\+(\d+)\. as long as you have the city's blessing, they also have ([a-z ]+)$/.exec(l))) { const k = kwList(m[3]); const c = parseCond("you have the city's blessing"); return k.length && c ? [{ kind: 'anthem', other: false, subtype: '@chosen', p: +m[1], t: +m[2], keywords: [] }, { kind: 'anthem', other: false, subtype: '@chosen', p: 0, t: 0, keywords: k, cond: c }] : null; } // Radiant Destiny
  if ((m = /^each creature you control with an? ([a-z]+) counter on it has ([a-z ]+)$/.exec(l)) && kwList(m[2]).length) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you', counters: m[1] }, p: 0, t: 0, keywords: kwList(m[2]) }; // Kindred Boon
  // ---- v1.170 (fifth part) ----
  if ((m = /^boast abilities you activate cost \{1\} less to activate for each ([a-z]+) you control$/.exec(l)) && isSubtype(m[1])) return { kind: 'boastLess', sub: m[1] }; // Dragonkin Berserker
  if (/^the first time you would create one or more tokens during each of your turns, you may instead choose a creature other than ~ and create that many tokens that are copies of that creature$/.test(l)) return { kind: 'esix' };
  if ((m = /^creatures you control with no abilities get \+(\d+)\/\+(\d+)$/.exec(l))) return { kind: 'plainAnthem', p: +m[1], t: +m[2] }; // Ruxa
  if (/^for each creature you control with no abilities, you may have that creature assign its combat damage as though it weren't blocked$/.test(l)) return { kind: 'plainUnblocked' };
  // ---- v1.170 (fourth part) ----
  if (/^during your turn, each non-equipment artifact and non-aura enchantment you control with mana value 4 or greater is a 4\/4 elemental creature in addition to its other types and has indestructible, haste, and "whenever (?:~|this creature) deals combat damage to a player, draw a card\.?"$/.test(l)) return { kind: 'bello', minMv: 4, pt: [4, 4] };
  if (/^other creatures have "whenever ~ attacks, you may have it fight ~\.?"$/.test(l)) return { kind: 'groupGrant', filter: { types: ['creature'], other: true }, grant: { triggers: [{ on: [{ event: 'attacks', self: true }], optional: false, oncePerTurn: false, effects: [{ type: 'fightGrothama' }], unhandled: [], text: 'Whenever this creature attacks, you may have it fight Grothama.' }], activated: [], mana: [], unhandled: [] } };
  if (/^if a creature you control would deal damage to a permanent or player, it deals double that damage to that permanent or player instead$/.test(l)) return { kind: 'dmgSwing', mine: true }; // Gratuitous Violence
  if (/^the first spell you cast each turn that mana from a treasure was spent to cast has cascade$/.test(l)) return { kind: 'treasureCascade' }; // Rain of Riches
  if (/^all creatures able to block ~ or enchanted creature do so$/.test(l)) return [{ kind: 'selfKeyword', keywords: ['lure'] }, { kind: 'attached', p: 0, t: 0, keywords: ['lure'] }]; // Noble Quarry
  // ---- v1.170 (third part) ----
  if ((m = /^all lands are (plains|islands|swamps|mountains|forests) in addition to their other types$/.exec(l))) return { kind: 'allLandsType', sub: m[1] === 'plains' ? 'plains' : m[1].replace(/s$/, '') }; // Stormtide Leviathan
  if (/^creatures without flying or islandwalk can't attack$/.test(l)) return { kind: 'onlyKwAttack', kws: ['flying', 'islandwalk'] };
  if (/^~ has hexproof unless it's attacking or blocking$/.test(l)) return { kind: 'selfIf', p: 0, t: 0, keywords: ['hexproof'], cond: { k: 'notFighting' } }; // Tromokratis
  if (/^~ can't be blocked unless all creatures defending player controls block it$/.test(l)) return { kind: 'allBlockOrNone' };
  if (/^each opponent who cast a spell this turn can't attack with creatures$/.test(l)) return { kind: 'castersCantAttack' }; // Angelic Arbiter
  if (/^each opponent who attacked with a creature this turn can't cast spells$/.test(l)) return { kind: 'attackersCantCast' };
  if (/^players can't cast spells during combat$/.test(l)) return { kind: 'noCastCombat' }; // Basandra
  if ((m = /^(white|blue|black|red|green) creatures can't block$/.exec(l))) return { kind: 'colorCantBlock', color: COLOR_WORDS[m[1]] }; // Razorjaw Oni
  if (/^your opponents can't search libraries$/.test(l)) return { kind: 'oppsCantSearch' }; // Stranglehold
  if (/^if an opponent would begin an extra turn, that player skips that turn instead$/.test(l)) return { kind: 'oppsNoExtraTurns' };
  if (/^during each of your turns, you may cast a creature spell from your graveyard$/.test(l)) return { kind: 'castFromGyOnce', filter: 'creature' }; // Karador
  if (/^as an additional cost to cast creature spells, you may pay any amount of mana\. if you do, that creature enters with that many additional \+1\/\+1 counters on it$/.test(l)) return { kind: 'payForCounters' }; // Chorus of the Conclave
  // ---- v1.170 (second part) ----
  if (/^~ gets \+3\/\+3 for each opponent whose life total is less than half their starting life total$/.test(l)) return { kind: 'perEach', p: 3, t: 3, count: '@oppsBelowHalf' }; // Anya, Merciless Angel
  if (/^if a source would deal damage to an opponent or a permanent an opponent controls, that source deals double that damage to that player or permanent instead$/.test(l)) return { kind: 'dmgSwing', double: true }; // Gisela, Blade of Goldnight
  if (/^if a source would deal damage to you or a permanent you control, prevent half that damage, rounded up$/.test(l)) return { kind: 'dmgSwing', half: true };
  if (/^prevent all combat damage that would be dealt to attacking artifact creatures you control$/.test(l)) return { kind: 'safeAttackers', type: "artifact" }; // Losheel
  if (/^whenever an ability of equipped creature is activated, if it isn't a mana ability, you may pay \{1\}\. if you do, copy that ability\. you may choose new targets for the copy$/.test(l)) return { kind: 'copyHostAbility', cost: '{1}' }; // Battlemage's Bracers
  if (/^each creature you control can block an additional creature each combat$/.test(l)) return { kind: 'anthem', filter: { types: ['creature'], controller: 'you' }, p: 0, t: 0, keywords: ['extrablock'] }; // Brave the Sands
  if ((m = /^each other creature you control enters with a number of additional \+1\/\+1 counters on it equal to ~'s power and as an? ([a-z]+) in addition to its other types$/.exec(l))) return { kind: 'etbExtra', subtype: "creature", perPower: true, addSub: m[1] }; // Master Biomancer
  if (/^foods you control have all activated abilities of all creature cards exiled with ~$/.test(l)) return { kind: 'foodAbilities' }; // Hazel's Brewmaster
  if (/^during your turn, artifacts you control are foods in addition to their other types and have "\{2\}, \{t\}, sacrifice (?:this artifact|~): you gain 3 life\.?"$/.test(l)) return { kind: 'artifactsFood' }; // Gourmand's Talent
  // ---- v1.170 ----
  if ((m = /^as long as ([^,]+), ~ and (land creatures you control) get (\+\d+\/\+\d+)$/.exec(l))) { const c = parseCond(m[1]); const a = [].concat(parseStatic(`as long as ${m[1]}, ~ gets ${m[3]}`) || []); const b = [].concat(parseStatic(`${m[2]} get ${m[3]}`) || []); return c && a.length === 1 && b.length === 1 ? [a[0], { ...b[0], cond: c }] : null; } // Sylvan Advocate
  if (/^you may cast ~ from your graveyard, but not from anywhere else$/.test(l)) return [{ kind: 'castSelfFromGy' }, { kind: 'onlyFromGy' }]; // Haakon
  if ((m = /^as long as ~ is on the battlefield, you may cast ([a-z]+) spells from your graveyard$/.exec(l)) && isSubtype(m[1])) return { kind: 'castGyMany', filter: m[1] };
  if ((m = /^during each of your turns, you may cast an? ([a-z]+) creature spell from your graveyard$/.exec(l))) return { kind: 'castFromGyOnce', filter: `${m[1]} creature` }; // Gisa and Geralf
  if ((m = /^creature spells with ([a-z ]+?) you cast cost \{(\d+)\} less to cast$/.exec(l)) && KEYWORDS.includes(m[1])) return { kind: 'costReduce', filter: `@kw:${m[1]}`, n: +m[2] }; // Warden of Evos Isle
  if (/^creatures enchanted player controls attack each combat if able$/.test(l)) return { kind: 'curseMustAttack' }; // Curse of the Nightly Hunt
  if (/^enchanted permanent can't attack or block, and its activated abilities can't be activated unless they're mana abilities$/.test(l)) return [{ kind: 'pacifism' }, { kind: 'attached', p: 0, t: 0, keywords: ['nonmanalock'] }]; // Faith's Fetters
  if ((m = /^enchanted permanent is a colorless (plains|island|swamp|mountain|forest) land$/.exec(l))) return { kind: 'transmute', land: m[1], colors: [] }; // Song of the Dryads
  if (/^as long as ~ is attacking, for each creature you control, you may have that creature assign its combat damage as though it weren't blocked$/.test(l)) return { kind: 'siegeAll' }; // Siege Behemoth
  // ---- v1.169 ----
  if (/^each other creature you control enters with an additional x \+1\/\+1 counters on it, where x is the number of \+1\/\+1 counters on ~$/.test(l)) return { kind: 'etbExtra', subtype: "creature", perCounter: true }; // Bloodspore Thrinax
  if (/^if a creature you control being dealt damage causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.test(l)) return { kind: 'dealtTwice' }; // Wayta
  if ((m = /^~ and enchanted creature each get (.+)$/.exec(l))) { const a = [].concat(parseStatic(`~ gets ${m[1]}`) || []); const b = [].concat(parseStatic(`enchanted creature gets ${m[1]}`) || []); return a.length && b.length ? [...a, ...b] : null; } // Nighthowler
  if ((m = /^once during each of your turns, you may play a land from your graveyard or cast a permanent spell with mana value (\d+) or less from your graveyard\. if you do, it gains "when ~ is put into a graveyard from the battlefield, exile it and you gain 2 life\.?"$/.exec(l))) return { kind: 'castFromGyOnce', filter: 'permanent', maxMv: +m[1], land: true, paragon: true }; // Serra Paragon
  if ((m = /^you may cast ~ from your graveyard by paying ((?:\{[^}]+\})+) and (sacrificing two creatures) rather than paying its mana cost$/.exec(l))) return { kind: 'gySacCast', cost: `${m[1]}, sacrifice two creatures` }; // Scourge of Nel Toth
  // ---- v1.167 ----
  if (/^~'s power and toughness are each equal to the number of cards in the chosen player's graveyard$/.test(l)) return { kind: 'cdaPT', count: '@chosenGy', which: 'both' }; // v1.168: Sewer Nemesis
  if (/^~'s power and toughness are each equal to the exiled card's mana value$/.test(l)) return { kind: 'cdaPT', count: '@exiledCardMv', which: 'both' }; // Living Lore
  if (/^if a source would deal damage to the chosen player or a permanent they control, it deals double the damage instead$/.test(l)) return { kind: 'dmgToChosen' }; // Sawhorn Nemesis
  if ((m = /^creatures controlled by players who chose (war|peace) get \+(\d+)\/\+(\d+)$/.exec(l))) return { kind: 'sidePump', side: m[1], p: +m[2], t: +m[3] }; // Archangel of Strife
  if (/^each player may attack only the nearest opponent in the chosen direction and planeswalkers controlled by that opponent$/.test(l)) return { kind: 'attackDirection' }; // Pramikon
  if (/^each spell you cast costs \{1\} less to cast for each of the chosen colou?rs it is$/.test(l)) return { kind: 'cheaperChosenColors' }; // Seal of the Guildpact
  if (/^if a creature attacking causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.test(l)) return { kind: 'attackTwice' }; // v1.168: Windcrag Siege
  if (/^spells your opponents cast that target you or a permanent you control cost \{2\} more to cast$/.test(l)) return { kind: 'targetSpellTax', n: 2, all: true }; // Monastery Siege
  if (/^~ has protection from the chosen colou?r$/.test(l)) return { kind: 'selfKeyword', keywords: ['prot:@chosen'] }; // Voice of All
  if (/^~ has protection from the chosen player$/.test(l)) return { kind: 'selfKeyword', keywords: ['prot:@player'] }; // True-Name Nemesis
  if (/^if a triggered ability of another creature you control of the chosen type triggers, it triggers an additional time$/.test(l)) return { kind: 'chosenTwice' }; // v1.168: Roaming Throne
  if ((m = /^as long as the top card of your library is an? ([a-z]+) card, ~ has all activated abilities of that card$/.exec(l)) && isSubtype(m[1])) return { kind: 'topAbilities', sub: m[1] }; // Conspicuous Snoop
  if (/^if you would draw a card except the first one you draw in each of your draw steps, draw two cards instead$/.test(l)) return { kind: 'drawDouble' }; // Alhammarret's Archive
  if ((m = /^~ can't be blocked if you control an? ([a-z]+)$/.exec(l)) && isSubtype(m[1])) return { kind: 'selfIf', p: 0, t: 0, keywords: ['unblockable'], cond: { k: 'count', what: m[1], min: 1, other: false } }; // Geordi La Forge
  if (/^if you would proliferate, proliferate twice instead$/.test(l)) return { kind: 'proliferateTwice' }; // Tekuthal
  if ((m = /^creature spells you cast have (demonstrate|convoke)$/.exec(l))) return { kind: 'creatureSpellsHave', kw: m[1] }; // Silverquill Lecturer, Prop Room
  if (/^each creature you control gets \+1\/\+0 for each time it has attacked this turn$/.test(l)) return { kind: 'attackedPump' }; // Moraug
  if (/^during your turn, as long as you've sacrificed a nontoken permanent this turn, you may play cards exiled with ~$/.test(l)) return { kind: 'playExiledAfterSac' }; // Evendo Brushrazer
  if (/^once during each of your turns, you may cast a permanent spell from your graveyard by sacrificing a land in addition to paying its other costs$/.test(l)) return { kind: 'castFromGyOnce', filter: 'permanent', maxMv: null, sacLand: true }; // Exploration Broodship
  if (/^(?:[a-z ]+ — )?as long as an opponent has cast a spell this turn, you may cast spells as though they had flash$/.test(l)) return { kind: 'flashFor', all: true, cond: { k: 'oppCast' } }; // Captain Mar-Vell
  if ((m = /^nontoken creatures you control enter with an additional \+1\/\+1 counter on them for each creature that died under your control this turn$/.exec(l))) return { kind: 'etbExtra', subtype: "creature", nontoken: true, perDied: true }; // Gorma
  if ((m = /^([a-z]+) permanent spells you cast from your hand have evoke ((?:\{[^}]+\})+)$/.exec(l)) && isSubtype(m[1])) return { kind: 'grantEvoke', sub: m[1], cost: m[2] }; // Ashling
  if (/^during each of your turns, you may play a land and cast a permanent spell of each permanent type from your graveyard$/.test(l)) return { kind: 'playEachTypeGy' }; // Muldrotha
  if (/^if you casting or copying an instant or sorcery spell causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time$/.test(l)) return { kind: 'spellTriggersTwice' }; // v1.166: Veyran
  if (/^if you would roll one or more planar dice, instead roll that many planar dice plus one and ignore one$/.test(l)) return { kind: 'planarDice' }; // v1.163: Ichor Elixir (this app has no planar dice)
  // v1.163: Darksteel Mutation, Imprisoned in the Moon — the same change of definition as "loses all abilities and is …".
  if ((m = /^enchanted (?:creature|permanent) is an? ((?:white|blue|black|red|green|colorless) )?([a-z]+)( artifact)? creature with base power and toughness (\d+)\/(\d+)(?: and has ([a-z ]+))?, and it loses all other abilities, card types, and creature types$/.exec(l)) && isSubtype(m[2]) && (!m[6] || kwList(m[6]).length)) return { kind: 'transmute', pt: [m[4], m[5]], sub: m[2], ...(m[1] ? { colors: { white: ['W'], blue: ['U'], black: ['B'], red: ['R'], green: ['G'], colorless: [] }[m[1].trim()] } : {}), ...(m[3] ? { artifact: true } : {}), ...(m[6] ? { gives: m[6][0].toUpperCase() + m[6].slice(1) } : {}) };
  if (/^enchanted permanent is a colorless land with "\{t\}: add \{c\}\.?" and loses all other card types and abilities$/.test(l)) return { kind: 'transmute', land: true, colors: [], gives: '{t}: add {c}' };
  if (/^(?:enchanted|equipped) creature is goaded$/.test(l)) return { kind: 'attachedIf', p: 0, t: 0, keywords: ['goadedAura'] };
  if (/^prevent all combat damage that would be dealt to and dealt by ~$/.test(l)) return { kind: 'fogBank' };
  // Unbreathing Horde, Phantom creatures (v1.88): damage to it is prevented and a +1/+1 counter comes off instead.
  if (/^if ~ would be dealt damage, prevent that damage and remove a \+1\/\+1 counter from (?:it|~)$|^if damage would be dealt to ~, prevent that damage\. remove a \+1\/\+1 counter from ~$/.test(l)) return { kind: 'phantom' };
  // Always-on wording written with "gain": "Zombies you control gain deathtouch" = "have"; "gain +1/+1" = "get +1/+1".
  if (!/until|this turn|for as long|^when|^whenever|^at the beginning|^if /.test(l)) {
    l = l.replace(/ gains? ([+-]\d+\/[+-]\d+)/, ' get $1').replace(/^(~) gains /, '$1 has ').replace(/^((?!~)[a-z ,'-]+?) gains? (?=[a-z])/, '$1 have ');
  }
  // "Skeletons you control and other Zombies you control get +1/+1 and have deathtouch": one anthem per group.
  if ((m = /^(.+? you control) and (.+? you control) ((?:get|have) .+)$/.exec(l))) {
    const a = parseStatic(`${m[1]} ${m[3]}`); const b = parseStatic(`${m[2]} ${m[3]}`);
    if (a && b && !Array.isArray(a) && !Array.isArray(b)) return [a, b];
  }
  // v1.114: a quoted ability only while a condition holds (Orochi Merge-Keeper "As long as ~ is modified, it has "{T}: Add {G}{G}."",
  // Kosei, Careful Cultivation "As long as enchanted permanent is a creature, it gets +1/+3 and has reach and "…"").
  if ((m = /^as long as (.+?), (~|it|enchanted permanent|enchanted creature|equipped creature) (?:gets ([+-]\d+)\/([+-]\d+) and )?(?:has|have) (?:([a-z ,]+?),? and )?"(.+?)\.?"$/.exec(l))) {
    const att = /^(?:equipped|enchanted) /.test(m[2]) || (m[2] === 'it' && /^(?:equipped|enchanted) /.test(m[1]));
    let c = parseCond(m[1]); const gr = grantedAbilities(m[6] + '.'); const kws = m[5] ? kwList(m[5]) : [];
    if (c && gr && !gr.keywords?.length && (!m[5] || kws.length === m[5].split(/,\s*|\s+and\s+/).filter(Boolean).length)) {
      if (att) c = itIs(c, 'attached');
      const st = { kind: att ? 'attachedIf' : 'selfIf', p: m[3] ? +m[3] : 0, t: m[4] ? +m[4] : 0, keywords: kws, cond: c };
      return att ? { ...st, abilities: gr } : [st, { kind: 'groupGrant', selfOnly: true, filter: {}, cond: c, grant: gr }];
    }
  }
  // v1.140: "As long as equipped creature is named Blue Ranger, it can't be blocked." (Power Lance)
  if ((m = /^as long as ((?:equipped|enchanted) creature is .+?), it can't be blocked$/.exec(l))) { const c = parseCond(m[1]); if (c) return { kind: 'attachedIf', p: 0, t: 0, keywords: ['unblockable'], cond: itIs(c, 'attached') }; }
  // "~ has flying as long as you control an artifact", "~ gets +2/+2 as long as it's your turn", "during your turn, ~ has first strike".
  {
    let mm = /^as long as ((?:equipped|enchanted) creature is named .+), (it) (gets? [+-]\d+\/[+-]\d+(?: and (?:has|have) .+)?|(?:has|have) .+)$/.exec(l) || /^(?:as long as (.+?), )(.+?) (gets? [+-]\d+\/[+-]\d+(?: and (?:has|have) .+)?|(?:has|have) .+)$/.exec(l.replace(/^(as long as (?:equipped|enchanted) creature is .+?), it gets an additional /, '$1, it gets ')); // v1.135: Heavy Mattock
    let cond = mm && mm[1]; let who = mm && mm[2]; let what = mm && mm[3];
    if (!mm && (mm = /^(~|equipped creature|enchanted creature) (gets? [+-]\d+\/[+-]\d+(?: and (?:has|have) .+?)?|has .+?) as long as (.+)$/.exec(l))) { who = mm[1]; what = mm[2]; cond = mm[3]; }
    // v1.112: "Saprolings you control get +2/+2 as long as you have the city's blessing" (Tendershoot Dryad)
    if (!mm && (mm = /^((?:other )?[a-z ]+? you control) (gets? [+-]\d+\/[+-]\d+(?: and (?:has|have) .+?)?|(?:has|have) .+?) as long as (.+)$/.exec(l))) { who = mm[1]; what = mm[2]; cond = mm[3]; }
    if (!mm && (mm = /^during your turn, (~|equipped creature|enchanted creature|creatures you control|other creatures you control) (gets? [+-]\d+\/[+-]\d+(?: and (?:has|have) .+)?|(?:has|have) .+)$/.exec(l))) { who = mm[1]; what = mm[2]; cond = "it's your turn"; }
    if (!mm && (mm = /^~ (gets? [+-]\d+\/[+-]\d+(?: and has .+)?|has .+)$/.exec(l))) { who = '~'; what = mm[1]; cond = null; }
    if (mm) {
      const c = cond == null ? {} : cond === "it's your turn" ? { k: 'myTurn' } : cond === "it's not your turn" ? { k: 'notMyTurn' } : parseCond(cond);
      const pm = /^gets? ([+-]\d+)\/([+-]\d+)(?: and (?:has|have) (.+))?$/.exec(what);
      const wd = /^(?:has|have) ward \{(\d+)\}$/.exec(what); // v1.114: K-9, Mark I
      const bp = /^(?:has|have) base power and toughness (\d+)\/(\d+)(?:(?:,? and |, )([a-z ,]+))?$/.exec(what); // v1.114: Timber Paladin
      const g = wd ? { keywords: ['ward'] } : bp ? (bp[3] ? parseGrant(bp[3]) : { keywords: [] }) : pm ? (pm[3] ? parseGrant(pm[3]) : { keywords: [] }) : parseGrant(what.replace(/^(has|have) /, ''));
      if (c && g && !g.choice && !g.protChoice && !(bp && !/^(~|it|this creature)$/.test(who))) {
        const base = { p: pm ? +pm[1] : 0, t: pm ? +pm[2] : 0, keywords: g.keywords, ...(c.k ? { cond: c } : {}), ...(wd ? { ward: +wd[1] } : {}), ...(bp ? { base: [+bp[1], +bp[2]] } : {}) };
        if (who === '~' || who === 'this creature' || (who === 'it' && /^(?:~|it) /.test(cond || ''))) return { kind: 'selfIf', ...base };
        if (/^(equipped|enchanted) creature$/.test(who) || (who === 'it' && /^(?:equipped|enchanted) (?:creature|permanent) /.test(cond || ''))) return { kind: 'attachedIf', ...base, ...(base.cond ? { cond: itIs(base.cond, 'attached') } : {}) };
        const f = parseGroup(who);
        if (f && (f.controller || /creatures?|tokens?/.test(who))) return { kind: 'anthem', filter: f, ...base };
      }
    }
  }
  // v1.112: "Other artifacts you control have ward {2}" (Bronze Guardian), "Goblins and Orcs you control have ward {2}" (Saruman).
  if ((m = /^(?!~ |it |this |enchanted |equipped )(.+?) (?:have|has) ward \{(\d+)\}$/.exec(l))) {
    const two = /^([a-z]+) and ([a-z]+) you control$/.exec(m[1]);
    if (two) { const a = parseGroup(`${two[1]} you control`); const b = parseGroup(`${two[2]} you control`); if (a && b) return [a, b].map((f) => ({ kind: 'anthem', filter: f, p: 0, t: 0, keywords: ['ward'], ward: +m[2] })); }
    const f = parseGroup(m[1]); if (f && f.controller === 'you') return { kind: 'anthem', filter: f, p: 0, t: 0, keywords: ['ward'], ward: +m[2] };
  }
  if (/^creatures with power less than ~'s power can't block creatures you control$/.test(l)) return { kind: 'groupEvadeLess' }; // v1.154: Champion of Lambholt
  if (/^~ has annihilator x, where x is the number of \+1\/\+1 counters on it$/.test(l)) return { kind: 'annihilatorCounters' }; // v1.154: Ulamog, the Defiler
  // v1.112: "Squirrels you control get +1/+1 for each acorn counter on ~" (Chitterspitter), "Each legendary creature you control gets
  // +1/+1 for each other legendary creature you control" (Heroes' Podium), "Other Dwarves you control get +1/+0 for each artifact token you control".
  if ((m = /^(?!~ |it |this |enchanted |equipped )(?:each )?(.+?) gets? ([+-]\d+)\/([+-]\d+) for each (.+)$/.exec(l))) {
    const f = parseGroup(m[1]); const pc = /^(\+1\/\+1|[a-z]+) counters? on ~$/.exec(m[4]);
    if (f && (f.controller || /\bcreatures?\b/.test(m[1]) || f.subtype) && (pc || countable(m[4]))) return { kind: 'anthem', filter: f, p: +m[2], t: +m[3], keywords: [], ...(pc ? { perCounter: pc[1] === '+1/+1' ? 'p1p1' : pc[1] } : { perCount: m[4] }) };
  }
  // v1.115: Knowledge Is Power — "Creatures you control get +X/+X, where X is the number of cards you've drawn this turn."
  if ((m = /^(?!~ |it |this |enchanted |equipped )(?:each )?(.+?) gets? \+x\/\+x, where x is (?:the number of )?(.+)$/.exec(l)) && countable(m[2])) {
    const f = parseGroup(m[1]); if (f && (f.controller || /\bcreatures?\b/.test(m[1]) || f.subtype)) return { kind: 'anthem', filter: f, p: 1, t: 1, keywords: [], perCount: m[2] };
  }
  // Any group the shared group parser understands: "modified creatures you control have flying", "Elves you control get +1/+1",
  // "other attacking nontoken creatures you control get +1/+0", "creatures your opponents control get -1/-0".
  if ((m = /^(?!~|it |this |enchanted |equipped |each creature with mana value)(.+?) (?:get|gets) ([+-]\d+)\/([+-]\d+)(?: and (?:have|has) (.+))?$/.exec(l)) || (m = /^(?!~|it |this |enchanted |equipped )(.+?) (?:have|has) (.+)$/.exec(l))) {
    const twoPart = m.length === 5;
    const f = parseGroup(m[1]);
    const g = twoPart ? (m[4] ? parseGrant(m[4]) : { keywords: [] }) : parseGrant(m[2]);
    if (f && g && !g.choice && !g.protChoice && (f.controller || f.subtype || /\bcreatures?\b|\btokens?\b/.test(m[1])) && (twoPart || g.keywords.length)) {
      const legacy = !Object.keys(f).some((k) => !['types', 'controller', 'other', 'subtype', 'token'].includes(k)) && f.controller === 'you' && f.types.length === 1 && /creatures you control/.test(m[1]);
      if (!legacy) return { kind: 'anthem', filter: f, p: twoPart ? +m[2] : 0, t: twoPart ? +m[3] : 0, keywords: g.keywords };
    }
  }
  if ((m = /^(other )?(?:([a-z]+) )?creatures you control get ([+-]\d+)\/([+-]\d+)(?: and have ([a-z ,]+))?$/.exec(l)) && (!m[2] || !['nontoken', 'attacking'].includes(m[2]) || true)) {
    // v1.154: "Equipped / enchanted / tapped creatures you control …" is a state, not a creature type (it used to match nothing).
    if (m[2] && ['equipped', 'enchanted', 'modified', 'tapped', 'untapped', 'nontoken', 'blocking'].includes(m[2])) { const f = parseGroup(`${m[1] ? 'other ' : ''}${m[2]} creatures you control`); if (f) return { kind: 'anthem', filter: f, p: +m[3], t: +m[4], keywords: kwList(m[5]) }; }
    return { kind: 'anthem', other: !!m[1], subtype: m[2] && !['nontoken', 'attacking', 'tapped', 'untapped'].includes(m[2]) ? m[2] : null, attackingOnly: m[2] === 'attacking', p: +m[3], t: +m[4], keywords: kwList(m[5]) };
  }
  if ((m = /^(other )?(?:([a-z]+) )?creatures you control have ([a-z ,]+)$/.exec(l)) && kwList(m[3]).length) {
    if (m[2] && ['equipped', 'enchanted', 'modified', 'tapped', 'untapped', 'nontoken', 'blocking'].includes(m[2])) { const f = parseGroup(`${m[1] ? 'other ' : ''}${m[2]} creatures you control`); if (f) return { kind: 'anthem', filter: f, p: 0, t: 0, keywords: kwList(m[3]) }; } // v1.154: Dalakos, Halvar
    return { kind: 'anthem', other: !!m[1], subtype: m[2] || null, p: 0, t: 0, keywords: kwList(m[3]) };
  }
  if ((m = /^(other )?creatures you control (?:of|that are) the chosen type get ([+-]\d+)\/([+-]\d+)(?: and have ([a-z ,]+))?$/.exec(l))) return { kind: 'anthem', other: !!m[1], subtype: '@chosen', p: +m[2], t: +m[3], keywords: kwList(m[4]) };
  if ((m = /^~ has ([a-z ,]+?) as long as (it's untapped|it's tapped|it's your turn|it's not your turn|it's attacking)$/.exec(l))) return { kind: 'selfKwIf', keywords: kwList(m[1]), when: m[2] };
  if ((m = /^as long as it's your turn, ~ has ([a-z ,]+)$/.exec(l))) return { kind: 'selfKwIf', keywords: kwList(m[1]), when: "it's your turn" };
  if ((m = /^each creature you control with a counter on it has "\{t\}: add (\{[wubrgc]\}|one mana of any colou?r)\.?"$/.exec(l))) return { kind: 'grantMana', color: /any/.test(m[1]) ? null : m[1][1].toUpperCase() };
  if (/^you may play lands from the top of your library$/.test(l)) return { kind: 'landsFromTop' };
  if (/^you may play lands from your graveyard$/.test(l)) return { kind: 'landsFromGy' };
  if (/^play with the top card of your library revealed$/.test(l)) return { kind: 'revealTop' };
  if ((m = /^~ can't be blocked by creatures with power (\d+) or less$/.exec(l))) return { kind: 'evadePower', n: +m[1] };
  if (/^creatures with power less than ~'s power can't block it$/.test(l)) return { kind: 'evadeLess' };
  if ((m = /^creatures can't attack you(?: or planeswalkers you control)? unless their controller pays \{(\d+)\} for each (?:creature they control that's attacking you|of those creatures)/.exec(l))) return { kind: 'attackTax', n: +m[1] };
  if (/^lands you control have "\{t\}: add one mana of any colou?r\.?"$/.test(l) || /^lands you control are every basic land type in addition to their other types$/.test(l)) return { kind: 'landsAnyColor' };
  // v1.114: "an additional {G}{G}" (Overgrowth), "two mana in any combination of colors" (Dawn's Reflection).
  if (/^whenever enchanted (?:land|forest|plains|island|swamp|mountain) is tapped for mana, its controller adds an additional one mana of the chosen colou?r$/.test(l)) return { kind: 'attachedMana', n: 1, color: "chosen" }; // v1.173: Utopia Sprawl
  if ((m = /^whenever enchanted land is tapped for mana, its controller adds an additional \{([wubrgc])\}((?:\{\1\})+)$/.exec(l))) return { kind: 'attachedMana', n: 1 + m[2].length / 3, color: m[1].toUpperCase() };
  if ((m = /^whenever enchanted land is tapped for mana, its controller adds an additional (\w+) mana in any combination of colou?rs$/.exec(l))) return { kind: 'attachedMana', n: wordToNum(m[1], 1), color: null };
  if ((m = /^whenever enchanted land is tapped for mana, its controller adds an additional (one mana of any colou?r|\{([wubrgc])\}|(\w+) mana of any one colou?r)$/.exec(l))) return { kind: 'attachedMana', n: m[4] ? wordToNum(m[4], 1) : 1, color: m[2] ? m[2].toUpperCase() : null };
  if ((m = /^if you would gain life, you gain that much life plus (\d+) instead$/.exec(l))) return { kind: 'lifePlus', n: +m[1] };
  if ((m = /^creature tokens you control get ([+-]\d+)\/([+-]\d+)(?: and have ([a-z ,]+))?$/.exec(l))) return { kind: 'anthem', tokenOnly: true, p: +m[1], t: +m[2], keywords: kwList(m[3]) };
  if ((m = /^creature tokens you control have ([a-z ,]+)$/.exec(l)) && kwList(m[1]).length) return { kind: 'anthem', tokenOnly: true, p: 0, t: 0, keywords: kwList(m[1]) };
  // Token doublers: Parallel Lives, Anointed Procession, Doubling Season, Mondrak, Adrix and Nev, Ojer Taq, Primal Vigor.
  if ((m = /(?:if (?:an effect|one or more effects) would create one or more (creature )?tokens under your control, it creates|if one or more (creature )?tokens would be created under your control,|if one or more (creature )?tokens would be created,) (twice|three times) that many(?: of those tokens)?(?: are created)? instead/.exec(l))) return { kind: 'tokenMult', mult: m[4] === 'twice' ? 2 : 3, creatureOnly: !!(m[1] || m[2] || m[3]), anyone: /would be created,/.test(l) };
  if ((m = /if an effect would put one or more counters on a permanent you control, it puts twice that many of those counters on that permanent instead/.exec(l))) return { kind: 'counterMult', mult: 2, any: true };
  if (/if one or more \+1\/\+1 counters would be put on (?:a creature|another creature|a permanent) you control, (?:twice that many|that many plus one) \+1\/\+1 counters are put on (?:it|that creature|that permanent) instead/.test(l)) return { kind: 'counterMult', plus: /plus one/.test(l) ? 1 : 0, mult: /twice/.test(l) ? 2 : 1, ...(/another creature/.test(l) ? { other: true } : {}) }; // v1.128: Scryfall's Benevolent Hydra says "another"
  if ((m = /^if you would create (?:a|one or more) clue, food, or treasure tokens?, instead create/.exec(l))) return { kind: 'manufactor' };
  // */* creatures and "gets +1/+1 for each".
  // A size the game can't count isn't automated: it becomes a Manual step, and the creature isn't killed for
  // having 0 toughness (ptManual) — you set its size with counters instead (v1.65).
  if ((m = /^~'s power and toughness are each equal to (?:the number of |twice the number of )?(.+)$/.exec(l))) return countable(m[1]) ? { kind: 'cdaPT', count: m[1], twice: /twice/.test(l), which: 'both' } : { kind: 'ptManual', count: m[1], unhandled: true };
  // Lhurgoyf, Barrowgoyf (v1.112): "… and its toughness is equal to that number plus 1"
  if ((m = /^~'s power is equal to (?:the number of )?(.+?) and its toughness is equal to that number plus (\d+)$/.exec(l)) && countable(m[1])) return { kind: 'cdaPT', count: m[1], which: 'both', plusT: +m[2] };
  // v1.126: Daxos — "~'s toughness is equal to your devotion to white."
  if ((m = /^~'s (power|toughness) is equal to your devotion to (white|blue|black|red|green)$/.exec(l))) return { kind: 'cdaPT', count: '@devotion:' + COLOR_WORDS[m[2]], which: m[1] };
  if ((m = /^~'s toughness is equal to (?:the number of )?(.+)$/.exec(l)) && countable(m[1])) return { kind: 'cdaPT', count: m[1], which: 'toughness' }; // v1.113 (Treefolk Seedlings)
  if ((m = /^~'s power is equal to (?:the number of )?(.+)$/.exec(l))) return countable(m[1]) ? { kind: 'cdaPT', count: m[1], which: 'power' } : { kind: 'ptManual', count: m[1], unhandled: true };
  // v1.113: "~ gets +X/+0, where X is the greatest power among creature cards in your graveyard" (Carrion Grub): +1/+0 per point.
  if ((m = /^~ gets \+(x|0)\/\+(x|0), where x is (.+)$/.exec(l)) && countable(m[3]) && (m[1] === 'x' || m[2] === 'x')) return { kind: 'perEach', p: m[1] === 'x' ? 1 : 0, t: m[2] === 'x' ? 1 : 0, count: m[3] };
  // v1.130: Dread Slag — "~ gets -4/-4 for each card in your hand." (any signs)
  if ((m = /^~ gets ([+-]\d+)\/([+-]\d+) for each (.+)$/.exec(l)) && !(m[1].startsWith('+') && m[2].startsWith('+')) && countable(m[3])) return { kind: 'perEach', p: +m[1], t: +m[2], count: m[3] };
  if ((m = /^~ gets \+(\d+)\/\+(\d+) for each (.+)$/.exec(l))) return countable(m[3]) ? { kind: 'perEach', p: +m[1], t: +m[2], count: m[3] } : { kind: 'ptManual', count: m[3], unhandled: true };
  if (/^~ doesn't untap during your untap step$/.test(l)) return { kind: 'noUntap' };
  // Claustrophobia / Fall from Favor: "Enchanted creature doesn't untap during its controller's untap step [unless that player is the monarch]."
  if ((m = /^(enchanted|equipped) (?:creature|permanent|artifact|land) doesn't untap during its controller's untap step( unless that player is the monarch)?$/.exec(l))) return { kind: 'attachedNoUntap', ...(m[2] ? { unlessMonarch: true } : {}) };
  // Deck-building rules (Nazgûl, Relentless Rats): nothing to do in a game.
  if (/^a deck can have (?:any number of|up to \w+) cards named ~$/.test(l)) return { kind: 'deckRule' };
  if ((m = /^~ enters (?:the battlefield )?with (?:a|an|one) (\+1\/\+1|charge) counter on it for each time it was kicked$/.exec(l))) return { kind: 'etbCounters', n: '@kicks', counter: m[1] === 'charge' ? 'charge' : 'p1p1' };
  if ((m = /^~ enters (?:the battlefield )?with (?:a|an|one) (\+1\/\+1|charge) counter on it for each (.+)$/.exec(l)) && countable(m[2])) return { kind: 'etbCounters', n: '@count', count: m[2], counter: m[1] === 'charge' ? 'charge' : 'p1p1' };
  if ((m = /^~ enters (?:the battlefield )?with (\w+) (charge|oil|loyalty|time|quest|lore|storage|gem|ki|study|fade|age|verse|shield|stun|wish|luck|burden|void) counters? on (?:it|him|her)$/.exec(l))) return { kind: 'etbCounters', n: m[1], counter: m[2] };
  // Roles and other Auras/Equipment.
  // v1.160: Blade of the Oni — "in addition to its other colors": handled as the added color with addColor.
  if ((m = /^equipped creature has base power and toughness (\d+)\/(\d+), has ([a-z ,]+), and is an? (white|blue|black|red|green) ([a-z]+) in addition to its other colou?rs and types$/.exec(l)) && isSubtype(m[5])) return { kind: 'attached', p: 0, t: 0, keywords: kwList(m[3]), base: [+m[1], +m[2]], addSub: [m[5]], addColor: { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[m[4]] };
  if ((m = /^(?:enchanted|equipped) creature has base power and toughness (\d+)\/(\d+)(?: and has ([a-z ,]+))?$/.exec(l))) return { kind: 'attached', p: 0, t: 0, keywords: kwList(m[3]), base: [+m[1], +m[2]] };
  if ((m = /^(?:enchanted|equipped) creature gets \+(\d+)\/\+(\d+) for each (.+)$/.exec(l))) return { kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: +m[1], t: +m[2], count: m[3] } };
  // v1.114: "Equipped creature gets +X/+X, where X is the number of creature cards in all graveyards" (Bonehoard, Tangleweave Armor).
  if ((m = /^(?:enchanted|equipped) creature gets \+(x|0)\/\+(x|0), where x is (.+)$/.exec(l)) && countable(m[3]) && (m[1] === 'x' || m[2] === 'x')) return { kind: 'attached', p: 0, t: 0, keywords: [], perEach: { p: m[1] === 'x' ? 1 : 0, t: m[2] === 'x' ? 1 : 0, count: m[3] } };
  // Thornbite Staff (v1.88): two quoted abilities — 'Equipped creature has "…" and "…"'.
  if ((m = /^(equipped|enchanted) creature (?:gets ([+-]\d+)\/([+-]\d+) and )?has "([^"]+)" and "([^"]+)"$/.exec(l))) { const gr = grantedAbilities(`${m[4].replace(/\.?$/, '.')}\n${m[5].replace(/\.?$/, '.')}`); if (gr) return { kind: 'attached', p: m[2] ? +m[2] : 0, t: m[3] ? +m[3] : 0, keywords: [], abilities: gr }; }
  if ((m = /^(equipped|enchanted) creature (?:gets ([+-]\d+)\/([+-]\d+) and )?has "(.+)"$/.exec(l))) { const tr = parseTrigger(m[4].replace(/\.$/, '').replace(/this creature/g, '~')); if (tr) return { kind: 'attached', p: m[2] ? +m[2] : 0, t: m[3] ? +m[3] : 0, keywords: [], grant: tr }; const gr = grantedAbilities(m[4].replace(/\.?$/, '.')); return gr?.activated?.length || gr?.mana?.length ? { kind: 'attached', p: m[2] ? +m[2] : 0, t: m[3] ? +m[3] : 0, keywords: [], abilities: gr } : null; } // v1.144 (nightly): or a mana ability (Karametra's Favor) // v1.129: a granted activated ability (Fire Whip, Power of Fire)
  if ((m = /^(equipped|enchanted) creature gets ([+-]\d+)\/([+-]\d+) and has ward \{\d+\}$/.exec(l))) return { kind: 'attached', p: +m[2], t: +m[3], keywords: ['ward'] };
  if ((m = /^(equipped|enchanted) creature gets ([+-]\d+)\/([+-]\d+)(?: and has ([a-z ,]+))?$/.exec(l))) {
    // v1.154: every keyword has to be understood; otherwise the fuller reader below gets it, or it stays a Manual step.
    const kws = kwList(m[4]); const want = m[4] ? m[4].replace(/ and from /g, ' & ').replace(/ and /g, ', ').split(/,\s*/).filter((k) => k.trim()).reduce((n, k) => n + 1 + (k.match(/ & /g) || []).length, 0) : 0;
    const full = kws.length < want ? attachedClauses(l) : null; if (full) return full;
    if (kws.length >= want) return { kind: 'attached', p: +m[2], t: +m[3], keywords: kws };
  }
  if ((m = /^(equipped|enchanted) creature has ([a-z ,]+)$/.exec(l)) && kwList(m[2]).length) return { kind: 'attached', p: 0, t: 0, keywords: kwList(m[2]) };
  // v1.114: any list of what an Aura / Equipment gives ("gets +2/+0, has vigilance, and is a Knight in addition to its other
  // types", "can't be blocked and has shroud", "has flying and ward {4}", "gets +10/+10 and loses flying", "has trample and "…"").
  { const a = attachedClauses(l); if (a) return a; }
  if ((m = /^(equipped|enchanted) creature can't attack or block$/.exec(l))) return { kind: 'pacifism' };
  // v1.127 (nightly): blocking rules on the card itself.
  if (/^~ must be blocked if able$/.test(l)) return { kind: 'selfKeyword', keywords: ['mustbeblocked'] }; // Canopy Stalker
  if (/^~ can block an additional creature each combat$/.test(l)) return { kind: 'selfKeyword', keywords: ['extrablock'] }; // Foriysian Brigade
  if (/^~ can block any number of creatures$/.test(l)) return { kind: 'selfKeyword', keywords: ['blockany'] }; // Avatar of Hope
  if ((m = /^~ can't be blocked by creatures with power (\d+) or greater$/.exec(l))) return { kind: 'selfKeyword', keywords: ['evadeGE:' + m[1]] }; // Amrou Kithkin
  if ((m = /^~ can't be blocked except by (two|three|four|\d+) or more creatures$/.exec(l))) return { kind: 'selfKeyword', keywords: ['minblock:' + wordToNum(m[1], 2)] }; // Gorilla Berserkers
  // v1.131 (nightly): Dread Warlock "can't be blocked except by black creatures"; Signal Pest "except by creatures with flying or reach";
  // Neurok Spy "can't be blocked as long as defending player controls an artifact".
  if ((m = /^~ can't be blocked except by (artifact|white|blue|black|red|green) creatures$/.exec(l))) return { kind: 'selfKeyword', keywords: ['evadeOnly:' + m[1]] };
  if ((m = /^~ can't be blocked except by creatures with (flying or reach|flying)$/.exec(l))) return { kind: 'selfKeyword', keywords: ['evadeOnly:' + (m[1] === 'flying' ? 'flying' : 'flyreach')] };
  if ((m = /^~ can't be blocked except by ([a-z]+?)s$/.exec(l)) && !['creature'].includes(m[1])) return { kind: 'selfKeyword', keywords: ['evadeExcept:' + m[1]] };
  if ((m = /^~ can't be blocked as long as defending player controls an? (artifact|enchantment|creature with flying|[a-z]+)$/.exec(l))) return { kind: 'selfKeyword', keywords: ['unblockIfDef:' + m[1]] };
  if ((m = /^~ can't be blocked by (artifact|white|blue|black|red|green) creatures$/.exec(l))) return { kind: 'selfKeyword', keywords: ['evadeBy:' + m[1]] }; // Argothian Pixies
  if (/^all creatures able to block ~ do so$/.test(l)) return { kind: 'selfKeyword', keywords: ['lure'] }; // Breaker of Armies
  if (/^(?:you may have )?~ (?:may )?assigns? its combat damage as though it weren't blocked$/.test(l)) return { kind: 'selfKeyword', keywords: ['asunblocked'] }; // Thorn Elemental
  if (/^if you would gain life, you gain twice that much life instead$/.test(l)) return { kind: 'lifeDouble' }; // Boon Reflection
  if (/^enchanted (?:creature|permanent) can't attack or block, and its activated abilities can't be activated$/.test(l)) return [{ kind: 'pacifism' }, { kind: 'attached', p: 0, t: 0, keywords: ['noactivate'] }]; // Arrest
  if ((m = /^each player can't cast more than (one|two|\d+) spells? each turn$/.exec(l))) return { kind: 'spellCap', n: wordToNum(m[1], 1) }; // v1.129: Rule of Law, Eidolon of Rhetoric
  // v1.129 (nightly): "~ can't attack alone", "~ can't attack or block alone" (Mogg Flunkies, Ember Beast), "~ can't block alone".
  if ((m = /^~ can't (attack|block|attack or block) alone$/.exec(l))) return { kind: 'selfKeyword', keywords: [...(/attack/.test(m[1]) ? ['cantattackalone'] : []), ...(/block/.test(m[1]) ? ['cantblockalone'] : [])] };
  // Guise of Fire, Furor of the Bitten: "Enchanted creature gets +1/-1 and attacks each combat if able."
  if ((m = /^enchanted creature gets ([+-]\d+)\/([+-]\d+) and attacks each combat if able$/.exec(l))) return { kind: 'attached', p: +m[1], t: +m[2], keywords: ['mustattack'] };
  if (/^enchanted creature attacks each combat if able$/.test(l)) return { kind: 'attached', p: 0, t: 0, keywords: ['mustattack'] };
  if (/^enchanted creature can't attack$/.test(l)) return { kind: 'attached', p: 0, t: 0, keywords: ['noattack'] }; // Captured by the Consulate
  if (/^~ can't be blocked$/.test(l)) return { kind: 'selfKeyword', keywords: ['unblockable'] };
  if (/^if a creature dealt damage by ~ this turn would die, exile it instead$/.test(l)) return { kind: 'exileDamagedBySelf' }; // v1.132: Frostwielder
  if (/^~ can't block$/.test(l)) return { kind: 'cantBlock' };
  // v1.130: Changeling Outcast — "~ can't block and can't be blocked." Childhood Horror — "Threshold — As long as there are seven or more
  // cards in your graveyard, ~ gets +2/+2 and can't block."
  if (/^~ can't block and can't be blocked$/.test(l)) return [{ kind: 'cantBlock' }, { kind: 'selfKeyword', keywords: ['unblockable'] }];
  if ((m = /^(?:threshold — )?as long as (.+?), ~ gets ([+-]\d+)\/([+-]\d+) and can't block$/.exec(l))) { const c = parseCond(m[1]); if (c) return { kind: 'selfIf', p: +m[2], t: +m[3], keywords: ['cantblock'], cond: c }; }
  if ((m = /^~ gets \+(\d+)\/\+(\d+) for each/.exec(l))) return null;
  // An ability word in front of an always-on ability ("Venom Blast — …", v1.110): it has no rules meaning.
  if ((m = /^[a-z0-9' ,!-]{2,40} — (.+)$/.exec(l))) return parseStatic(m[1]);
  // v1.114: several always-on sentences in one line (Tenza, Godo's Maul: "Equipped creature gets +1/+1. As long as it's
  // legendary, it gets an additional +2/+2. As long as it's red, it has trample." — "it" is the equipped creature).
  if (/\. (?=[a-z~])/.test(l) && !/"/.test(l)) {
    const ss = l.split(/\. (?=[a-z~])/); const att = /^(equipped|enchanted) creature /.test(ss[0]); const out = [];
    for (let x of ss) {
      if (att) x = x.replace(/^as long as it's /, 'as long as equipped creature is ').replace(/^(as long as .+?), it gets an additional /, '$1, it gets ');
      const r = parseStatic(x); if (!r) return null; out.push(...(Array.isArray(r) ? r : [r]));
    }
    return out;
  }
  return null;
}

// Basic land helper (used for tokens and tests).
export const BASIC_COLOR = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G', wastes: 'C' };

// ---------- Who can lead a deck (official rules) ----------
// Legendary creatures, cards that say "can be your commander", and legendary Vehicles/Spacecraft with a P/T box.
export function commanderKind(typeLine, oracle = '', hasPT = false) {
  const t = String(typeLine || '').split(' // ')[0];
  if (!/\blegendary\b/i.test(t)) return '';
  if (/\bcreature\b/i.test(t) || /can be your commander|isn't on the battlefield, it's an? \d+\/\d+ [a-z]+ creature/i.test(oracle || '')) return 'legal';
  if (/\b(vehicle|spacecraft)\b/i.test(t) && hasPT) return 'legal';
  return '';
}
export const canLeadDeck = (def) => !!commanderKind(def?.typeLine, def?.oracle, (def?.sf?.power ?? def?.sf?.card_faces?.[0]?.power) != null);

// ---------- Commander pairing ----------
// Which "two commanders" ability a card has (reminder text ignored):
//   generic partner; a partner variant ("Partner—<name>", pairs only with the same name);
//   partner with a named card; friends forever; choose a background (pairs with a Background);
//   doctor's companion (pairs with a Doctor). Backgrounds and Doctors are the other half of those pairs.
export function partnerInfo(def) {
  const lines = String(def?.oracle || '').replace(/\([^)]*\)/g, '').toLowerCase().split('\n').map((l) => l.trim().replace(/\.$/, ''));
  const subs = def?.subtypes || [];
  const out = { isBackground: subs.includes('background') && (def?.types || []).includes('enchantment'), isDoctor: subs.includes('doctor') && !!def?.isCreature };
  for (const l of lines) {
    let m;
    if ((m = /^partner\s*(?:—|–|-)\s*([a-z0-9' ]+)$/.exec(l))) out.variant = m[1].trim();
    else if ((m = /^partner with (.+)$/.exec(l))) out.with = m[1].trim();
    else if (l.split(/,\s*/).includes('partner')) out.partner = true; // "Partner" or "Flying, partner"
    if (/^friends forever$/.test(l)) out.friends = true;
    if (/^choose a background$/.test(l)) out.background = true;
    if (/^doctor's companion$/.test(l)) out.companion = true;
  }
  if (!out.partner && def?.keywords?.has?.('partner') && !out.variant && !out.with) out.partner = true;
  return out;
}
export const canBeSecondCommander = (def) => { const p = partnerInfo(def); return !!(p.partner || p.variant || p.with || p.friends || p.background || p.companion || p.isBackground || p.isDoctor); };
// Can these two cards be commanders together? Returns '' if yes, otherwise the reason.
export function pairProblem(a, b) {
  const pa = partnerInfo(a); const pb = partnerInfo(b);
  const nm = (d) => String(d.name || '').toLowerCase();
  if (pa.with && pa.with === nm(b) || pb.with && pb.with === nm(a)) return '';
  if (pa.partner && pb.partner) return '';
  if (pa.variant && pb.variant) return pa.variant === pb.variant ? '' : `${a.name} has Partner—${cap(pa.variant)} but ${b.name} has Partner—${cap(pb.variant)}; both must have the same one.`;
  if (pa.friends && pb.friends) return '';
  if ((pa.background && pb.isBackground) || (pb.background && pa.isBackground)) return '';
  if ((pa.companion && pb.isDoctor) || (pb.companion && pa.isDoctor)) return '';
  if (pa.variant || pb.variant) { const [x, v] = pa.variant ? [a, pa.variant] : [b, pb.variant]; return `${x.name} can only share the command zone with another card that has Partner—${cap(v)}.`; }
  return `${a.name} and ${b.name} can't normally be commanders together (they need matching Partner, Friends forever, Choose a Background or Doctor's companion abilities).`;
}
const cap = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

// v1.38: a trailing condition — "<effect> if you control a creature with power 5 or greater" (Mayael's Aria). Last, so
// more specific "… if …" wordings above win.
rule(/^(.+?) if (you control .+|you have .+|it's your turn|you're the monarch)$/, (m) => { const c = parseCond(m[2]); if (!c) return null; const e = parseOne(m[1]); return e ? e.map((x) => (x.cond ? null : { ...x, cond: c })).filter(Boolean) : null; });

// ---------- v1.110: simple precon wordings (checked after every older rule) ----------
// v1.110: "Put a -1/-1 counter on each creature your opponents control", "Put X -1/-1 counters on each creature",
// "Put a +1/+1 counter on each creature target player controls" — counters on every permanent of a group.
rule(new RegExp(`^put ${NUM} ([+-])1/[+-]1 counters? on each (.+?)( target player controls)?$`), (m) => {
  if (/\b(of|that|those|target|it|them)\b/.test(m[3])) return null;
  const f = parseGroup(m[3]); if (!f) return null;
  const kind = m[2] === '+' ? 'p1p1' : 'm1m1';
  return m[4] ? { type: 'counters', n: m[1], kind, who: 'targetPlayerGroup', filter: f, target: { playersOnly: true, count: 1, types: [] } } : { type: 'counters', n: m[1], kind, who: 'group', filter: f };
});

// "Each opponent sacrifices an artifact or enchantment", "Target opponent sacrifices a nontoken creature",
// "Each opponent sacrifices a nontoken enchantment, then sacrifices a nontoken creature" (Vile Mutilator).
const EDICT_WORDS = /^(?:(?:nontoken|token|nonland|noncreature|non(?:white|blue|black|red|green)|creature|artifact|enchantment|land|planeswalker|battle|permanent)s?|or|and\/or|,)$/;
const edictOk = (ph) => ph.replace(/,/g, ' , ').split(/\s+/).filter(Boolean).every((w) => EDICT_WORDS.test(w));
rule(new RegExp(`^(each opponent|each player|target opponent|target player) sacrifices ${NUM} ([a-z ,/-]+?)(?: of their choice)?(?:,? then sacrifices (?:a|an) ([a-z ,/-]+?)(?: of their choice)?)?$`), (m) => {
  if (!edictOk(m[3]) || (m[4] && (!edictOk(m[4]) || /^target/.test(m[1])))) return null;
  const who = m[1] === 'each player' ? 'player' : /^each/.test(m[1]) ? 'opponents' : 'target';
  const tgt = who === 'target' ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {};
  const one = { type: 'edict', who, n: m[2], filter: filterAll(m[3].replace(/s$/, '')), ...tgt };
  return m[4] ? [one, { type: 'edict', who, n: 1, filter: filterAll(m[4]) }] : one;
});
rule(/^tap or untap ((?:another |up to one )?target .+)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'tapOrUntap', target: t } : null; });
// "Sacrifice a token", "sacrifice a non-Demon creature", "sacrifice another artifact" — any group the reader knows.
rule(/^sacrifice (a|an|another) ([a-z' -]+)$/, (m) => { const f = parseGroup(m[2]); return f && !f.controller ? { type: 'sacOwn', filter: m[2], group: f, other: m[1] === 'another' } : null; });
// "Exile a creature card from your graveyard" (as the price for an "If you do" sentence).
rule(new RegExp(`^exile ${NUM} ((?:[a-z]+ )*?)cards? from your graveyard$`), (m) => (/\b(target|that|those)\b/.test(m[2]) ? null : { type: 'exileOwnGy', n: m[1], filter: m[2].trim() }));
// "Put a +1/+1 counter on target Merfolk you control", "… on each of up to two target creatures you control",
// "… on target creature or enchantment you control", "… on target creature you control other than ~".
function targetWithGroup(phrase) {
  let p = phrase; let any = false;
  if (/^any number of /.test(p)) { any = true; p = p.replace(/^any number of /, ''); }
  const t = parseTarget(p); if (!t || t.playersOnly || t.any) return null;
  const noun = p.replace(/^(?:another |up to \w+ (?:other )?|\w+ )?(?:other )?targets? /, '').replace(/ (?:you control|an opponent controls|you don't control|your opponents control)$/, '');
  if (!/^(?:(?:creature|artifact|enchantment|land|planeswalker|permanent)s?(?:,? (?:or|and\/or) )?)+$/.test(noun)) {
    const g = parseGroup(noun); if (!g || g.controller) return null;
    for (const k of ['subtype', 'subtypeAny', 'counters', 'notSubtype', 'color', 'token', 'nontoken', 'legendary', 'tapped', 'untapped', 'attacking', 'modified', 'other', 'hasKw']) if (g[k] != null) t[k] = g[k];
    if (t.types.length === 1 && t.types[0] === 'permanent' && g.types.length) t.types = g.types;
  }
  if (any) { t.count = 99; t.upTo = true; }
  if (/\b(?:another|other)\b/.test(p)) t.other = true;
  return t;
}
rule(new RegExp(`^put ${NUM} ([+-])1/[+-]1 counters? on (?:each of )?((?:another |up to (?:one|two|three) (?:other )?|any number of (?:other )?)?(?:other )?targets? [a-z ,/'-]+?)( other than ~)?$`), (m) => {
  const t = targetWithGroup(m[3]); if (!t) return null;
  if (m[4]) t.other = true;
  return { type: 'counters', n: m[1], ...(m[2] === '-' ? { kind: 'm1m1' } : {}), target: t };
});
rule(/^(~|target creature you control) fights (up to one target creature an opponent controls|up to one other target creature)$/, (m) => ({ type: 'fight', self: m[1] === '~', mine: m[1] === '~' ? null : parseTarget(m[1]), target: { ...parseTarget(m[2]), ...(/other/.test(m[2]) ? { other: true } : {}) } }));
// "For each opponent, destroy up to one target artifact or enchantment that player controls" (Dismantling Wave) and kin.
const PER_OPP_ACT = { destroy: 'destroy', exile: 'exile', tap: 'tap', goad: 'goad', return: 'bounce' };
rule(/^for each (opponent|player), (?:you may )?(destroy|exile|tap|goad|return|~ deals (\w+) damage to) up to one target ([a-z ,/-]+?) that (?:player|opponent) controls( to its owner's hand)?$/, (m) => {
  const all = m[1] === 'player'; m.splice(1, 1);
  const act = m[2] ? 'damage' : PER_OPP_ACT[m[1]];
  if ((act === 'bounce') !== !!m[4]) return null;
  const f = /^(?:(?:nonland |nontoken |noncreature )?(?:creature|artifact|enchantment|land|planeswalker|permanent)s?(?:,? (?:or|and\/or) )?)+$/.test(m[3]) ? filterAll(m[3]) : parseGroup(m[3]);
  return f ? { type: 'perOppAct', act, filter: f, ...(m[2] ? { n: m[2] } : {}), ...(all ? { everyone: true } : {}) } : null;
});
rule(/^for each opponent, (?:you may )?put up to one target creature card from that player's graveyard onto the battlefield under your control$/, () => ({ type: 'perOppAct', act: 'reanimate', cardFilter: 'creature', filter: { types: [] } }));
// Karoo lands / Quickling: "Sacrifice it unless you return an untapped Plains you control to its owner's hand."
rule(/^sacrifice (?:it|~) unless you return (an?|another) ([a-z' -]+?) you control to its owner's hand$/, (m) => {
  const ph = (m[1] === 'another' ? 'other ' : '') + m[2];
  const f = parseGroup(ph); if (!f) return null;
  if (/\b(plains|island|swamp|mountain|forest|land)s?\b/.test(m[2]) && !/\bcreature\b/.test(m[2])) { f.types = ['land']; if (/^(plains|island|swamp|mountain|forest)$/.test(f.subtype || '')) { /* basic land type */ } }
  return { type: 'sacUnlessBounce', filter: f, what: `${m[1]} ${m[2]}` };
});
// "Create that many 1/1 green Insect creature tokens with flying and deathtouch" (Hornet Nest, Tervigon, Elsha):
// as many as the damage dealt / the trigger's amount.
rule(/^create that many (\d+\/\d+ .+? creature tokens(?: with .+)?)$/, (m) => { const e = parseOne(`create a ${m[1].replace(/ creature tokens/, ' creature token')}`); return e?.length === 1 && e[0].type === 'token' && (e[0].n === 'a' || e[0].n === 1) ? { ...e[0], n: 'x', xCount: '@amount' } : null; });
rule(/^untap up to (two|three|four|five) (land|artifact|creature)s$/, (m) => ({ type: 'untapUpTo', n: m[1], what: m[2] }));
// "Mill three cards, then you may return a creature or land card from your graveyard to your hand" (Grapple with the Past),
// "… then return a creature card from your graveyard to the battlefield tapped" (Port of Karfell).
rule(new RegExp(`^mill ${NUM} cards, then (you may )?(?:return|put) (?:a|an|up to one) ((?:[a-z]+ )*?(?:[a-z]+ or )?[a-z]+) card from your graveyard (to your hand|into your hand|onto the battlefield|to the battlefield)( tapped)?$`), (m) => [
  { type: 'mill', n: m[1] }, { type: 'reanimate', filter: m[3], dest: /hand/.test(m[4]) ? 'hand' : 'battlefield', from: 'you', ...(m[5] ? { tapped: true } : {}), ...(m[2] || /up to one/.test(m[0]) ? { may: true } : {}) }]);
// "Return up to three target land cards from your graveyard to your hand" (Life from the Loam, Soul of Innistrad).
// v1.165: Reveillark — "Return up to two target creature cards with power 2 or less from your graveyard to the battlefield."
rule(/^return (up to (?:two|three) target|target) creature cards? with power (\d+) or less from your graveyard to (your hand|the battlefield)( tapped)?$/, (m) => ({ type: 'reanimate', ...(/up to/.test(m[1]) ? { count: /two/.test(m[1]) ? 'two' : 'three' } : {}), filter: 'creature', maxPow: +m[2], dest: /hand/.test(m[3]) ? 'hand' : 'battlefield', from: 'you', ...(m[4] ? { tapped: true } : {}) }));
rule(new RegExp(`^return up to (two|three|four|five) target ((?:[a-z]+ )*?)cards from your graveyard to (your hand|the battlefield)( tapped)?$`), (m) => ({ type: 'reanimate', count: m[1], filter: m[2].trim().replace(/s$/, ''), dest: /hand/.test(m[3]) ? 'hand' : 'battlefield', from: 'you', ...(m[4] ? { tapped: true } : {}) }));

// ---------- v1.112: simple precon wordings ----------
// "Each player mills three cards", "Defending player mills ten cards", "Target player gains 3 life",
// "Each player loses 1 life and draws a card", "Target player draws two cards, then discards two cards".
const PLAYER_WHO = { 'each player': 'each', 'each opponent': 'eachOpponent', 'target player': 'target', 'target opponent': 'target', 'that player': 'that', 'defending player': 'defending' };
function playerClause(c, who) {
  let m;
  if ((m = new RegExp(`^draws? ${NUM} cards?$`).exec(c))) return { type: 'draw', n: m[1], who };
  if ((m = new RegExp(`^mills? ${NUM} cards?$`).exec(c))) return { type: 'mill', n: m[1], who };
  if ((m = new RegExp(`^discards? ${NUM} cards?$`).exec(c))) return { type: 'discard', n: m[1], who };
  if ((m = new RegExp(`^(gain|lose)s? ${NUM} life$`).exec(c))) return { type: m[1] === 'gain' ? 'gainLife' : 'loseLife', n: m[2], who };
  if ((m = new RegExp(`^gets? ${NUM} poison counters?$`).exec(c))) return { type: 'poison', n: m[1], who }; // v1.113 (Caress of Phyrexia)
  return null;
}
rule(/^(each player|each opponent|target player|target opponent|defending player|that player) ((?:draws?|mills?|discards?|gains?|loses?) [a-z0-9, ]+?)$/, (m) => {
  const clauses = m[2].split(/,? and (?=(?:draws?|mills?|discards?|gains?|loses?|gets?) )|, then (?=(?:draws?|mills?|discards?|gains?|loses?|gets?) )|, (?=(?:draws?|mills?|discards?|gains?|loses?|gets?) )/);
  const who = PLAYER_WHO[m[1]]; const out = [];
  for (let i = 0; i < clauses.length; i++) {
    const w = who === 'target' && i > 0 ? 'prevPlayer' : who;
    const e = playerClause(clauses[i].trim(), w); if (!e) return null;
    if (w === 'target') e.target = { playersOnly: true, opponentOnly: m[1] === 'target opponent', count: 1 };
    out.push(e);
  }
  return out;
});
const KW_CTR = ['flying', 'first strike', 'deathtouch', 'lifelink', 'trample', 'vigilance', 'menace', 'reach', 'hexproof', 'indestructible', 'haste'];
const cKind = (w) => (w === '+1/+1' ? 'p1p1' : w === '-1/-1' ? 'm1m1' : KW_CTR.includes(w) ? 'kw:' + w : w);
// "Return up to one target creature card from your graveyard to your hand", "Return X target creature cards …",
// "Return any number of target …", "… to the battlefield with a lifelink counter on it" (Metamorphosis Fanatic).
rule(/^return (up to one|up to x|x|two|three|any number of) (other )?target ((?:(?!cards?\b|target\b|and\b)[a-z-]+ )*?)cards? (?:with mana value (\d+|x) or less )?from your graveyard to (your hand|the battlefield)( tapped)?(?: with an? (\+1\/\+1|-1\/-1|[a-z]+) counter on it)?$/, (m) => {
  const filter = m[3].trim(); if (!filter) return null;
  const count = m[1] === 'up to one' ? null : m[1] === 'any number of' ? 99 : m[1].replace('up to ', '');
  const kind = m[7] ? cKind(m[7]) : null;
  return { type: 'reanimate', filter, dest: /hand/.test(m[5]) ? 'hand' : 'battlefield', from: 'you', ...(count ? { count } : { may: true }), ...(m[4] ? { maxCmc: m[4] === 'x' ? 'x' : +m[4] } : {}), ...(m[6] ? { tapped: true } : {}), ...(kind ? { withCounter: kind } : {}), ...(m[2] ? { other: true } : {}) };
});
rule(/^return target ((?:(?!cards?\b|target\b|and\b)[a-z-]+ )*?)card from your graveyard to the battlefield with an? (\+1\/\+1|-1\/-1|[a-z]+) counter on it$/, (m) => ({ type: 'reanimate', filter: m[1].trim() || 'creature', dest: 'battlefield', from: 'you', withCounter: cKind(m[2]) }));
// Storage lands: "Add X mana in any combination of {B} and/or {R}" (X = the counters removed);
// "Add X mana of any one color, where X is the number of charge counters on ~" (Empowered Autogenerator, Glittering Stockpile).
rule(/^add (x|two|three|four|five) mana in any combination of \{([wubrg])\}(?:, \{([wubrg])\})? and\/or \{([wubrg])\}$/, (m) => ({ type: 'addMana', n: m[1], combo: [m[2], m[3], m[4]].filter(Boolean).map((c) => c.toUpperCase()) }));
// "Add {R} for each tapped land your opponents control" (Mana Geyser), "Add {B} for each charge counter on ~" (Black Market).
rule(/^add \{([wubrgc])\} for each (.+)$/, (m) => (countable(m[2]) ? { type: 'addMana', n: 'x', xCount: m[2], combo: [m[1].toUpperCase()] } : null));
// "At the beginning of the next end step, sacrifice it" (Apprentice Necromancer), "Return it to its owner's hand at the beginning of
// the next end step" (The Scorpion God, Rienne), "… return it to the battlefield tapped under its owner's control" (Mystifying Maze),
// "Return that card to the battlefield under your control at the beginning of the next end step" (Marchesa).
const IT_WORDS = '(?:it|that card|that creature|the exiled card|those cards|the exiled cards|them)';
function delayedEnd(s) {
  let m;
  if ((m = /^(sacrifice|exile) ~$/.exec(s))) return { type: 'delayedEnd', act: m[1], self: true };
  if ((m = /^return ~ to (?:its owner's|your) hand$/.exec(s))) return { type: 'delayedEnd', act: 'hand', self: true };
  if ((m = /^return ~ to the battlefield( tapped)? under (its owner's|your) control$/.exec(s))) return { type: 'delayedEnd', act: 'battlefield', self: true, tapped: !!m[1], yours: m[2] === 'your' };
  if ((m = new RegExp(`^(sacrifice|exile) ${IT_WORDS}$`).exec(s))) return { type: 'atEnd', act: m[1], onCreated: true };
  if (new RegExp(`^return ${IT_WORDS} to (?:its owner's|their owners'|your|its owner’s) hands?$`).test(s)) return { type: 'delayedEnd', act: 'hand' };
  if ((m = new RegExp(`^return ${IT_WORDS} to the battlefield( tapped)? under (its owner's|their owners'|your) control$`).exec(s))) return { type: 'delayedEnd', act: 'battlefield', tapped: !!m[1], yours: m[2] === 'your' };
  return null;
}
rule(/^at the beginning of the next end step, (.+)$/, (m) => delayedEnd(m[1]));
rule(/^(.+) at the beginning of the next end step$/, (m) => delayedEnd(m[1]));
// Thraximundar: "Defending player sacrifices a creature."
rule(/^defending player sacrifices (?:a|an) (creature|artifact|enchantment|permanent|nonland permanent|land)$/, (m) => ({ type: 'edict', who: 'defending', filter: filterAll(m[1]) }));
// Hydra Omnivore: "it deals that much damage to each other opponent"
rule(/^(?:it|~|he|she) deals that much damage to each other opponent$/, () => ({ type: 'damage', n: 'x', xCount: '@amount', who: 'eachOtherOpponent' }));
// Carmen: "Return up to one target permanent card with mana value less than or equal to ~'s power from your graveyard to the battlefield."
rule(/^return up to one target (.*?)card with mana value less than or equal to ~'s power from your graveyard to the battlefield$/, (m) => ({ type: 'reanimate', filter: (m[1].trim() || 'permanent'), maxCmc: '@selfPower', dest: 'battlefield', from: 'you', may: true }));
// v1.147: Ultrazord — "Return all Zord cards you own in exile to the battlefield."
rule(/^(?:return|put) all ([a-z]+(?: creature)?) cards you own in exile (?:to|onto) the battlefield( tapped)?$/, (m) => ({ type: 'returnOwnedExile', filter: m[1], tapped: !!m[2] }));
// v1.136: combining named permanents (Time for the Megazord, Titanus).
// "Exile ~ and creatures you control named Megazord and Dragonzord." — one of each name, plus this permanent.
const nameList = (t) => t.split(/,\s*(?:and\s+)?|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
rule(/^exile ~ and (?:creatures|permanents|artifacts) you control named (.+)$/, (m) => ({ type: 'exileNamed', self: true, names: nameList(m[1]) }));
// "If you control Tyrannosaurus Zord, Mastodon Zord, …, and Pterodactyl Zord, you may exile them." — all of them or nothing.
rule(/^if you control ([a-z][a-z' ,-]+?), you may exile them$/, (m) => { const names = nameList(m[1]); return names.length >= 2 && !names.some((n) => /^(?:a|an|one|two|three|four|five|\d+|another|no|each|all|your)\b|\bor more\b/.test(n)) ? { type: 'exileNamed', names, needAll: true, may: true } : null; });
// "If three permanents were exiled this way, create …" — counts what exileNamed just exiled.
rule(/^if (two|three|four|five|six|\d+) permanents were exiled this way, (.+)$/, (m) => { const e = parseOne(m[2]); if (!e?.length) return null; const c = { k: 'exiledThisWay', min: wordToNum(m[1], 1) }; return e.map((x) => ({ ...x, cond: x.cond ? { k: 'all', of: [c, x.cond] } : c })); });
// Named legendary tokens: "Create Ragavan, a legendary 2/1 red Monkey creature token" (Kari Zev), "Create Tiny, a legendary 2/2 green
// Dog Detective creature token with trample" (Sophia). "Ragavan enters tapped and attacking." joins the token just created.
rule(/^create ([a-z][a-z' -]*?), a legendary (\d+\/\d+ .+? creature token(?: with .+)?)$/, (m) => {
  const e = parseOne(`create a ${m[2]}`); if (e?.length !== 1 || e[0].type !== 'token' || e[0].kind) return null;
  return { ...e[0], name: m[1].replace(/\b[a-z]/g, (c) => c.toUpperCase()), legendary: true };
});
rule(/^(?:the token|that token|[a-z]+) enters tapped and attacking$/, () => ({ type: 'tokenAttacking' }));
// "Create a 1/1 green Snake creature token, a 2/2 green Wolf creature token, and a 3/3 green Elephant creature token" (Bestial Menace),
// "… a 3/3 Golem … with flying, a 3/3 Golem … with vigilance, and …" (Triplicate Titan), Wurmcoil Engine.
rule(/^create (an? \d+\/\d+ .+ tokens?(?: with [a-z, ]+)?(?:,? (?:and )?an? \d+\/\d+ .+ tokens?(?: with [a-z, ]+)?)+)$/, (m) => {
  const parts = m[1].split(/,? and (?=an? \d+\/\d+ )|, (?=an? \d+\/\d+ )/);
  if (parts.length < 2) return null;
  const out = [];
  for (const p of parts) { const e = parseOne(`create ${p.trim()}`); if (e?.length !== 1 || e[0].type !== 'token') return null; out.push(e[0]); }
  return out;
});
// Energy: "You get six {E}", "You get that many {E}", "You get an amount of {E} equal to ~'s power".
rule(new RegExp(`^(?:you )?get ${NUM} \\{e\\}$`), (m) => ({ type: 'energy', n: m[1] }));
rule(/^(?:you )?get that many \{e\}$/, () => ({ type: 'energy', n: 'x', xCount: '@amount' }));
rule(/^(?:you )?get an amount of \{e\} equal to (.+)$/, (m) => (m[1] === "~'s power" ? { type: 'energy', n: 'x', xCount: '@selfPower' } : countable(m[1]) ? { type: 'energy', n: 'x', xCount: m[1] } : null));
// Wing Shards, Entrapment Maneuver: "Target player sacrifices an attacking creature."
rule(/^target (player|opponent) sacrifices an attacking creature$/, (m) => ({ type: 'edict', who: 'target', filter: { types: ['creature'], attacking: true }, target: { playersOnly: true, opponentOnly: m[1] === 'opponent', count: 1 } }));
// "Draw cards equal to the power of target creature you control" (Soul's Majesty), "You may gain life equal to the power of target
// creature you control" (Wall of Reverence), "Target opponent loses life equal to its power" (Rapacious Guest).
rule(/^(draw cards|gain life) equal to the power of (target .+)$/, (m) => { const t = parseTarget(m[2]); return t && !t.playersOnly ? (m[1] === 'draw cards' ? { type: 'draw', n: 'x', xCount: '@targetPower', who: 'you', target: t } : { type: 'gainLife', n: 'x', xCount: '@targetPower', target: t }) : null; });
// Eldrazi Spawn/Scion tokens: "They have 'Sacrifice this creature: Add {C}.'" — the tokens just created get that ability.
rule(/^(?:they|those tokens|it|that token) (?:has|have) "(.+)"\.?$/, (m) => ({ type: 'tokenAttacking', grantText: m[1].replace(/\.?$/, '.') }));
// Court Hussar, Azorius Herald: "Sacrifice it unless {W} was spent to cast it."
rule(/^sacrifice (?:it|~) unless \{([wubrg])\} was spent to cast (?:it|~)$/, (m) => ({ type: 'sacSelfNow', cond: { k: 'not', c: { k: 'spentAtLeast', n: 1, color: m[1].toUpperCase() } } }));
// Court Hussar: "Look at the top three cards of your library, then put one of them into your hand and the rest on the bottom of your library in any order."
rule(new RegExp(`^look at the top ${NUM} cards of your library, then put (one|two) of them into your hand and the rest on the bottom of your library in any order$`), (m) => ({ type: 'dig', n: m[1], take: wordToNum(m[2], 1), filter: '', dest: 'hand', rest: 'bottom' }));
// "Investigate X times, where X is the number of opponents you have" (Ethereal Investigator), "Populate X times" (Full Flowering),
// "Investigate twice", "Proliferate twice".
rule(new RegExp(`^(investigate|populate|proliferate) (twice|three times|x times|${NUM} times)$`), (m) => {
  const one = parseOne(m[1]); if (one?.length !== 1) return null;
  const k = m[2] === 'twice' ? 2 : m[2] === 'three times' ? 3 : m[2] === 'x times' ? 'x' : m[2].replace(/ times$/, '');
  if (one[0].type === 'token') return { ...one[0], n: k };
  return { type: 'repeat', n: k, effect: one[0] };
});
// Compulsive Research: "Then that player discards two cards unless they discard a land card."
rule(/^that player discards (\w+) cards unless they discard (?:a|an) ([a-z ]+?) card$/, (m) => ({ type: 'discardUnless', n: wordToNum(m[1]), filter: m[2], who: 'prevPlayer' }));
// "Return target nonland permanent card with mana value X or less from your graveyard to the battlefield, where X is ~'s power" (Guardian Scalelord), Profane Command.
rule(/^return target (.*?)card with mana value x or less from your graveyard to (your hand|the battlefield)$/, (m) => ({ type: 'reanimate', filter: m[1].trim() || 'card', maxCmc: 'x', dest: /hand/.test(m[2]) ? 'hand' : 'battlefield', from: 'you' }));
// Kaervek the Merciless, Keeper of Secrets: "~ deals damage equal to that spell's mana value to any target".
rule(/^~ deals damage equal to that spell's mana value to (any target|target .+)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'damage', n: 'x', xCount: '@spellMv', target: t } : null; });
// "Prevent the next 1 damage that would be dealt to any target this turn" (Alabaster Wall, Healing Salve, Field Surgeon).
rule(/^prevent the next (\d+|x) damage that would be dealt to (any target|target .+?) this turn$/, (m) => { const t = parseTarget(m[2]); return t ? { type: 'preventNext', n: m[1] === 'x' ? 'x' : +m[1], target: t } : null; });
// "If that creature would die this turn, exile it instead" (Agate Assault, Bleed Dry), "… creature or planeswalker …".
rule(/^if that (?:creature|creature or planeswalker|permanent) would die this turn, exile it instead$/, () => ({ type: 'exileIfDies' }));
// "Regenerate enchanted creature" / "Regenerate equipped creature" (Blessing of Leeches, Carapace).
rule(/^regenerate (?:enchanted|equipped) creature$/, () => ({ type: 'regen', who: 'attached' }));
// Spoils of Victory: "Search your library for a Plains, Island, Swamp, Mountain, or Forest card and put that card onto the battlefield."
rule(/^search your library for an? ((?:plains|island|swamp|mountain|forest)(?:, (?:plains|island|swamp|mountain|forest))*,? or (?:plains|island|swamp|mountain|forest)) card and put (?:that card|it) onto the battlefield( tapped)?$/, (m) => ({ type: 'tutor', filter: m[1], dest: 'battlefield', tapped: !!m[2] }));

// ---------- v1.113: simple precon wordings ----------
// "Add three mana in any combination of colors" (Conversion Apparatus, Cosmic Crucible): each mana any colour.
rule(new RegExp(`^add ${NUM} mana in any combination of colou?rs$`), (m) => ({ type: 'addMana', n: m[1] }));
rule(/^add (two|three|four|five) mana of different colou?rs$/, (m) => ({ type: 'addMana', n: wordToNum(m[1], 2), different: true })); // v1.135: Guild Globe, Component Pouch
// "Sacrifice two lands" (Lotus Field), "sacrifice three creatures": that many of your own.
rule(/^sacrifice (two|three|four|five) (creatures|artifacts|lands|enchantments|permanents|nonland permanents)$/, (m) => ({ type: 'sacOwn', filter: m[2].replace(/s$/, ''), count: wordToNum(m[1], 2) }));
// "Destroy target creature. Its owner gains 4 life." (Path of Peace); "… Its controller gains 3 life."
rule(/^its (owner|controller) gains (\d+) life$/, (m) => ({ type: 'gainLife', n: +m[2], who: m[1] === 'owner' ? 'prevOwner' : 'prevController' }));
// "At the beginning of your upkeep, sacrifice ~ unless you pay {G}{G}" (Krosan Cloudscraper, Sunken City).
rule(/^sacrifice (?:~|it) unless you pay ((?:\{[0-9wubrgc]\})+)$/, (m) => ({ type: 'sacUnlessPay', cost: m[1].toUpperCase() }));
// "Each player loses a third of their life, rounded up" (Dire Fleet Ravager).
rule(/^(each player|each opponent) loses a third of their life, rounded up$/, (m) => ({ type: 'loseHalf', who: m[1] === 'each player' ? 'each' : 'eachOpponent', div: 3 }));
// "That player mills that many cards" (Mindcrank); "create that many tapped Treasure tokens" (Prosperous Bandit).
rule(/^(that player|target player|each opponent|you) mills? that many cards$/, (m) => ({ type: 'mill', n: 'x', xCount: '@amount', who: m[1] === 'that player' ? 'that' : m[1] === 'each opponent' ? 'eachOpponent' : m[1] === 'you' ? 'you' : 'target', ...(m[1] === 'target player' ? { target: { playersOnly: true, count: 1 } } : {}) }));
rule(/^create that many tapped ([a-z]+) tokens$/, (m) => (PREDEF_KINDS.includes(m[1]) ? { type: 'token', n: 'x', xCount: '@amount', tapped: true, kind: m[1], name: m[1][0].toUpperCase() + m[1].slice(1) } : null));
// Experience counters (Otharri, Azlask): "You get an experience counter."
rule(new RegExp(`^(?:you )?get ${NUM} experience counters?$`), (m) => ({ type: 'experience', n: m[1] }));
// Dark Confidant, Augury Adept: "Reveal the top card of your library and put that card into your hand." ("its mana value" next = that card's)
rule(/^reveal the top card of your library and put (?:that card|it) into your hand$/, () => [{ type: 'revealTop' }, { type: 'revealedToHand' }]);
// Contested Cliffs: "Target Beast creature you control fights target creature an opponent controls."; Savage Stomp: "Then that creature fights …".
rule(/^(target [a-z]+ creature you control) fights (target creature(?: you don't control| an opponent controls)?)$/, (m) => { const a = targetWithGroup(m[1]); const b = parseTarget(m[2]); return a?.subtype && b ? { type: 'fight', mine: a, target: b } : null; });
rule(/^that creature fights ((?:up to one )?(?:another )?target creature(?: you don't control| an opponent controls)?)$/, (m) => { const t = parseTarget(m[1]); return t ? { type: 'fight', prevMine: true, target: t } : null; });
// "Create X 1/1 white Halfling creature tokens and X Food tokens" (Farmer Cotton).
rule(/^create ([a-z0-9]+) (.+? tokens?) and ([a-z0-9]+) ([a-z]+ tokens?)$/, (m) => { const a = parseOne(`create ${m[1]} ${m[2]}`); const b = parseOne(`create ${m[3]} ${m[4]}`); return a?.length === 1 && b?.length === 1 && a[0].type === 'token' && b[0].type === 'token' ? [a[0], b[0]] : null; });
// "Discard up to two cards, then draw that many cards" (Cathartic Pyre); "Discard any number of cards, then draw that many cards".
rule(new RegExp(`^discard (up to ${NUM}|any number of) cards, then draw that many cards$`), (m) => [{ type: 'discardUpTo', n: m[1] === 'any number of' ? 99 : wordToNum(m[1].replace('up to ', ''), 1) }, { type: 'draw', n: 'x', xCount: '@discarded', who: 'you' }]);
// Stonespeaker Crystal: "Exile any number of target players' graveyards."
rule(/^exile any number of target players' graveyards$/, () => ({ type: 'exileWholeGy', who: 'target', target: { playersOnly: true, count: 99, upTo: true } }));
// "Put X charge counters on target artifact" (Moxite Refinery)
rule(/^put x (charge|oil|time|quest|shield|stun|lore) counters on (target .+)$/, (m) => { const t = parseTarget(m[2]); return t && !t.playersOnly ? { type: 'addCounter', kind: m[1], n: 'x', target: t } : null; });
// Mirkwood Elk: "You gain life equal to that card's power" (the card just returned).
rule(/^(?:you )?gain life equal to that card's power$/, () => ({ type: 'gainLife', n: 'x', xCount: '@lastCardPower' }));
// "~ deals 2 damage to each creature and each opponent" (The Elder Dragon War, Pestilence-likes), "… each opponent and each creature …".
rule(/^(~|it) deals ([a-z0-9]+) damage to (?:each (.+?) and each opponent|each opponent and each (.+?))$/, (m) => {
  const g = parseOne(`${m[1]} deals ${m[2]} damage to each ${m[3] || m[4]}`);
  return g?.length === 1 && g[0].type === 'damage' && g[0].who === 'all' && !g[0].players ? [g[0], { type: 'damage', n: g[0].n, who: 'eachOpponent' }] : null;
});
// "Defending player gets a poison counter" (Crypt Cobra, Swamp Mosquito).
// v1.126: Ulamog, the Ceaseless Hunger "Defending player exiles the top twenty cards of their library"; Sire of Stagnation
// "That player exiles the top two cards of their library and you draw two cards."
const EXILE_TOP_WHO = { 'defending player': 'defending', 'that player': 'that', 'target player': 'target', 'target opponent': 'target', 'each opponent': 'eachOpponent', 'each player': 'each' };
rule(new RegExp(`^(defending player|that player|target player|target opponent|each opponent|each player) exiles? the top (?:${NUM} )?cards? of (?:their|his or her) library(?: and you draw ${NUM} cards?)?$`), (m) => {
  const who = EXILE_TOP_WHO[m[1]]; const e = { type: 'exileTopOf', n: m[2] || 1, who };
  if (who === 'target') e.target = { playersOnly: true, count: 1, ...(m[1] === 'target opponent' ? { opponentOnly: true } : {}) };
  return m[3] ? [e, { type: 'draw', n: m[3] }] : e;
});
rule(new RegExp(`^defending player gets ${NUM} poison counters?$`), (m) => ({ type: 'poison', n: m[1], who: 'defending' }));

// ---- v1.150 (nightly) ----
// Snapcaster Mage, Flashback, Dralnu: "Target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback
// cost is equal to its mana cost." — it may be cast from the graveyard this turn for its mana cost, then it's exiled.
rule(/^target (instant or sorcery|instant|sorcery) card in your graveyard gains flashback until end of turn$/, (m) => ({ type: 'castFromGyThisTurn', filter: m[1], flashback: true }));
rule(/^the flashback cost is equal to its mana cost$/, () => ({ type: 'fbCostMark' }));
// Torrential Gearhulk, Efreet Flamepainter, Dreadhorde Arcanist, Chandra: "You may cast target instant or sorcery card [with mana value N or
// less] from your graveyard [without paying its mana cost]." then "If that spell would be put into your graveyard [this turn], exile it instead."
R.unshift([/^(?:you may )?cast target (instant or sorcery|instant|sorcery) card(?: with mana value (\d+) or less| with mana value less than or equal to ~'s power)? from your graveyard( without paying its mana cost)?$/, (m) => ({ type: 'castGyNow', filter: m[1], maxMv: m[2] ? +m[2] : /~'s power/.test(m[0]) ? '@selfPower' : null, free: !!m[3] })]);
R.unshift([/^(?:you may )?cast an? (instant or sorcery|instant|sorcery) spell from your graveyard(?: with mana value (\d+) or less)? without paying its mana cost$/, (m) => ({ type: 'castGyNow', filter: m[1], maxMv: m[2] ? +m[2] : null, free: true })]);
rule(/^if that spell would be put into (?:your|a) graveyard(?: this turn)?, exile it instead$/, () => ({ type: 'gyExileMark' }));
// Psionic Ritual, Arcane Proxy, Narset: "Exile target instant or sorcery card from a graveyard [and copy it]. [Copy that card.] You may cast the
// copy without paying its mana cost." — the card is exiled and a copy of it is cast for free.
R.unshift([/^exile target (instant or sorcery|instant|sorcery|noncreature, nonland) card(?: with mana value (\d+) or less| with mana value (less than|less than or equal to) ~'s power)? from (a|your) graveyard(?:,? and copy it)?$/, (m) => ({ type: 'exileGy', n: 1, upTo: false, filter: m[1].replace(/, /, ' '), opp: false, ...(m[4] === 'your' ? { yours: true } : {}), ...(m[2] ? { maxMv: +m[2] } : m[3] ? { maxMv: m[3] === 'less than' ? '@selfPowerLess' : '@selfPower' } : {}) })]);
rule(/^copy (?:that card|the exiled card)$/, () => ({ type: 'copyCardMark' }));
rule(/^(?:you may )?cast the copy without paying its mana cost$/, () => ({ type: 'castCopyMark' }));
// Akroma's Blessing, Brave the Elements: "Choose a color. … gain protection from the chosen color until end of turn."
rule(/^choose a colou?r$/, () => ({ type: 'chooseColorMark' }));
// Drown in Filth, Grave Strength, Hunter's Insight: "Choose target creature [you control]." — the target of the "that creature" that follows.
rule(/^choose (target creature|target creature you control|target creature you don't control|target creature an opponent controls)$/, (m) => { const t = parseTarget(m[1]); return t && { type: 'chooseTargetMark', target: t, text0: `Choose ${m[1]}.` }; });
// Tempest Caller, Assassin Gauntlet: "Tap all creatures target opponent controls."
rule(/^tap all creatures target opponent controls$/, () => ({ type: 'tapAllOf', target: { playersOnly: true, opponentOnly: true, count: 1, types: [] } }));
// Atlantis Attacks, Wanderwine Farewell: "Return one or two target nonland permanents to their owners' hands."
rule(/^return one or two (target .+?) to their owners' hands$/, (m) => { const r = parseOne(`return up to two ${m[1]} to their owners' hands`); if (!r || r.length !== 1 || !r[0].target) return null; return { ...r[0], target: { ...r[0].target, min: 1 } }; });
// Condemn, Avenger en-Dal: "Its controller gains life equal to its toughness."
rule(/^its controller gains life equal to its toughness$/, () => ({ type: 'prevGainToughness' }));
// Grixis Illusionist: "Target land you control becomes the basic land type of your choice until end of turn."
rule(/^target land you control becomes the basic land type of your choice until end of turn$/, () => ({ type: 'landTypeEot', target: parseTarget('target land you control') }));
// Omnispell Adept, Wildfire Eternal: "You may cast an instant or sorcery spell from your hand without paying its mana cost."
rule(/^(?:you may )?cast an? (instant or sorcery|instant|sorcery) spell from your hand without paying its mana cost$/, (m) => ({ type: 'freeCast', filter: m[1], max: '99' }));
// Mark of Sakiko, Sakiko: "Add that much {G}." (the combat damage just dealt), kept until end of turn when the next sentence says so.
rule(/^add that much \{([wubrgc])\}$/, (m) => ({ type: 'addMana', n: 'x', xCount: '@amount', symbols: [m[1].toUpperCase()], keepSym: true })); // all three cards keep it until end of turn
// Pay No Heed, Rith's Charm: "Prevent all damage a source of your choice would deal this turn."
rule(/^prevent all damage a source of your choice would deal this turn$/, () => ({ type: 'preventFromChosen' }));
// Fireglass Mentor, Riverwheel Sweep: "Exile the top two cards of your library. Choose one of them. … you may play that card."
rule(/^choose one of them$/, () => ({ type: 'impulsePickMark' }));
rule(/^until end of turn, you may play one of those cards$/, () => ({ type: 'impulsePickMark' }));
// Adorable Kitten: "Roll a six-sided die. You gain life equal to the result."
rule(/^(?:you )?gain life equal to the result$/, () => ({ type: 'gainLife', n: 'x', xCount: '@dieRoll' }));
// Risen Reef, Parcelbeast: "If you don't put the card onto the battlefield, put it into your hand."
rule(/^if you don't put the card onto the battlefield, put it into your hand$/, () => ({ type: 'elseHandMark' }));
// Arena: "Tap target creature you control and target creature of an opponent's choice they control. Those creatures fight each other."
rule(/^those creatures fight each other$/, () => ({ type: 'fightPrevPair' }));
// Age of Ultron, Nature's Panoply: "Put a +1/+1 counter on each of them." (the creatures just affected or targeted)
rule(/^put an? (\+1\/\+1|-1\/-1) counter on each of them$/, (m) => ({ type: 'counters', n: 1, onPrev: true, ...(m[1] === '-1/-1' ? { kind: 'm1m1' } : {}) }));
// Start Your Engines, The Thanos-Copter: "Vehicles you control become artifact creatures until end of turn."
rule(/^vehicles you control become artifact creatures until end of turn$/, () => ({ type: 'animateVehicles' }));
// Animate Land, Anthousa, Kamahl's Will: lands that become creatures until end of turn and are "still lands".
rule(/^(?:until end of turn, )?(target land|target land you control|up to (?:one|two|three) target lands you control|any number of target lands you control) (?:each )?becomes? (?:an? )?(\d+)\/(\d+) ([a-z ]*?)creatures?(?: with ([a-z, ]+?))?(?: until end of turn)?(?: that's still a land| that are still lands)?$/, (m) => {
  if (!/^until end of turn, | until end of turn(?: that's still a land| that are still lands)?$/.test(m[0])) return null; const kws = kwList(m[5]); if (m[5] && !kws.length) return null;
  const t = parseTarget(m[1].replace(/^up to (one|two|three) target lands/, 'up to $1 target lands')); return t && { type: 'animateTarget', target: t, p: +m[2], t: +m[3], keywords: kws }; });
rule(/^(?:they're|it's) still (?:lands|a land)$/, () => ({ type: 'noop' }));
// Karn's Touch, Karn, Silver Golem: "Target noncreature artifact becomes an artifact creature with power and toughness each equal to its mana value until end of turn."
rule(/^target noncreature artifact becomes an artifact creature with power and toughness each equal to its mana value until end of turn$/, () => ({ type: 'animateTarget', target: parseTarget('target noncreature artifact'), p: 'mv', t: 'mv', keywords: [] }));
// Avacyn, Aang: "Transform ~ at the beginning of the next upkeep."
rule(/^transform ~ at the beginning of the next upkeep$/, () => ({ type: 'transformNextUpkeep' }));
// Nullmage Advocate: "Return two target cards from an opponent's graveyard to their hand."
rule(/^return (one|two|three) target cards from an opponent's graveyard to (?:their|its owner's|their owner's) hands?$/, (m) => ({ type: 'regrowOpp', n: wordToNum(m[1], 1) }));
// Ashen Powder, Macabre Mockery: "Put target creature card from an opponent's graveyard onto the battlefield under your control."
rule(/^put target creature card from an opponent's graveyard onto the battlefield under your control$/, () => ({ type: 'reanimate', filter: 'creature', dest: 'battlefield', from: 'opponents' }));

// ---------- v1.160: Fading, Reconfigure and Casualty cards; counts that were always 0 ----------
rule(/^each player returns to (their hand|the battlefield) all cards they own exiled with ~$/, (m) => ({ type: 'returnAllExiledWith', dest: m[1] === 'their hand' ? 'hand' : 'battlefield' }));
rule(/^put a fade counter on each permanent with fading you control$/, () => ({ type: 'fadeAll' }));
rule(/^that player taps an untapped artifact, creature, or land they control for each (.+)$/, (m) => (countable(m[1]) ? { type: 'tapTheirs', n: 'x', xCount: m[1] } : null));
rule(/^destroy all tokens created with ~$/, () => ({ type: 'destroyMade' }));
rule(/^(target player|target opponent|each opponent|each player|you|that player) mills? half (?:their|your) library, rounded (up|down)$/, (m) => ({ type: 'millHalf', up: m[2] === 'up', who: { 'each opponent': 'eachOpponent', 'each player': 'each', you: 'you', 'that player': 'that' }[m[1]] || 'target', ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^(each opponent|that player|target opponent|target player) loses (\d+) life unless (?:they|that player) discards? a card$/, (m) => ({ type: 'loseLife', n: +m[2], who: m[1] === 'each opponent' ? 'eachOpponent' : m[1] === 'that player' ? 'that' : 'target', unlessDiscard: true, ...(/^target/.test(m[1]) ? { target: { playersOnly: true, opponentOnly: /opponent/.test(m[1]), count: 1 } } : {}) }));
rule(/^add an amount of \{([wubrgc])\} equal to its power$/, (m) => ({ type: 'addMana', symbols: [], perPower: m[1].toUpperCase() })); // Tanuki Transplanter
rule(/^it deals (\d+) damage to defending player$/, (m) => ({ type: 'dmgDefending', n: +m[1] }));
rule(/^(?:you )?get \{e\} ?, then it gets \+x\/\+x until end of turn, where x is the amount of \{e\} you have$/, () => [{ type: 'energy', n: 1 }, { type: 'pump', p: '+x', t: '+x', keywords: [], xCount: '@energy', onPrev: true }]);
rule(/^exile any number of other nonland permanents you control until ~ leaves the battlefield$/, () => ({ type: 'exileOwnUntil' })); // Abdel Adrian
rule(/^tap any number of untapped creatures you control$/, () => ({ type: 'tapOwnAny' })); // Devout Invocation

// ---------- v1.161: Emerge, Amplify, Outlast, Blitz; Splice, Cases, Storied; the owner's last unread cards ----------
rule(/^copy all spells you control, then copy all other activated and triggered abilities you control$/, () => ({ type: 'copyAllMine' })); // Ulalek
rule(/^creature cards in your graveyard gain "you may cast (?:~|this card) from your graveyard" until end of turn$/, () => ({ type: 'gyCastCreatures' }));
rule(/^it gains haste and "when ~ dies, draw a card\.?"$/, () => ({ type: 'blitzGrant', onCreated: true })); // Jaxis
rule(/^create a tapped and attacking (\d+\/\d+ .+? creature token)( with .+)?$/, (m) => parseOne(`create a ${m[1]} that's tapped and attacking`)?.map((e) => { if (!m[2]) return e; const w = parseOne(`create a ${m[1]}${m[2]}`)?.[0]; return w && { ...w, tapped: true, attacking: true }; }) || null); // Pugnacious Pugilist
rule(/^return each non-([a-z]+) creature to its owner's hand$/, (m) => (isSubtype(m[1]) ? { type: 'bounceAll', filter: { types: ['creature'], notSubtype: m[1] } } : null)); // Cresting Mosasaurus

// ---------- v1.162: starter decks, Impending, Mutate ----------
rule(/^until end of turn, ~ becomes an? ([a-z]+) in addition to its other types and gains (flying|trample|haste|menace|first strike|vigilance|lifelink|deathtouch|reach|hexproof|indestructible)$/, (m) => (isSubtype(m[1]) ? [{ type: 'eotSubtype', sub: m[1] }, { type: 'pump', p: '+0', t: '+0', keywords: [m[2]], who: 'self' }] : null)); // Sarkhan, Dragon Ascendant
rule(/^~ deals (\d+) damage to each other opponent$/, (m) => ({ type: 'damage', n: +m[1], who: 'eachOtherOpponent' })); // Parapet Thrasher
rule(/^x can't be greater than the amount of (life you (?:gained|lost) this turn)$/, (m) => ({ type: 'xCapMark', cap: `amount of ${m[1]}` }));

// v1.164: emblems with triggered abilities. The emblem's text is read like a card's; it only counts as read when every
// ability is a trigger the game understands (the engine lets the emblem listen like a permanent: Game.emblemCards).
const emblemCache = new Map();
// v1.171: emblems with an activated ability (Ob Nixilis of the Black Oath).
export function emblemActDef(text, name = 'Emblem') {
  const key = `act|${name}|${text}`; if (emblemCache.has(key)) return emblemCache.get(key);
  let d = null;
  try { d = makeDef({ name, oracle_text: text, type_line: 'Emblem', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {} }, { noOverride: true }); if ((d.unhandledStatic || []).length || d.triggers.length || d.statics.length || d.activated.length !== 1 || d.activated[0].unhandled.length || !d.activated[0].effects.length || d.activated[0].cost.unhandled || d.activated[0].cost.tap) d = null; } catch { d = null; }
  emblemCache.set(key, d); return d;
}
export function emblemDef(text, name = 'Emblem') {
  const key = `${name}|${text}`; if (emblemCache.has(key)) return emblemCache.get(key);
  let d = null;
  try {
    d = makeDef({ name, oracle_text: text.replace(/\bthis emblem\b/gi, name), type_line: 'Emblem', mana_cost: '', cmc: 0, colors: [], color_identity: [], keywords: [], legalities: {} }, { noOverride: true });
    const un = [...(d.unhandledStatic || []), ...d.triggers.flatMap((x) => x.unhandled || [])];
    if (un.length || !d.triggers.length || d.statics.length || d.activated.length || d.mana.length || (d.spell && d.spell.unhandled.length)) d = null;
    if (d && (d.triggers.some((t) => !t.effects.length || t.on.some((o) => o.self || o.attached || o.enchanted)))) d = null;
  } catch { d = null; }
  emblemCache.set(key, d); return d;
}
rule(/^you get an emblem with "(.+)"$/, (m) => { const text = m[1].split(/\.?" and "/).map((z) => z[0].toUpperCase() + z.slice(1).replace(/\.?$/, '.')).join('\n'); return emblemDef(text) ? { type: 'emblem', emblem: 'trig', text } : null; });
