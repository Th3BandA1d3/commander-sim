// Quick buttons for a "Manual step": even when the game can't do a whole sentence, it can often spot simple pieces
// in it ("draw a card", "create a Treasure token", "put a +1/+1 counter on ~", "gain 3 life") and offer each as a
// one-tap button. The player still decides what applies (conditions, "for each …" counts); the buttons only save
// trips through the menus. Only actions that need no target or choice are offered, so tapping one can't stall the game.
import { parseEffectText } from './cards.js';
import { explainEffect } from './ui/explain.js';

// Effect types that are safe to run straight away: no targets, no choices, no hidden information.
const SAFE = new Set(['draw', 'token', 'gainLife', 'loseLife', 'counters', 'mill', 'addMana', 'energy', 'monarch', 'proliferate', 'incubate', 'tap', 'untap', 'kwCounter']);
const okWho = (e) => {
  if (e.target) return false;
  if (e.type === 'counters' || e.type === 'kwCounter' || e.type === 'tap' || e.type === 'untap') return e.who === 'self';
  if (e.type === 'damage' || e.type === 'loseLife') return !e.who || ['you', 'eachOpponent', 'each'].includes(e.who);
  if (e.type === 'draw' || e.type === 'mill' || e.type === 'gainLife') return !e.who || ['you', 'each', 'eachOpponent'].includes(e.who);
  return true;
};

// Pieces of one manual-step text: whole sentences, then the parts around "then" / "and" / ", ", with conditions
// ("if …,") and "you may" taken off, since the player is the judge of those.
export function pieces(text) {
  const out = [];
  for (let s of String(text || '').split(/(?<=[.;])\s+/)) {
    s = s.replace(/\(.*?\)/g, '').trim();
    // "Each player loses 1 life and draws a card": the second half keeps the subject.
    const subj = (/^(each player|each opponent|target player|you) /i.exec(s.replace(/^(?:if|when) [^,]+, /i, '')) || [])[1];
    const parts = [s, ...s.split(/,? then |, and |\. | and (?=(?:you )?(?:draws?|creates?|gains?|loses?|puts?|mills?|scry|adds?)\b)|, /i)
      .map((p) => (subj && /^(?:draws|gains|loses|mills|creates|puts) /i.test(p.trim()) ? `${subj} ${p.trim()}` : p))];
    for (let p of parts) {
      p = p.trim().replace(/ if (?:an? |you |that |it |~ )[^,]+$/i, '').replace(/^(?:if|when|as long as|unless) [^,]+, /i, '').replace(/^(?:then |and )/i, '').replace(/^you may /i, '').replace(/ for each .+$/i, '').replace(/,? where x is .+$/i, '').replace(/[.;]$/, '').trim();
      if (p.length > 3) out.push(p);
    }
  }
  return [...new Set(out)];
}

// Up to `max` buttons: { label, effect }.
export function quickActions(texts, max = 4) {
  const seen = new Set(); const out = [];
  for (const t of texts || []) for (const p of pieces(t)) {
    let r; try { r = parseEffectText(p); } catch { continue; }
    if (r.unhandled.length || r.effects.length !== 1) continue;
    const e = r.effects[0];
    if (!(SAFE.has(e.type) || e.type === 'damage') || e.cond || e.xCount || e.n === 'x' || !okWho(e)) continue;
    const label = quickLabel(e);
    if (seen.has(label)) continue;
    seen.add(label); out.push({ label, effect: e });
    if (out.length >= max) return out;
  }
  return out;
}

// Short button text ("Draw 1", "Treasure token", "+1/+1 counter", "Gain 3 life").
export function quickLabel(e) {
  const n = e.n === 'a' || e.n === 'an' || e.n == null ? 1 : e.n;
  switch (e.type) {
    case 'draw': return e.who === 'each' ? `Everyone draws ${n}` : e.who === 'eachOpponent' ? `Opponents draw ${n}` : `Draw ${n}`;
    case 'token': return `${n > 1 ? `${n}× ` : ''}${e.p ? `${e.p}/${e.t} ` : ''}${e.name || e.kind || ''} token`.replace(/\s+/g, ' ').replace(/ token token$/i, ' token');
    case 'gainLife': return e.who === 'each' ? `Everyone gains ${n}` : `Gain ${n} life`;
    case 'loseLife': return e.who === 'eachOpponent' ? `Opponents lose ${n}` : e.who === 'each' ? `Everyone loses ${n}` : `Lose ${n} life`;
    case 'damage': return e.who === 'eachOpponent' ? `${n} damage to each opponent` : e.who === 'each' ? `${n} damage to everyone` : `${n} damage to you`;
    case 'counters': return `+1/+1 counter${n > 1 ? ` ×${n}` : ''} on it`;
    case 'kwCounter': return `${e.kw} counter on it`;
    case 'mill': return `Mill ${n}`;
    default: { const s = explainEffect(e); return s[0].toUpperCase() + s.slice(1, 40); }
  }
}
