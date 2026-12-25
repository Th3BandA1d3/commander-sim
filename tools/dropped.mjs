// Finds sentences where the reader understood the first half ("destroy all creatures") and silently skipped the rest
// (", then draw a card"): parse the sentence whole, then only the part before ", then" / ", and". Same result = something was dropped.
// Usage: node tools/dropped.mjs <allcards.json>
import fs from 'fs';
import { parseEffectText } from '../js/cards.js';
const seen = new Map();
for (const c of JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/realdata/allcards.json'))) {
  const text = (c.oracle_text || (c.card_faces || []).map((f) => f.oracle_text).join('\n')).replace(/\([^)]*\)/g, '').split(c.name).join('~');
  for (const line of text.split('\n')) for (const raw of line.replace(/^•\s*/, '').split(/(?<=\.)\s+/)) {
    const s = raw.replace(/^[^:"]{1,60}: /, '').replace(/^(?:when|whenever|at) [^,]+, /i, '').trim();
    if (/"/.test(s) || (/\bsearch your library\b/i.test(s) && /then shuffle\.$/.test(s))) continue; // every search shuffles by itself
    for (const m of s.matchAll(/,? then |, and /g)) {
      const head = s.slice(0, m.index) + '.';
      let a; let b; try { a = parseEffectText(s[0].toUpperCase() + s.slice(1)); b = parseEffectText(head[0].toUpperCase() + head.slice(1)); } catch { continue; }
      if (a.effects.length && !a.unhandled.length && !b.unhandled.length && JSON.stringify(a.effects) === JSON.stringify(b.effects)) { if (!seen.has(s)) seen.set(s, []); seen.get(s).push(c.name); break; }
    }
  }
}
for (const [s, n] of [...seen].sort((x, y) => y[1].length - x[1].length)) console.log(`${[...new Set(n)].slice(0, 3).join(' | ')}${n.length > 3 ? ` +${n.length - 3}` : ''}\n   ${s}`);
console.log(`${seen.size} sentences`);
