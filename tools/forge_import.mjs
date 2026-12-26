// Dev tool (not shipped to players): builds a real-card test corpus from a local Forge checkout.
// Converts Forge card scripts into Scryfall-shaped objects and Forge's Commander precon .dck files
// into deck lists, so the engine can be measured and stress-tested on real cards.
// Usage: node tools/forge_import.mjs <forge-res-dir> <out-dir>
import fs from 'node:fs';
import path from 'node:path';

const [, , RES = '/home/claude/card-forge/forge/forge-gui/res', OUT = '/tmp/realdata'] = process.argv;
const CARDS = path.join(RES, 'cardsfolder');
const PRECONS = path.join(RES, 'adventure/Realm of Legends/decks/starter/commanderprecon');
fs.mkdirSync(OUT, { recursive: true });

const SUPER = ['Legendary', 'Basic', 'Snow', 'World', 'Ongoing', 'Host'];
const TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Tribal', 'Land', 'Planeswalker', 'Sorcery', 'Conspiracy', 'Dungeon', 'Phenomenon', 'Plane', 'Scheme', 'Vanguard'];
const COLOR_WORD = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

function manaCost(s) {
  if (!s || s === 'no cost') return '';
  return s.trim().split(/\s+/).map((t) => `{${t.replace(/^(\w)\/(\w)$/, '$1/$2')}}`).join('');
}
function typeLine(t) {
  const w = t.trim().split(/\s+/);
  const sup = w.filter((x) => SUPER.includes(x)); const typ = w.filter((x) => TYPES.includes(x));
  const sub = w.filter((x) => !SUPER.includes(x) && !TYPES.includes(x));
  return [...sup, ...typ].join(' ') + (sub.length ? ' — ' + sub.join(' ') : '');
}
function cmcOf(cost) {
  let n = 0;
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) { const s = m[1]; if (/^\d+$/.test(s)) n += +s; else if (s === 'X') n += 0; else if (/^2\//.test(s)) n += 2; else n += 1; }
  return n;
}
function parseFace(lines) {
  const f = { kw: [] };
  for (const l of lines) {
    const i = l.indexOf(':'); if (i < 0) continue;
    const k = l.slice(0, i); const v = l.slice(i + 1);
    if (k === 'Name') f.name = v.trim();
    else if (k === 'ManaCost') f.mana_cost = manaCost(v);
    else if (k === 'Types') f.type_line = typeLine(v);
    else if (k === 'PT') [f.power, f.toughness] = v.trim().split('/');
    else if (k === 'Loyalty') f.loyalty = v.trim();
    else if (k === 'Defense') f.defense = v.trim(); // v1.177: battles
    else if (k === 'Oracle') f.oracle_text = v.replace(/\\n/g, '\n').trim();
    else if (k === 'Colors') f.colors = v.split(',').map((c) => COLOR_WORD[c.trim()]).filter(Boolean);
    else if (k === 'K') f.kw.push(v.split(':')[0].trim());
    else if (k === 'AlternateMode') f.alt = v.trim();
  }
  f.mana_cost ??= '';
  f.colors ??= [...new Set((f.mana_cost.match(/[WUBRG]/g) || []))];
  return f;
}

console.log('Indexing Forge card scripts…');
const byName = new Map();
for (const dir of fs.readdirSync(CARDS)) {
  const d = path.join(CARDS, dir);
  if (!fs.statSync(d).isDirectory()) continue;
  for (const file of fs.readdirSync(d)) {
    const text = fs.readFileSync(path.join(d, file), 'utf8');
    const [front, back] = text.split(/\n\s*ALTERNATE\s*\n/);
    const f = parseFace(front.split('\n'));
    if (!f.name) continue;
    const card = { object: 'card', id: 'forge-' + file.replace('.txt', ''), oracle_id: 'forge:' + f.name, name: f.name, layout: 'normal', mana_cost: f.mana_cost, type_line: f.type_line || '', oracle_text: f.oracle_text || '', power: f.power, toughness: f.toughness, loyalty: f.loyalty, defense: f.defense, colors: f.colors, keywords: f.kw, legalities: { commander: 'legal' } };
    if (back) {
      const b = parseFace(back.split('\n'));
      const layout = /Modal/i.test(f.alt) ? 'modal_dfc' : /Split/i.test(f.alt) ? 'split' : /Adventure/i.test(f.alt) ? 'adventure' : /Flip/i.test(f.alt) ? 'flip' : 'transform';
      card.layout = layout;
      card.name = layout === 'split' || layout === 'modal_dfc' || layout === 'transform' || layout === 'adventure' ? `${f.name} // ${b.name}` : f.name;
      card.card_faces = [f, b].map((x) => ({ name: x.name, mana_cost: x.mana_cost, type_line: x.type_line || '', oracle_text: x.oracle_text || '', power: x.power, toughness: x.toughness, loyalty: x.loyalty, defense: x.defense, colors: x.colors }));
    }
    const allCost = card.mana_cost + (card.card_faces || []).map((x) => x.mana_cost).join('') + ' ' + (f.oracle_text || '') + ' ' + (card.card_faces?.[1]?.oracle_text || '');
    card.color_identity = [...new Set((allCost.match(/\{[^}]*\}/g) || []).flatMap((s) => s.match(/[WUBRG]/g) || []).concat(f.colors))].filter((c) => 'WUBRG'.includes(c));
    card.cmc = cmcOf(card.mana_cost);
    byName.set(f.name.toLowerCase(), card);
    byName.set(card.name.toLowerCase(), card);
  }
}
console.log('Cards indexed:', byName.size);

const decks = []; const used = new Map(); const missing = new Set();
for (const file of fs.readdirSync(PRECONS).filter((f) => f.endsWith('.dck'))) {
  const text = fs.readFileSync(path.join(PRECONS, file), 'utf8');
  let section = ''; const deck = { title: file.replace('.dck', ''), commanders: [], cards: [] };
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    const sec = /^\[(.+)\]$/.exec(l); if (sec) { section = sec[1].toLowerCase(); continue; }
    const m = /^(\d+)\s+([^|]+)/.exec(l); if (!m || !['commander', 'main'].includes(section)) continue;
    const name = m[2].trim(); const card = byName.get(name.toLowerCase());
    if (!card) { missing.add(name); continue; }
    used.set(card.name, card);
    (section === 'commander' ? deck.commanders : deck.cards).push({ name: card.name, qty: +m[1] });
  }
  if (deck.commanders.length) decks.push(deck);
}
// The owner's own decks (tools/decks/*.txt) are added too, so tools/mydecks.mjs and realsim --list can check every card.
const MY = new URL('./decks/', import.meta.url).pathname;
const myMissing = new Set();
if (fs.existsSync(MY)) for (const f of fs.readdirSync(MY).filter((x) => x.endsWith('.txt'))) {
  for (const raw of fs.readFileSync(path.join(MY, f), 'utf8').split('\n')) {
    const m = /^(\d+)\s*[xX]?\s+(.+?)(?:\s+\([A-Za-z0-9]{2,6}\).*)?$/.exec(raw.trim()); if (!m) continue;
    const card = byName.get(m[2].trim().toLowerCase()) || byName.get(m[2].split(' // ')[0].trim().toLowerCase());
    if (card) used.set(card.name, card); else myMissing.add(m[2].trim());
  }
}
if (myMissing.size) console.log('Not in Forge (your decks):', [...myMissing].join(', '));
fs.writeFileSync(path.join(OUT, 'cards.json'), JSON.stringify([...used.values()]));
// Every Forge card (for wording checks such as tools/topcheck.mjs), one entry per card.
fs.writeFileSync(path.join(OUT, 'allcards.json'), JSON.stringify([...new Set(byName.values())]));
fs.writeFileSync(path.join(OUT, 'precons.json'), JSON.stringify(decks));
console.log(`Precons: ${decks.length}, unique cards used: ${used.size}, missing names: ${missing.size}`, [...missing].slice(0, 8));
