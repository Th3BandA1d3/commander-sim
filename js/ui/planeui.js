// Planechase mode on the game screen: the plane strip above the log line, and the sheet it opens.
// The strip is drawn by the app. The sheet also shows the real card picture from Scryfall when the phone is online,
// with the card's text underneath either way. Nothing shows when Planechase is off.
import { h } from './dom.js';
import { PLANECHASE_RULES, planeById } from '../data/planes.js';
import { currentPlane, rollCost, DIE_FACES } from '../planechase.js';

const FACE = { planeswalk: { icon: '✦', word: 'Planeswalk' }, chaos: { icon: '✺', word: 'Chaos' }, blank: { icon: '▢', word: 'Blank' } };
const lastRoll = (g) => {
  const l = g.planechase?.last; if (!l) return '';
  const who = g.players[l.p]; const f = FACE[l.face] || FACE.blank;
  return `<span class="pl-last pl-${l.face}" title="${h(who ? who.name : '')} rolled ${f.word}">${f.icon} ${f.word}</span>`;
};
const txt = (s) => h(s).replace(/\n/g, '<br>');

export function planeHtml(g) {
  if (!g.settings?.planechase) return '';
  const p = currentPlane(g);
  if (!p) return `<button class="plane-strip idle" data-ui="plane"><span class="pl-tag">PLANE</span><span class="pl-body"><b>Planechase</b><small>The first plane turns up as the game begins</small></span></button>`;
  const where = p.kind === 'phenomenon' ? 'Phenomenon' : p.world || 'Plane';
  return `<button class="plane-strip" data-ui="plane" data-plane="${h(p.id)}" aria-label="Plane: ${h(p.name)}, ${h(where)}. ${h(p.short)}. Tap for the whole card.">`
    + `<span class="pl-tag">PLANE</span><span class="pl-body"><b>${h(p.name)} <em>${h(where)}</em></b><small>${h(p.short)}</small></span>${lastRoll(g)}</button>`;
}

export function planeSheetHtml(g, me = null) {
  const pc = g.planechase; const p = currentPlane(g);
  const img = p ? `<div class="plane-pic"><img class="plane-img" loading="lazy" alt="" title="Tap to turn the picture" src="https://api.scryfall.com/cards/named?exact=${encodeURIComponent(p.name)}&amp;format=image&amp;version=normal" onclick="this.classList.toggle('flip')" onerror="this.remove()"></div>` : '';
  const now = p
    ? `<div class="plane-card${p.kind === 'phenomenon' ? ' phen' : ''}">${img}<h4>${h(p.name)}</h4><p class="hint">${p.kind === 'phenomenon' ? 'Phenomenon' : `Plane — ${h(p.world || '')}`}</p><p>${txt(p.text)}</p></div>`
    : '<p class="hint">The first plane turns up as the game begins.</p>';
  const ctl = g.activePlayer?.();
  const cost = pc?.cur ? rollCost(g) : 0;
  const die = `<p class="plane-die">${DIE_FACES.map((f) => `<span class="pl-face pl-${f}" title="${FACE[f].word}">${FACE[f].icon}</span>`).join('')}</p>
    <p class="hint">One face planeswalks, one is chaos, four are blank. ${ctl ? `${h(ctl === me ? 'Your' : `${ctl.name}'s`)} next roll this turn: ${cost ? `{${cost}}` : 'free'}.` : ''}</p>`;
  const last = pc?.last ? `<p>Last roll: ${h(g.players[pc.last.p]?.name || '')}, ${FACE[pc.last.face]?.word || ''}.</p>` : '';
  const seen = pc?.seen?.length ? `<h4>Been to</h4><p class="plane-seen">${pc.seen.map((id) => h(planeById(id)?.name || id)).join(' → ')}</p>` : '';
  const deck = pc ? `<p class="hint">${pc.deck.length} cards left in the planar deck. A plane you leave goes to the bottom.</p>` : '';
  return `<h3>Planechase</h3>${now}${die}${last}${seen}${deck}
    <details class="bounty-rules"><summary>How Planechase works</summary><ol>${PLANECHASE_RULES.map((r) => `<li>${h(r)}</li>`).join('')}</ol></details>`;
}
