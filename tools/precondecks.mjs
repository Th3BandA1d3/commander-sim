// Which Commander precons are closest to fully automated, and which cards each one still needs.
// Usage: node tools/precondecks.mjs [--top 10] [--new] [--cards]   (--new: newest decks first; --cards: print every unread card with its text)
// Needs tools/get-realdata.sh (card data in /tmp/realdata, Forge res in /tmp/forge-src).
import fs from 'fs';
import path from 'path';
import { makeDef, unhandledOf } from '../js/cards.js';
const RES = process.env.FORGE_RES || '/tmp/forge-src/forge-gui/res';
const dir = path.join(RES, 'quest/commanderprecons');
const front = (n) => n.split(' // ')[0].toLowerCase();
const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const all = JSON.parse(fs.readFileSync('/tmp/realdata/allcards.json')); const by = new Map(all.map((c) => [front(c.name), c]));
const cache = new Map(); const unread = (n) => { if (!cache.has(n)) { const c = by.get(n); let u = []; try { u = c ? unhandledOf(makeDef(c)) : []; } catch { u = ['(error)']; } cache.set(n, u); } return cache.get(n); };
const decks = fs.readdirSync(dir).filter((f) => f.endsWith('.dck')).map((f) => {
  const names = new Set(); for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { const m = /^(\d+)x? (.+?)(?: \(|\||$)/.exec(l.trim()); if (m) names.add(front(m[2].trim())); }
  return { name: f.replace('.dck', ''), year: +(/\[(\d{4})\]/.exec(f) || [])[1] || 0, left: [...names].filter((n) => unread(n).length) };
});
const done = decks.filter((d) => !d.left.length).length;
const list = decks.filter((d) => d.left.length).sort((a, b) => (process.argv.includes('--new') ? b.year - a.year : 0) || a.left.length - b.left.length || b.year - a.year);
console.log(`${done}/${decks.length} precons fully automated; ${new Set(decks.flatMap((d) => d.left)).size} different cards left.`);
const shown = new Set();
for (const d of list.slice(0, +arg('--top', 10))) { console.log(`\n${d.name}: ${d.left.length} left`);
  for (const n of d.left) { if (!process.argv.includes('--cards')) { console.log(`  ${by.get(n).name}`); continue; } if (shown.has(n)) { console.log(`  ${by.get(n).name} (above)`); continue; } shown.add(n); const c = by.get(n);
    console.log(`  # ${c.name} ${c.mana_cost || ''} | ${c.type_line} ${c.power ?? ''}/${c.toughness ?? ''}\n    ${(c.oracle_text || (c.card_faces || []).map((z) => z.oracle_text).join(' // ')).replace(/\n/g, ' / ')}\n    UNREAD: ${unread(n).join(' || ')}`); } }
