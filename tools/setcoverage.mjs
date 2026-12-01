// Card coverage by Magic set, oldest first (Limited Edition Alpha onward). Used by the weekly run once your decks are done.
//   node tools/setcoverage.mjs                 → every set in release order with automated / total (first 15 sets)
//   node tools/setcoverage.mjs --all           → all sets
//   node tools/setcoverage.mjs LEA             → one set: each card automated or not, the untouched text, and an "easy" guess
//   node tools/setcoverage.mjs --next          → the first set (by date) that still has cards that aren't automated
// Needs tools/get-realdata.sh (Forge card scripts + forge-gui/res/editions in /tmp/forge-src, corpus in /tmp/realdata).
import fs from 'node:fs';
import path from 'node:path';
import { makeDef, unhandledOf } from '../js/cards.js';

const ED = process.env.FORGE_EDITIONS || '/tmp/forge-src/forge-gui/res/editions';
const DATA = process.env.REALDATA || '/tmp/realdata';
const args = process.argv.slice(2);
const SKIP_TYPES = /^(Online|Funny|Promo|Other|Collector_Edition|Duel_Decks|Starter)$/; // un-sets, promos, reprint-only products
const all = JSON.parse(fs.readFileSync(path.join(DATA, 'allcards.json'), 'utf8'));
const by = new Map(all.map((c) => [c.name, c]));
for (const c of all) if (c.name.includes(' // ')) by.set(c.name.split(' // ')[0], c);

function readSet(f) {
  const txt = fs.readFileSync(path.join(ED, f), 'utf8');
  const meta = Object.fromEntries([...txt.matchAll(/^(\w+)=(.*)$/gm)].map((m) => [m[1], m[2].trim()]));
  const sec = txt.split(/^\[cards\]\s*$/m)[1]?.split(/^\[/m)[0] || '';
  const names = [...new Set(sec.split('\n').map((l) => /^\S+\s+[A-Z]\s+(.+?)(?:\s+@.*)?$/.exec(l.trim())?.[1]).filter(Boolean))];
  return { code: meta.Code, name: meta.Name, date: meta.Date, type: meta.Type, names };
}
const sets = fs.readdirSync(ED).filter((f) => f.endsWith('.txt')).map(readSet)
  .filter((s) => s.code && s.date && s.names.length && !SKIP_TYPES.test(s.type || ''))
  .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));

const cache = new Map();
function status(name) {
  if (cache.has(name)) return cache.get(name);
  const c = by.get(name); let r;
  if (!c) r = { name, missing: true, texts: [] };
  else { let texts; try { texts = unhandledOf(makeDef(c)); } catch (e) { texts = ['(parse error) ' + e.message]; } r = { name, texts, type: c.type_line, basic: /Basic Land/.test(c.type_line || '') }; }
  cache.set(name, r); return r;
}
// Rough difficulty guess: one short sentence that isn't modal, a replacement, a choice or a copy = easy.
const easy = (r) => r.texts.length === 1 && r.texts[0].length <= 110 && !/•|instead|copy|choose|chosen|any number|for as long as|each player|control of|phase|vote|ante/i.test(r.texts[0]);
const summary = (s) => { const rs = s.names.map(status).filter((r) => !r.missing && !r.basic); const todo = rs.filter((r) => r.texts.length); return { ...s, total: rs.length, auto: rs.length - todo.length, todo }; };

const code = args.find((a) => !a.startsWith('--'));
if (code) {
  const s = sets.find((x) => x.code.toLowerCase() === code.toLowerCase()) || sets.find((x) => x.name.toLowerCase() === code.toLowerCase());
  if (!s) { console.error('No set ' + code); process.exit(1); }
  const S = summary(s);
  console.log(`# ${S.name} (${S.code}, ${S.date}) — ${S.auto}/${S.total} cards automated`);
  console.log(`\n## Not automated — easy first (${S.todo.length})`);
  for (const r of [...S.todo].sort((a, b) => easy(b) - easy(a) || a.texts.join('').length - b.texts.join('').length)) console.log(`- ${easy(r) ? '[easy] ' : ''}${r.name}: ${r.texts.join(' | ').slice(0, 220)}`);
  if (args.includes('--automated')) console.log(`\n## Already automated (${S.auto})\n` + S.names.map(status).filter((r) => !r.missing && !r.basic && !r.texts.length).map((r) => r.name).join(', '));
} else if (args.includes('--next')) {
  const S = sets.map(summary).find((x) => x.todo.length);
  console.log(S ? `${S.code} ${S.name} (${S.date}): ${S.todo.length} not automated of ${S.total}` : 'Every set is automated.');
} else {
  const list = sets.map(summary);
  for (const S of args.includes('--all') ? list : list.slice(0, 15)) console.log(`${S.date} ${S.code.padEnd(5)} ${S.name.padEnd(34)} ${S.auto}/${S.total}${S.todo.length ? ` · ${S.todo.length} left (${S.todo.filter(easy).length} easy)` : ' ✓'}`);
}
