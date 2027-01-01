// Post-game recap: MVP card, biggest turn, damage to and from each player, and a shareable summary.
// Pure data in, data out, so it can be tested without the UI.

import { bountyById } from './data/bounties.js';
import { planeById } from './data/planes.js';
import { schemeById } from './data/schemes.js';

const top = (obj) => Object.entries(obj || {}).sort((a, b) => b[1] - a[1])[0] || null;

export function buildRecap(g, me, winner) {
  const st = g.stats || {};
  const i = me.index;
  const rounds = Math.max(0, ...g.players.map((p) => p.turnsTaken || 0));
  // MVP: the card of yours that dealt the most damage; else the spell you cast most; else your commander.
  let mvp = null;
  const bySrc = top(st.bySource?.[i]);
  if (bySrc && bySrc[1] > 0) mvp = { name: bySrc[0], why: `dealt ${bySrc[1]} damage` };
  if (!mvp) {
    const counts = {};
    for (const c of st.cast || []) if (c.p === i) counts[c.name] = (counts[c.name] || 0) + 1;
    const t = top(counts);
    if (t) mvp = { name: t[0], why: t[1] > 1 ? `cast ${t[1]} times` : 'your key spell' };
  }
  if (!mvp) { const cm = me.command?.concat(me.battlefield || []).find((c) => c.isCommander); if (cm) mvp = { name: cm.def.name, why: 'your commander' }; }
  const bt = top(st.turnDmg?.[i]);
  const bigTurn = bt && bt[1] > 0 ? { round: +bt[0], dmg: bt[1] } : null;
  const others = g.players.filter((p) => p !== me && !p.goldfish);
  const vs = others.map((p) => ({ name: p.name, deckName: p.deckName, color: p.color, dealt: st.dmgTo?.[i]?.[p.index] || 0, taken: st.dmgTo?.[p.index]?.[i] || 0, style: p.ctrl?.style ? { icon: p.ctrl.style.icon, label: p.ctrl.style.label } : null, out: !!p.lost }));
  const goldfish = g.players.find((p) => p.goldfish);
  if (goldfish) vs.push({ name: goldfish.name, deckName: '', dealt: st.dmgTo?.[i]?.[goldfish.index] || 0, taken: 0, out: !!goldfish.lost });
  const kills = (st.kills || []).filter((k) => k.by === i).length;
  // Bounty mode: who captured which Bounties (only when Bounties were on and the first one was revealed).
  const bounties = g.bounty?.started ? g.players.filter((p) => !p.goldfish).map((p) => ({ name: p.name, color: p.color, me: p === me, caught: g.bounty.caught.filter((c) => c.p === p.index).map((c) => bountyById(c.id)?.name).filter(Boolean) })) : null;
  // Planechase mode: the planes the game went to, in order (phenomena left out).
  const planes = g.planechase?.seen?.length ? g.planechase.seen.map(planeById).filter((p) => p?.kind === 'plane').map((p) => p.name) : null;
  // Archenemy mode: the schemes the archenemy set in motion, in order.
  const schemes = g.archenemy?.seen?.length ? g.archenemy.seen.map(schemeById).filter(Boolean).map((s) => s.name) : null;
  // Oathbreaker mode: how often my Signature Spell was cast.
  const sigCasts = (st.cast || []).filter((c) => c.p === i && c.sig); const signature = sigCasts.length ? { name: sigCasts[0].name, n: sigCasts.length } : null;
  const won = winner === me;
  const result = won ? 'Won' : winner ? `Lost to ${winner.name}` : 'Game over';
  const lines = [
    `Commander Realms — ${result} in ${rounds} round${rounds === 1 ? '' : 's'}`,
    `Deck: ${me.deckName || 'my deck'}`,
    mvp ? `MVP: ${mvp.name} (${mvp.why})` : null,
    bigTurn ? `Biggest turn: round ${bigTurn.round}, ${bigTurn.dmg} damage` : null,
    `Damage dealt: ${st.dmg?.[i] || 0}${kills ? ` · knocked out ${kills}` : ''}`,
    ...vs.map((v) => `  vs ${v.name}${v.deckName ? ` (${v.deckName})` : ''}: dealt ${v.dealt}, took ${v.taken}${v.out ? ' — out' : ''}`),
    bounties ? `Bounties captured: ${bounties.map((x) => `${x.name} ${x.caught.length}`).join(' · ')}` : null,
    planes ? `Planes visited: ${planes.length > 8 ? `${planes.slice(0, 7).join(' → ')} → … → ${planes.at(-1)} (${planes.length})` : planes.join(' → ')}` : null,
    signature ? `Signature Spell: ${signature.name}, cast ${signature.n} time${signature.n === 1 ? '' : 's'}` : null,
    schemes ? `Schemes set in motion: ${schemes.length > 6 ? `${schemes.slice(0, 5).join(', ')}, … and ${schemes.length - 5} more` : schemes.join(', ')}` : null,
  ].filter(Boolean);
  return { won, rounds, mvp, bigTurn, vs, kills, bounties, planes, schemes, signature, text: lines.join('\n') };
}
