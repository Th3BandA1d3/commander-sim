// Unautomated card text grouped by shared wording, most common first. Used by the nightly card-fix run.
//   node tools/clusters.mjs                → summary + the top 40 phrasings (count | phrasing | example cards)
//   node tools/clusters.mjs --top 30       → the next 30 phrasings to work on (skips tools/cluster-skip.txt)
//   node tools/clusters.mjs --json         → machine-readable output
// Needs tools/get-realdata.sh (card corpus in /tmp/realdata).
import fs from 'node:fs';
import { makeDef, unhandledOf } from '../js/cards.js';

const args = process.argv.slice(2);
const top = +(args[args.indexOf('--top') + 1] || 0) || 40;
const asJson = args.includes('--json');
const data = process.env.REALDATA || '/tmp/realdata';
const arr = JSON.parse(fs.readFileSync(`${data}/allcards.json`, 'utf8'));
const skipFile = new URL('./cluster-skip.txt', import.meta.url);
const skip = new Set(fs.existsSync(skipFile) ? fs.readFileSync(skipFile, 'utf8').split('\n').filter((l) => !l.trim().startsWith('#')).map((l) => l.replace(/\s+#.*$/, '').trim()).filter(Boolean) : []);

// Not Magic cards you'd put in a Commander deck.
const SKIP_TYPE = /^(Scheme|Plane|Phenomenon|Vanguard|Conspiracy|Dungeon|Ongoing Scheme)|Token|Emblem/;
// Numbers, mana symbols and +N/+N become placeholders so the same wording groups together.
export const normalise = (x) => x.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\{[^}]+\}/g, '{M}')
  .replace(/\b\d+\b|\b(one|two|three|four|five|six|seven|x)\b/g, 'N').replace(/[+-]N\/[+-]N/g, '±N/±N').replace(/\s+/g, ' ').replace(/\.$/, '').trim();

const groups = new Map(); let total = 0; let bad = 0; let oneLine = 0;
for (const sf of arr) {
  if (SKIP_TYPE.test(sf.type_line || '') || /^A-/.test(sf.name)) continue; // A-: digital-only Alchemy rebalances
  total++;
  let u = []; try { u = unhandledOf(makeDef(sf)); } catch { u = ['(error while reading this card)']; }
  if (!u.length) continue;
  bad++;
  const norm = [...new Set(u.map(normalise))];
  if (norm.length === 1) oneLine++;
  for (const n of norm) { const g = groups.get(n) || { n: 0, cards: [] }; g.n++; if (g.cards.length < 4) g.cards.push(sf.name); groups.set(n, g); }
}
const sorted = [...groups.entries()].filter(([t]) => !skip.has(t)).sort((a, b) => b[1].n - a[1].n);
const pick = sorted.slice(0, top).map(([text, g]) => ({ count: g.n, text, examples: g.cards }));
if (asJson) { console.log(JSON.stringify({ total, automated: total - bad, notAutomated: bad, oneLine, next: pick }, null, 1)); process.exit(0); }
console.log(`${total - bad}/${total} cards automated (${((100 * (total - bad)) / total).toFixed(1)}%). ${bad} not automated; ${oneLine} of them have a single untouched phrasing.`);
console.log(`Next ${pick.length} phrasings (skipping ${skip.size} in tools/cluster-skip.txt):`);
for (const p of pick) console.log(`${String(p.count).padStart(4)} | ${p.text.slice(0, 150)} | e.g. ${p.examples.join('; ')}`);
