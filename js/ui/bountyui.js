// Bounty mode on the game screen: the small wanted poster above the log line, and the sheet it opens.
// The poster is drawn by the app (no card art). It shows nothing when Bounties are off.
import { h } from './dom.js';
import { BOUNTY_REWARDS, BOUNTY_RULES, bountyById } from '../data/bounties.js';
import { bountyTally } from '../bounty.js';

const stars = (level) => `<span class="bp-stars" aria-label="Reward level ${level} of 4">${[1, 2, 3, 4].map((i) => (i <= level ? '★' : '☆')).join('')}</span>`;
const rewardShort = (level) => ({ 1: '1 Treasure', 2: '2 Treasures', 3: '2 Treasures or a card', 4: '2 Treasures + a card' }[level] || '');

export function posterHtml(g) {
  if (!g.settings?.bounties) return '';
  const b = g.bounty;
  if (!b?.started) return `<button class="bounty-poster idle" data-ui="bounty"><span class="bp-tag">WANTED</span><span class="bp-body"><b>Bounties start on round 3</b><small>Tap to see how they work</small></span></button>`;
  if (!b.cur) {
    const last = b.caught[b.caught.length - 1]; const def = last && bountyById(last.id); const who = last && g.players[last.p];
    return `<button class="bounty-poster done" data-ui="bounty"><span class="bp-tag">WANTED</span><span class="bp-body"><b>${def ? h(def.name) : 'No Bounty right now'}</b><small>${who ? `Captured by ${h(who.name)}. A new Bounty is revealed next turn.` : 'A new Bounty is revealed next turn.'}</small></span>${def ? '<span class="bp-stamp">CAPTURED</span>' : ''}</button>`;
  }
  const def = bountyById(b.cur);
  return `<button class="bounty-poster" data-ui="bounty" aria-label="Wanted: ${h(def.name)}. ${h(def.short)}. Reward: ${rewardShort(b.level)}."><span class="bp-tag">WANTED</span><span class="bp-body"><b>${h(def.name)}</b><small>${h(def.short)}</small></span><span class="bp-reward">${stars(b.level)}<small>${rewardShort(b.level)}</small></span></button>`;
}

export function bountySheetHtml(g) {
  const b = g.bounty; const def = b?.cur ? bountyById(b.cur) : null;
  const now = def
    ? `<div class="bounty-card"><span class="bp-tag">WANTED</span><h4>${h(def.name)}</h4><p>${h(def.text)}</p>${def.note ? `<p class="hint">${h(def.note)}</p>` : ''}<p class="bp-level">${stars(b.level)} Level ${b.level}: ${h(BOUNTY_REWARDS[b.level].text)}</p></div>`
    : `<p class="hint">${b?.started ? 'No Bounty is on offer right now. The next one is revealed as the next turn begins.' : "The first Bounty is revealed as the starting player's third turn begins."}</p>`;
  const ladder = `<table class="keys bounty-ladder">${[1, 2, 3, 4].map((l) => `<tr class="${def && b.level === l ? 'on' : ''}"><td>${stars(l)}</td><td>${h(BOUNTY_REWARDS[l].text)}</td></tr>`).join('')}</table>
    <p class="hint">A Bounty nobody captures goes up one level as the next turn begins, up to level 4.</p>`;
  const tally = bountyTally(g);
  const caught = b?.caught?.length
    ? `<h4>Captured so far</h4><ul class="bounty-caught">${g.players.map((p) => `<li><b style="color:${p.color || 'inherit'}">${h(p.name)}</b> ${tally[p.index] || 0}${(b.caught.filter((c) => c.p === p.index).map((c) => bountyById(c.id)?.name).filter(Boolean).length) ? ` <small>(${b.caught.filter((c) => c.p === p.index).map((c) => h(bountyById(c.id)?.name || '')).join(', ')})</small>` : ''}</li>`).join('')}</ul>`
    : '';
  const pile = b?.started ? `<p class="hint">${b.pile.length} face down · ${b.out.length} captured and set aside. When the pile runs out, it's a jailbreak: every captured Bounty is shuffled back in.</p>` : '';
  return `<h3>Bounties</h3>${now}${ladder}${caught}${pile}
    <details class="bounty-rules"><summary>How Bounties work</summary><ol>${BOUNTY_RULES.map((r) => `<li>${h(r)}</li>`).join('')}</ol>
    <p class="hint">Only the player whose turn it is can capture, checked at the beginning of their end step, once per turn.</p></details>`;
}
