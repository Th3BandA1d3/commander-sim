// v1.191: the Dictionary screen (words and search are in js/dictionary.js). Opens over a game without touching it.
import { sheet, h, manaSymbols } from './dom.js';
import { dictionary, searchDictionary, wordsOn, wordsOnCard, findWords, KINDS } from '../dictionary.js';

const PAGE = 40; // entries drawn at a time, so a phone doesn't build 800 rows at once
const LABEL = Object.fromEntries(KINDS.map(([k, , one]) => [k, one]));
const entry = (e) => `<div class="dictrow"><dt>${h(e.n)} <small>${LABEL[e.k]}</small></dt><dd>${e.html ? e.t : manaSymbols(h(e.t))}</dd></div>`;

// cards: what the player can see right now ({ text, subtypes }), for the "In this game" tab. Leave it out outside a game.
// over: open on top of the full-size card preview (js/ui/hold.js); closing it goes back to the card.
export function openDictionary({ cards = null, query = '', over = false } = {}) {
  const here = cards ? wordsOn(cards) : [];
  const tabs = [...(here.length ? [['here', 'In this game']] : []), ['all', 'All'], ...KINDS.map(([k, many]) => [k, many])];
  let tab = here.length ? 'here' : 'all'; let shown = PAGE;
  const s = sheet(`<div class="dict"><div class="dicthead"><h3>📖 Dictionary</h3>
    <input type="search" class="gsearch" placeholder="Search: upkeep, scry, Naya, Elf…" aria-label="Search the dictionary" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
    <div class="gchips" role="tablist">${tabs.map(([k, t]) => `<button class="chip" role="tab" data-tab="${k}">${t}</button>`).join('')}</div></div>
    <div class="dictbody"><p class="hint" data-info aria-live="polite"></p><dl class="gloss dictlist"></dl><button class="btn ghost" data-more hidden>Show more</button></div></div>`, { tall: true });
  s.el.classList.add('dictsheet'); if (over) s.el.parentElement.classList.add('over');
  const $ = (q) => s.el.querySelector(q); const input = $('input'); input.value = query;
  const draw = () => {
    const q = input.value.trim(); let kind = tab === 'all' || tab === 'here' ? null : tab;
    // Typing searches everything when the open tab is "In this game" or has no match, so a word is never "missing" because of a tab.
    let r = searchDictionary(q, { kind, list: tab === 'here' && !q ? here : dictionary() }); let wide = tab === 'here' && !!q;
    if (q && kind && (!r.hits.length || r.near)) { const all = searchDictionary(q); if (all.hits.length) { r = all; wide = true; } }
    const { hits, near } = r;
    s.el.querySelectorAll('[data-tab]').forEach((b) => { const on = b.dataset.tab === (q && wide ? 'all' : tab); b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $('[data-info]').textContent = !hits.length ? 'Nothing matches that. Try a shorter word.' : near ? 'No exact match. Did you mean:' : q ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : tab === 'here' ? 'Words on the cards you can see right now.' : tab === 'step' ? 'A turn, in order.' : tab === 'color' ? 'What players call each mix of colors.' : `${hits.length} words`;
    $('.dictlist').innerHTML = hits.slice(0, shown).map(entry).join('');
    $('[data-more]').hidden = hits.length <= shown;
  };
  input.oninput = () => { shown = PAGE; draw(); $('.dictbody').scrollTop = 0; };
  input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { e.stopPropagation(); s.close(); } };
  $('.gchips').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; shown = PAGE; input.value = ''; draw(); $('.dictbody').scrollTop = 0; };
  $('[data-more]').onclick = () => { shown += PAGE * 2; draw(); };
  draw();
  return s;
}

// Rules text with its dictionary words as buttons.
export function linkText(text, name) {
  text = String(text || ''); let out = ''; let at = 0; const show = (x) => manaSymbols(h(x)).replace(/\n/g, '<br>');
  for (const w of findWords(text, name)) { out += show(text.slice(at, w.at)) + `<button type="button" class="wordlink" data-word="${h(w.e.n)}">${show(text.slice(w.at, w.at + w.len))}</button>`; at = w.at + w.len; }
  return out + show(text.slice(at));
}
// A type line with its creature types (and Aura, Equipment, Vehicle, Saga) as buttons: only the words after the dash.
export function linkType(line) {
  return String(line || '').split(' // ').map((half) => {
    const [left, right] = half.split(/ — /); if (!right) return h(half);
    return `${h(left)} — ${right.split(/(Time Lord|\s+)/).map((w) => { const e = w.trim() && wordsOnCard({ text: '', subtypes: [w] })[0]; return e ? `<button type="button" class="wordlink" data-word="${h(e.n)}">${h(w)}</button>` : h(w); }).join('')}`;
  }).join(' // ');
}
