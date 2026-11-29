// Gauntlet: your deck against a ladder of precons that gets harder each round. One run at a time, saved on this
// phone. Win a round to move up; lose and you can use your one second chance to replay it, otherwise the run ends.
// Score per won round = 100 × round number + speed bonus (fewer game rounds) + life bonus.

export const LADDER = [
  { name: 'Warm-up', opps: 1, diff: 'easy', blurb: 'Find your feet.' },
  { name: 'The duel', opps: 1, diff: 'normal', blurb: 'Head to head.' },
  { name: "Three's a crowd", opps: 2, diff: 'normal', blurb: 'Watch your back.' },
  { name: 'Full table', opps: 3, diff: 'normal', blurb: 'A real four-player game.' },
  { name: 'Boss table', opps: 3, diff: 'hard', blurb: 'Win this and the gauntlet is yours.' },
];
export const CONTINUES = 1;

const KEY = 'edhsim.gauntlet.v1';
const store = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or blocked */ } };

export function currentRun() { return store().run || null; }
export function bestScores() { return store().best || {}; }
export function pastRuns() { return store().history || []; }

export function startRun(deck) {
  const s = store();
  s.run = { deckId: deck.id, deckTitle: deck.title || 'Your deck', round: 0, results: [], continues: CONTINUES, score: 0, started: Date.now(), over: false };
  save(s); return s.run;
}
export function abandonRun() { const s = store(); if (s.run && !s.run.over) finish(s, 'abandoned'); delete s.run; save(s); }

// Points for winning a round.
export function roundScore(round, { gameRounds = 10, life = 0 } = {}) {
  return 100 * (round + 1) + Math.max(0, 15 - gameRounds) * 10 + Math.min(Math.max(life, 0), 40) * 2;
}

// Record a finished game for the current round. Returns { run, outcome: 'next' | 'champion' | 'retry' | 'out', points }.
export function recordResult({ won, gameRounds, life, opponents = [] }) {
  const s = store(); const run = s.run;
  if (!run || run.over) return { run, outcome: 'none', points: 0 };
  const round = run.round;
  const points = won ? roundScore(round, { gameRounds, life }) : 0;
  run.results.push({ round, won: !!won, gameRounds, life, points, opponents, at: Date.now() });
  let outcome;
  if (won) {
    run.score += points;
    if (round + 1 >= LADDER.length) { outcome = 'champion'; finish(s, 'champion'); } else { run.round = round + 1; outcome = 'next'; }
  } else if (run.continues > 0) { run.continues -= 1; outcome = 'retry'; } else { outcome = 'out'; finish(s, 'out'); }
  save(s);
  return { run: s.run, outcome, points };
}

function finish(s, how) {
  const run = s.run; run.over = true; run.ended = Date.now(); run.how = how;
  s.best ||= {};
  const prev = s.best[run.deckId];
  if (!prev || run.score > prev.score) s.best[run.deckId] = { score: run.score, reached: run.round + (how === 'champion' ? 1 : 0), deckTitle: run.deckTitle, at: run.ended, champion: how === 'champion' };
  s.history = [{ deckId: run.deckId, deckTitle: run.deckTitle, score: run.score, reached: how === 'champion' ? LADDER.length : run.round, how, at: run.ended }, ...(s.history || [])].slice(0, 20);
}
