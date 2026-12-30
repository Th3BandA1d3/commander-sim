// Archenemy mode on the game screen: the scheme strip above the log line, the sheet it opens, and the big name flash when a scheme is set in motion.
// The strip is drawn by the app. The sheet also shows the real card picture from Scryfall when the phone is online, with the card's text
// underneath either way. Nothing shows when Archenemy is off.
import { h } from './dom.js';
import { ARCHENEMY_RULES, schemeById } from '../data/schemes.js';
import { archenemyOf, currentScheme } from '../archenemy.js';

const txt = (s) => h(s).replace(/\n/g, '<br>');

export function schemeHtml(g) {
  const boss = archenemyOf(g); if (!boss) return '';
  const s = currentScheme(g);
  if (!s) return `<button class="scheme-strip idle" data-ui="scheme"><span class="sc-tag">SCHEME</span><span class="sc-body"><b>Archenemy: ${h(boss.name)}</b><small>A scheme is set in motion each turn of the archenemy's</small></span></button>`;
  return `<button class="scheme-strip" data-ui="scheme" data-scheme="${h(s.id)}" aria-label="Scheme: ${h(s.name)}. ${h(s.short)}. Tap for the whole card.">`
    + `<span class="sc-tag">SCHEME</span><span class="sc-body"><b>${h(s.name)}</b><small>${h(s.short)}</small></span></button>`;
}

// The big flash in the middle of the screen as a scheme is set in motion.
export function schemeRevealHtml(id) {
  const s = schemeById(id); if (!s) return '';
  return `<div class="scheme-reveal" role="status" aria-live="polite"><small>A scheme is set in motion</small><b>${h(s.name)}</b><span>${h(s.short)}</span></div>`;
}

export function schemeSheetHtml(g, me = null) {
  const ae = g.archenemy; const boss = archenemyOf(g); const s = currentScheme(g);
  const img = s ? `<div class="scheme-pic"><img class="scheme-img" loading="lazy" alt="" src="https://api.scryfall.com/cards/named?exact=${encodeURIComponent(s.name)}&amp;format=image&amp;version=normal" onerror="this.remove()"></div>` : '';
  const who = boss ? (boss === me ? 'You are the archenemy' : `${h(boss.name)} is the archenemy`) : '';
  const now = s
    ? `<div class="scheme-card">${img}<h4>${h(s.name)}</h4><p class="hint">Scheme, set in motion on turn ${g.turn}</p><p>${txt(s.text)}</p></div>`
    : `<p class="hint">The archenemy sets the first scheme in motion in their first main phase.</p>`;
  const seen = ae?.seen?.length ? `<h4>Set in motion so far</h4><ol class="scheme-seen">${ae.seen.map((id) => `<li>${h(schemeById(id)?.name || id)}</li>`).join('')}</ol>` : '';
  const left = ae ? `<p class="hint">${ae.deck.length} schemes in the scheme deck. A scheme goes to the bottom after it's set in motion.</p>` : '';
  return `<h3>Archenemy</h3><p>${who}.</p>${now}${seen}${left}
    <details class="bounty-rules"><summary>How Archenemy works</summary><ol>${ARCHENEMY_RULES.map((r) => `<li>${h(r)}</li>`).join('')}</ol></details>`;
}
