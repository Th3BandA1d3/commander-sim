// Dev menu support: the owner's local rule fixes, the log of text that wasn't automated, and the
// sentence templates used by the fix builder. Safe to import in Node and Web Workers (no DOM).
import { SHIPPED_FIXES } from './rulefixes.js';

export const APP_VERSION = 'v15'; // keep in step with VERSION in sw.js
const FIXES = 'edhsim.dev.fixes.v1';
const FOUND = 'edhsim.dev.found.v1';
const DEV = 'edhsim.dev.on';
// SHA-256 of the owner's dev passcode. Change it by asking for a new code.
export const DEV_HASH = 'ba4aef0538d7aef3086c7c82c7f9de4a685cb5d3c522546aeb15bf30d41aa86d';

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } };
const read = (k, d) => { try { return JSON.parse(store()?.getItem(k) || 'null') ?? d; } catch { return d; } };
const write = (k, v) => { try { store()?.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

export const devOn = () => store()?.getItem(DEV) === '1';
export function setDev(on) { if (on) store()?.setItem(DEV, '1'); else store()?.removeItem(DEV); }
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
  for (const f of localFixes()) if (f.enabled !== false) table.set(normRule(f.match), f);
  return table;
}
// The replacement text for a sentence or paragraph, or null when there is no fix.
export function fixFor(text) { const f = fixTable().get(normRule(text)); return f ? f.replace : null; }
export function shippedFixes() { return SHIPPED_FIXES; }
export function localFixes() { return read(FIXES, []); }
export function saveLocalFixes(list) { write(FIXES, list); table = null; }
export function upsertFix(fix) {
  const list = localFixes().filter((f) => normRule(f.match) !== normRule(fix.match));
  list.unshift({ ...fix, updated: Date.now() });
  saveLocalFixes(list);
}

// Text the game had to hand to the player ("Manual step") or flagged as not automated.
export function recordFound({ card, text, oracle, where }) {
  if (!devOn() || !text) return;
  const list = read(FOUND, []);
  const k = normRule(text);
  let e = list.find((x) => normRule(x.text) === k);
  if (!e) { e = { text, cards: [], oracle: {}, where, count: 0, first: Date.now() }; list.unshift(e); }
  e.count++; e.last = Date.now();
  if (card && !e.cards.includes(card)) { e.cards.push(card); if (oracle) e.oracle[card] = oracle; }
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
export const TEMPLATES = [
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
    (v) => (v.who === 'creatures you control' ? `Creatures you control get +${v.p}/+${v.tt} until end of turn.` : `${v.who.includes('~') ? '~' : 'Target creature'} gets +${v.p}/+${v.tt} until end of turn.`)),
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
  T('Ignore this text (do nothing)', [], () => ''),
];
// Openings for whole abilities ("paragraph" fixes). The effect sentence goes after the comma.
export const TRIGGERS = ['When ~ enters,', 'When ~ dies,', 'Whenever ~ attacks,', 'Whenever ~ deals combat damage to a player,', 'At the beginning of your upkeep,', 'At the beginning of your end step,', 'At the beginning of combat on your turn,', 'Whenever you cast a noncreature spell,', 'Whenever a creature you control enters,', 'Whenever another creature you control dies,', 'Whenever you gain life,', 'Whenever you draw a card,'];

// The bundle that goes back for review: everything needed to turn fixes into shipped rules.
export function exportBundle(version) {
  return {
    kind: 'commander-sim-rule-fixes', version, exportedAt: new Date().toISOString(),
    fixes: localFixes().map(({ match, replace, level, card, oracle, notes, enabled }) => ({ match, replace, level, card, oracle, notes, enabled })),
    unfixed: listFound().filter((f) => fixFor(f.text) == null).slice(0, 80).map((f) => ({ text: f.text, cards: f.cards, count: f.count, oracle: f.oracle })),
  };
}
