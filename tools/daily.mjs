// Daily debug run: tests, real-precon AI games and coverage, written up as a report.
// Usage: node tools/daily.mjs [games=60] [/tmp/realdata]
// Writes reports/daily-YYYY-MM-DD.md (and .json). Fetch the card data first with tools/get-realdata.sh.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { APP_VERSION } from '../js/devfixes.js';

const GAMES = +(process.argv[2] || 60); const DATA = process.argv[3] || '/tmp/realdata';
const day = new Date().toISOString().slice(0, 10);
const seed = Math.floor(Date.now() / 864e5) * 1000 % 100000; // different games every day, repeatable within a day
const run = (cmd, args) => { try { return { ok: true, out: execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64e6, timeout: 30 * 60e3 }) }; } catch (e) { return { ok: false, out: (e.stdout || '') + (e.stderr || '') + String(e.message || '') }; } };

const tests = ['tests/run.mjs', 'tests/tokens.mjs'].map((t) => { const r = run('node', [t]); const m = /(\d+) passed, (\d+) failed/.exec(r.out); return { file: t, passed: m ? +m[1] : 0, failed: m ? +m[2] : 1, fails: r.out.split('\n').filter((l) => l.includes('✗')).slice(0, 10) }; });
fs.mkdirSync('reports', { recursive: true });
const simFile = `/tmp/daily-sim-${day}.json`;
const sim = run('node', ['tools/realsim.mjs', String(GAMES), DATA, String(seed), `--json=${simFile}`]);
const S = fs.existsSync(simFile) ? JSON.parse(fs.readFileSync(simFile, 'utf8')) : null;
const cov = run('node', ['tools/coverage.mjs', DATA, '3']);
const covLine = (/weighted by precon copies: ([\d.]+)%/.exec(cov.out) || [])[1];

const md = [];
md.push(`# Daily report — ${day}`, '', `App ${APP_VERSION} · ${GAMES} four-player AI games with real Commander precons (seeds ${seed}–${seed + GAMES - 1}).`, '');
md.push('## Summary', '');
md.push(`- Tests: ${tests.map((t) => `${t.file} ${t.passed} passed${t.failed ? `, **${t.failed} failed**` : ''}`).join(' · ')}`);
if (S) {
  md.push(`- Games: ${S.finished}/${S.games} finished · **${S.errors.length} engine error${S.errors.length === 1 ? '' : 's'}** · ${S.turnLimit} hit the turn limit · ${S.avgRounds} rounds on average`);
  md.push(`- Manual steps: ${S.manualPerGame} per game (cards that were played and needed the player to finish them)`);
} else md.push('- **The game simulation did not run** — see the log below.');
if (covLine) md.push(`- Precon cards fully automated: **${covLine}%** (weighted by copies)`);
md.push('');
for (const t of tests) if (t.failed) md.push(`### Failing tests (${t.file})`, '', ...t.fails.map((f) => `- ${f.trim()}`), '');
if (S?.errors.length) {
  md.push('## Engine errors', '');
  for (const e of S.errors.slice(0, 15)) md.push(`- **seed ${e.seed}** (${e.decks.join(' / ')})`, `  - ${e.err}`, `  - last log: ${e.last.join(' • ')}`);
  md.push('');
}
if (S?.cards.length) {
  md.push('## Cards played that still need setting up', '', 'Cards the AI played whose text the game handed to the player instead of doing it itself (times seen in today\'s games).', '');
  md.push('| Card | Times | Text not automated |', '|---|---:|---|');
  for (const c of S.cards.slice(0, 40)) md.push(`| ${c.name} | ${c.n} | ${c.texts.slice(0, 2).map((x) => x.t.replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 140)).join(' · ')} |`);
  md.push('');
}
// Player reports from the in-app "Report an issue" form: listed for review only, never changed without the owner.
const gh = run('gh', ['api', 'repos/Th3BandA1d3/commander-sim/issues?state=open&per_page=100']);
md.push('## Player reports (awaiting your review)', '');
let reports = null; try { reports = JSON.parse(gh.out).filter((i) => !i.pull_request && (/^Player report:/i.test(i.title) || i.labels.some((l) => l.name === 'user-report'))).map((i) => ({ number: i.number, title: i.title, createdAt: i.created_at })); } catch {}
if (!reports) md.push('_Could not read GitHub issues from this run — check the issues list for "Player report:"._');
else if (!reports.length) md.push('None open.');
else for (const r of reports) md.push(`- #${r.number} ${r.title.replace(/^Player report:\s*/, '')} (${r.createdAt.slice(0, 10)}) — no changes until reviewed`);
md.push('');
if (!sim.ok && !S) md.push('## Simulation log', '', '```', sim.out.slice(-3000), '```', '');
fs.writeFileSync(`reports/daily-${day}.md`, md.join('\n'));
fs.writeFileSync(`reports/daily-${day}.json`, JSON.stringify({ day, version: APP_VERSION, tests, sim: S, coverage: covLine ? +covLine : null }, null, 1));
console.log(md.join('\n'));
console.log(`\nWrote reports/daily-${day}.md`);
