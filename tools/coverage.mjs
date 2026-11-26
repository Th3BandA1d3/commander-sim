// Dev tool: how much real card text does the engine automate?
// Usage: node tools/coverage.mjs [/tmp/realdata] [topN]
import fs from 'node:fs';
import { makeDef } from '../js/cards.js';

const DIR = process.argv[2] || '/tmp/realdata';
const TOP = +(process.argv[3] || 60);
const cards = JSON.parse(fs.readFileSync(DIR + '/cards.json', 'utf8'));
const decks = JSON.parse(fs.readFileSync(DIR + '/precons.json', 'utf8'));
const freq = new Map();
for (const d of decks) for (const e of [...d.commanders, ...d.cards]) freq.set(e.name, (freq.get(e.name) || 0) + e.qty);

const shape = (s) => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\{[^}]+\}/g, '{M}').replace(/\b\d+\b/g, 'N').replace(/\b(one|two|three|four|five|six|x)\b/g, 'N')
  .replace(/[+-]N\/[+-]N/g, '±N/±N').replace(/\s+/g, ' ').trim().slice(0, 110);

let total = 0; let full = 0; let totalW = 0; let fullW = 0;
const gaps = new Map(); const byKind = {};
const add = (kind, s, w, name) => {
  byKind[kind] = (byKind[kind] || 0) + w;
  const k = kind + ' | ' + shape(s);
  const g = gaps.get(k) || { n: 0, ex: name }; g.n += w; gaps.set(k, g);
};
for (const sf of cards) {
  const w = freq.get(sf.name) || 1;
  const d = makeDef(sf);
  const un = [];
  if (d.spell) d.spell.unhandled.forEach((s) => un.push(['spell', s]));
  d.unhandledStatic.forEach((s) => un.push(['static', s]));
  d.triggers.forEach((t) => t.unhandled.forEach((s) => un.push(['trigger', s])));
  d.activated.forEach((a) => { (a.unhandled || []).forEach((s) => un.push(['ability', s])); if (a.cost?.unhandled) un.push(['cost', a.cost.raw]); });
  d.loyaltyAbilities.forEach((a) => a.unhandled.forEach((s) => un.push(['loyalty', s])));
  total++; totalW += w;
  if (!un.length) { full++; fullW += w; }
  for (const [k, s] of un) add(k, s, w, sf.name);
}
console.log(`Cards fully automated: ${full}/${total} (${(100 * full / total).toFixed(1)}%); weighted by precon copies: ${(100 * fullW / totalW).toFixed(1)}%`);
console.log('Unhandled text by kind (weighted):', byKind);
console.log(`\nTop ${TOP} unhandled patterns (weight · kind | shape · example):`);
for (const [k, g] of [...gaps].sort((a, b) => b[1].n - a[1].n).slice(0, TOP)) console.log(String(g.n).padStart(4), k, ' ·', g.ex);
