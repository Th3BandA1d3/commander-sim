// Step-by-step ability builder for the Dev menu's fix editor (v1.86). Pure: no DOM, so tests can check that every
// ability it can build is one the game understands.
//
// An ability is { kind, trigger, cost, restr, steps, st }:
//   kind     'spell'     — just the steps (a spell's text, or one sentence of an ability)
//            'trigger'   — "<trigger> <steps>"            (trigger: one of TRIGGERS, or your own words)
//            'activated' — "<cost>: <steps> <restr>"       (cost: pieces, see COST_PIECES)
//            'static'    — one always-on ability           (st: { t: STATICS index, v: fields })
//   steps    [{ t: TEMPLATES index | 'text', text, v: fields, may, cond, cv, each, instead, iv }]
//            may      "You may …"
//            cond     CONDITIONS index: "If <cond>, …" (only when it's true)
//            each     a COUNTS entry: "… for each <count>"
//            instead  CONDITIONS index: "If <cond>, … instead" (replaces the step before it when true — Tragic Slip)
//            text     your own sentence (t: 'text'), for wordings the menus don't have yet
// Several steps make one outcome: Strands of Night is cost [{B}{B}, Pay 2 life, Sacrifice a Swamp] + one step.
import { TEMPLATES, CONDITIONS, COUNTS, STATICS } from './devfixes.js';

// Cost pieces, in the order Oracle text writes them.
export const COST_PIECES = [
  { k: 'mana', label: 'Mana', fields: [{ name: 'm', label: 'Mana (e.g. 2BB)', type: 'text', def: '1' }], make: (v) => manaText(v.m) },
  { k: 'tap', label: 'Tap this ({T})', fields: [], make: () => '{T}' },
  { k: 'untap', label: 'Untap this ({Q})', fields: [], make: () => '{Q}' },
  { k: 'life', label: 'Pay life', fields: [{ name: 'n', label: 'Life', type: 'number', def: 2 }], make: (v) => `Pay ${+v.n || 1} life` },
  { k: 'sacself', label: 'Sacrifice this', fields: [], make: () => 'Sacrifice ~' },
  { k: 'sac', label: 'Sacrifice a…', fields: [{ name: 'what', label: 'What (e.g. creature, Swamp, Treasure)', type: 'text', def: 'creature' }, { name: 'n', label: 'How many', type: 'number', def: 1 }], make: (v) => `Sacrifice ${countWord(v.n, v.what)}` },
  { k: 'discard', label: 'Discard', fields: [{ name: 'n', label: 'Cards', type: 'number', def: 1 }, { name: 'how', label: 'Which', type: 'select', options: ['a card', 'your hand', 'a card at random'] }], make: (v) => (v.how === 'your hand' ? 'Discard your hand' : v.how === 'a card at random' ? 'Discard a card at random' : `Discard ${countWord(v.n, 'card')}`) },
  { k: 'tapcre', label: 'Tap untapped creatures you control', fields: [{ name: 'n', label: 'How many', type: 'number', def: 1 }, { name: 'ty', label: 'Type (optional, e.g. Elf)', type: 'text', def: '' }], make: (v) => `Tap ${+v.n > 1 ? `${WORDS[+v.n] || v.n} untapped ${v.ty ? v.ty + 's' : 'creatures'}` : `an untapped ${v.ty || 'creature'}`} you control` },
  { k: 'exilegy', label: 'Exile from your graveyard', fields: [{ name: 'what', label: 'What', type: 'select', options: ['a card', 'a creature card', '~', 'two cards', 'three cards'] }], make: (v) => (v.what === '~' ? 'Exile ~ from your graveyard' : `Exile ${v.what} from your graveyard`) },
  { k: 'counters', label: 'Remove counters from this', fields: [{ name: 'n', label: 'How many', type: 'number', def: 1 }, { name: 'kind', label: 'Counter', type: 'select', options: ['+1/+1', 'charge', 'loyalty', 'time', 'quest', 'oil'] }], make: (v) => `Remove ${countWord(v.n, v.kind + ' counter')} from ~` },
  { k: 'return', label: 'Return a land you control to hand', fields: [], make: () => 'Return a land you control to its owner\'s hand' },
  { k: 'mill', label: 'Mill cards', fields: [{ name: 'n', label: 'Cards', type: 'number', def: 1 }], make: (v) => (+v.n === 1 ? 'Mill a card' : `Mill ${['', 'one', 'two', 'three', 'four', 'five'][+v.n] || v.n} cards`) }, // v1.187: The Warring Triad
  { k: 'exilegymv', label: 'Exile cards from your graveyard worth a total mana value', fields: [{ name: 'what', label: 'Cards', type: 'select', options: ['historic', 'artifact', 'creature', 'legendary'] }, { name: 'n', label: 'Total mana value at least', type: 'number', def: 30 }], make: (v) => `Exile any number of ${v.what} cards from your graveyard with total mana value ${v.n} or greater` }, // v1.188: The Capitoline Triad
  { k: 'unattach', label: 'Unattach this', fields: [], make: () => 'Unattach ~' }, // v1.188: Sunforger
  { k: 'forage', label: 'Forage (exile three cards from your graveyard or sacrifice a Food)', fields: [], make: () => 'Forage' }, // v1.181
];
export const RESTRICTIONS = ['', 'Activate only as a sorcery.', 'Activate only once each turn.', 'Activate only during your turn.'];
const WORDS = ['a', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function countWord(n, what) {
  n = +n || 1; const w = String(what || '').trim();
  if (n === 1) return /^another /i.test(w) ? w : `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`; // v1.126: "Sacrifice another creature" (Jarad)
  return `${WORDS[n] || n} ${w.endsWith('s') ? w : w + 's'}`;
}
export function manaText(m) {
  const s = String(m || '').toUpperCase().replace(/[{}\s]/g, '');
  const parts = s.match(/\d+|[WUBRGCXS]|\([WUBRG]\/[WUBRGP]\)|[WUBRG]\/[WUBRGP]/g) || [];
  return parts.map((t) => `{${t.replace(/[()]/g, '')}}`).join('');
}

// Default field values (what a new step shows before you change anything).
export function defaults(fields = []) {
  const v = {};
  for (const f of fields) v[f.name] = f.def ?? (f.type === 'select' ? f.options[0] : f.type === 'number' ? 1 : '');
  return v;
}
const lowerFirst = (x) => (x ? x[0].toLowerCase() + x.slice(1) : x);
const condText = (i, v) => { const c = CONDITIONS[+i]; if (!c) return null; return typeof c[1] === 'function' ? c[1]({ ...defaults(c[2]), ...(v || {}) }) : c[1]; };

// One step → one sentence ('' when the template means "ignore", null when the step is incomplete).
export function stepText(st) {
  if (!st) return null;
  let sent;
  if (st.t === 'text') sent = String(st.text || '').trim().replace(/([^.!?])$/, '$1.');
  else { const t = TEMPLATES[+st.t]; if (!t) return null; sent = t.make({ ...defaults(t.fields), ...(st.v || {}) }); }
  if (!sent) return sent;
  if (st.each) sent = sent.replace(/\.$/, '') + ' ' + lowerFirst(st.each.replace(/^for each /i, 'for each ')) + '.';
  if (st.may) sent = 'You may ' + lowerFirst(sent.replace(/^You /, ''));
  if (st.instead !== '' && st.instead != null) { const c = condText(st.instead, st.iv); if (c) return `If ${c}, ${lowerFirst(sent.replace(/\.$/, ''))} instead.`; }
  if (st.cond !== '' && st.cond != null) { const c = condText(st.cond, st.cv); if (c) sent = `If ${c}, ${lowerFirst(sent)}`; }
  return sent;
}
export function costText(pieces = []) {
  return pieces.map((p) => { const d = COST_PIECES.find((x) => x.k === p.k); return d ? d.make({ ...defaults(d.fields), ...(p.v || {}) }) : ''; }).filter(Boolean).join(', ');
}
// The whole ability as card text, or null when something is still missing (the reason is in .why).
export function abilityText(a = {}) {
  if (a.kind === 'static') { const t = STATICS[+a.st?.t]; return t ? t.make({ ...defaults(t.fields), ...(a.st?.v || {}) }) : null; }
  const sents = (a.steps || []).map(stepText);
  if (sents.some((x) => x == null)) return null;
  const body = sents.filter(Boolean).join(' ');
  if (a.kind === 'spell') return body;
  if (!body) return null;
  if (a.kind === 'trigger') { const tr = String(a.trigger || '').trim().replace(/,?$/, ','); return tr === ',' ? null : `${tr} ${lowerFirst(body)}`; }
  if (a.kind === 'activated') { const c = costText(a.cost); return c ? `${c}: ${body}${a.restr ? ' ' + a.restr : ''}` : null; }
  return null;
}
// Which "level" a built ability replaces: a spell's steps can replace one sentence; everything else is a whole ability.
export const levelFor = (a) => (a.kind === 'spell' ? 'sentence' : 'paragraph');

// Read an existing ability back into steps, so a fix can start from the card's own wording (or from a working card).
// Unknown sentences become 'text' steps you can edit.
export function fromText(text) {
  const t = String(text || '').trim();
  let m; const a = { kind: 'spell', trigger: '', cost: [], restr: '', steps: [] };
  let body = t;
  if ((m = /^((?:when|whenever|at the beginning of|at the end of)[^,]*,)\s*(.+)$/i.exec(t))) { a.kind = 'trigger'; a.trigger = m[1]; body = m[2]; }
  else if ((m = /^([^:"]+):\s*(.+)$/.exec(t)) && /\{|sacrifice|pay|discard|tap|exile|remove/i.test(m[1])) {
    a.kind = 'activated'; body = m[2];
    a.cost = m[1].split(/,\s*/).map((p) => {
      if (/^(\{[^}]+\})+$/.test(p)) { const mana = p.replace(/\{[TQ]\}/g, ''); const out = []; if (mana) out.push({ k: 'mana', v: { m: mana.replace(/[{}]/g, '') } }); if (/\{T\}/.test(p)) out.push({ k: 'tap' }); if (/\{Q\}/.test(p)) out.push({ k: 'untap' }); return out; }
      if ((m = /^pay (\d+) life$/i.exec(p))) return { k: 'life', v: { n: +m[1] } };
      if (/^sacrifice ~$/i.test(p)) return { k: 'sacself' };
      if ((m = /^sacrifice (an?|two|three|\d+) (.+?)s?$/i.exec(p))) return { k: 'sac', v: { what: m[2], n: { a: 1, an: 1, two: 2, three: 3 }[m[1].toLowerCase()] || +m[1] || 1 } };
      if (/^discard a card$/i.test(p)) return { k: 'discard', v: { n: 1, how: 'a card' } };
      return { k: 'mana', v: { m: '' }, raw: p };
    }).flat();
    const r = RESTRICTIONS.find((x) => x && body.endsWith(x)); if (r) { a.restr = r; body = body.slice(0, -r.length).trim(); }
  }
  a.steps = body.split(/(?<=\.)\s+(?=[A-Z~])/).filter(Boolean).map((s) => ({ t: 'text', text: s }));
  return a;
}
