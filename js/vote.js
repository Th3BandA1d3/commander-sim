// Voting (701.38): starting with a player and going in turn order, each player votes for one of the choices;
// some players vote more than once (extraVotes). Built behind SYSTEMS.voting (js/systems.js) — no card uses it until
// the system's release step (docs/systems-plan.md, step 1d).
export const choiceName = (c) => (c == null ? 'nothing' : typeof c === 'string' ? c[0].toUpperCase() + c.slice(1) : c.def?.name || c.name || c.label || String(c));

// opts: { choices, voters (players, in voting order; default: everyone from `starter` in turn order),
//         starter, extraVotes ({ [player index]: n }), pick(voter, choices, votesSoFar) → choice, source }
// Returns { votes: [{ voter, choice }], tally: [{ choice, n }], most, winners } — winners are every choice with the
// most votes (a tie gives several), in the order the choices were given.
export async function runVote(g, opts = {}) {
  const choices = [...(opts.choices || [])]; const out = { votes: [], tally: choices.map((choice) => ({ choice, n: 0 })), most: 0, winners: [] };
  if (!choices.length) return out;
  const starter = opts.starter || g.activePlayer();
  const at = Math.max(0, g.players.indexOf(starter)); const voters = (opts.voters || [...g.players.slice(at), ...g.players.slice(0, at)]).filter((q) => q && !q.lost); // "starting with you", then in turn order
  const extra = opts.extraVotes || {};
  const pick = opts.pick || (async (voter, cs, sofar) => (voter.ctrl?.chooseVote ? voter.ctrl.chooseVote(g, voter, cs, sofar, opts.source) : cs[0]));
  for (const voter of voters) {
    const times = 1 + Math.max(0, extra[voter.index] || 0);
    for (let i = 0; i < times; i++) {
      let choice = await pick(voter, choices, out.votes.slice());
      if (!choices.includes(choice)) choice = choices[0]; // a vote is always for one of the choices
      out.votes.push({ voter, choice }); out.tally.find((t) => t.choice === choice).n++;
      g.log(`${voter.name} votes for ${choiceName(choice)}.`);
    }
  }
  out.most = Math.max(...out.tally.map((t) => t.n));
  out.winners = out.tally.filter((t) => t.n === out.most && t.n > 0).map((t) => t.choice);
  g.log(`Votes: ${out.tally.map((t) => `${choiceName(t.choice)} ${t.n}`).join(', ')} — ${out.winners.length > 1 ? `tied: ${out.winners.map(choiceName).join(' and ')}` : `${choiceName(out.winners[0])} wins`}.`);
  return out;
}
