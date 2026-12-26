import { HOLIDAYS, holidayOn } from './holidays.js';
// Achievements: small goals checked at the end of each game. Stored per device.
const KEY = 'edhsim.ach.v1';

// ctx: { g, me, won, goldfish, sparring, rounds, opps: [{ diff }], gamesPlayed, gauntletRound (0-based, Gauntlet games only) }
export const ACHIEVEMENTS = [
  { id: 'first-win', icon: '🏆', name: 'First win', desc: 'Win a game against AI opponents.', test: (c) => c.won && !c.goldfish },
  { id: 'gauntlet-3', icon: '🛡️', name: 'Gauntlet runner', desc: "Win round 3 of a Gauntlet (Three's a crowd).", test: (c) => c.won && c.gauntletRound >= 2 },
  { id: 'gauntlet-champ', icon: '🐉', name: 'Gauntlet champion', desc: 'Beat the Boss table and finish a Gauntlet.', test: (c) => c.won && c.gauntletRound >= 4 },
  { id: 'full-table', icon: '👑', name: 'King of the table', desc: 'Win against three AI opponents.', test: (c) => c.won && c.opps.length >= 3 },
  { id: 'giant-slayer', icon: '⚔️', name: 'Giant slayer', desc: 'Win against three Hard AI opponents.', test: (c) => c.won && c.opps.length >= 3 && c.opps.every((o) => o.diff === 'hard') },
  { id: 'speed-7', icon: '🐟', name: 'Fish fry', desc: 'Kill the goldfish by round 7.', test: (c) => c.won && c.goldfish && !c.sparring && c.rounds <= 7 },
  { id: 'speed-5', icon: '⚡', name: 'Lightning fast', desc: 'Kill the goldfish by round 5.', test: (c) => c.won && c.goldfish && c.rounds <= 5 },
  { id: 'spar-win', icon: '🥊', name: 'Sparring champion', desc: 'Beat the Sparring partner.', test: (c) => c.won && c.sparring },
  { id: 'spar-fast', icon: '🥇', name: 'Knockout', desc: 'Beat the Sparring partner by round 8.', test: (c) => c.won && c.sparring && c.rounds <= 8 },
  { id: 'cmdr-kill', icon: '🗡️', name: "Commander's wrath", desc: 'Knock a player out with 21 commander damage.', test: (c) => kills(c).some((k) => k.why === '21 commander damage') },
  { id: 'poison', icon: '☣️', name: 'Toxic', desc: 'Knock a player out with poison counters.', test: (c) => kills(c).some((k) => k.why === '10 poison counters') },
  { id: 'mill', icon: '📚', name: 'Out of pages', desc: 'An opponent loses by drawing from an empty library.', test: (c) => c.g.stats.kills.some((k) => k.p !== c.me.index && k.why === 'drew from an empty library') && c.won },
  { id: 'tokens-20', icon: '🪙', name: 'Army of one', desc: 'Create 20 or more tokens in one game.', test: (c) => tokens(c) >= 20 },
  { id: 'tokens-60', icon: '🐜', name: 'Token flood', desc: 'Create 60 or more tokens in one game.', test: (c) => tokens(c) >= 60 },
  { id: 'big-hit', icon: '💥', name: 'Alpha strike', desc: 'Deal 20 or more combat damage in one turn.', test: (c) => (c.g.stats.bigHit?.[c.me.index] || 0) >= 20 },
  { id: 'huge-hit', icon: '☄️', name: 'Overkill', desc: 'Deal 40 or more combat damage in one turn.', test: (c) => (c.g.stats.bigHit?.[c.me.index] || 0) >= 40 },
  { id: 'clutch', icon: '😅', name: 'Living on the edge', desc: 'Win with 5 or less life.', test: (c) => c.won && c.me.life <= 5 },
  { id: 'healthy', icon: '💚', name: 'Picture of health', desc: 'Finish a game with 60 or more life.', test: (c) => c.me.life >= 60 && !c.me.lost },
  { id: 'recast', icon: '🔁', name: 'Persistent leader', desc: 'Cast your commander three times in one game.', test: (c) => Object.values(c.me.commanderCasts || {}).some((n) => n >= 3) },
  { id: 'regular', icon: '🎲', name: 'Regular', desc: 'Play 10 games.', test: (c) => c.gamesPlayed >= 10 },
  { id: 'veteran', icon: '🎖️', name: 'Veteran', desc: 'Play 50 games.', test: (c) => c.gamesPlayed >= 50 },
  // v1.175: one challenge for each holiday look; it can only be earned on the real days.
  ...HOLIDAYS.map((x) => ({ ...x.challenge, test: (c) => c.won && !c.goldfish && holidayOn(c.now || new Date())?.id === x.id })),
];
const kills = (c) => c.g.stats.kills.filter((k) => k.by === c.me.index && k.p !== c.me.index);
const tokens = (c) => c.g.stats.tokens?.[c.me.index] || 0;

export function unlocked() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }

// Returns the achievements newly earned by this game.
export function checkAchievements(ctx) {
  const have = unlocked(); const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (have[a.id]) continue;
    let ok = false; try { ok = !!a.test(ctx); } catch { ok = false; }
    if (ok) { have[a.id] = Date.now(); fresh.push(a); }
  }
  if (fresh.length) try { localStorage.setItem(KEY, JSON.stringify(have)); } catch { /* storage full or blocked */ }
  return fresh;
}
