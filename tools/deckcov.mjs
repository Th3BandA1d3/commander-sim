// Lists the text the game can't do yet for each card in Forge precons. Usage: node tools/deckcov.mjs "CMM - Sliver Swarm" "TMC - Turtle Power!"
import fs from 'node:fs';
import { makeDef } from '../js/cards.js';
const C = JSON.parse(fs.readFileSync(`${process.env.REALDATA || '/tmp/realdata'}/cards.json`, 'utf8')); const by = new Map(C.map((c) => [c.name, c]));
const P = JSON.parse(fs.readFileSync(`${process.env.REALDATA || '/tmp/realdata'}/precons.json`, 'utf8'));
const want = process.argv.slice(2);
for (const t of want) {
  const p = P.find((x) => x.title === t); console.log('\n##', t, '— commanders:', p.commanders.map((c) => c.name).join(' + '));
  let bad = 0; const all = [...p.commanders, ...p.cards];
  for (const e of all) {
    const sf = by.get(e.name); if (!sf) { console.log('  MISSING DATA', e.name); continue; }
    const d = makeDef(sf);
    const un = [...(d.spell?.unhandled || []), ...(d.unhandledStatic || []), ...d.triggers.flatMap((x) => x.unhandled || []), ...d.activated.flatMap((x) => x.unhandled || []), ...(d.unhandledOther || [])];
    if (un.length) { bad++; console.log('  ✗', e.name, '::', [...new Set(un)].join(' | ').slice(0, 300)); }
  }
  console.log('  ', bad, 'of', all.length, 'entries with unhandled text');
}
