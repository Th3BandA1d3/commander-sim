// Finds words the reader ignores: for every sentence it reads fully, take out a few words and read it again. If nothing
// changes, those words were skipped ("Exile target permanent you own" = "Exile target permanent"). Phrases are grouped, most common first.
// Usage: node tools/skipped.mjs <allcards.json> [min cards]
import fs from 'fs';
import { parseEffectText } from '../js/cards.js';
const FILL = new Set('a an the of to and or it its that this those them they their your you card cards then onto into from under is are be been on in at as for by with was were have has other one each may put'.split(' '));
const OK = [/^then shuffle|shuffle$/, /reveal/, /^(?:owner's|owners'|owner)/]; // already part of the effect
const groups = new Map(); const sents = new Map();
for (const c of JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/realdata/allcards.json'))) {
  const text = (c.oracle_text || (c.card_faces || []).map((f) => f.oracle_text).join('\n')).replace(/\([^)]*\)/g, '').split(c.name).join('~').replace(/\bthis (?:creature|artifact|enchantment|land|permanent|spell|aura|equipment|vehicle)\b/gi, '~');
  for (const line of text.split('\n')) { if (/^(?:enchant|equip)\b/i.test(line)) continue;
    const s = line.replace(/^•\s*/, '').replace(/^\[?[^:"]{1,60}: /, '').replace(/^(?:when|whenever|at) [^,]+, (?:if [^,]+, )?/i, '').trim(); if (/"/.test(s) || s.length < 12) continue;
    for (const one of s.split(/(?<=\.)\s+/)) { const k = one[0].toUpperCase() + one.slice(1); if (!sents.has(k)) sents.set(k, []); sents.get(k).push(c.name); } }
}
const read = (s) => { try { const r = parseEffectText(s); return r.effects.length && !r.unhandled.length ? JSON.stringify(r.effects) : null; } catch { return null; } };
for (const [s, names] of sents) {
  const base = read(s); if (!base || /"type":"noop"/.test(base)) continue;
  const w = s.split(' '); const hit = [];
  for (let n = 1; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) {
    if (hit.some(([a, b]) => a >= i && b <= i + n)) continue; // a shorter phrase inside it was found already
    const cut = w.slice(i, i + n).join(' ').replace(/[.,]$/, ''); const words = cut.toLowerCase().split(/[ ,]+/).filter(Boolean);
    if (words.every((z) => FILL.has(z)) || OK.some((r) => r.test(cut.toLowerCase()))) continue;
    const t = [...w.slice(0, i), ...w.slice(i + n)].join(' ').replace(/,?\s*$/, '').replace(/\.?$/, '.'); if (t.length < 6) continue;
    if (read(t[0].toUpperCase() + t.slice(1)) === base) { hit.push([i, i + n]); const g = cut.toLowerCase(); if (!groups.has(g)) groups.set(g, []); groups.get(g).push([names, s]); }
  }
}
const min = +process.argv[3] || 1;
const out = [...groups].map(([g, l]) => [g, l.reduce((a, [n]) => a + n.length, 0), l]).filter((x) => x[1] >= min).sort((a, b) => b[1] - a[1]);
for (const [g, n, l] of out) console.log(`${n} | ${g} | ${l.slice(0, 3).map(([nm, s]) => `${nm[0]}: ${s.slice(0, 150)}`).join(' ## ')}`);
console.log(`${out.length} phrases`);
