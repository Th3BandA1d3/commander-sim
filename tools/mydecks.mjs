// The owner's decks (tools/decks/*.txt, export format): how many cards the game fully automates, and which text is
// still left to the player. Usage: node tools/mydecks.mjs [/tmp/realdata] [--json=out.json]
// Pair with `node tools/realsim.mjs 20 /tmp/realdata 1 --list=tools/decks/<file>` to play each deck.
import fs from 'node:fs';
import path from 'node:path';
import { makeDef, unhandledOf } from '../js/cards.js';

const args = process.argv.slice(2);
const DATA = args.find((a) => a.startsWith('/')) || '/tmp/realdata';
const JSON_OUT = (args.find((a) => a.startsWith('--json=')) || '').slice(7);
const DIR = new URL('./decks/', import.meta.url).pathname;
const cards = JSON.parse(fs.readFileSync(path.join(DATA, 'cards.json'), 'utf8'));
const by = new Map(cards.map((c) => [c.name.toLowerCase(), c]));
for (const c of cards) if (c.card_faces) by.set(c.card_faces[0].name.toLowerCase(), c);
// Cards outside the precons: fall back to the full Forge corpus.
if (fs.existsSync(path.join(DATA, 'allcards.json'))) for (const c of JSON.parse(fs.readFileSync(path.join(DATA, 'allcards.json'), 'utf8'))) { const k = c.name.toLowerCase(); if (!by.has(k)) by.set(k, c); if (c.card_faces && !by.has(c.card_faces[0].name.toLowerCase())) by.set(c.card_faces[0].name.toLowerCase(), c); }

export function readList(txt) {
  const ent = (l) => { const m = /^(\d+)x? (.+?)(?: \(|$)/.exec(l.trim()); return m && { qty: +m[1], name: m[2].trim() }; };
  const sec = txt.split(/\n\s*(?:Deck|Mainboard)\s*\n/i);
  const commanders = sec.length > 1 ? sec[0].split('\n').map(ent).filter(Boolean) : [ent(txt.split('\n')[0])].filter(Boolean);
  const rest = (sec.length > 1 ? sec[1] : txt.split('\n').slice(1).join('\n')).split('\n').map(ent).filter(Boolean);
  return { commanders, cards: rest };
}

const out = [];
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.txt')).sort()) {
  const list = readList(fs.readFileSync(path.join(DIR, f), 'utf8'));
  const all = [...list.commanders, ...list.cards];
  const total = all.reduce((n, e) => n + e.qty, 0);
  const missing = []; const todo = [];
  for (const e of all) {
    const sf = by.get(e.name.toLowerCase());
    if (!sf) { missing.push(e.name); continue; }
    const un = unhandledOf(makeDef(sf));
    if (un.length) todo.push({ name: e.name, texts: un });
  }
  const done = all.length - todo.length - missing.length;
  out.push({ file: f, commanders: list.commanders.map((c) => c.name), total, unique: all.length, automated: done, todo, missing });
  console.log(`\n## ${f} — ${list.commanders.map((c) => c.name).join(' + ')}`);
  console.log(`${total} cards · ${done}/${all.length} different cards fully automated · ${todo.length} with untouched text${missing.length ? ` · ${missing.length} not in the card data: ${missing.join(', ')}` : ''}`);
  for (const t of todo) console.log(`- ${t.name}: ${t.texts.join(' | ').slice(0, 220)}`);
}
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
