// Which unautomated cards matter most, and how many Commander-legal cards are left. Used by the nightly card-fix run
// (owner's plan, Dec 23 2026: the owner's decks and popular Commander cards first, plus one bigger missing system each night).
//   node tools/priority.mjs                → totals (all of Magic and Commander-legal) + the next 40 cards to fix, most important first
//   node tools/priority.mjs --top 60       → a longer list
//   node tools/priority.mjs --systems      → phrasings in tools/cluster-skip.txt marked "needs a bigger change", by Commander-legal cards they block
//   node tools/priority.mjs --json         → machine-readable totals
// Needs tools/get-realdata.sh (card corpus in /tmp/realdata, Forge res in /tmp/forge-src).
//
// Importance = 100 per owner's deck (tools/decks/*.txt) + 50 per starter deck (js/starters.js) + 1 per Wizards Commander precon
// (Forge's quest/commanderprecons, ~180 decks) the card appears in. Precon count is the popularity measure: it covers the staples
// (Sol Ring, Command Tower, signets, removal) and the decks the AI opponents play.
//
// Commander-legal (approximate): printed in at least one paper set (Forge edition type not Funny or Online/Alchemy), not on Forge's
// Commander banned list, not an ante card, and not a Conspiracy/Scheme/Plane/Vanguard/Dungeon/token. Legal Unfinity cards without
// acorns are counted as not legal (Forge marks the whole set Funny).
import fs from 'node:fs';
import path from 'node:path';
import { makeDef, unhandledOf } from '../js/cards.js';
import { STARTERS } from '../js/starters.js';

const args = process.argv.slice(2);
const top = +(args[args.indexOf('--top') + 1] || 0) || 40;
const DATA = process.env.REALDATA || '/tmp/realdata';
const RES = process.env.FORGE_RES || '/tmp/forge-src/forge-gui/res';
const arr = JSON.parse(fs.readFileSync(`${DATA}/allcards.json`, 'utf8'));
const SKIP_TYPE = /^(Scheme|Plane|Phenomenon|Vanguard|Conspiracy|Dungeon|Ongoing Scheme)|Token|Emblem/;
const lc = (s) => s.toLowerCase();
const front = (n) => lc(n.split(' // ')[0]);

// --- paper printings and the banned list (from Forge's res folder) ---
const paper = new Set(); let haveEditions = false;
const edDir = path.join(RES, 'editions');
if (fs.existsSync(edDir)) {
  haveEditions = true;
  for (const f of fs.readdirSync(edDir)) {
    const t = fs.readFileSync(path.join(edDir, f), 'utf8');
    const type = (/^Type=(.+)$/m.exec(t) || [])[1]?.trim();
    if (type === 'Funny' || type === 'Online') continue;
    const body = t.split(/^\[cards\]/m)[1]; if (!body) continue;
    for (const line of body.split('\n')) { if (/^\[/.test(line)) break; const m = /^\S+\s+(?:[CURMSLT]\s+)?(.+?)(?:\s+@.*)?$/.exec(line.trim()); if (m) paper.add(front(m[1].replace(/\s+\$.*$/, ''))); }
  }
}
const banned = new Set();
const fmt = path.join(RES, 'formats/Casual/Commander.txt');
if (fs.existsSync(fmt)) for (const n of ((/^Banned:(.+)$/m.exec(fs.readFileSync(fmt, 'utf8')) || [])[1] || '').split(';')) if (n.trim()) banned.add(front(n.trim()));
const legal = (sf) => !SKIP_TYPE.test(sf.type_line || '') && !/^A-/.test(sf.name) && !banned.has(front(sf.name)) && !/playing for ante/i.test(sf.oracle_text || '')
  && (!haveEditions || paper.has(front(sf.name)) || paper.has(lc(sf.name)));

// --- importance ---
const score = new Map(); const why = new Map();
const add = (name, n, tag) => { const k = front(name); score.set(k, (score.get(k) || 0) + n); if (tag) { const w = why.get(k) || new Set(); w.add(tag); why.set(k, w); } };
const ent = (l) => { const m = /^(\d+)x? (.+?)(?: \(|\||$)/.exec(l.trim()); return m && m[2].trim(); };
const deckDir = new URL('./decks/', import.meta.url).pathname;
if (fs.existsSync(deckDir)) for (const f of fs.readdirSync(deckDir).filter((x) => x.endsWith('.txt'))) {
  const names = new Set(fs.readFileSync(path.join(deckDir, f), 'utf8').split('\n').map(ent).filter(Boolean));
  for (const n of names) add(n, 100, `deck:${f.replace(/\.txt$/, '')}`);
}
for (const st of STARTERS) for (const n of new Set([st.commander, ...(st.fallback?.cards || []).map((c) => c.name)].filter(Boolean))) add(n, 50, `starter:${st.key}`);
const preDir = path.join(RES, 'quest/commanderprecons'); let precons = 0; const pc = new Map();
if (fs.existsSync(preDir)) for (const f of fs.readdirSync(preDir).filter((x) => x.endsWith('.dck'))) {
  precons++; const names = new Set(fs.readFileSync(path.join(preDir, f), 'utf8').split('\n').map(ent).filter(Boolean));
  for (const n of names) { add(n, 1, null); pc.set(front(n), (pc.get(front(n)) || 0) + 1); }
}

// --- walk the corpus ---
let total = 0; let auto = 0; let lTotal = 0; let lAuto = 0; const todo = [];
for (const sf of arr) {
  if (SKIP_TYPE.test(sf.type_line || '') || /^A-/.test(sf.name)) continue;
  total++; const isLegal = legal(sf); if (isLegal) lTotal++;
  let u = []; try { u = unhandledOf(makeDef(sf)); } catch { u = ['(error while reading this card)']; }
  if (!u.length) { auto++; if (isLegal) lAuto++; continue; }
  const s = score.get(front(sf.name)) || 0;
  if (isLegal && s > 0) todo.push({ name: sf.name, score: s, precons: pc.get(front(sf.name)) || 0, why: [...(why.get(front(sf.name)) || [])], texts: u });
}
todo.sort((a, b) => b.score - a.score || a.texts.length - b.texts.length || a.name.localeCompare(b.name));
const pct = (a, b) => ((100 * a) / (b || 1)).toFixed(1);
const totals = { all: { total, automated: auto, left: total - auto, pct: +pct(auto, total) }, commanderLegal: { total: lTotal, automated: lAuto, left: lTotal - lAuto, pct: +pct(lAuto, lTotal) }, precons, importantLeft: todo.length,
  ownerDecksLeft: todo.filter((t) => t.why.some((w) => w.startsWith('deck:'))).length, startersLeft: todo.filter((t) => t.why.some((w) => w.startsWith('starter:'))).length };

if (args.includes('--json')) { console.log(JSON.stringify({ totals, next: todo.slice(0, top) }, null, 1)); process.exit(0); }
console.log(`All of Magic: ${auto}/${total} automated (${totals.all.pct}%), ${total - auto} left.`);
console.log(`Commander-legal: ${lAuto}/${lTotal} automated (${totals.commanderLegal.pct}%), ${lTotal - lAuto} left.${haveEditions ? '' : ' (no Forge editions found: legality not checked)'}`);
console.log(`Important unautomated cards (in your decks, a starter deck or one of ${precons} Commander precons): ${todo.length} — your decks ${totals.ownerDecksLeft}, starters ${totals.startersLeft}.`);
if (args.includes('--systems')) {
  const skipFile = new URL('./cluster-skip.txt', import.meta.url);
  const big = fs.readFileSync(skipFile, 'utf8').split('\n').filter((l) => /needs a bigger change/.test(l)).map((l) => ({ text: l.replace(/\s+#.*$/, '').trim(), why: l.replace(/^.*?#\s*/, '') }));
  const norm = (x) => x.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\{[^}]+\}/g, '{M}').replace(/\b\d+\b|\b(one|two|three|four|five|six|seven|x)\b/g, 'N').replace(/[+-]N\/[+-]N/g, '±N/±N').replace(/\s+/g, ' ').replace(/\.$/, '').trim();
  const hit = new Map(big.map((b) => [b.text, { ...b, cards: 0, important: 0 }]));
  for (const sf of arr) {
    if (!legal(sf)) continue; let u = []; try { u = unhandledOf(makeDef(sf)); } catch { continue; }
    for (const t of new Set(u.map(norm))) { const h = hit.get(t); if (h) { h.cards++; if (score.get(front(sf.name))) h.important++; } }
  }
  console.log('\nBigger systems (from cluster-skip.txt), by Commander-legal cards blocked:');
  for (const h of [...hit.values()].sort((a, b) => b.important - a.important || b.cards - a.cards)) console.log(`${String(h.cards).padStart(4)} cards (${h.important} important) | ${h.text} | ${h.why.replace(/^needs a bigger change:\s*/, '')}`);
  process.exit(0);
}
console.log(`\nNext ${Math.min(top, todo.length)} cards (score | card | where | unhandled text):`);
for (const t of todo.slice(0, top)) console.log(`${String(t.score).padStart(4)} | ${t.name} | ${[...t.why, t.precons ? `${t.precons} precons` : ''].filter(Boolean).join(', ')} | ${t.texts.join(' / ').slice(0, 160)}`);
