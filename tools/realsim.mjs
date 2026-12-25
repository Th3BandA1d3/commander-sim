// Dev tool: play many 4-player AI games with real Commander precons and report problems.
// Usage: node tools/realsim.mjs [games=40] [/tmp/realdata] [seedStart=1] [--decks="Title A|Title B"] [--list=deck.txt] [--owner=Name] (those decks always play;
//   --owner adds that player's custom cards)
import fs from 'node:fs';
import { makeDef } from '../js/cards.js';
import { Game } from '../js/engine.js';
import { snapshot } from '../js/save.js';
import { AIController } from '../js/ai.js';
import { makeRng } from '../js/util.js';
import { trim } from '../js/scryfall.js';
import { setCustomOwner, myCustomCards } from '../js/custom.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const JSON_OUT = (process.argv.find((a) => a.startsWith('--json=')) || '').slice(7);
const N = +(args[0] || 40); const DIR = args[1] || '/tmp/realdata'; const S0 = +(args[2] || 1);
const cards = new Map(JSON.parse(fs.readFileSync(DIR + '/cards.json', 'utf8')).map((c) => [c.name, c]));
// Cards outside the precons (your own decks): fall back to the full Forge corpus.
if (fs.existsSync(DIR + '/allcards.json')) for (const c of JSON.parse(fs.readFileSync(DIR + '/allcards.json', 'utf8'))) if (!cards.has(c.name)) cards.set(c.name, c);
for (const c of [...cards.values()]) if (c.name.includes(' // ') && !cards.has(c.name.split(' // ')[0])) cards.set(c.name.split(' // ')[0], c); // front face names (Malakir Rebirth)
// v1.140: --owner=TheBandAide also loads that player's custom cards (js/custom.js), so a custom deck list can play.
const OWNER = (process.argv.find((a) => a.startsWith('--owner=')) || '').slice(8);
// --grep=regex prints each game's matching log lines (e.g. --grep="Megazord|Power Sword").
const GREP = (() => { const g = (process.argv.find((a) => a.startsWith('--grep=')) || '').slice(7); return g ? new RegExp(g, 'i') : null; })();
if (OWNER) { setCustomOwner(OWNER); for (const c of myCustomCards()) { const t = trim(c); cards.set(c.name, t); if (c.name.includes(' // ')) cards.set(c.name.split(' // ')[0], t); } }
const precons = JSON.parse(fs.readFileSync(DIR + '/precons.json', 'utf8')).filter((d) => d.cards.reduce((s, e) => s + e.qty, 0) >= 90);
const FORCED = ((process.argv.find((a) => a.startsWith('--decks=')) || '').slice(8)).split('|').filter(Boolean).map((t) => {
  const d = precons.find((x) => x.title === t); if (!d) throw new Error(`No precon called "${t}"`); return d;
});
// --list=path: a deck list in export format ("1 Card Name (SET) 12"); the first two lines with a commander are the
// commanders when the file has a "Commander" section, otherwise the first line.
const LIST = (process.argv.find((a) => a.startsWith('--list=')) || '').slice(7);
if (LIST) {
  const txt = fs.readFileSync(LIST, 'utf8'); const ent = (l) => { const m = /^(\d+)x? (.+?)(?: \(|$)/.exec(l.trim()); return m && { qty: +m[1], name: m[2].trim() }; };
  const sec = txt.split(/\n\s*(?:Deck|Mainboard)\s*\n/i);
  const cmd = sec.length > 1 ? sec[0].split('\n').map(ent).filter(Boolean) : [ent(txt.split('\n')[0])];
  const rest = (sec.length > 1 ? sec[1] : txt.split('\n').slice(1).join('\n')).split('\n').map(ent).filter(Boolean);
  const unknown = [...cmd, ...rest].filter((e) => !cards.has(e.name)).map((e) => e.name);
  if (unknown.length) { console.error(`Not in the card data: ${unknown.join(', ')}`); process.exit(1); }
  FORCED.unshift({ title: `List: ${LIST.split('/').pop()}`, commanders: cmd, cards: rest });
}
const defsFor = (deck) => ({
  commanders: deck.commanders.map((e) => makeDef(cards.get(e.name))),
  cards: deck.cards.flatMap((e) => Array.from({ length: e.qty }, () => makeDef(cards.get(e.name)))),
});

const perCard = new Map(); // card name -> { n, texts: Map(text -> count) } for cards whose text was handed to a player
const stats = { games: 0, errors: [], turnLimit: 0, rounds: [], assists: 0, assistCards: new Map(), wins: { easy: 0, normal: 0, hard: 0 }, reasons: new Map(), ms: [], texts: new Map() };
for (let g = 0; g < N; g++) {
  const seed = S0 + g; const rng = makeRng(seed * 7919);
  const pick = Array.from({ length: 4 }, () => precons[Math.floor(rng() * precons.length)]);
  FORCED.forEach((d, i) => { pick[(i + g) % 4] = d; });
  const diffs = ['easy', 'normal', 'hard', 'normal'];
  const players = pick.map((d, i) => ({ name: d.title, isAI: true, ctrl: new AIController(diffs[i], ['balanced', 'aggro', 'control', 'politician'][(i + g) % 4]), deck: defsFor(d) }));
  let assists = 0;
  const game = new Game({ players, seed, settings: { maxTurns: 30 }, io: { assist: async ({ source, texts, why }) => { assists++; { const e = perCard.get(source.def.name) || { n: 0, texts: new Map(), why: new Set() }; e.n++; for (const t of texts) e.texts.set(t, (e.texts.get(t) || 0) + 1); if (why) e.why.add(why); perCard.set(source.def.name, e); } stats.assistCards.set(source.def.name, (stats.assistCards.get(source.def.name) || 0) + 1); const k = (why || '') + ' | ' + texts.join(' ').toLowerCase().replace(/\{[^}]+\}/g, '{M}').replace(/\d+/g, 'N').slice(0, 100); stats.texts.set(k, (stats.texts.get(k) || 0) + 1); } } });
  // Save check: the app autosaves during play, so a snapshot that can't be written freezes a real game.
  { const log0 = game.log.bind(game); let k = 0; game.log = (...a) => { const r = log0(...a); if (++k % 20 === 0) JSON.stringify(snapshot(game)); return r; }; }
  const t0 = Date.now();
  try {
    const w = await Promise.race([game.run(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout (60s)')), 60000))]);
    stats.games++; stats.rounds.push(Math.max(...game.players.map((p) => p.turnsTaken || 0)));
    if (game.logLines.some((l) => /Turn limit/.test(l.msg))) { stats.turnLimit++; console.log(`\nTurn limit: seed ${seed} (${pick.map((d) => d.title).join(', ')}) · last: ${game.logLines.slice(-3).map((l) => l.msg).join(' | ')}`); }
    if (w) stats.wins[diffs[game.players.indexOf(w)]]++;
    if (GREP) { const hit = game.logLines.filter((l) => GREP.test(l.msg)); console.log(`\n[seed ${seed}] winner: ${w?.name || '—'} · ${hit.length} matching lines`); for (const l of hit.slice(0, 40)) console.log('  ' + l.msg); }
    for (const p of game.players) if (p.lostReason) stats.reasons.set(p.lostReason, (stats.reasons.get(p.lostReason) || 0) + 1);
    // Zone invariants
    for (const p of game.players) for (const z of ['library', 'hand', 'graveyard', 'exile', 'command', 'battlefield']) for (const c of p[z]) if (c.zone !== z) throw new Error(`zone mismatch ${c.def.name} ${c.zone}/${z}`);
  } catch (e) {
    stats.errors.push({ seed, decks: pick.map((d) => d.title), err: String(e.stack || e).split('\n').slice(0, 4).join(' | '), last: game.logLines.slice(-4).map((l) => l.msg) });
  }
  stats.assists += assists; stats.ms.push(Date.now() - t0);
  process.stdout.write(stats.errors.length && stats.errors.at(-1).seed === seed ? 'E' : '.');
}
const avg = (a) => (a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1);
console.log(`\nGames finished: ${stats.games}/${N}  errors: ${stats.errors.length}  turn-limit draws: ${stats.turnLimit}`);
console.log(`Avg rounds: ${avg(stats.rounds)}  avg ms/game: ${avg(stats.ms)}  manual steps/game: ${(stats.assists / N).toFixed(1)}`);
console.log('Wins by AI level:', stats.wins, ' Loss reasons:', Object.fromEntries(stats.reasons));
console.log('Most frequent manual-step cards:', [...stats.assistCards].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${k}(${v})`).join(', '));
console.log('\nTop manual-step texts:\n' + [...stats.texts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => String(v).padStart(4) + ' ' + k).join('\n'));
for (const e of stats.errors.slice(0, 8)) console.log('\nERROR seed', e.seed, e.decks.join(' / '), '\n ', e.err, '\n  last log:', e.last.join(' • '));

if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({
    games: N, finished: stats.games, errors: stats.errors, turnLimit: stats.turnLimit, avgRounds: +avg(stats.rounds), manualPerGame: +(stats.assists / N).toFixed(2), wins: stats.wins,
    cards: [...perCard].sort((a, b) => b[1].n - a[1].n).map(([name, e]) => ({ name, n: e.n, why: [...e.why], texts: [...e.texts].sort((a, b) => b[1] - a[1]).map(([t, c]) => ({ t, c })) })),
  }, null, 1));
  console.log('wrote', JSON_OUT);
}
setTimeout(() => process.exit(process.exitCode || 0), 100); // v1.172: a leftover 60-second timer kept this tool waiting after the last game
