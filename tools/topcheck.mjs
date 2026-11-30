// Dev tool: every Forge card that lets you look at / reveal / play from the top of your library, and whether the
// game automates all of its text. Usage: node tools/topcheck.mjs [/tmp/realdata]  (needs allcards.json from
// tools/get-realdata.sh)
import fs from 'node:fs';
import path from 'node:path';
import { makeDef, unhandledOf } from '../js/cards.js';

const DATA = process.argv.slice(2).find((a) => a.startsWith('/')) || '/tmp/realdata';
const all = JSON.parse(fs.readFileSync(path.join(DATA, 'allcards.json'), 'utf8'));
const textOf = (c) => [c.oracle_text || '', ...(c.card_faces || []).map((f) => f.oracle_text || '')].join('\n');
const LOOK = /look at the top card of your library (?:at )?any time|play with the top card of your library revealed/i;
const CAST = /you may (?:play|cast) [^.]*from the top of your library/i;
const groups = { look: [], cast: [] };
for (const c of all) {
  const t = textOf(c);
  if (/^A-|Alchemy/.test(c.name)) continue;
  const look = LOOK.test(t); const cast = CAST.test(t);
  if (!look && !cast) continue;
  let un;
  try { un = unhandledOf(makeDef(c)); } catch (e) { un = ['ERROR ' + e.message]; }
  const row = { name: c.name, un };
  if (look) groups.look.push(row);
  if (cast) groups.cast.push(row);
}
for (const [k, rows] of Object.entries(groups)) {
  const manual = rows.filter((r) => r.un.length);
  console.log(`\n## ${k === 'look' ? '"Look at the top … any time" / "top card revealed"' : '"You may cast/play … from the top of your library"'}: ${rows.length} cards, ${rows.length - manual.length} fully automated, ${manual.length} still manual`);
  for (const r of manual.sort((a, b) => a.name.localeCompare(b.name))) console.log(`- ${r.name}: ${r.un.join(' | ').slice(0, 200)}`);
}
