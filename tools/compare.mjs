// Compare how every card is read by the last commit and by the working copy (v1.158).
//   rm -rf /tmp/old && mkdir /tmp/old && git archive HEAD js data package.json | tar -x -C /tmp/old && node tools/compare.mjs /tmp/old [names]
// NEW = now fully read, LOST = no longer fully read, CHANGED = read both times but plays differently (look at these: they're
// either a fixed misread or a new one). `names` prints one line per card.
import fs from 'node:fs';
import path from 'node:path';
const old = path.resolve(process.argv[2] || '/tmp/old');
const A = await import(`${old}/js/cards.js`); const B = await import('../js/cards.js');
const all = JSON.parse(fs.readFileSync(`${process.env.REALDATA || '/tmp/realdata'}/allcards.json`, 'utf8'));
const sig = (d) => [...d.triggers.map((t) => ({ on: t.on, e: t.effects, once: t.oncePerTurn })), ...d.activated.map((a) => ({ a: a.effects })), { s: d.spell?.effects }, ...(d.loyaltyAbilities || []).map((l) => ({ l: l.effects })), { st: d.statics.map(({ text, ...z }) => z) }].map((x) => JSON.stringify(x));
const out = { NEW: [], LOST: [], CHANGED: [] };
for (const c of all) {
  const a = A.makeDef(c); const b = B.makeDef(c); const ua = A.unhandledOf(a).length; const ub = B.unhandledOf(b);
  if (ua && !ub.length) out.NEW.push([c.name, sig(b).join(' ')]); else if (!ua && ub.length) out.LOST.push([c.name, ub.join(' / ')]);
  else if (!ua) { const x = sig(a); const y = sig(b); const gone = x.filter((z) => !y.includes(z)); const add = y.filter((z) => !x.includes(z)); if (gone.length || add.length) out.CHANGED.push([c.name, `- ${gone.join(' ')}\n    + ${add.join(' ')}`]); }
}
for (const [k, v] of Object.entries(out)) { console.log(`${k} ${v.length}`); if (process.argv[3]) for (const [n, t] of v) console.log(`  ${n}: ${t.slice(0, 700)}`); }
