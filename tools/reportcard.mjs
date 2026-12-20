// Deck Report Card from the command line (v1.134): plays a deck list against 3 Forge precons and prints the grades.
// Usage: node tools/reportcard.mjs tools/decks/<file>.txt [games=50] [/tmp/realdata] [seed=1] [--json=out.json]
import fs from 'node:fs';
import { runBatch } from '../js/sim.js';
import { reportCard } from '../js/reportcard.js';
import { makeDef } from '../js/cards.js';
import { makeRng } from '../js/util.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const JSON_OUT = (process.argv.find((a) => a.startsWith('--json=')) || '').slice(7);
const [LIST, G = 50, DIR = '/tmp/realdata', SEED = 1] = args;
if (!LIST) { console.error('Usage: node tools/reportcard.mjs <deck.txt> [games] [dir] [seed]'); process.exit(1); }
const cards = new Map(JSON.parse(fs.readFileSync(DIR + '/cards.json', 'utf8')).map((c) => [c.name, c]));
if (fs.existsSync(DIR + '/allcards.json')) for (const c of JSON.parse(fs.readFileSync(DIR + '/allcards.json', 'utf8'))) if (!cards.has(c.name)) cards.set(c.name, c);
for (const c of [...cards.values()]) if (c.name.includes(' // ') && !cards.has(c.name.split(' // ')[0])) cards.set(c.name.split(' // ')[0], c);
const precons = JSON.parse(fs.readFileSync(DIR + '/precons.json', 'utf8')).filter((d) => d.cards.reduce((s, e) => s + e.qty, 0) >= 90);

// Same list format as tools/realsim.mjs --list.
const txt = fs.readFileSync(LIST, 'utf8'); const ent = (l) => { const m = /^(\d+)x? (.+?)(?: \(|$)/.exec(l.trim()); return m && { qty: +m[1], name: m[2].trim() }; };
const sec = txt.split(/\n\s*(?:Deck|Mainboard)\s*\n/i);
const cmd = sec.length > 1 ? sec[0].split('\n').map(ent).filter(Boolean) : [ent(txt.split('\n')[0])];
const rest = (sec.length > 1 ? sec[1] : txt.split('\n').slice(1).join('\n')).split('\n').map(ent).filter(Boolean);
const unknown = [...cmd, ...rest].filter((e) => !cards.has(e.name)).map((e) => e.name);
if (unknown.length) { console.error(`Not in the card data: ${unknown.join(', ')}`); process.exit(1); }
const expand = (list) => list.flatMap((e) => Array.from({ length: e.qty || 1 }, () => cards.get(e.name)));
const rng = makeRng(+SEED * 7919);
const opps = Array.from({ length: 3 }, () => precons[Math.floor(rng() * precons.length)]);
const decks = [{ name: LIST.split('/').pop(), commanders: expand(cmd), cards: expand(rest) },
  ...opps.map((d) => ({ name: d.title, commanders: expand(d.commanders), cards: expand(d.cards) }))];

const t0 = Date.now();
const sum = await runBatch(decks, { games: +G, seed: +SEED, rotatePersonality: true, difficulty: 'normal', onGame: () => process.stdout.write('.') });
const defs = decks[0].cards.map(makeDef);
const rc = reportCard(sum.results, { cards: defs.map((d) => ({ name: d.name, land: d.types.includes('land') })), commanders: decks[0].commanders.map(makeDef).map((d) => ({ name: d.name, cmc: d.cmc || 0 })) });
console.log(`\n${decks[0].name}: ${rc.games} games (${rc.skipped} skipped) in ${((Date.now() - t0) / 1000).toFixed(0)} s vs ${opps.map((d) => d.title).join(', ')}`);
console.log(`Overall: ${rc.overall} — ${rc.tip}`);
for (const r of rc.rows) {
  console.log(`${r.grade}  ${r.label}: ${r.value}\n   tip: ${r.tip}`);
  if (r.key === 'wins') console.log('   ' + r.perPersonality.map((p) => `${p.label} ${p.wins}/${p.games}${p.grade ? ' ' + p.grade : ''}`).join(' · '));
  if (r.key === 'dead' && r.dead.length) console.log('   ' + r.dead.slice(0, 8).map((d) => `${d.name} (${d.drawn})`).join(', '));
}
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ ...rc, opponents: opps.map((d) => d.title) }, null, 1));
