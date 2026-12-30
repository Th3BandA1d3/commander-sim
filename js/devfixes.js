// Dev menu support: the owner's local rule fixes, the log of text that wasn't automated, and the
// sentence templates used by the fix builder. Safe to import in Node and Web Workers (no DOM).
import { SHIPPED_FIXES, SHIPPED_CARDS } from './rulefixes.js';
import { COUNT_RULES } from './counts.js';

export const APP_VERSION = 'v1.206'; // keep in step with VERSION in sw.js
const FIXES = 'edhsim.dev.fixes.v1';
const FOUND = 'edhsim.dev.found.v1';
const DEV = 'edhsim.dev.on';
// SHA-256 of the owner's dev passcode. Change it by asking for a new code.
export const DEV_HASH = 'ba4aef0538d7aef3086c7c82c7f9de4a685cb5d3c522546aeb15bf30d41aa86d';

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const read = (k, d) => { try { return JSON.parse(store()?.getItem(k) || 'null') ?? d; } catch { return d; } };
const write = (k, v) => { try { store()?.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

// devOn: this device is the owner's (collect text for Dev → Found, show the Dev button).
// devUnlocked: the passcode was entered since the app was opened (kept in sessionStorage, so reopening the app locks it).
const SESSION = 'edhsim.dev.session';
const sess = () => { try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch { return null; } };
export const devOn = () => store()?.getItem(DEV) === '1';
export const devUnlocked = () => devOn() && sess()?.getItem(SESSION) === '1';
export function setDev(on) {
  if (on) { store()?.setItem(DEV, '1'); sess()?.setItem(SESSION, '1'); } else { store()?.removeItem(DEV); sess()?.removeItem(SESSION); }
}
export function lockDev() { sess()?.removeItem(SESSION); }
export async function checkDevCode(code) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(code).trim()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('') === DEV_HASH;
}

// One key per piece of text: lower case, no reminder text, straight quotes, no final full stop.
export function normRule(t) {
  return String(t || '').replace(/\([^)]*\)/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").toLowerCase().replace(/\s+/g, ' ').replace(/\.\s*$/, '').trim();
}

let table = null;
function fixTable() {
  if (table) return table;
  table = new Map();
  for (const f of SHIPPED_FIXES) table.set(normRule(f.match), { ...f, shipped: true });
  for (const f of publishedFixes()) if (f.enabled !== false && f.review !== 'rejected') table.set(normRule(f.match), { ...f, published: true });
  for (const f of localFixes()) if (f.enabled !== false) table.set(normRule(f.match), f);
  return table;
}
// Number wildcards: a fix whose text contains {n1}, {n2}… matches the same wording with any numbers.
const NUMW = '(\\d+|x|a|an|one|two|three|four|five|six|seven|eight|nine|ten)';
let patterns = null;
function patternList() {
  if (patterns) return patterns;
  patterns = [];
  for (const f of fixTable().values()) {
    const k = normRule(f.match);
    if (!/\{n\d*\}/.test(k)) continue;
    const names = [];
    const src = k.replace(/\{n(\d*)\}/g, (_, d) => `\u0001${d}\u0002`).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&').replace(/\u0001(\d*)\u0002/g, (_, d) => { names.push('n' + d); return NUMW; });
    const re = new RegExp('^' + src + '$');
    patterns.push({ re, names, f });
  }
  return patterns;
}
let preview = null; // a fix being tried out in the editor
export function setPreviewFix(f) { preview = f ? { ...f, key: normRule(f.match) } : null; patterns = null; }
// The replacement text for a sentence or paragraph, or null when there is no fix.
export function fixFor(text) {
  const k = normRule(text);
  if (preview && preview.key === k) return preview.replace;
  const f = fixTable().get(k); if (f) return f.replace;
  for (const p of patternList()) {
    const m = p.re.exec(k); if (!m) continue;
    let out = p.f.replace; p.names.forEach((nm, i) => { out = out.split('{' + nm + '}').join(m[i + 1]); });
    return out;
  }
  return null;
}
// Turn the numbers in a fix into wildcards: "deals 3 damage" → "deals {n1} damage" (and the same number in the replacement).
export function wildcardFix(match, replace) {
  const nums = []; let i = 0;
  const m2 = match.replace(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\b/gi, (w) => { nums.push(w.toLowerCase()); i++; return `{n${i}}`; });
  let r2 = replace;
  nums.forEach((w, j) => { r2 = r2.replace(new RegExp(`\\b${w}\\b`, 'i'), `{n${j + 1}}`); });
  return { match: m2, replace: r2, count: nums.length };
}
export function shippedFixes() { return SHIPPED_FIXES; }
export function localFixes() { return read(FIXES, []); }
export function saveLocalFixes(list) { write(FIXES, list); table = null; patterns = null; }
export function upsertFix(fix) {
  const list = localFixes().filter((f) => normRule(f.match) !== normRule(fix.match));
  list.unshift({ ...fix, updated: Date.now() });
  saveLocalFixes(list);
}

// Text the game had to hand to the player ("Manual step") or flagged as not automated.
export function recordFound({ card, text, oracle, where, typeLine }) {
  if (!devOn() || !text) return;
  const list = read(FOUND, []);
  const k = normRule(text);
  let e = list.find((x) => normRule(x.text) === k);
  if (!e) { e = { text, cards: [], oracle: {}, where, count: 0, first: Date.now() }; list.unshift(e); }
  e.count++; e.last = Date.now();
  if (card && !e.cards.includes(card)) { e.cards.push(card); if (oracle) e.oracle[card] = oracle; if (typeLine) { e.types = e.types || {}; e.types[card] = typeLine; } }
  write(FOUND, list.slice(0, 400));
}
export function listFound() { return read(FOUND, []); }
export function saveFound(list) { write(FOUND, list); }

// Sentence builder for fixes. Every template produces text the parser already understands.
const T = (label, fields, make) => ({ label, fields, make });
const TARGETS = ['any target', 'target creature', 'target creature an opponent controls', 'target creature you control', 'target player', 'target opponent', 'target artifact', 'target enchantment', 'target artifact or enchantment', 'target nonland permanent', 'target permanent', 'target planeswalker'];
const N = { name: 'n', label: 'How many', type: 'number', def: 1 };
const word = (n) => (['a', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][+n] || String(n));
const plural = (n, w) => (+n === 1 ? w : w + 's');
const sgn = (x) => (+x < 0 ? String(+x) : `+${+x || 0}`); // -1 → "-1", 2 → "+2" (v1.86: shrinking works too)
const BIGWORD = ['a', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export const TEMPLATES = [
  T('Search: card into your hand', [{ name: 'ty', label: 'Card', type: 'select', options: ['creature', 'artifact', 'enchantment', 'instant', 'sorcery', 'land', 'basic land', 'legendary creature', 'Equipment', 'Aura'] }], (v) => `Search your library for ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card, reveal it, put it into your hand, then shuffle.`),
  T('Search: card onto the battlefield', [{ name: 'ty', label: 'Card', type: 'select', options: ['basic land', 'creature', 'artifact', 'enchantment', 'land', 'Equipment'] }, { name: 'tap', label: 'Tapped?', type: 'select', options: ['tapped', 'untapped'] }], (v) => (v.ty === 'basic land' || v.ty === 'land' ? `Search your library for a ${v.ty} card, put it onto the battlefield${v.tap === 'tapped' ? ' tapped' : ''}, then shuffle.` : `Search your library for ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card, put it onto the battlefield, then shuffle.`)),
  T('Look at the top N, take one', [{ name: 'n', label: 'Look at', type: 'number', def: 3 }, { name: 'ty', label: 'Take', type: 'select', options: ['any card', 'creature card', 'land card', 'artifact card', 'instant or sorcery card'] }], (v) => (v.ty === 'any card' ? `Look at the top ${word(v.n)} cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order.` : `Look at the top ${word(v.n)} cards of your library. You may reveal ${/^[aeiou]/.test(v.ty) ? 'an' : 'a'} ${v.ty} from among them and put it into your hand. Put the rest on the bottom of your library in a random order.`)),
  T('Reveal the top N, take all of a type', [{ name: 'n', label: 'Reveal', type: 'number', def: 4 }, { name: 'ty', label: 'Take every', type: 'select', options: ['creature', 'land', 'artifact', 'Zombie', 'Elf', 'Dragon'] }, { name: 'r', label: 'The rest', type: 'select', options: ['into your graveyard', 'on the bottom of your library'] }], (v) => `Reveal the top ${word(v.n)} cards of your library. Put all ${v.ty} cards revealed this way into your hand and the rest ${v.r}${v.r.includes('bottom') ? ' in a random order' : ''}.`),
  T('Reveal until you find a type', [{ name: 'ty', label: 'Until a', type: 'select', options: ['creature', 'land', 'artifact', 'instant', 'sorcery', 'Zombie', 'Dragon'] }, { name: 'd', label: 'Put it', type: 'select', options: ['into your hand', 'onto the battlefield'] }], (v) => `Reveal cards from the top of your library until you reveal ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card. Put that card ${v.d} and the rest on the bottom of your library in a random order.`),
  T('Top card: if it\'s a type, take it', [{ name: 'ty', label: 'If it\'s a', type: 'select', options: ['creature', 'land', 'artifact', 'Zombie'] }], (v) => `Reveal the top card of your library. If it's ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card, put it into your hand.`),
  T('+1/+1 counters on this card', [N], (v) => `Put ${word(v.n)} +1/+1 ${plural(v.n, 'counter')} on ~.`),
  T('Reveal N, put any number of a type onto the battlefield', [{ name: 'n', label: 'Reveal', type: 'select', options: ['that many', 'the top three', 'the top five', 'the top seven'] }, { name: 'ty', label: 'Type', type: 'select', options: ['creature', 'Dinosaur creature', 'land', 'artifact', 'permanent'] }, { name: 'd', label: 'Put them', type: 'select', options: ['onto the battlefield', 'into your hand'] }], (v) => `Reveal ${v.n === 'that many' ? 'that many' : v.n} cards ${v.n === 'that many' ? 'from the top' : 'of the top'} of your library. Put any number of ${v.ty} cards from among them ${v.d} and the rest on the bottom of your library in a random order.`.replace('of the top of your library', 'of your library').replace(/^Reveal the top (\w+) cards of your library/, 'Reveal the top $1 cards of your library')),
  T('Follow-up: if it was a type…', [{ name: 'ty', label: 'If it was', type: 'select', options: ['an artifact', 'a creature card', 'a land', 'an enchantment', 'a legendary creature'] }, { name: 'then', label: 'Then', type: 'select', options: ['put a +1/+1 counter on ~', 'draw a card', 'you gain 2 life', 'create a Treasure token'] }], (v) => `If it was ${v.ty}, ${v.then}.`),
  T('Draw cards', [N], (v) => `Draw ${word(v.n)} ${plural(v.n, 'card')}.`),
  T('Each player draws', [N], (v) => `Each player draws ${word(v.n)} ${plural(v.n, 'card')}.`),
  T('Draw then discard (loot)', [N], (v) => `Draw ${word(v.n)} ${plural(v.n, 'card')}, then discard ${word(v.n)} ${plural(v.n, 'card')}.`),
  T('Gain life', [N], (v) => `You gain ${v.n} life.`),
  T('Each opponent loses life', [N], (v) => `Each opponent loses ${v.n} life.`),
  T('Deal damage to a target', [N, { name: 't', label: 'To', type: 'select', options: TARGETS }], (v) => `~ deals ${v.n} damage to ${v.t}.`),
  T('Deal damage to each opponent', [N], (v) => `~ deals ${v.n} damage to each opponent.`),
  T('Destroy', [{ name: 't', label: 'What', type: 'select', options: TARGETS.slice(1) }], (v) => `Destroy ${v.t}.`),
  T('Exile', [{ name: 't', label: 'What', type: 'select', options: TARGETS.slice(1) }], (v) => `Exile ${v.t}.`),
  T('Return to owner\'s hand', [{ name: 't', label: 'What', type: 'select', options: TARGETS.slice(1) }], (v) => `Return ${v.t} to its owner's hand.`),
  T('Destroy all creatures', [], () => 'Destroy all creatures.'),
  T('Each opponent sacrifices a creature', [], () => 'Each opponent sacrifices a creature.'),
  T('Pump until end of turn', [{ name: 'who', label: 'Who', type: 'select', options: ['target creature', 'this card (~)', 'creatures you control'] }, { name: 'p', label: '+Power', type: 'number', def: 1 }, { name: 'tt', label: '+Toughness', type: 'number', def: 1 }],
    (v) => (v.who === 'creatures you control' ? `Creatures you control get ${sgn(v.p)}/${sgn(v.tt)} until end of turn.` : `${v.who.includes('~') ? '~' : 'Target creature'} gets ${sgn(v.p)}/${sgn(v.tt)} until end of turn.`)),
  T('Grant a keyword until end of turn', [{ name: 'who', label: 'Who', type: 'select', options: ['target creature', 'creatures you control'] }, { name: 'k', label: 'Keyword', type: 'select', options: ['flying', 'trample', 'haste', 'lifelink', 'deathtouch', 'vigilance', 'first strike', 'indestructible', 'menace', 'hexproof'] }],
    (v) => (v.who === 'creatures you control' ? `Creatures you control gain ${v.k} until end of turn.` : `Target creature gains ${v.k} until end of turn.`)),
  T('Can\'t be blocked this turn', [], () => "Target creature can't be blocked this turn."),
  T('+1/+1 counters', [N, { name: 'on', label: 'On', type: 'select', options: ['target creature', 'this card (~)', 'each creature you control'] }], (v) => `Put ${word(v.n)} +1/+1 ${plural(v.n, 'counter')} on ${v.on.includes('~') ? '~' : v.on}.`),
  T('Create creature tokens', [N, { name: 'pt', label: 'P/T', type: 'text', def: '1/1' }, { name: 'c', label: 'Colour', type: 'select', options: ['white', 'blue', 'black', 'red', 'green', 'colorless'] }, { name: 'ty', label: 'Type', type: 'text', def: 'Soldier' }, { name: 'kw', label: 'Keywords (optional)', type: 'text', def: '' }],
    (v) => `Create ${word(v.n)} ${v.pt} ${v.c} ${v.ty} creature ${plural(v.n, 'token')}${v.kw ? ' with ' + v.kw : ''}.`),
  T('Create predefined tokens', [N, { name: 'k', label: 'Token', type: 'select', options: ['Treasure', 'Food', 'Clue', 'Blood', 'Map', 'Powerstone', 'Junk', 'Lander', 'Mutagen', 'Gold'] }], (v) => `Create ${word(v.n)} ${v.k} ${plural(v.n, 'token')}.`),
  T('Scry', [N], (v) => `Scry ${v.n}.`),
  T('Surveil', [N], (v) => `Surveil ${v.n}.`),
  T('Mill yourself', [N], (v) => `Mill ${word(v.n)} ${plural(v.n, 'card')}.`),
  T('Target opponent discards', [N], (v) => `Target opponent discards ${word(v.n)} ${plural(v.n, 'card')}.`),
  T('Search for a basic land (onto battlefield)', [], () => 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  T('Search for a card (to hand)', [{ name: 'ty', label: 'Card type', type: 'select', options: ['creature', 'artifact', 'enchantment', 'instant', 'sorcery', 'land', 'planeswalker'] }], (v) => `Search your library for a ${v.ty} card, reveal it, put it into your hand, then shuffle.`),
  T('Return a card from your graveyard', [{ name: 'ty', label: 'Card type', type: 'select', options: ['creature', 'artifact', 'enchantment', 'permanent', 'instant or sorcery'] }, { name: 'to', label: 'To', type: 'select', options: ['your hand', 'the battlefield'] }], (v) => `Return target ${v.ty} card from your graveyard to ${v.to}.`),
  T('Tap / untap', [{ name: 'a', label: 'Action', type: 'select', options: ['Tap', 'Untap'] }, { name: 't', label: 'What', type: 'select', options: ['target creature', 'target permanent', 'target artifact', 'target land'] }], (v) => `${v.a} ${v.t}.`),
  T('Add mana', [{ name: 'm', label: 'Mana', type: 'select', options: ['{C}', '{C}{C}', '{W}', '{U}', '{B}', '{R}', '{G}', 'one mana of any color'] }], (v) => `Add ${v.m}.`),
  T('Proliferate', [], () => 'Proliferate.'),
  T('Investigate (make a Clue)', [], () => 'Investigate.'),
  T('Become the monarch', [], () => 'You become the monarch.'),
  T('Explore (target creature you control)', [], () => 'Target creature you control explores.'),
  T('Amass', [{ name: 'ty', label: 'Army type', type: 'text', def: 'Orcs' }, N], (v) => `Amass ${v.ty} ${v.n}.`),
  T('Incubate', [N], (v) => `Incubate ${v.n}.`),
  T('Role token', [{ name: 'r', label: 'Role', type: 'select', options: ['Monster', 'Royal', 'Wicked', 'Cursed', 'Sorcerer', 'Virtuous', 'Young Hero'] }], (v) => `Create a ${v.r} Role token attached to target creature you control.`),
  T('Populate', [], () => 'Populate.'),
  T('Copy a creature (token)', [{ name: 't', label: 'Of', type: 'select', options: ['target creature you control', 'this card (~)'] }], (v) => `Create a token that's a copy of ${v.t.includes('~') ? '~' : v.t}.`),
  T('Cast a spell from hand for free', [{ name: 'mv', label: 'Up to mana value', type: 'number', def: 3 }], (v) => `You may cast a spell with mana value ${v.mv} or less from your hand without paying its mana cost.`),
  T('Return this card from graveyard', [{ name: 'to', label: 'To', type: 'select', options: ['your hand', 'the battlefield'] }], (v) => `Return ~ from your graveyard to ${v.to}.`),
  T('Return a permanent card by mana value', [{ name: 'mv', label: 'Up to mana value', type: 'number', def: 3 }, { name: 'to', label: 'To', type: 'select', options: ['the battlefield', 'your hand'] }], (v) => `Return target permanent card with mana value ${v.mv} or less from your graveyard to ${v.to}.`),
  T('Destroy each permanent by mana value', [{ name: 'mv', label: 'Up to mana value', type: 'number', def: 2 }], (v) => `Destroy each nonland permanent with mana value ${v.mv} or less.`),
  T('Return several to hand', [{ name: 'n', label: 'How many', type: 'number', def: 2 }, { name: 't', label: 'What', type: 'select', options: ['nonland permanents', 'creatures', 'artifacts'] }], (v) => `Return ${word(v.n)} target ${v.t} to their owners' hands.`),
  T('Opponents\' creatures shrink', [{ name: 'p', label: '−Power', type: 'number', def: 1 }, { name: 'tt', label: '−Toughness', type: 'number', def: 1 }], (v) => `Creatures your opponents control get -${v.p}/-${v.tt} until end of turn.`),
  T('All creatures shrink', [{ name: 'p', label: '−Power', type: 'number', def: 2 }, { name: 'tt', label: '−Toughness', type: 'number', def: 2 }], (v) => `All creatures get -${v.p}/-${v.tt} until end of turn.`),
  T('Your permanents gain a keyword', [{ name: 'k', label: 'Keyword', type: 'select', options: ['indestructible', 'hexproof'] }], (v) => `Permanents you control gain ${v.k} until end of turn.`),
  T('Sacrifice one of your own', [{ name: 't', label: 'What', type: 'select', options: ['creature', 'artifact', 'land', 'permanent'] }], (v) => `Sacrifice a ${v.t}.`),
  T('Prevent all combat damage (Fog)', [], () => 'Prevent all combat damage that would be dealt this turn.'),
  T('Manifest the top card', [], () => 'Manifest the top card of your library.'),
  T('Draw equal to greatest power', [], () => 'Draw cards equal to the greatest power among creatures you control.'),
  T('Counters on each of up to N creatures', [{ name: 'k', label: 'Creatures', type: 'number', def: 2 }], (v) => `Put a +1/+1 counter on each of up to ${word(v.k)} target creatures.`),
  T('Counters on each creature of a type', [{ name: 'ty', label: 'Type', type: 'text', def: 'Elf' }], (v) => `Put a +1/+1 counter on each ${v.ty.toLowerCase()} you control.`),
  T('Reveal top: if it\'s a type, put it in hand', [{ name: 'ty', label: 'Card type', type: 'select', options: ['land', 'creature', 'artifact', 'instant', 'sorcery'] }], (v) => `Reveal the top card of your library. If it's a ${v.ty} card, put it into your hand.`),
  T('Brainstorm (draw, put back)', [{ name: 'n', label: 'Draw', type: 'number', def: 3 }, { name: 'k', label: 'Put back', type: 'number', def: 2 }], (v) => `Draw ${word(v.n)} cards, then put ${word(v.k)} cards from your hand on top of your library in any order.`),
  // ---- added with v35–v37 (Slivers, Turtles, The Ur-Dragon) ----
  T('Optional payment (the rest needs it)', [{ name: 'm', label: 'Pay', type: 'text', def: '{2}{B}' }], (v) => `You may pay ${v.m}.`),
  T('Additional combat phase', [{ name: 'u', label: 'Untap attackers?', type: 'select', options: ['yes', 'no'] }], (v) => (v.u === 'yes' ? 'Untap all attacking creatures and after this phase, there is an additional combat phase.' : 'After this phase, there is an additional combat phase.')),
  T('Untap all your nonland permanents', [], () => 'Untap all nonland permanents you control.'),
  T('Put a permanent from your hand onto the battlefield', [], () => 'You may put a permanent card from your hand onto the battlefield.'),
  T('Search: card into your graveyard', [{ name: 'ty', label: 'Card', type: 'select', options: ['Dragon permanent', 'creature', 'Zombie', 'artifact', 'permanent'] }], (v) => `Search your library for ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card and put it into your graveyard.`),
  T('Tap and lock down (no untap next turn)', [], () => "Tap target nonland permanent an opponent controls. That permanent doesn't untap during its controller's next untap step."),
  T('Keyword counter', [{ name: 'k', label: 'Counter', type: 'select', options: ['flying', 'first strike', 'deathtouch', 'lifelink', 'trample', 'vigilance', 'menace', 'reach', 'hexproof', 'indestructible'] }, { name: 't', label: 'On', type: 'select', options: ['target creature you control', 'target creature'] }], (v) => `Put a ${v.k} counter on ${v.t}.`),
  T('Defending player\'s creatures shrink', [{ name: 'p', label: '−Power', type: 'number', def: 1 }, { name: 'tt', label: '−Toughness', type: 'number', def: 1 }], (v) => `Creatures defending player controls get -${v.p}/-${v.tt} until end of turn.`),
  T('That player discards a colour', [], () => 'Choose a color, then that player reveals their hand and discards all cards of that color.'),
  T('Goad every opposing creature', [], () => 'Goad all creatures your opponents control.'),
  T('Curse: attackers share it', [{ name: 'd', label: 'Effect', type: 'select', options: ['you draw a card', 'create a Gold token', 'create a Treasure token', 'untap all nonland permanents you control'] }], (v) => `${v.d[0].toUpperCase() + v.d.slice(1)}. Each opponent attacking that player does the same.`),
  T('Exile, others get a token copy', [], () => "Exile target nonland permanent. Each player other than its controller creates a token that's a copy of it."),
  T('Become a copy until end of turn', [], () => "Until end of turn, ~ becomes a copy of target creature you control of the chosen type, except it's an artifact in addition to its other types."),
  T('Exile top card face down, play it free', [], () => 'Exile the top card of your library face down. You may play that card without paying its mana cost for as long as ~ remains on the battlefield.'),
  T('Edict, or a token if they can\'t', [{ name: 'tk', label: 'Token', type: 'text', def: '3/3 black Cat Dragon creature token with flying' }], (v) => `That player sacrifices a creature. If the player can't, you create a ${v.tk}.`),
  // v1.38
  T('Draw unless that player pays (Rhystic Study)', [{ name: 'n', label: 'They pay', type: 'number', def: 1 }], (v) => `You may draw a card unless that player pays {${v.n}}.`),
  T('Gain control of a creature', [{ name: 'd', label: 'For', type: 'select', options: ['until end of turn', 'for as long as you control ~', 'for good'] }], (v) => `Gain control of target creature${v.d === 'for good' ? '' : ' ' + v.d}.`),
  T('Take an extra turn', [], () => 'Take an extra turn after this one.'),
  T('Return all cards of a type from your graveyard', [{ name: 'ty', label: 'Type', type: 'select', options: ['land', 'creature', 'artifact', 'enchantment'] }, { name: 'tap', label: 'Tapped?', type: 'select', options: ['tapped', 'untapped'] }], (v) => `Return all ${v.ty} cards from your graveyard to the battlefield${v.tap === 'tapped' ? ' tapped' : ''}.`),
  T('Each opponent loses X (devotion)', [{ name: 'c', label: 'Devotion to', type: 'select', options: ['black', 'white', 'blue', 'red', 'green'] }], (v) => `Each opponent loses X life, where X is your devotion to ${v.c}.`),
  T('Win the game', [], () => 'You win the game.'),
  T('Put a card from your graveyard on top', [{ name: 'ty', label: 'Card', type: 'select', options: ['instant or sorcery', 'creature', 'artifact', 'land'] }], (v) => `Put target ${v.ty} card from your graveyard on top of your library.`),
  // v1.86: everything the weekly fixes taught the game (v1.84), so these wordings can be built from the Dev menu too.
  T('-1/-1 counters', [N, { name: 'on', label: 'On', type: 'select', options: ['target creature', 'target creature you control', 'target creature an opponent controls', 'this card (~)', 'that creature'] }], (v) => `Put ${word(v.n)} -1/-1 ${plural(v.n, 'counter')} on ${v.on.includes('~') ? '~' : v.on}.`),
  T('Tokens: as many as the damage / amount ("that many")', [{ name: 'k', label: 'Token', type: 'select', options: ['Treasure', 'Food', 'Clue', 'Blood', 'Gold'] }], (v) => `Create that many ${v.k} tokens.`),
  T('Gain life equal to a mana value', [{ name: 'of', label: 'Of', type: 'select', options: ['the card the sentence before affected ("its")', 'the spell that was cast'] }], (v) => (v.of.startsWith('the spell') ? "You gain life equal to that spell's mana value." : 'You gain life equal to its mana value.')),
  T('Double the power of each creature of a type', [{ name: 'ty', label: 'Type', type: 'text', def: 'Dragon' }, { name: 'tg', label: 'And toughness?', type: 'select', options: ['no', 'yes'] }], (v) => `Double the power${v.tg === 'yes' ? ' and toughness' : ''} of each ${String(v.ty || 'creature').trim()} you control until end of turn.`),
  T('Keyword for as long as you control this', [{ name: 't', label: 'Who', type: 'select', options: ['another target permanent', 'target creature', 'another target creature you control'] }, { name: 'k', label: 'Keyword', type: 'select', options: ['indestructible', 'hexproof', 'flying', 'trample', 'haste', 'lifelink', 'deathtouch', 'vigilance'] }], (v) => `${v.t[0].toUpperCase() + v.t.slice(1)} gains ${v.k} for as long as you control ~.`),
  T('Prevent all damage creatures would deal this turn', [], () => 'Prevent all damage that would be dealt by creatures this turn.'),
  T('Roll a die', [{ name: 'n', label: 'Sides', type: 'select', options: ['20', '6', '4', '8', '10', '12'] }], (v) => `Roll a d${v.n}.`),
  T('Draw cards equal to the die roll', [], () => 'Draw cards equal to the result.'),
  T('No maximum hand size for the rest of the game', [], () => 'You have no maximum hand size for the rest of the game.'),
  T('Choose a creature type', [], () => 'Choose a creature type.'),
  T('Draw for each permanent of the chosen type', [], () => 'Draw a card for each permanent you control of that type.'),
  T('That player may pay; if not, an effect (Smothering Tithe)', [{ name: 'n', label: 'They pay', type: 'number', def: 2 }, { name: 'd', label: 'If they don\'t', type: 'select', options: ['you create a Treasure token', 'you draw a card', 'you gain 2 life', 'that player loses 2 life'] }], (v) => `That player may pay {${v.n}}. If the player doesn't, ${v.d}.`),
  T('Top card: cast it free if it shares a creature type', [], () => "Reveal the top card of your library. If it's a creature card that shares a creature type with a creature you control, you may cast it without paying its mana cost. If you don't cast it, put it on the bottom of your library."),
  T('Sacrifice a creature, return creature cards (Victimize)', [{ name: 'n', label: 'Cards', type: 'select', options: ['two', 'three'] }], (v) => `Choose ${v.n} target creature cards in your graveyard. Sacrifice a creature. If you do, return the chosen cards to the battlefield tapped.`),
  T('Create tapped creature tokens', [N, { name: 'pt', label: 'P/T', type: 'text', def: '2/2' }, { name: 'c', label: 'Colour', type: 'select', options: ['black', 'white', 'blue', 'red', 'green', 'colorless'] }, { name: 'ty', label: 'Type', type: 'text', def: 'Zombie' }], (v) => `Create ${BIGWORD[+v.n] || v.n} tapped ${v.pt} ${v.c} ${v.ty} creature ${plural(v.n, 'token')}.`),
  // v1.126 weekly fixes
  T('Gain life equal to the damage dealt this way', [], () => 'You gain life equal to the damage dealt this way.'),
  T("Each opponent loses life equal to the sacrificed creature's power", [], () => "Each opponent loses life equal to the sacrificed creature's power."),
  T('A player exiles the top N cards of their library', [{ name: 'w', label: 'Who', type: 'select', options: ['Defending player', 'That player', 'Target player', 'Target opponent', 'Each opponent'] }, N], (v) => `${v.w} exiles the top ${word(v.n)} ${plural(v.n, 'card')} of their library.`),
  T('Target player scries, then draws a card', [N], (v) => `Target player scries ${v.n}, then draws a card.`),
  T("Opponents' permanents lose hexproof and indestructible this turn", [], () => 'Permanents your opponents control lose hexproof and indestructible until end of turn.'),
  T('Remove a counter from a target', [{ name: 't', label: 'From', type: 'select', options: ['target nonland permanent', 'target permanent', 'target creature'] }], (v) => `Remove a counter from ${v.t}.`),
  T("Return target spell to its owner's hand", [], () => "Return target spell to its owner's hand."),
  T('Prevent combat damage from creatures not of a type', [{ name: 'ty', label: 'Except', type: 'text', def: 'Elf' }], (v) => `Prevent all combat damage that would be dealt this turn by non-${v.ty} creatures.`),
  T('That player discards, you untap your lands', [], () => 'That player discards a card and you untap all lands you control.'),
  T('Put a card of a type from your hand onto the battlefield', [{ name: 'ty', label: 'Card', type: 'select', options: ['Equipment', 'Aura', 'creature', 'artifact', 'enchantment', 'permanent'] }], (v) => `You may put ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card from your hand onto the battlefield.`),
  T('Attach an Aura or Equipment you control to a creature', [], () => 'Attach target Aura or Equipment you control to target creature you control.'),
  // v1.181 deck checks
  T('Draw if it is big enough, otherwise it grows', [{ name: 'n', label: 'Power at least', type: 'number', def: 3 }], (v) => `Draw a card if its power is ${v.n} or greater. Otherwise, put two +1/+1 counters on it.`),
  T('Draw if it has a +1/+1 counter, otherwise give it one', [], () => "Draw a card if that creature has a +1/+1 counter on it. If it doesn't, put a +1/+1 counter on it."),
  T('Draw cards equal to your greatest toughness, then put creatures onto the battlefield', [], () => 'Draw cards equal to the greatest toughness among creatures you control, then put any number of creature cards from your hand onto the battlefield.'),
  T('Put a land from your hand or graveyard onto the battlefield', [{ name: 'tap', label: 'Tapped?', type: 'select', options: ['tapped', 'untapped'] }], (v) => `You may put a land card from your hand or graveyard onto the battlefield${v.tap === 'tapped' ? ' tapped' : ''}.`),
  T('Remove a counter from this card', [], () => 'You may remove a counter from ~.'),
  T('Each opponent sacrifices or discards, or takes damage', [], () => "Each opponent may sacrifice a nonland permanent of their choice or discard a card. Then ~ deals damage equal to its power to each opponent who didn't sacrifice a permanent or discard a card this way."),
  T('Reveal that many cards, take a creature and a land', [], () => 'Reveal that many cards from the top of your library. You may put a creature card and/or a land card from among them onto the battlefield. Put the rest on the bottom in a random order.'),
  T('Counter a loyalty ability', [], () => 'Counter target loyalty ability of a planeswalker.'),
  T('Distribute +1/+1 counters among your creatures', [{ name: 'n', label: 'Counters', type: 'number', def: 7 }], (v) => `Distribute ${word(v.n)} +1/+1 counters among any number of target creatures you control.`),
  T('Counter on a creature that crewed it, doubled for Mutants, Ninjas and Turtles', [], () => 'Put a +1/+1 counter on target creature that crewed it this turn. Then if that creature is a Mutant, Ninja, or Turtle, double the number of +1/+1 counters on it.'),
  T('Double its counters, or cash them in for life', [], () => 'Double the number of +1/+1 counters on ~ if its power is 16 or less. Otherwise, remove all but one +1/+1 counter from it, then you gain 1 life for each +1/+1 counter removed this way.'),
  T('Turn a land into a 3/3 Elemental for good', [], () => "Put three +1/+1 counters on up to one target noncreature land you control. Untap it. It becomes a 0/0 Elemental creature with vigilance and haste that's still a land."),
  T('Emblem: your lands are indestructible', [], () => 'You get an emblem with "Lands you control have indestructible."'),
  T('Protect everything with a counter, then proliferate', [], () => 'Permanents you control with counters on them gain hexproof and indestructible until end of turn. Prevent all damage that would be dealt to those permanents this turn. Proliferate.'),
  T('Return this card transformed', [{ name: 'tap', label: 'Tapped?', type: 'select', options: ['tapped', 'untapped'] }], (v) => `Return it to the battlefield ${v.tap === 'tapped' ? 'tapped and ' : ''}transformed under its owner's control.`),
  T('Draw if its power had changed', [], () => 'If its power was different from its base power, draw a card.'),
  T('Copy this creature', [], () => "Create a token that's a copy of it."),
  // v1.187 weekly (old deck checks)
  T('Your creatures gain indestructible for good', [], () => 'Creatures you control gain indestructible.'),
  T('All creatures lose a keyword this turn', [{ name: 'k', label: 'Keyword', type: 'select', options: ['indestructible', 'flying', 'vigilance', 'lifelink', 'trample', 'haste', 'hexproof', 'first strike', 'deathtouch', 'menace'] }], (v) => `All creatures lose ${v.k} until end of turn.`),
  T('Damage to each creature and each planeswalker except one kind', [{ name: 'n', label: 'Damage', type: 'number', def: 5 }, { name: 'ty', label: 'Spare planeswalkers of type', type: 'text', def: 'Bolas' }], (v) => `~ deals ${v.n} damage to each creature and each non-${v.ty} planeswalker.`),
  T('Each opponent loses 3 life unless they sacrifice or discard', [], () => 'Each opponent loses 3 life unless that player sacrifices a nonland permanent or discards a card.'),
  T("Damage to that player for each of their creatures that didn't attack", [], () => "~ deals damage to that player equal to the number of creatures that player controls that didn't attack this turn."),
  T('Put one of two kinds of creature from your hand onto the battlefield', [{ name: 'a', label: 'First kind', type: 'select', options: ['red', 'blue', 'black', 'white', 'green', 'artifact', 'legendary'] }, { name: 'b', label: 'Second kind', type: 'select', options: ['artifact', 'red', 'blue', 'black', 'white', 'green', 'legendary'] }], (v) => `You may put ${/^[aeiou]/.test(v.a) ? 'an' : 'a'} ${v.a} creature card or ${/^[aeiou]/.test(v.b) ? 'an' : 'a'} ${v.b} creature card from your hand onto the battlefield.`),
  T('Return permanents that died this turn to the battlefield', [{ name: 'n', label: 'Up to', type: 'number', def: 2 }, { name: 'tap', label: 'Tapped?', type: 'select', options: ['tapped', 'untapped'] }], (v) => `Choose up to ${word(v.n)} target permanent cards in your graveyard that were put there from the battlefield this turn. Return them to the battlefield${v.tap === 'tapped' ? ' tapped' : ''}.`),
  T('Sacrifice this to return the card that just went to your graveyard', [], () => 'You may sacrifice ~. If you do, return that card to the battlefield.'),
  T('Your choice of one of three keyword counters on it', [{ name: 'a', label: 'First', type: 'select', options: ['first strike', 'vigilance', 'lifelink', 'flying', 'deathtouch', 'trample', 'haste', 'menace', 'reach', 'hexproof', 'indestructible', 'double strike'] }, { name: 'b', label: 'Second', type: 'select', options: ['vigilance', 'first strike', 'lifelink', 'flying', 'deathtouch', 'trample', 'haste', 'menace', 'reach', 'hexproof', 'indestructible', 'double strike'] }, { name: 'c', label: 'Third', type: 'select', options: ['first strike', 'vigilance', 'lifelink', 'flying', 'deathtouch', 'trample', 'haste', 'menace', 'reach', 'hexproof', 'indestructible', 'double strike'] }], (v) => `Put your choice of a ${v.a}, ${v.b}, or ${v.c} counter on it.`),
  T('Mana of one colour for each creature of the chosen type', [], () => 'Choose a color. Add an amount of mana of that color equal to the number of creatures you control of the chosen type.'),
  T('Attacking you costs life until your next turn', [{ name: 'n', label: 'Life per creature', type: 'number', def: 2 }], (v) => `Until your next turn, creatures can't attack you or planeswalkers you control unless their controller pays ${v.n} life for each of those creatures.`),
  T("Reveal as many cards as your commander's mana value, put permanents onto the battlefield", [], () => 'Reveal the top X cards of your library, where X is the greatest mana value of a commander you own on the battlefield or in the command zone. You may put any number of permanent cards from among them onto the battlefield. Put the rest on the bottom of your library in a random order.'),
  T('Each opponent sacrifices a creature or planeswalker, then discards', [], () => 'Each opponent sacrifices a creature or planeswalker, then discards a card.'),
  T('Return a creature or planeswalker card from your graveyard, then draw', [], () => 'You return a creature or planeswalker card from your graveyard to your hand, then draw a card.'),
  T('From the graveyard: exile this, that planeswalker gets a loyalty counter', [], () => 'Exile ~ from your graveyard. That planeswalker enters with an additional loyalty counter on it.'),
  T('Look at the top N, exile one to cast free this turn', [{ name: 'n', label: 'Look at', type: 'number', def: 6 }, { name: 'ty', label: 'Card', type: 'select', options: ['legendary creature', 'creature', 'artifact', 'instant or sorcery'] }], (v) => `Look at the top ${word(v.n)} cards of your library. You may exile ${/^[aeiou]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card from among them. Put the rest on the bottom of your library in a random order. Until end of turn, you may cast the exiled card without paying its mana cost.`),
  T('Bestowed: pay to copy the creature, otherwise an Insect', [], () => "You may pay {1}{G} if ~ is attached to a creature you control. If you do, create a token that's a copy of that creature. If you didn't create a token this way, create a 1/1 green Insect creature token."),
  T('Sacrifice the enchanted creature and move this Aura', [], () => 'Sacrifice it and attach ~ to a creature you control.'),
  T('Target player adds one mana of any colour', [], () => 'Target player adds one mana of any color.'),
  T('An opponent picks which of four graveyard cards you get back (all with a Bolas)', [], () => 'Choose up to four target cards in your graveyard. If you control a Bolas planeswalker, return those cards to your hand. Otherwise, an opponent chooses two of them. Leave the chosen cards in your graveyard and put the rest into your hand.'),
  // v1.188
  T('Emblem: your creatures have base power and toughness N/N', [{ name: 'n', label: 'N', type: 'number', def: 9 }], (v) => `You get an emblem with "Creatures you control have base power and toughness ${v.n}/${v.n}."`),
  T('Damage equal to the excess to another target', [], () => '~ deals damage equal to the excess to any target other than that permanent.'),
  T('Extra combat and main phase after your second main phase', [], () => "After the second main phase this turn, there's an additional combat phase followed by an additional main phase. At the beginning of that combat, untap all creatures that attacked this turn."),
  T('Copy your next loyalty ability this turn', [], () => 'Copy the next loyalty ability you activate this turn when you activate it.'),
  T('Turn a creature into a Treasure', [], () => 'Target creature becomes a Treasure artifact with "{T}, Sacrifice this artifact: Add one mana of any color" and loses all other card types and abilities.'),
  T('Poison a player up to nine counters', [], () => 'If target player has fewer than nine poison counters, they get a number of poison counters equal to the difference.'),
  // v1.188 precon cards
  T('The enchanted creature\'s controller may pay to untap it', [{ name: 'n', label: 'Pay', type: 'number', def: 4 }], (v) => `That player may pay {${v.n}}. If the player does, untap the creature.`),
  T('Gain life equal to the damage dealt (capped by what the target had)', [], () => "You gain life equal to the damage dealt, but not more life than the player's life total before the damage was dealt, the planeswalker's loyalty before the damage was dealt, or the creature's toughness."),
  T('Your creatures share keywords this turn', [], () => 'Creatures you control gain first strike until end of turn if a creature you control has first strike. The same is true for flying, deathtouch, double strike, haste, hexproof, indestructible, lifelink, menace, reach, skulk, trample, and vigilance.'),
  T('Search for an instant and cast it free', [{ name: 'c', label: 'Colour', type: 'select', options: ['red or white', 'blue', 'black', 'red', 'white', 'green'] }, { name: 'n', label: 'Mana value at most', type: 'number', def: 4 }], (v) => `Search your library for a ${v.c} instant card with mana value ${v.n} or less and cast that card without paying its mana cost.`),
  T("Counter on an Angel, and you can't lose the game", [], () => 'Put an enlightened counter on target Angel. It gains "You can\'t lose the game and your opponents can\'t win the game."'),
  T('Exile lands from your library; this gets that base power and toughness', [], () => 'You may search your library for any number of land cards, exile them, then shuffle. If you do, ~ has base power and base toughness each equal to the number of cards exiled this way.'),
  T('Each player names a card and reveals their top card', [], () => "Each player chooses a card name. Then each player reveals the top card of their library. If the card a player revealed has the name they chose, that player puts it into their hand. If it doesn't, that player puts it on the bottom of their library."),
  T('Join forces: everyone fetches basic lands', [], () => 'Join forces — Starting with you, each player may pay any amount of mana. Each player searches their library for up to X basic land cards, where X is the total amount of mana paid this way, puts them onto the battlefield tapped, then shuffles.'),
  T('Exile artifacts and creatures from your library with this', [], () => 'Search your library for any number of artifact and/or creature cards, exile them, then shuffle.'),
  T('A random card exiled with this goes to your hand', [], () => "Choose a card at random that was exiled with ~. Put that card into its owner's hand."),
  T('Ignore this text (do nothing)', [], () => ''),
];
// Openings for whole abilities ("paragraph" fixes). The effect sentence goes after the comma.
export const TRIGGERS = ['When ~ enters,', 'When ~ dies,', 'When ~ leaves the battlefield,', 'Whenever ~ attacks,', 'Whenever ~ blocks,', 'Whenever ~ becomes blocked,', 'Whenever ~ attacks or blocks,', 'Whenever ~ deals combat damage to a player,', 'Whenever you attack,', 'Whenever a creature you control attacks,', 'Whenever one or more creatures you control deal combat damage to a player,',
  'At the beginning of your upkeep,', 'At the beginning of each upkeep,', 'At the beginning of your draw step,', 'At the beginning of combat on your turn,', 'At the beginning of your second main phase,', 'At the beginning of your end step,', 'At the beginning of each end step,',
  'Whenever you cast a spell,', 'Whenever you cast a creature spell,', 'Whenever you cast a noncreature spell,', 'Whenever you cast an instant or sorcery spell,', 'Whenever an opponent casts a spell,',
  'Whenever a creature you control enters,', 'Whenever another creature you control enters,', 'Whenever another creature you control enters or dies,', "Whenever a land enters under an opponent's control,", 'Whenever equipped creature deals combat damage to a player,', 'Whenever ~ or another creature you control enters,', 'Whenever a land you control enters,',
  'Whenever a creature you control dies,', 'Whenever another creature you control dies,', 'Whenever a creature an opponent controls dies,',
  'Whenever you gain life,', 'Whenever you draw a card,', 'Whenever you cycle or discard a card,',
  'Whenever one or more Dragons you control attack,', 'Whenever enchanted player is attacked,', 'Whenever ~ deals damage to a player,', 'Whenever ~ is dealt damage,', 'Whenever ~ becomes tapped,',
  'Whenever a creature you control with flying enters,', 'Whenever a creature you control of the chosen type enters or attacks,', 'Whenever a Dragon you control dies while ~ is in your graveyard,',
  'Whenever a creature you control becomes the target of a spell or ability an opponent controls,', 'Whenever you cast an instant or sorcery spell from your hand,',
  'Whenever you draw your second card each turn,', 'Whenever you put one or more +1/+1 counters on a creature you control,',
  // v1.86
  'Whenever an opponent draws a card,', 'Whenever ~ attacks or becomes the target of a spell,', 'Whenever you create or sacrifice a token,', 'Whenever a creature you control deals combat damage to a player,', 'Whenever a nontoken creature you control enters,', 'When ~ becomes the target of a spell,', 'Whenever ~ evolves,',
  // v1.187
  'Whenever a creature you control deals combat damage to a player or battle,', 'Whenever you cast a Bolas planeswalker spell,', 'Whenever enchanted creature deals combat damage to a player,',
  // v1.188
  'Whenever a creature or planeswalker an opponent controls is dealt excess noncombat damage,'];
// "Only if …" conditions (the effect happens only when true).
export const CONDITIONS = [
  ['you control your commander', 'you control your commander'],
  ['you control N or more of a type', (v) => `you control ${word(v.n)} or more ${v.ty}`, [N, { name: 'ty', label: 'Of', type: 'text', def: 'artifacts' }]],
  ['you control a creature with power N+', (v) => `you control a creature with power ${v.n} or greater`, [{ ...N, def: 4 }]],
  ['you control no …', (v) => `you control no ${v.ty}`, [{ name: 'ty', label: 'Type', type: 'text', def: 'creatures' }]],
  ['you have N or more life', (v) => `you have ${v.n} or more life`, [{ ...N, def: 40 }]],
  ['you have N or less life', (v) => `you have ${v.n} or less life`, [{ ...N, def: 10 }]],
  ['you have no cards in hand', 'you have no cards in hand'],
  ['it\'s your turn', "it's your turn"],
  ['it\'s not your turn', "it's not your turn"],
  ['an opponent controls more creatures', 'an opponent controls more creatures than you'],
  ['N or more creature cards in your graveyard', (v) => `there are ${word(v.n)} or more creature cards in your graveyard`, [{ ...N, def: 3 }]],
  ['you attacked this turn', 'you attacked this turn'],
  ['you\'re the monarch', "you're the monarch"],
  ['this card attacked this turn', '~ attacked this turn'],
  ['it has power N or greater', (v) => `it has power ${v.n} or greater`, [{ ...N, def: 10 }]],
  ['you gained N or more life this turn', (v) => `you gained ${v.n} or more life this turn`, [{ ...N, def: 3 }]],
  ['you\'ve cast a noncreature spell this turn', "you've cast a noncreature spell this turn"],
  ['you\'ve created a token this turn', "you've created a token this turn"],
  ['that player attacked you last turn', 'that player attacked you during their last turn'],
  ['cast from hand with 5+ other creatures out', (v) => `you cast it from your hand and there are ${word(v.n)} or more other creatures on the battlefield`, [{ ...N, def: 5 }]],
  ['the player couldn\'t (after "sacrifices")', "the player can't"],
  ['a card left your graveyard this turn', (v) => `a ${v.ty === 'any' ? '' : v.ty + ' '}card left your graveyard this turn`, [{ name: 'ty', label: 'Card', type: 'select', options: ['any', 'creature', 'land'] }]],
  ['you have the city\'s blessing (ascend)', "you have the city's blessing"],
  // v1.86
  ['a creature died this turn (morbid)', 'a creature died this turn'],
  ['it doesn\'t share a name with your creatures (Guardian Project)', "it doesn't have the same name as another creature you control or a creature card in your graveyard"],
  // v1.187: Omnath, Locus of Creation
  ['it\'s the second time this ability resolved this turn', "it's the second time"],
  ['your life is above your starting life total', 'your life total is greater than your starting life total'],
  ['it\'s the third time this ability resolved this turn', "it's the third time"],
  ['this card has N or more counters of a kind', (v) => `~ has ${word(v.n)} or more ${v.k} counters on it`, [{ ...N, def: 7 }, { name: 'k', label: 'Counter', type: 'select', options: ['quest', 'charge', 'time', 'lore'] }]],
];
// "… for each X" multipliers.
const BASE_COUNTS = ['creature you control', 'other creature you control', 'artifact you control', 'enchantment you control', 'land you control', 'creature you control with power 4 or greater', 'card in your hand', 'creature card in your graveyard', 'card in your graveyard', 'opponent you have', 'player', 'creature on the battlefield', '+1/+1 counter on ~'];
// v1.65: plus one example of every count the game knows (js/counts.js), so the builder never offers one it can't count.
export const COUNTS = [...new Set([...BASE_COUNTS, ...COUNT_RULES.map((r) => r.example)])];
// Whole static abilities.
export const STATICS = [
  // v1.43: Korlessa, Vizier of the Menagerie, Courser of Kruphix… (use "whole ability")
  T('May cast <what> from top of library', [{ name: 'what', label: 'What', type: 'select', options: ['Dragon spells', 'creature spells', 'artifact spells', 'instant and sorcery spells', 'enchantment spells', 'spells', 'red spells', 'spells with mana value 3 or less', 'artifact spells and colorless spells'] }, { name: 'lands', label: 'Lands too?', type: 'select', options: ['no', 'yes (play lands too)'] }, { name: 'once', label: 'How often', type: 'select', options: ['any number of times', 'once each turn'] }],
    (v) => `You may look at the top card of your library any time, and ${v.once === 'once each turn' ? 'once each turn, ' : ''}you may ${v.lands.startsWith('yes') ? 'play lands and cast' : 'cast'} ${v.what} from the top of your library.`),
  T('Opponents can\'t cast spells on your turn', [], () => "Your opponents can't cast spells during your turn."),
  T('Cast this card from your graveyard', [{ name: 'ty', label: 'While you control a', type: 'text', def: 'Zombie' }], (v) => `You may cast ~ from your graveyard as long as you control a ${v.ty}.`),
  T('Extra tokens whenever you make tokens', [{ name: 'tk', label: 'Token', type: 'text', def: '1/1 green Squirrel creature' }], (v) => `If one or more tokens would be created under your control, those tokens plus that many ${v.tk} tokens are created instead.`),
  T('Enters tapped', [], () => '~ enters tapped.'),
  T('Enters with +1/+1 counters', [N], (v) => `~ enters with ${word(v.n)} +1/+1 ${plural(v.n, 'counter')} on it.`),
  T('Enters with a counter for each…', [{ name: 'c', label: 'For each', type: 'select', options: ['creature card in your graveyard', 'Zombie card in your graveyard', 'other creature you control', 'artifact you control', 'land you control', 'opponent you have', 'card in your hand'] }], (v) => `~ enters with a +1/+1 counter on it for each ${v.c}.`),
  T('Additional cost: reveal a card', [{ name: 'ty', label: 'Reveal a', type: 'select', options: ['creature', 'colorless creature', 'Dragon', 'artifact', 'land'] }], (v) => `As an additional cost to cast ~, reveal ${/^[aeiouAE]/.test(v.ty) ? 'an' : 'a'} ${v.ty} card from your hand.`),
  T('Anthem (your creatures +N/+N)', [{ name: 'w', label: 'Which', type: 'select', options: ['Other creatures', 'Creatures', 'Creature tokens'] }, { name: 'p', label: '+Power', type: 'number', def: 1 }, { name: 'tt', label: '+Toughness', type: 'number', def: 1 }], (v) => `${v.w} you control get +${v.p}/+${v.tt}.`),
  T('Type anthem (e.g. Elves +1/+1)', [{ name: 'ty', label: 'Type', type: 'text', def: 'Elf' }, { name: 'p', label: '+Power', type: 'number', def: 1 }, { name: 'tt', label: '+Toughness', type: 'number', def: 1 }], (v) => `Other ${v.ty} creatures you control get +${v.p}/+${v.tt}.`),
  T('Your creatures have a keyword', [{ name: 'k', label: 'Keyword', type: 'select', options: ['flying', 'trample', 'haste', 'lifelink', 'deathtouch', 'vigilance', 'menace', 'hexproof', 'indestructible'] }], (v) => `Creatures you control have ${v.k}.`),
  T('Keyword on this card', [{ name: 'k', label: 'Keyword', type: 'select', options: ['Flying', 'Trample', 'Haste', 'Lifelink', 'Deathtouch', 'Vigilance', 'Menace', 'Hexproof', 'Indestructible', 'Reach', 'First strike', 'Double strike', 'Defender'] }], (v) => `${v.k}`),
  T('Cost reduction', [{ name: 'ty', label: 'Spells', type: 'select', options: ['Creature', 'Artifact', 'Enchantment', 'Instant and sorcery', 'Noncreature', 'Dragon', 'Elf', 'Zombie', 'Angel'] }, { name: 'n', label: 'Less', type: 'number', def: 1 }], (v) => `${v.ty} spells you cast cost {${v.n}} less to cast.`),
  T('Tax opponents\' spells', [{ name: 'ty', label: 'Spells', type: 'select', options: ['Noncreature', 'Creature', 'Instant and sorcery'] }, { name: 'n', label: 'More', type: 'number', def: 1 }, { name: 'mv', label: 'Only mana value at least (0 = all)', type: 'number', def: 0 }], (v) => `${v.ty} spells your opponents cast${+v.mv ? ` with mana value ${v.mv} or greater` : ''} cost {${v.n}} more to cast.`), // v1.188: mana value limit (Reidane)
  T('Extra land each turn', [], () => 'You may play an additional land on each of your turns.'),
  T('Can\'t be blocked', [], () => "~ can't be blocked."),
  T('Can\'t be blocked by small creatures', [{ name: 'n', label: 'Power or less', type: 'number', def: 2 }], (v) => `~ can't be blocked by creatures with power ${v.n} or less.`),
  T('Can\'t block', [], () => "~ can't block."),
  T('Attack tax (Propaganda)', [{ name: 'n', label: 'Pay per attacker', type: 'number', def: 2 }], (v) => `Creatures can't attack you unless their controller pays {${v.n}} for each creature they control that's attacking you.`),
  T('Your lands tap for any colour', [], () => 'Lands you control have "{T}: Add one mana of any color."'),
  T('Extra life when gaining life', [{ name: 'n', label: 'Plus', type: 'number', def: 1 }], (v) => `If you would gain life, you gain that much life plus ${v.n} instead.`),
  T('Token doubler', [{ name: 'k', label: 'Times', type: 'select', options: ['twice', 'three times'] }], (v) => `If one or more tokens would be created under your control, ${v.k} that many of those tokens are created instead.`),
  T('+1/+1 counter doubler', [], () => 'If one or more +1/+1 counters would be put on a creature you control, twice that many +1/+1 counters are put on it instead.'),
  T('Enters with +1/+1 counters', [N], (v) => `~ enters with ${word(v.n)} +1/+1 ${plural(v.n, 'counter')} on it.`),
  T('Enters tapped', [], () => '~ enters tapped.'),
  T('Doesn\'t untap normally', [], () => "~ doesn't untap during your untap step."),
  T('P/T equal to a count', [{ name: 'c', label: 'Count', type: 'select', options: ['creatures you control', 'artifacts you control', 'lands you control', 'cards in your hand', 'creature cards in your graveyard'] }], (v) => `~'s power and toughness are each equal to the number of ${v.c}.`),
  T('Gets +1/+1 for each …', [{ name: 'c', label: 'For each', type: 'select', options: ['other creature you control', 'artifact you control', 'land you control', 'card in your hand', 'creature card in your graveyard'] }], (v) => `~ gets +1/+1 for each ${v.c}.`),
  T('Equipment / Aura bonus', [{ name: 'w', label: 'For', type: 'select', options: ['Equipped', 'Enchanted'] }, { name: 'p', label: '+Power', type: 'number', def: 2 }, { name: 'tt', label: '+Toughness', type: 'number', def: 2 }, { name: 'k', label: 'and has (optional)', type: 'text', def: '' }], (v) => `${v.w} creature gets +${v.p}/+${v.tt}${v.k ? ' and has ' + v.k : ''}.`),
  T('Eminence cost reduction (works from the command zone)', [{ name: 'ty', label: 'Spells', type: 'select', options: ['Dragon', 'Elf', 'Zombie', 'Angel', 'Sliver', 'Vampire'] }, { name: 'n', label: 'Less', type: 'number', def: 1 }], (v) => `Eminence — As long as ~ is in the command zone or on the battlefield, other ${v.ty} spells you cast cost {${v.n}} less to cast.`),
  T('Your spells can\'t be countered', [{ name: 'ty', label: 'Plus', type: 'select', options: ['Dragon', 'creature', 'Sliver'] }], (v) => `Instant, sorcery, and ${v.ty} spells you control can't be countered.`),
  T('Cast a type as though it had flash', [{ name: 'w', label: 'Who', type: 'select', options: ['You', 'Any player'] }, { name: 'ty', label: 'Spells', type: 'select', options: ['Sliver', 'creature', 'artifact', 'Dragon', 'Aura and Equipment'] }], (v) => `${v.w} may cast ${v.ty} spells as though they had flash.`),
  T('A group has a quoted ability', [{ name: 'g', label: 'Group', type: 'text', def: 'Sliver creatures you control' }, { name: 'a', label: 'Ability', type: 'text', def: 'Whenever this creature attacks, draw a card' }], (v) => `${v.g} have "${v.a.replace(/\.$/, '')}."`),
  T('Lieutenant (with your commander)', [{ name: 'p', label: '+Power', type: 'number', def: 2 }, { name: 'tt', label: '+Toughness', type: 'number', def: 2 }, { name: 'a', label: 'and has (ability)', type: 'text', def: 'Whenever ~ attacks, draw a card' }], (v) => `Lieutenant — As long as you control your commander, ~ gets +${v.p}/+${v.tt} and has "${v.a.replace(/\.$/, '')}."`),
  T('Legend rule doesn\'t apply to a type', [{ name: 'ty', label: 'Type', type: 'text', def: 'Sliver' }], (v) => `The "legend rule" doesn't apply to ${v.ty}s you control.`),
  T('Pay {W}{U}{B}{R}{G} instead (Fist of Suns)', [], () => 'You may pay {W}{U}{B}{R}{G} rather than pay the mana cost for spells that you cast.'),
  T('Graveyard cards of a type have encore', [{ name: 'ty', label: 'Type', type: 'text', def: 'Sliver' }], (v) => `Each ${v.ty} creature card in your graveyard has encore {X}, where X is its mana value.`),
  // v1.86
  T('Spells of a type can\'t be countered', [{ name: 'ty', label: 'Spells', type: 'select', options: ['Creature', 'Dragon', 'Artifact', 'Elf', 'Zombie', 'Sliver'] }], (v) => `${v.ty} spells you control can't be countered.`),
  T('Double damage to opponents (Twinflame Tyrant)', [{ name: 'k', label: 'Amount', type: 'select', options: ['double', 'triple'] }], (v) => `If a source you control would deal damage to an opponent or a permanent an opponent controls, it deals ${v.k} that damage instead.`),
  T('Other creatures of a type have landwalk', [{ name: 'ty', label: 'Type', type: 'text', def: 'Zombie' }, { name: 'k', label: 'Landwalk', type: 'select', options: ['swampwalk', 'islandwalk', 'forestwalk', 'mountainwalk', 'plainswalk'] }], (v) => `Other ${v.ty} creatures have ${v.k}.`),
  // v1.126 weekly fixes
  T("Opponents' permanents enter tapped", [{ name: 'ty', label: 'What', type: 'select', options: ['Creatures', 'Artifacts and creatures', 'Creatures and nonbasic lands', 'Artifacts, creatures, and lands', 'Permanents'] }], (v) => `${v.ty} your opponents control enter tapped.`),
  T("Tap: add mana equal to this card's power", [{ name: 'c', label: 'Colour', type: 'select', options: ['G', 'W', 'U', 'B', 'R', 'C'] }], (v) => `{T}: Add an amount of {${v.c}} equal to ~'s power.`),
  T('Extra land drop while a condition holds', [{ name: 'c', label: 'As long as', type: 'text', def: 'you control another Elf' }], (v) => `As long as ${v.c}, you may play an additional land on each of your turns.`),
  T('During your turn, your equipped creatures have keywords', [{ name: 'k', label: 'Keywords', type: 'text', def: 'first strike and vigilance' }], (v) => `During your turn, creatures you control that are equipped have ${v.k}.`),
  T('Equipment with these names have a keyword', [{ name: 'n', label: 'Names (~ = this card)', type: 'text', def: 'Sword of Kaldra, ~, and Helm of Kaldra' }, { name: 'k', label: 'Keyword', type: 'text', def: 'indestructible' }], (v) => `Equipment named ${v.n} have ${v.k}.`),
  T('Toughness equal to your devotion to a colour', [{ name: 'c', label: 'Colour', type: 'select', options: ['white', 'blue', 'black', 'red', 'green'] }, { name: 'w', label: 'Which', type: 'select', options: ['toughness', 'power'] }], (v) => `~'s ${v.w || 'toughness'} is equal to your devotion to ${v.c}.`),
  T('Ignore (no effect)', [], () => ''),
  // v1.181 deck checks
  T('Extra mana whenever you tap a land', [{ name: 'c', label: 'Mana', type: 'select', options: ['W', 'U', 'B', 'R', 'G', 'C'] }], (v) => `Whenever you tap a land for mana, add {${v.c}}.`),
  T('Sneak', [{ name: 'm', label: 'Cost, such as {1}{U}', type: 'text', def: '{1}{U}' }], (v) => `Sneak ${v.m}`),
  // v1.187
  T('Not a creature until your graveyard has N cards', [{ name: 'n', label: 'Cards', type: 'number', def: 8 }], (v) => `As long as there are fewer than ${word(v.n)} cards in your graveyard, ~ isn't a creature.`),
  // v1.188
  T("Raise small noncombat damage from a colour's sources to this card's power", [{ name: 'c', label: 'Colour', type: 'select', options: ['red', 'white', 'blue', 'black', 'green'] }], (v) => `If a ${v.c} source you control would deal an amount of noncombat damage less than ~'s power to an opponent, that source deals damage equal to ~'s power instead.`),
  T("Opponents' snow lands enter tapped", [], () => 'Snow lands your opponents control enter tapped.'),
  T("Prevent 1 damage from opponents' sources to you and your permanents", [{ name: 'n', label: 'Prevent', type: 'number', def: 1 }], (v) => `If a source an opponent controls would deal damage to you or a permanent you control, prevent ${v.n} of that damage.`),
  T('Ward-like tax for you and your other permanents', [{ name: 'n', label: 'Pay', type: 'number', def: 1 }], (v) => `Whenever you or another permanent you control becomes the target of a spell or ability an opponent controls, counter that spell or ability unless its controller pays {${v.n}}.`),
  T('Equipment bonus only for a legendary creature', [{ name: 'p', label: 'Power bonus', type: 'number', def: 3 }], (v) => `Equipped creature gets +${v.p}/+0 as long as it's legendary.`),
  T('The enchanted planeswalker gains a loyalty ability', [{ name: 'c', label: 'Loyalty cost (e.g. -8)', type: 'text', def: '-8' }, { name: 't', label: 'Ability', type: 'text', def: 'Put all creature cards from all graveyards onto the battlefield under your control.' }], (v) => `Enchanted planeswalker has "[${v.c}]: ${v.t}"`),
  T('A creature that damages the enchanted planeswalker is destroyed', [], () => 'Whenever a creature deals damage to enchanted planeswalker, destroy that creature.'),
  T('Compleated', [], () => 'Compleated'),
  T('Partner with a named group (Partner—…)', [{ name: 'n', label: 'Group', type: 'text', def: 'Father & son' }], (v) => `Partner—${v.n}`),
];
// Activated abilities: cost parts.
export const COST_PARTS = [['tap', '{T}'], ['sacself', 'Sacrifice ~'], ['saccre', 'Sacrifice a creature'], ['sacart', 'Sacrifice an artifact'], ['life', 'Pay N life'], ['discard', 'Discard a card'], ['tapcre', 'Tap an untapped creature you control']];
export function buildCost({ mana, parts, life }) {
  const out = [];
  const sy = String(mana || '').toUpperCase().replace(/[{}\s]/g, '').match(/\d+|[WUBRGCX]/g);
  if (sy) out.push(sy.map((t) => `{${t}}`).join(''));
  for (const [k, label] of COST_PARTS) if (parts.includes(k)) out.push(k === 'life' ? `Pay ${life || 2} life` : label);
  return out.join(', ');
}

// The bundle that goes back for review: everything needed to turn fixes into shipped rules.
export function exportBundle(version) {
  return {
    kind: 'commander-sim-rule-fixes', version, exportedAt: new Date().toISOString(),
    fixes: localFixes().map(({ match, replace, level, card, oracle, notes, enabled }) => ({ match, replace, level, card, oracle, notes, enabled })),
    unfixed: listFound().filter((f) => fixFor(f.text) == null).slice(0, 80).map((f) => ({ text: f.text, cards: f.cards, count: f.count, oracle: f.oracle })),
  };
}

// ---------- Grant builder: "X gains/gets … until end of turn" ----------
export const GRANT_WHO = [
  ['target', 'Target creature', 1], ['targetYou', 'Target creature you control', 1], ['targetOpp', 'Target creature an opponent controls', 1], ['upTo2', 'Up to two target creatures', 2],
  ['self', 'This creature (~)', 1], ['equipped', 'Equipped creature', 1], ['enchanted', 'Enchanted creature', 1], ['it', 'It / that creature (the one just chosen)', 1],
  ['yours', 'Creatures you control', 2], ['theirs', 'Creatures your opponents control', 2], ['all', 'All creatures', 2],
];
export const GRANT_FLAGS = [['other', 'other'], ['modified', 'modified'], ['equipped', 'equipped'], ['enchanted', 'enchanted'], ['token', 'tokens only'], ['nontoken', 'nontoken'], ['attacking', 'attacking'], ['blocking', 'blocking'], ['legendary', 'legendary'], ['untapped', 'untapped'], ['tapped', 'tapped'], ['p1p1', 'with +1/+1 counters'], ['anyCounter', 'with any counters']];
export const GRANT_KWS = ['flying', 'trample', 'haste', 'vigilance', 'lifelink', 'deathtouch', 'first strike', 'double strike', 'menace', 'reach', 'indestructible', 'hexproof', 'shroud', 'swampwalk', 'islandwalk', 'forestwalk', 'mountainwalk', 'plainswalk'];
export const GRANT_PROT = ['', 'white', 'blue', 'black', 'red', 'green', 'the color of your choice', 'everything'];
const COLORS_ADJ = ['', 'white', 'blue', 'black', 'red', 'green', 'colorless'];
export { COLORS_ADJ as GRANT_COLORS };

const lowerFirstW = (x) => (x ? x[0].toLowerCase() + x.slice(1) : x);
const listAnd = (xs, word = 'and') => (xs.length <= 2 ? xs.join(` ${word} `) : `${xs.slice(0, -1).join(', ')}, ${word} ${xs[xs.length - 1]}`);
// v: { who, flags:[], type, color, minPower, p, t, kws:[], choice, prot, cantBlock, unblockable, loseAll, dur }
export function grantSentence(v) {
  const flags = new Set(v.flags || []); const plural = (GRANT_WHO.find((w) => w[0] === v.who) || [0, 0, 1])[2] === 2;
  const adj = ['other', 'modified', 'equipped', 'enchanted', 'attacking', 'blocking', 'legendary', 'untapped', 'tapped', 'nontoken'].filter((f) => flags.has(f));
  if (v.color) adj.push(v.color);
  const type = (v.type || '').trim().toLowerCase().replace(/s$/, '');
  const noun = (pl) => `${type ? type[0].toUpperCase() + type.slice(1) + ' ' : ''}${flags.has('token') ? 'creature token' : 'creature'}${pl ? 's' : ''}`;
  const tail = (pl) => [flags.has('p1p1') ? `with +1/+1 counters on ${pl ? 'them' : 'it'}` : flags.has('anyCounter') ? `with counters on ${pl ? 'them' : 'it'}` : '', +v.minPower > 0 ? `with power ${+v.minPower} or greater` : ''].filter(Boolean).join(' ');
  const np = (pl) => [adj.join(' '), noun(pl)].filter(Boolean).join(' ');
  const who = {
    target: () => `Target ${np(false)}${tail(false) ? ' ' + tail(false) : ''}`.replace('Target other', 'Another target'),
    targetYou: () => `Target ${np(false)} you control${tail(false) ? ' ' + tail(false) : ''}`.replace('Target other', 'Another target'),
    targetOpp: () => `Target ${np(false)} an opponent controls`, upTo2: () => `Up to two target ${np(true)}`,
    self: () => '~', equipped: () => 'Equipped creature', enchanted: () => 'Enchanted creature', it: () => 'It',
    yours: () => `${np(true)} you control${tail(true) ? ' ' + tail(true) : ''}`, theirs: () => `${np(true)} your opponents control`, all: () => `All ${np(true)}${tail(true) ? ' ' + tail(true) : ''}`,
  }[v.who || 'target']();
  const W = who[0].toUpperCase() + who.slice(1);
  const out = [];
  if (v.dur === 'always') {
    // A static ability: always on while the card is on the battlefield (optionally "as long as …").
    const g = []; if ((v.kws || []).length) g.push(listAnd(v.kws)); if (v.prot && v.prot !== 'the color of your choice') g.push(`protection from ${v.prot}`);
    const p = +v.p || 0; const t = +v.t || 0; const sg = (n) => (n < 0 ? String(n) : '+' + n);
    const pl = plural && !['self', 'equipped', 'enchanted', 'it'].includes(v.who);
    let body = p || t ? `${W} ${pl ? 'get' : 'gets'} ${sg(p)}/${sg(t)}${g.length ? ` and ${pl ? 'have' : 'has'} ${g.join(' and ')}` : ''}` : g.length ? `${W} ${pl ? 'have' : 'has'} ${g.join(' and ')}` : '';
    if (!body) return '';
    if (v.cond) body = `As long as ${v.cond}, ${body[0] === '~' ? body : lowerFirstW(body)}`;
    return body + '.';
  }
  const dur = v.dur || 'until end of turn';
  const kws = [...(v.kws || [])];
  const grant = [];
  if (kws.length) grant.push(v.choice && kws.length > 1 ? `your choice of ${listAnd(kws, 'or')}` : listAnd(kws));
  if (v.prot) grant.push(`protection from ${v.prot}`);
  const p = +v.p || 0; const t = +v.t || 0; const s = (n) => (n < 0 ? String(n) : '+' + n);
  if (p || t) out.push(`${W} ${plural ? 'get' : 'gets'} ${s(p)}/${s(t)}${grant.length ? ` and ${plural ? 'gain' : 'gains'} ${grant.join(' and ')}` : ''} ${dur}.`);
  else if (grant.length) out.push(`${W} ${plural ? 'gain' : 'gains'} ${grant.join(' and ')} ${dur}.`);
  if (v.cantBlock) out.push(`${W} can't block this turn.`);
  if (v.unblockable) out.push(`${W} can't be blocked this turn.`);
  if (v.loseAll) out.push(`${W} ${plural ? 'lose' : 'loses'} all abilities ${dur}.`);
  const res = out.join(' ');
  return v.cond && res ? `If ${v.cond}, ${res[0] === '~' ? res : lowerFirstW(res)}` : res;
}

// ---------- Sending a single fix to Claude ----------
// A fix saved with a note for Claude is sent as a GitHub issue labelled "rule-fix". A scheduled Claude task picks these
// up, builds the fix into the app properly (using the note), pushes a new version, and closes the issue.
export const REPO = 'Th3BandA1d3/commander-sim';
const TOKEN_KEY = 'edhsim.dev.ghtoken';
export const ghToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
export const setGhToken = (t) => { try { if (t) localStorage.setItem(TOKEN_KEY, t.trim()); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } };

export function fixIssue(fix) {
  const short = (fix.match || '').replace(/\s+/g, ' ').slice(0, 60);
  const payload = { kind: 'commander-sim-rule-fix', appVersion: APP_VERSION, fix: { match: fix.match, replace: fix.replace, level: fix.level, wildcard: !!fix.wildcard, card: fix.card, typeLine: fix.typeLine, oracle: fix.oracle, notes: fix.notes } };
  const body = `**Note for Claude:** ${fix.notes || '(no note — please build this sentence in from the card\'s real text)'}\n\n**Card:** ${fix.card || '—'}${fix.typeLine ? ` (${fix.typeLine})` : ''}\n\n**Not automated:** ${fix.match}\n\n**My fix (${fix.level === 'paragraph' ? 'whole ability' : 'sentence'}):** ${fix.replace || '(ignore this text)'}\n\n<details><summary>Data</summary>\n\n\`\`\`json\n${JSON.stringify(payload, null, 1)}\n\`\`\`\n</details>\n`;
  return { title: `Rule fix: ${fix.card ? fix.card + ' — ' : ''}${short}`, body, labels: ['rule-fix'] };
}

export function manualIssueUrl(fix) {
  const issue = fixIssue(fix);
  return `https://github.com/${REPO}/issues/new?labels=rule-fix&title=${encodeURIComponent(issue.title)}&body=${encodeURIComponent(issue.body.slice(0, 6500))}`;
}
// Returns { ok, number, url } when posted with a token, or { ok, manual: true, url } for a prefilled issue page.
export async function sendFixToClaude(fix) {
  const issue = fixIssue(fix);
  const token = ghToken();
  if (token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify(issue) });
      if (r.ok) { const j = await r.json(); return { ok: true, number: j.number, url: j.html_url }; }
      return { ok: false, error: `GitHub said ${r.status}${r.status === 401 ? ' (token not accepted)' : r.status === 403 || r.status === 404 ? ' (token needs Issues: read and write on this repo)' : ''}` };
    } catch (e) { return { ok: false, error: 'No connection to GitHub' }; }
  }
  return { ok: true, manual: true, url: manualIssueUrl(fix) };
}

// Dev → Fixes "Send all fixes to Claude": every unsent fix in one issue (v1.43).
export function allFixesIssue(fixes) {
  const list = fixes.map((f) => `- **${f.card || '—'}**: ${f.match} → ${f.replace ? f.replace : '(ignored)'}${f.notes ? ` _(note: ${f.notes})_` : ''}`).join('\n');
  const payload = { kind: 'commander-sim-rule-fixes', appVersion: APP_VERSION, fixes: fixes.map((f) => ({ match: f.match, replace: f.replace, level: f.level, wildcard: !!f.wildcard, card: f.card, typeLine: f.typeLine, oracle: f.oracle, notes: f.notes })) };
  const body = `Fixes saved on my device (app ${APP_VERSION}) — please build each one into the app.\n\n${list}\n\n<details><summary>Data</summary>\n\n\`\`\`json\n${JSON.stringify(payload, null, 1)}\n\`\`\`\n</details>\n\n_Card text and the rules win over these fixes._`;
  return { title: `Rule fix: ${fixes.length} saved fix${fixes.length === 1 ? '' : 'es'} from the Fixes tab`, body, labels: ['rule-fix'] };
}
export async function sendAllFixesToClaude(fixes) {
  const issue = allFixesIssue(fixes);
  const token = ghToken();
  if (token) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify(issue) });
      if (r.ok) { const j = await r.json(); return { ok: true, number: j.number, url: j.html_url }; }
      return { ok: false, error: `GitHub said ${r.status}` };
    } catch (e) { return { ok: false, error: 'No connection to GitHub' }; }
  }
  return { ok: true, manual: true, url: `https://github.com/${REPO}/issues/new?labels=rule-fix&title=${encodeURIComponent(issue.title)}&body=${encodeURIComponent(issue.body.slice(0, 7000))}` };
}

// Dev → Decks "Send all to Claude": every card in one deck whose text isn't automated, as one rule-fix issue.
// The whole deck in export format, so the morning run can save it to tools/decks/ and play it in test games.
export function deckListText(rows) {
  const line = (r) => `${r.qty || 1} ${r.name}`;
  return ['Commander', ...rows.filter((r) => r.commander).map(line), '', 'Deck', ...rows.filter((r) => !r.commander).map(line)].join('\n');
}
// v1.85: the deck list always fits. A pre-filled GitHub page only takes about 6,500 characters, which used to cut off
// the list on big decks. The list now comes right after the summary, and when the issue is too long the card notes
// are shortened (and the last ones left out, with a count) instead; the weekly run reads untouched text from the list.
export const ISSUE_MAX = 6500;
export function deckIssue(title, rows, note = '') {
  const bad = rows.filter((r) => r.texts.length);
  const full = `<details><summary>Full deck list (${rows.reduce((n, r) => n + (r.qty || 1), 0)} cards, for test games)</summary>\n\n\`\`\`\n${deckListText(rows)}\n\`\`\`\n</details>`;
  const head = `Deck check from the Dev menu (app ${APP_VERSION}): **${title}** — ${bad.length ? `${bad.length} of ${rows.length} cards have text the game doesn't automate.` : `all ${rows.length} cards are automated; please keep testing this deck.`}`;
  const tail = '_Card text and the rules win over this list._';
  const build = (lines, more) => [head, note ? `**Note for Claude:** ${note}` : '', full, [...lines, more ? `- …and ${more} more card${more === 1 ? '' : 's'} (they're in the deck list above)` : ''].filter(Boolean).join('\n'), tail].filter(Boolean).join('\n\n');
  let lines = bad.map((r) => `- **${r.name}**${r.commander ? ' (commander)' : ''}: ${r.texts.join(' | ')}`);
  let body = build(lines, 0);
  if (body.length > ISSUE_MAX) {
    // Shorter notes first, then fewer of them — never a shorter deck list.
    lines = bad.map((r) => { const t = r.texts.join(' | '); return `- **${r.name}**${r.commander ? ' (commander)' : ''}: ${t.length > 110 ? t.slice(0, 107) + '…' : t}`; });
    let keep = lines.length;
    while (keep > 0 && build(lines.slice(0, keep), lines.length - keep).length > ISSUE_MAX) keep--;
    body = build(lines.slice(0, keep), lines.length - keep);
  }
  return { title: bad.length ? `Deck check: ${title} — ${bad.length} card${bad.length === 1 ? '' : 's'}` : `Deck list: ${title} — all automated`, body, labels: ['rule-fix', 'my-deck'] };
}
export async function sendIssue(issue) {
  const url = `https://github.com/${REPO}/issues/new?labels=${encodeURIComponent(issue.labels.join(','))}&title=${encodeURIComponent(issue.title)}&body=${encodeURIComponent(issue.body.slice(0, ISSUE_MAX))}`;
  if (!ghToken()) return { ok: true, manual: true, url, cut: issue.body.length > ISSUE_MAX };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${ghToken()}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify(issue) });
    if (r.ok) { const j = await r.json(); return { ok: true, number: j.number, url: j.html_url }; }
    return { ok: false, error: `GitHub said ${r.status}${r.status === 401 ? ' (token not accepted)' : ''}` };
  } catch { return { ok: false, error: 'No connection to GitHub' }; }
}

// Status of sent fixes ("open" while waiting, "closed" once Claude has built it in).
export async function sentStatus(numbers) {
  const out = {};
  await Promise.all(numbers.map(async (n) => {
    try { const r = await fetch(`https://api.github.com/repos/${REPO}/issues/${n}`, { headers: { Accept: 'application/vnd.github+json', ...(ghToken() ? { Authorization: `Bearer ${ghToken()}` } : {}) } }); if (r.ok) { const j = await r.json(); out[n] = j.state; } } catch { /* offline */ }
  }));
  return out;
}

// A condition's wording with its default values (for quick builders).
export function condDefaultText(i) {
  const c = CONDITIONS[i]; if (!c) return '';
  if (typeof c[1] === 'string') return c[1];
  const v = {}; for (const f of c[2] || []) v[f.name] = f.def ?? 2; return c[1](v);
}

// ---------- Plain words → game words ----------
// Turns everyday wording (as written in notes) into rules text the parser understands. Each step is small and safe;
// the editor only offers the result when it actually parses better than what's in the box.
const KWS = 'flying|trample|haste|vigilance|lifelink|deathtouch|first strike|double strike|menace|reach|indestructible|hexproof|ward';
// ---- Script mode (v1.38): Python-style blocks for the Check it box ----
// Lets a beginner write card rules the way they'd write a small Python program:
//   when this enters:            → "When ~ enters, …"
//       draw 2                   → "draw two cards"
//       if you control a Zombie: → "If you control a Zombie, …"
//           gain 3 life
//   while you control your commander:   → "As long as you control your commander, …" (always on)
//       this gets +2/+2
//   activate {2}{G}, tap:        → "{2}{G}, {T}: …"
//       for each creature you control:   → "… for each creature you control"
//           gain 1 life
//   repeat 2:  /  until end of turn:  /  # comments
// Returns { lines: [card text lines], errors: ["Line 3: …"], isScript }.
const SNUM = ['zero', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const looksLikeScript = (src) => /:\s*(#.*)?$/m.test(src) && /^\s*(when|whenever|at|if|while|for each|activate|cost|repeat|until end of turn)\b[^\n]*:\s*(#.*)?$/im.test(src);
function shorthand(stmt) {
  let t = stmt.trim().replace(/\.$/, '');
  let m;
  if ((m = /^draw(?: (\d+))?(?: cards?)?$/i.exec(t))) { const n = +(m[1] || 1); return n === 1 ? 'draw a card' : `draw ${SNUM[n] || n} cards`; }
  if ((m = /^(gain|lose) (\d+)(?: life)?$/i.exec(t))) return `${m[1].toLowerCase()} ${m[2]} life`;
  if ((m = /^scry (\d+)$/i.exec(t))) return `scry ${m[1]}`;
  if ((m = /^mill (\d+)$/i.exec(t))) return `mill ${SNUM[+m[1]] || m[1]} cards`;
  if ((m = /^create (\d+) (.+?) tokens?$/i.exec(t)) && !/token/i.test(m[2])) return `create ${+m[1] === 1 ? 'a' : SNUM[+m[1]] || m[1]} ${m[2]} token${+m[1] === 1 ? '' : 's'}`;
  return t;
}
// The opposite of a condition, for script mode's "else:" (v1.43). Returns '' when it can't be turned around.
export function negateCond(c) {
  const t = String(c || '').trim(); let m;
  if ((m = /^you control (?:a|an|one or more) (.+?)$/i.exec(t))) return `you control no ${m[1].replace(/s?$/, 's')}`;
  if ((m = /^you control no (.+?)s?$/i.exec(t))) return `you control a ${m[1]}`;
  if ((m = /^you have (\d+) or more life$/i.exec(t))) return `you have ${+m[1] - 1} or less life`;
  if ((m = /^you have (\d+) or less life$/i.exec(t))) return `you have ${+m[1] + 1} or more life`;
  if (/^it's your turn$/i.test(t)) return "it's not your turn";
  if (/^it's not your turn$/i.test(t)) return "it's your turn";
  if ((m = /^(.+?) was kicked$/i.exec(t))) return `${m[1]} wasn't kicked`;
  if ((m = /^(.+?) wasn't kicked$/i.exec(t))) return `${m[1]} was kicked`;
  if (/^you have no cards in hand$/i.test(t)) return 'you have one or more cards in hand';
  if (/^you have the city's blessing$/i.test(t)) return "you don't have the city's blessing";
  if (/^you don't have the city's blessing$/i.test(t)) return "you have the city's blessing";
  return '';
}

export function scriptToRules(src) {
  const errors = []; const out = [];
  const rows = String(src || '').split('\n').map((raw, i) => ({ n: i + 1, raw: raw.replace(/\t/g, '    ').replace(/\s+#.*$|^\s*#.*$/, '') })).filter((r) => r.raw.trim());
  if (!rows.length) return { lines: [], errors, isScript: false };
  // Build a tree from the indentation (like Python).
  const root = { kids: [], ind: -1 }; const stack = [root];
  for (const r of rows) {
    const ind = r.raw.match(/^ */)[0].length; const text = r.raw.trim();
    while (stack.length > 1 && ind <= stack[stack.length - 1].ind) stack.pop();
    const node = { n: r.n, ind, text, kids: [], block: /:$/.test(text) && !/^\{[^}]*\}.*:.+/.test(text) };
    stack[stack.length - 1].kids.push(node);
    if (node.block) stack.push(node);
  }
  const head = (t) => t.replace(/:$/, '').trim();
  const lower = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  // Walk a block: returns sentences (each "If …, …" / "… for each …" already applied).
  const body = (nodes, wrap) => {
    const sents = []; let lastIf = null;
    for (const nd of nodes) {
      const h0 = head(nd.text); let m;
      // v1.43: "else:" after an "if …:" block runs when that condition is false.
      if (nd.block && /^(else|otherwise)$/i.test(h0)) {
        const neg = lastIf && negateCond(lastIf);
        if (!lastIf) errors.push(`Line ${nd.n}: "else:" has to come right after an "if …:" block.`);
        else if (!neg) errors.push(`Line ${nd.n}: I can't turn "if ${lastIf}" around for "else". Write a second "if" with the opposite condition instead.`);
        else sents.push(...body(nd.kids, (x) => wrap(`If ${neg}, ${lower(x)}`)));
        lastIf = null; continue;
      }
      lastIf = nd.block && (m = /^if (.+)$/i.exec(h0)) ? m[1] : null; m = null;
      if (!nd.block) { const w = wrap(shorthand(nd.text)); if (w) sents.push(w); continue; }
      if (!nd.kids.length) { errors.push(`Line ${nd.n}: "${nd.text}" needs indented lines under it (like a Python block).`); continue; }
      if ((m = /^if (.+)$/i.exec(h0))) sents.push(...body(nd.kids, (x) => wrap(`If ${m[1]}, ${lower(x)}`)));
      else if ((m = /^for each (.+)$/i.exec(h0))) sents.push(...body(nd.kids, (x) => wrap(`${x} for each ${m[1]}`)));
      else if (/^until end of turn$/i.test(h0)) sents.push(...body(nd.kids, (x) => wrap(`${x} until end of turn`)));
      else if ((m = /^repeat (\d+)(?: times)?$/i.exec(h0))) { const inner = body(nd.kids, wrap); for (let i = 0; i < Math.min(+m[1], 10); i++) sents.push(...inner); }
      else if (/^(when|whenever|at|while|activate|cost)\b/i.test(h0)) errors.push(`Line ${nd.n}: "${h0.split(' ')[0]}" has to start at the left edge (it begins a whole ability).`);
      else errors.push(`Line ${nd.n}: I don't know the block "${nd.text}". Blocks are: when, whenever, at, if, while, for each, activate, until end of turn, repeat.`);
    }
    return sents;
  };
  const sentence = (x) => { const t = x.trim().replace(/\.$/, ''); return t ? t.charAt(0).toUpperCase() + t.slice(1) + '.' : ''; };
  let rootIf = null;
  for (const nd of root.kids) {
    const h0 = head(nd.text); let m;
    if (nd.block && /^(else|otherwise)$/i.test(h0) && rootIf) { const neg = negateCond(rootIf); if (!neg) errors.push(`Line ${nd.n}: I can't turn "if ${rootIf}" around for "else". Write a second "if" with the opposite condition instead.`); else out.push(...body(nd.kids, (x) => `If ${neg}, ${lower(x)}`).map(sentence)); rootIf = null; continue; }
    rootIf = nd.block && (m = /^if (.+)$/i.exec(h0)) ? m[1] : null; m = null;
    if (!nd.block) { out.push(sentence(shorthand(nd.text))); continue; }
    if (!nd.kids.length) { errors.push(`Line ${nd.n}: "${nd.text}" needs indented lines under it.`); continue; }
    if ((m = /^(when|whenever) (.+)$/i.exec(h0))) out.push(`${m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()} ${m[2]}, ${body(nd.kids, (x) => x).map(sentence).map((x, i) => (i ? x : lower(x))).join(' ')}`);
    else if ((m = /^at (?:the beginning of )?(.+)$/i.exec(h0))) out.push(`At the beginning of ${m[1]}, ${body(nd.kids, (x) => x).map(sentence).map((x, i) => (i ? x : lower(x))).join(' ')}`);
    else if ((m = /^while (.+)$/i.exec(h0))) for (const x of body(nd.kids, (y) => y)) out.push(`As long as ${m[1]}, ${lower(sentence(x))}`);
    else if ((m = /^(?:activate|cost) (.+)$/i.exec(h0))) { const cost = m[1].split(/,\s*/).map((c) => (/^tap$/i.test(c) ? '{T}' : /^untap$/i.test(c) ? '{Q}' : c)).join(', '); out.push(`${cost}: ${body(nd.kids, (x) => x).map(sentence).join(' ')}`); }
    else out.push(...body([nd], (x) => x).map(sentence));
  }
  const self = (x) => x.replace(/\bthis (?:creature|card|permanent|artifact|enchantment|land)\b/gi, '~').replace(/\bthis\b(?! (?:turn|way|ability|spell|game|combat|one))/gi, '~');
  return { lines: out.filter(Boolean).map(self), errors, isScript: true };
}

export function toGameWords(text, cardName = '') {
  let t = String(text || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const names = [cardName, String(cardName).split(',')[0]].filter((n) => n && n.length > 2).sort((a, b) => b.length - a.length);
  for (const n of names) t = t.split(n).join('~');
  const R = [
    [/\bgive (?:a |an )?(?:temporary )?(\w+(?: strike)?)(?: ability)? to (.+?) until (?:the )?end of (?:your |the |this )?(?:current )?turn\b/gi, '$2 gains $1 until end of turn'],
    [/\b(?:this creature|this card|this permanent|the card|card name|its name)\b/gi, '~'],
    [/\b(\d+)\+/g, '$1 or more'],
    [/\btemporary\s+/gi, ''],
    [/\b(?:fly|flight|flies)\b(?! ability)/gi, 'flying'], [/\bfly ability\b/gi, 'flying'],
    [/\+1\/\+1 tokens?\b/gi, '+1/+1 counters'], [/\btokens? of \+1\/\+1\b/gi, '+1/+1 counters'],
    [/\buntil the end of (?:your |the |this )?(?:current )?turn\b/gi, 'until end of turn'], [/\bfor the turn\b/gi, 'until end of turn'],
    [/\bgive (?:a |an )?(\w+(?: \w+)?) ability to (.+?) (until end of turn)/gi, '$2 gains $1 $3'],
    [new RegExp(`\\bgive (.+?) (${KWS})(?! until)`, 'gi'), '$1 gains $2 until end of turn'],
    [/\bgives? (?:a |an )?(target creature[^,.]*?) (\w+) until end of turn/gi, '$1 gains $2 until end of turn'],
    [/\b(?:to )?a target\b/gi, (m) => (/^to/i.test(m) ? 'to target' : 'target')], [/\bto a (creature you control|creature an opponent controls|creature)\b/gi, 'to target $1'],
    [/^when (?:~|it) attacks\b/i, 'Whenever ~ attacks'], [/^when you cast\b/i, 'Whenever you cast'],
    [/\benters the battlefield\b/gi, 'enters'], [/\bcomes into play\b/gi, 'enters'], [/\bis played\b/gi, 'enters'],
    [/^when ~ enters, ~ gets (?:a|an|one) \+1\/\+1 counters? for each (.+)$/i, '~ enters with a +1/+1 counter on it for each $1'],
    [/^when ~ enters, ~ gets \+1\/\+1 counters for each (.+)$/i, '~ enters with a +1/+1 counter on it for each $1'],
    [/\b~ gets (\w+) \+1\/\+1 counters?\b/gi, 'put $1 +1/+1 counters on ~'],
    [/\bfor each (\w+) creatures? in (?:the|your) graveyard\b/gi, 'for each $1 card in your graveyard'],
    [/\bin the graveyard\b/gi, 'in your graveyard'],
    [/^(?:when|if|whenever) you(?:'ve)? gain(?:ed)? (\d+) or more life this turn,?/i, 'If you gained $1 or more life this turn,'],
    [/^before you can (?:play|cast) ~,?/i, 'As an additional cost to cast ~,'],
    [/\breveal (a|an) (.+?) spell from your hand\b/gi, 'reveal $1 $2 card from your hand'],
    [/\bsearch (?:your deck|the deck|for)\b/gi, (m) => (/for$/i.test(m) ? 'search your library for' : 'search your library')],
    [/\byour deck\b/gi, 'your library'],
    [/\b(?:add|put) (it|that card) (?:to|in) your hand\b/gi, 'put $1 into your hand'],
    [/\badd (a|an) (.+?) card from your library to your hand\b/gi, 'search your library for $1 $2 card, reveal it, put it into your hand, then shuffle'],
    [/^look at the top (\w+) cards?(?: of your library)?,? (?:and )?(?:take|pick|choose|keep) (?:one|a card)(?: and put it into your hand)?\.?$/i, 'Look at the top $1 cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order.'],
    [/\bdraw (\d+)$/gi, 'draw $1 cards'],
    [/\bdestroy (a|an) (creature|artifact|enchantment|planeswalker|land|permanent)\b/gi, 'destroy target $2'],
    [/\bexile (a|an) (creature|artifact|enchantment|planeswalker|permanent)\b/gi, 'exile target $2'],
    [/^deals? (\d+) damage/i, '~ deals $1 damage'],
    [/^if (?:the|that) (?:returned|destroyed|exiled|sacrificed|chosen|target(?:ed)?) (?:card|permanent|creature)? ?(?:was|is) (an?) (\w+(?: card)?),?/i, 'If it was $1 $2,'],
    [/^if (?:that card|it) (?:is|was) (an?) (\w+(?: card)?),?/i, 'If it was $1 $2,'],
  ];
  const out = [];
  for (let s of t.split(/(?<=[.!])\s+/)) {
    for (const [re, to] of R) s = s.replace(re, to);
    if (/^search your library for .+ card$/i.test(s.replace(/\.$/, ''))) s = s.replace(/\.?$/, ', reveal it, put it into your hand, then shuffle.');
    s = s.replace(/\s+,/g, ',').trim();
    s = s[0].toUpperCase() + s.slice(1);
    if (!/[.!"]$/.test(s)) s += '.';
    out.push(s);
  }
  return out.join(' ');
}
// Quick-insert words for the fix editor, grouped. Every full sentence here parses.
export const WORD_CHIPS = [
  ['Who', ['~', 'target creature', 'target creature you control', 'target creature an opponent controls', 'creatures you control', 'each opponent', 'target player']],
  ['When', ['When ~ enters, ', 'Whenever ~ attacks, ', 'When ~ dies, ', 'Whenever ~ deals combat damage to a player, ', 'Whenever you cast a creature spell, ', 'Whenever a creature you control enters, ', 'At the beginning of your upkeep, ', 'At the beginning of your end step, ']],
  ['Enters', ['~ enters tapped.', '~ enters with two +1/+1 counters on it.', '~ enters with a +1/+1 counter on it for each ', 'Put a +1/+1 counter on ~.']],
  ['Search / reveal / add', ['Search your library for a creature card, reveal it, put it into your hand, then shuffle.', 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', 'Look at the top three cards of your library. Put one of them into your hand and the rest on the bottom of your library in any order.', 'Reveal the top four cards of your library. Put all creature cards revealed this way into your hand and the rest into your graveyard.', 'Reveal cards from the top of your library until you reveal a creature card. Put that card into your hand and the rest on the bottom of your library in a random order.', 'Reveal the top five cards of your library. Put any number of creature cards from among them onto the battlefield and the rest on the bottom of your library in a random order.', 'Return target creature card from your graveyard to your hand.']],
  ['Always on', ['Creatures you control get +1/+1.', 'Zombies you control have deathtouch.', 'Skeleton and Zombie creatures you control get +1/+1.', 'Other Elf creatures you control get +1/+1 and have trample.', 'Creatures your opponents control get -1/-0.', 'Enchanted creature gets +2/+2.']],
  ['Follow-ups ("it")', ['If it was an artifact, put a +1/+1 counter on ~.', 'If it was a creature card, you gain 2 life.', 'If it was a creature card, draw a card.']],
  ['Keywords with a cost', ['Replicate {2}', 'Kicker {2}', 'Flashback {2}{R}', 'Cycling {2}', 'Escape—{3}{B}{B}, Exile four other cards from your graveyard.']],
  ['New in v35–v37', ['You may pay {2}{B}. ', 'Each opponent attacking that player does the same.', 'After this phase, there is an additional combat phase.', "That permanent doesn't untap during its controller's next untap step.", 'Creatures defending player controls get -1/-1 until end of turn.', 'target creature defending player controls', 'target nonland permanent that player controls', 'target creature you control of the chosen type', 'Whenever enchanted player is attacked, ', 'Whenever one or more Dragons you control attack, ', 'Draw that many cards.']],
  ['Time / if', ['until end of turn', 'this turn', 'for each ', 'If you gained 3 or more life this turn, ', 'As an additional cost to cast ~, reveal a creature card from your hand.']],
];

// ---------- Card edits (Dev → Cards) ----------
// Replace a card's rules text, type line or power/toughness before it's parsed — for debugging any card, even ones
// that already look automated. Local edits apply on this device; shipped ones come from SHIPPED_CARDS.
const CARDS_KEY = 'edhsim.dev.cards.v1';
const cardKey = (n) => String(n || '').toLowerCase().split(' // ')[0].trim();
let previewCard = null;
export function setPreviewCard(ov) { previewCard = ov ? { ...ov, key: cardKey(ov.name) } : null; }
export function localCards() { return read(CARDS_KEY, []); }
export function saveLocalCards(list) { write(CARDS_KEY, list); }
export function upsertCard(ov) { const list = localCards().filter((c) => cardKey(c.name) !== cardKey(ov.name)); list.unshift({ ...ov, updated: Date.now() }); saveLocalCards(list); }
export function deleteCard(name) { saveLocalCards(localCards().filter((c) => cardKey(c.name) !== cardKey(name))); }
export function cardOverride(name) {
  const k = cardKey(name); if (!k) return null;
  if (previewCard && previewCard.key === k) return previewCard;
  const l = localCards().find((c) => cardKey(c.name) === k && c.enabled !== false); if (l) return l;
  return SHIPPED_CARDS.find((c) => cardKey(c.name) === k) || null;
}
export function cardIssue(ov) {
  const payload = { kind: 'commander-sim-card-edit', appVersion: APP_VERSION, card: { name: ov.name, oracle_text: ov.oracle_text, type_line: ov.type_line, power: ov.power, toughness: ov.toughness, original: ov.original, notes: ov.notes } };
  const body = `**Note for Claude:** ${ov.notes}\n\n**Card:** ${ov.name}\n\n**Edited rules text:**\n\n${ov.oracle_text || '(unchanged)'}\n\n**Original text:**\n\n${ov.original || '—'}\n\n<details><summary>Data</summary>\n\n\`\`\`json\n${JSON.stringify(payload, null, 1)}\n\`\`\`\n</details>\n`;
  return { title: `Rule fix: ${ov.name} — card edit`, body, labels: ['rule-fix'] };
}
export function manualCardIssueUrl(ov) { const i = cardIssue(ov); return `https://github.com/${REPO}/issues/new?labels=rule-fix&title=${encodeURIComponent(i.title)}&body=${encodeURIComponent(i.body.slice(0, 6500))}`; }
export async function sendCardToClaude(ov) {
  const token = ghToken(); if (!token) return { ok: true, manual: true, url: manualCardIssueUrl(ov) };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify(cardIssue(ov)) });
    if (r.ok) { const j = await r.json(); return { ok: true, number: j.number }; }
    return { ok: false, error: `GitHub said ${r.status}` };
  } catch { return { ok: false, error: 'No connection to GitHub' }; }
}

// ---------- publishing fixes (v1.86) ----------
// "Publish to the app" puts a fix in data/published-fixes.json in the repo (GitHub contents API, your token), so every
// phone picks it up the next time it opens the app — no waiting for a weekly run. Each published fix starts with
// review: 'pending'; the weekly run checks it against the card's Oracle text and the rules, builds it in properly where it
// can, and marks it 'ok' (or 'rejected' with a reason, which switches it off everywhere).
export const PUBLISHED_PATH = 'data/published-fixes.json';
const PUB_KEY = 'edhsim.pubfixes.v1';
let pubMem = null;
export function publishedFixes() {
  if (pubMem) return pubMem;
  pubMem = read(PUB_KEY, { fixes: [] }).fixes || [];
  return pubMem;
}
// Called at start-up: fetch the latest published fixes (network first; the cached copy works offline).
export async function loadPublishedFixes(fetchFn = typeof fetch === 'function' ? fetch : null) {
  if (!fetchFn) return publishedFixes();
  try {
    const r = await fetchFn(PUBLISHED_PATH, { cache: 'no-cache' });
    if (!r.ok) return publishedFixes();
    const j = await r.json();
    const list = Array.isArray(j?.fixes) ? j.fixes : [];
    if (JSON.stringify(list) !== JSON.stringify(publishedFixes())) { write(PUB_KEY, { fixes: list, at: Date.now() }); pubMem = list; table = null; patterns = null; }
  } catch { /* offline: keep the cached list */ }
  return publishedFixes();
}
export function setPublishedFixes(list) { pubMem = list || []; table = null; patterns = null; } // tests and tools
export const isPublished = (f) => publishedFixes().some((p) => normRule(p.match) === normRule(f.match));
const b64 = (txt) => { const bytes = new TextEncoder().encode(txt); let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (b) => { const s = atob(String(b).replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); };
// The entry that goes into the file.
export function publishEntry(fix, by = '') {
  return { match: fix.match, replace: fix.replace ?? '', level: fix.level || 'sentence', wildcard: !!fix.wildcard, card: fix.card || '', typeLine: fix.typeLine || '', oracle: fix.oracle || '', notes: fix.notes || '', by, appVersion: APP_VERSION, at: new Date().toISOString(), review: 'pending' };
}
// Add / replace / remove (entry = null) one fix in the published list. Returns { ok, url } or { ok: false, error }.
export async function publishFix(fix, { by = '', remove = false, fetchFn = fetch } = {}) {
  const token = ghToken();
  if (!token) return { ok: false, error: 'Add a GitHub token under Dev → Send first (it needs Contents: Read and write on the repo).' };
  const api = `https://api.github.com/repos/${REPO}/contents/${PUBLISHED_PATH}`;
  const hd = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  for (let tries = 0; tries < 3; tries++) {
    let sha; let data = { kind: 'commander-sim-published-fixes', fixes: [] };
    try {
      const g = await fetchFn(`${api}?ref=main`, { headers: hd, cache: 'no-store' });
      if (g.status === 401) return { ok: false, error: 'GitHub didn\'t accept the token.' };
      if (g.ok) { const j = await g.json(); sha = j.sha; try { data = JSON.parse(unb64(j.content)); } catch { /* start over */ } }
      else if (g.status !== 404) return { ok: false, error: `GitHub said ${g.status}` };
    } catch { return { ok: false, error: 'No connection to GitHub' }; }
    const k = normRule(fix.match);
    const rest = (data.fixes || []).filter((x) => normRule(x.match) !== k);
    data.fixes = remove ? rest : [...rest, publishEntry(fix, by)];
    const body = { message: `${remove ? 'Unpublish' : 'Publish'} fix${fix.card ? `: ${fix.card}` : ''} — "${String(fix.match).slice(0, 60)}"`, content: b64(JSON.stringify(data, null, 1) + '\n'), branch: 'main', ...(sha ? { sha } : {}) };
    try {
      const r = await fetchFn(api, { method: 'PUT', headers: { ...hd, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) { const j = await r.json(); setPublishedFixes(data.fixes); write(PUB_KEY, { fixes: data.fixes, at: Date.now() }); return { ok: true, url: j.commit?.html_url, count: data.fixes.length }; }
      if (r.status === 409 || r.status === 422) continue; // someone else published at the same moment: read again and retry
      if (r.status === 403 || r.status === 404) return { ok: false, error: 'The token can\'t write to the repo. Give it Contents: Read and write (Dev → Send).' };
      return { ok: false, error: `GitHub said ${r.status}` };
    } catch { return { ok: false, error: 'No connection to GitHub' }; }
  }
  return { ok: false, error: 'GitHub was busy — try again.' };
}
