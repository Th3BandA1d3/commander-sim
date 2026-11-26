// Batch testing: play many AI-vs-AI games (your deck piloted by the AI) and summarise how it performs.
// Pure module: runs in a Web Worker in the app, and in Node for tests.
import { makeDef } from './cards.js';
import { Game } from './engine.js';
import { AIController, GoldfishController } from './ai.js';

// decks: [{ name, commanders: [scryfallCard], cards: [scryfallCard] }]; decks[0] is the deck under test.
// opts: { games, seed, difficulty, goldfish, maxTurns, mulligan, onGame(result, i) }
export async function runBatch(decks, opts = {}) {
  const defs = decks.map((d) => ({ name: d.name, commanders: d.commanders.map(makeDef), cards: d.cards.map(makeDef) }));
  const results = [];
  const games = opts.games || 10;
  for (let i = 0; i < games; i++) {
    if (opts.shouldStop?.()) break;
    const seed = (opts.seed || Date.now()) + i * 101;
    const players = [{ name: defs[0].name, isAI: true, ctrl: new AIController(opts.myDifficulty || 'hard'), deck: defs[0] }];
    if (opts.goldfish) players.push({ name: 'Goldfish', isAI: true, goldfish: true, ctrl: new GoldfishController(), deck: { commanders: [], cards: [] } });
    else defs.slice(1).forEach((d, k) => players.push({ name: d.name, isAI: true, ctrl: new AIController(opts.difficulty || 'normal'), deck: d }));
    // Rotate seats so the tested deck doesn't always sit in the same position.
    const game = new Game({ players, seed, settings: { maxTurns: opts.maxTurns || (opts.goldfish ? 20 : 30), mulligan: opts.mulligan || 'commander' }, io: { assist: async () => {} } });
    let error = null;
    try { await game.run(); } catch (e) { error = String(e.message || e); }
    const me = game.players[0];
    const st = game.stats;
    const rounds = Math.max(...game.players.map((p) => p.turnsTaken || 0));
    const order = st.kills.map((k) => k.p);
    const place = game.winner === me ? 1 : me.lost ? game.players.length - order.indexOf(0) : 1 + game.players.filter((p) => !p.lost && p !== me && p.life > me.life).length;
    const r = {
      i, seed, error, rounds, won: game.winner === me, place,
      killRound: opts.goldfish ? (game.players[1].lost ? st.kills.find((k) => k.p === 1)?.round ?? rounds : null) : null,
      cmdrRound: st.cmdrCast[0] ?? null,
      cast: st.cast.filter((c) => c.p === 0).map((c) => c.name),
      stuck: me.hand.map((c) => c.def.name),
      lands: st.lands[0] || [],
      lostTo: me.lost ? (st.kills.find((k) => k.p === 0)?.why || '') : '',
      dmg: st.dmg[0] || 0,
    };
    results.push(r);
    opts.onGame?.(r, i);
    await new Promise((res) => setTimeout(res, 0)); // let progress messages through
  }
  return summarise(results, opts);
}

export function summarise(results, opts = {}) {
  const n = results.length || 1;
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const wins = results.filter((r) => r.won);
  const cmdr = results.map((r) => r.cmdrRound).filter((x) => x != null);
  const kill = results.map((r) => r.killRound).filter((x) => x != null);
  const screw = results.filter((r) => (r.lands[4] ?? 99) < 3).length;
  const flood = results.filter((r) => (r.lands[7] ?? 0) >= 9).length;
  // Card impact: how often a card was cast, and the win rate in games where it was.
  const cardStats = new Map();
  for (const r of results) for (const name of new Set(r.cast)) { const c = cardStats.get(name) || { name, games: 0, wins: 0 }; c.games++; if (r.won) c.wins++; cardStats.set(name, c); }
  const stuck = new Map();
  for (const r of results) for (const name of r.stuck) stuck.set(name, (stuck.get(name) || 0) + 1);
  const base = wins.length / n;
  const cards = [...cardStats.values()].map((c) => ({ ...c, rate: c.wins / c.games, lift: c.wins / c.games - base }));
  const hist = {};
  for (const k of kill) hist[k] = (hist[k] || 0) + 1;
  return {
    games: results.length, goldfish: !!opts.goldfish,
    winRate: (100 * wins.length) / n,
    avgPlace: avg(results.map((r) => r.place)),
    avgWinRound: avg(wins.map((r) => r.rounds)),
    avgRounds: avg(results.map((r) => r.rounds)),
    cmdrCastRate: (100 * cmdr.length) / n, avgCmdrRound: avg(cmdr),
    avgKillRound: avg(kill), killHist: hist, noKill: results.filter((r) => opts.goldfish && r.killRound == null).length,
    screwRate: (100 * screw) / n, floodRate: (100 * flood) / n,
    mostCast: cards.sort((a, b) => b.games - a.games).slice(0, 12),
    bestCards: cards.filter((c) => c.games >= Math.max(2, n * 0.15)).sort((a, b) => b.lift - a.lift).slice(0, 8),
    deadCards: [...stuck].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, k]) => ({ name, games: k })),
    errors: results.filter((r) => r.error).map((r) => r.error),
    results,
  };
}
