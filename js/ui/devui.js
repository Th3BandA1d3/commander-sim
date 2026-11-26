// Dev menu screens: the list of text that wasn't automated, the rule-fix editor and the export.
import { $, h, sheet, toast, download } from './dom.js';
import { parseEffectText, makeDef } from '../cards.js';
import { TEMPLATES, TRIGGERS, CONDITIONS, COUNTS, STATICS, COST_PARTS, buildCost, wildcardFix, setPreviewFix, normRule, fixFor, localFixes, saveLocalFixes, upsertFix, listFound, saveFound, shippedFixes, exportBundle, APP_VERSION, devOn, setDev } from '../devfixes.js';

const REPO = 'Th3BandA1d3/commander-sim';

// Check replacement text sentence by sentence: returns { ok, html }.
function check(text, level) {
  const t = text.trim();
  if (!t) return { ok: true, html: '✓ The text will be <b>ignored</b> (no effect).' };
  if (level === 'sentence') {
    const sents = t.split(/(?<=\.)\s+/).filter(Boolean);
    const rows = sents.map((x) => { const r = parseEffectText(x, 2); const ok = !r.unhandled.length && r.effects.length; return { ok, html: `${ok ? '✓' : '✗'} <i>${h(x)}</i>${ok ? ` → ${r.effects.map((e) => `<code>${h(e.type)}${e.cond ? ' (if)' : ''}${e.xCount ? ' ×' : ''}</code>`).join(' ')}` : ' — not understood'}` }; });
    return { ok: rows.every((r) => r.ok), html: rows.map((r) => `<div>${r.html}</div>`).join('') };
  }
  const lines = t.split(/\n+/).filter(Boolean);
  const rows = lines.map((line) => {
    const d = makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: line.replace(/~/g, 'Test Card'), oracle_id: 'dev:' + line, cmc: 2, color_identity: [], power: '2', toughness: '2' });
    const un = [...d.unhandledStatic, ...d.triggers.flatMap((x) => x.unhandled), ...d.activated.flatMap((a) => [...(a.unhandled || []), ...(a.cost?.unhandled ? ['cost: ' + a.cost.raw] : [])]), ...(d.spell?.unhandled || [])];
    const got = [...d.triggers.map((x) => `trigger <code>${h(x.on?.[0]?.event || '?')}</code> → ${x.effects.map((e) => `<code>${h(e.type)}</code>`).join(' ')}`), ...d.activated.map((a) => `${a.fromGy ? 'graveyard ' : ''}ability → ${(a.effects || []).map((e) => `<code>${h(e.type)}</code>`).join(' ')}`), ...d.mana.map(() => 'mana ability'), ...d.statics.map((x) => `static <code>${h(x.kind)}</code>`), ...[...d.keywords].map((k) => `keyword <code>${h(k)}</code>`), ...(d.entersTapped ? ['enters tapped'] : []), ...(d.etbCounters ? ['enters with counters'] : [])];
    const ok = !un.length && got.length;
    return { ok, html: `${ok ? '✓' : '✗'} <i>${h(line)}</i>${ok ? ` → ${got.join('; ')}` : ` — not understood${un.length ? `: ${h(un.join(' '))}` : ''}`}` };
  });
  return { ok: rows.every((r) => r.ok), html: rows.map((r) => `<div>${r.html}</div>`).join('') };
}

// Automatic suggestions: simplify the original wording until the game understands it.
const SIMPLIFY = [
  ['drops the "if …" condition', (s) => s.replace(/^if [^,]+, /i, '').replace(/, if [^,.]+/i, '')],
  ['uses 2 for X', (s) => s.replace(/,? where x is [^.]+$/i, '').replace(/\bx\b/gi, '2')],
  ['ignores "for each …"', (s) => s.replace(/ for each [^,.]+/i, '')],
  ['no "you may"', (s) => s.replace(/\byou may /gi, '')],
  ['no "up to"', (s) => s.replace(/\bup to (one|two|three) /gi, '')],
  ['drops the extra condition on the target', (s) => s.replace(/ (?:with|that has|that's) (?:power|toughness|mana value|flying|a counter)[^,.]*?(?= (?:you|an opponent|can't|gets|gains|to|until)|$)/i, '')],
  ['"another"/"other" dropped', (s) => s.replace(/\banother /gi, 'a ').replace(/\bother /gi, '')],
  ['ignores "unless …"', (s) => s.replace(/,? unless [^.]+$/i, '')],
  ['uses 3 for "equal to …"', (s) => s.replace(/deals damage equal to [^,.]+ to /i, 'deals 3 damage to ').replace(/gain life equal to [^,.]+/i, 'gain 3 life').replace(/draw cards equal to [^,.]+/i, 'draw three cards')],
  ['"each player" → "each opponent"', (s) => s.replace(/\beach player\b/gi, 'each opponent')],
  ['"each creature you control" → "creatures you control"', (s) => s.replace(/\beach (other )?creature you control( with [^,.]+?)?(?= gets| gains)/i, '$1creatures you control').replace(/\bgets\b/i, 'get').replace(/\bgains\b/i, 'gain')],
  ['drops "with power …"', (s) => s.replace(/ with power \d+ or (?:greater|less)/gi, '')],
];
function suggestions(text, level) {
  const t0 = text.trim().replace(/\.$/, '');
  const trig = level === 'paragraph' ? /^((?:when|whenever|at the beginning)[^,]*,)\s*(.*)$/i.exec(t0) : null;
  const head = trig ? trig[1] + ' ' : ''; const body = trig ? trig[2] : t0;
  const seen = new Set(); const out = [];
  const tryIt = (b, why) => {
    b = b.replace(/\s+/g, ' ').trim(); if (!b) return;
    let cand = head + (head ? b[0].toLowerCase() + b.slice(1) : b[0].toUpperCase() + b.slice(1));
    if (!/\.$/.test(cand)) cand += '.';
    if (seen.has(cand.toLowerCase()) || cand.toLowerCase() === (t0 + '.').toLowerCase()) return;
    seen.add(cand.toLowerCase());
    if (check(cand, level).ok) out.push({ text: cand, why });
  };
  for (const [w, f] of SIMPLIFY) tryIt(f(body), w);
  for (let i = 0; i < SIMPLIFY.length; i++) for (let j = i + 1; j < SIMPLIFY.length; j++) tryIt(SIMPLIFY[j][1](SIMPLIFY[i][1](body)), `${SIMPLIFY[i][0]}, ${SIMPLIFY[j][0]}`);
  // Keep only the parts that work ("A, then B" → A).
  const parts = body.split(/,? then |\. |, and | and (?=[a-z]+ )/i).filter(Boolean);
  if (parts.length > 1) { const okp = parts.filter((p) => check((p[0].toUpperCase() + p.slice(1)).replace(/\.?$/, '.'), 'sentence').ok); if (okp.length) tryIt(okp.join('. '), `keeps ${okp.length} of ${parts.length} parts`); }
  return out.sort((a, b) => Math.abs(a.text.length - t0.length) - Math.abs(b.text.length - t0.length)).slice(0, 5);
}

// The whole card with this fix applied: how much is still manual?
function cardPreview(info, fix) {
  if (!info.oracle || !info.card) return '';
  setPreviewFix(fix);
  try {
    const d = makeDef({ name: info.card, type_line: info.typeLine || (/^(when|whenever|at the|\{)/im.test(info.oracle) ? 'Creature — Test' : 'Sorcery'), oracle_text: info.oracle, oracle_id: 'pv:' + Math.random(), cmc: 2, color_identity: [], power: '2', toughness: '2' });
    const un = [...(d.spell?.unhandled || []), ...d.unhandledStatic, ...d.triggers.flatMap((t) => t.unhandled), ...d.activated.flatMap((a) => a.unhandled || []), ...d.loyaltyAbilities.flatMap((a) => a.unhandled)];
    return un.length ? `Whole card after this fix: <b>${un.length} part${un.length > 1 ? 's' : ''} still manual</b> — ${h(un.join(' | ').slice(0, 160))}` : `Whole card after this fix: <b>fully automated ✓</b>`;
  } catch { return ''; } finally { setPreviewFix(null); }
}

const fieldHtml = (fields, prefix = '') => fields.map((f) => `<label>${h(f.label)} ${f.type === 'select' ? `<select data-f="${prefix}${f.name}">${f.options.map((o) => `<option>${h(o)}</option>`).join('')}</select>` : `<input data-f="${prefix}${f.name}" type="${f.type === 'number' ? 'number' : 'text'}" value="${h(String(f.def ?? ''))}" ${f.type === 'number' ? 'min="0" max="40"' : ''}>`}</label>`).join('');
const readFields = (root, prefix = '') => { const v = {}; root.querySelectorAll(`[data-f^="${prefix}"]`).forEach((i) => { v[i.dataset.f.slice(prefix.length)] = i.value; }); return v; };
const lowerFirst = (x) => (x ? x[0].toLowerCase() + x.slice(1) : x);

// The editor. texts: the not-automated text(s); info: { card, oracle, typeLine }. onSaved runs after saving.
export function fixEditor(texts, info = {}, onSaved) {
  texts = [].concat(texts).filter(Boolean);
  let idx = 0; let tab = 'effect';
  const existing = (t) => localFixes().find((f) => normRule(f.match) === normRule(t));
  const s = sheet(`<h3>Fix a rule</h3>
    ${info.card ? `<p class="hint"><b>${h(info.card)}</b>${info.typeLine ? ` · ${h(info.typeLine)}` : ''}${info.oracle ? `<br><small class="oracle">${h(info.oracle)}</small>` : ''}</p>` : ''}
    ${texts.length > 1 ? `<label class="field">Which text<select name="which">${texts.map((t, i) => `<option value="${i}">${h(t.slice(0, 90))}</option>`).join('')}</select></label>` : ''}
    <div class="devorig"><small>Not automated</small><p class="orig"></p></div>
    <div class="sugg"></div>
    <div class="field">Fix<div class="seg"><button data-lv="sentence">This sentence</button><button data-lv="paragraph">Whole ability</button></div></div>
    <p class="hint lvhint"></p>
    <label class="field">Replace with <small>(rules text the game understands — ~ means this card; empty = ignore it)</small><textarea name="rep" rows="3"></textarea></label>
    <div class="devcheck"></div>
    <p class="hint cardpv"></p>
    <details class="builder" open><summary>Build it</summary>
      <div class="tabs small">${[['effect', 'Effect'], ['ability', 'Triggered'], ['static', 'Static'], ['activated', 'Activated']].map(([k, l]) => `<button data-tab="${k}">${l}</button>`).join('')}</div>
      <div class="bpanel"></div>
    </details>
    <label class="check"><input type="checkbox" name="wild"> Also fix the same wording with <b>any numbers</b> <small class="wildpv"></small></label>
    <label class="field">Notes for Claude <small>(what it should really do, if your fix is an approximation)</small><textarea name="notes" rows="2"></textarea></label>
    <div class="acts"><button class="btn go" data-k="save">Save fix</button><button class="btn ghost" data-k="del">Delete fix</button></div>`, { tall: true });
  const el = s.el; const rep = el.querySelector('[name=rep]'); const notes = el.querySelector('[name=notes]'); const wild = el.querySelector('[name=wild]');
  let level = 'sentence';
  const effectBuilder = (p) => `<div class="brow"><select data-b="${p}cond"><option value="">Always</option>${CONDITIONS.map((c, i) => `<option value="${i}">Only if ${h(c[0])}</option>`).join('')}</select><div class="tplfields" data-cf="${p}"></div></div>
    <div class="brow"><select data-b="${p}tpl"><option value="">Effect…</option>${TEMPLATES.map((t, i) => `<option value="${i}">${h(t.label)}</option>`).join('')}</select><div class="tplfields" data-tf="${p}"></div></div>
    <div class="brow"><select data-b="${p}each"><option value="">Once</option>${COUNTS.map((c) => `<option>${h('For each ' + c)}</option>`).join('')}</select></div>`;
  const effectText = (p) => {
    const t = TEMPLATES[+el.querySelector(`[data-b="${p}tpl"]`).value]; if (!t) return null;
    let sent = t.make(readFields(el.querySelector(`[data-tf="${p}"]`), p)); if (!sent) return '';
    const each = el.querySelector(`[data-b="${p}each"]`).value;
    if (each) sent = sent.replace(/\.$/, '') + ' ' + lowerFirst(each) + '.';
    const ci = el.querySelector(`[data-b="${p}cond"]`).value;
    if (ci !== '') { const c = CONDITIONS[+ci]; const cs = typeof c[1] === 'function' ? c[1](readFields(el.querySelector(`[data-cf="${p}"]`), p + 'c')) : c[1]; sent = `If ${cs}, ${lowerFirst(sent)}`; }
    return sent;
  };
  const panels = {
    effect: () => `${effectBuilder('e')}<div class="acts"><button class="btn ghost" data-k="addeff">Add to text</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    ability: () => `<div class="brow"><select data-b="trig">${TRIGGERS.map((t) => `<option>${h(t)}</option>`).join('')}</select></div>${effectBuilder('a')}<div class="acts"><button class="btn ghost" data-k="addab">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    static: () => `<div class="brow"><select data-b="st">${STATICS.map((t, i) => `<option value="${i}">${h(t.label)}</option>`).join('')}</select><div class="tplfields" data-tf="s"></div></div><div class="acts"><button class="btn ghost" data-k="addst">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    activated: () => `<div class="brow"><label>Mana <input data-b="mana" placeholder="e.g. 2G" size="6"></label>${COST_PARTS.map(([k, l]) => `<label class="ck"><input type="checkbox" data-cp="${k}"> ${h(l.replace('~', 'this'))}</label>`).join('')}<label>Life <input data-b="life" type="number" value="2" min="1" max="20" style="width:52px"></label></div>
      ${effectBuilder('x')}
      <div class="brow"><select data-b="restr"><option value="">Any time</option><option>Activate only as a sorcery.</option><option>Activate only once each turn.</option></select></div>
      <div class="acts"><button class="btn ghost" data-k="addact">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
  };
  const renderPanel = () => {
    el.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    el.querySelector('.bpanel').innerHTML = panels[tab]();
    const st = el.querySelector('[data-b=st]'); if (st) { const f = () => { el.querySelector('[data-tf=s]').innerHTML = fieldHtml(STATICS[+st.value].fields, 's'); }; st.onchange = f; f(); }
  };
  const setLevel = (lv, quiet) => {
    level = lv;
    el.querySelectorAll('[data-lv]').forEach((b) => b.classList.toggle('on', b.dataset.lv === lv));
    el.querySelector('.lvhint').textContent = lv === 'sentence' ? 'Replaces just this sentence; the rest of the ability stays. Use the Effect builder.' : 'Replaces the whole ability (put each new ability on its own line). Use the Triggered, Static or Activated builders.';
    if (!quiet) { tab = lv === 'sentence' ? 'effect' : /^(when|whenever|at )/i.test(texts[idx]) ? 'ability' : /:/.test(texts[idx]) ? 'activated' : 'static'; renderPanel(); }
    upd(); sugg();
  };
  const sugg = () => {
    const list = suggestions(texts[idx], level);
    el.querySelector('.sugg').innerHTML = list.length ? `<small>Suggestions the game understands — tap to use:</small>${list.map((x, i) => `<button class="sug" data-sug="${i}"><span>${h(x.text)}</span><small>${h(x.why)}</small></button>`).join('')}` : '';
    el.querySelector('.sugg').dataset.list = JSON.stringify(list.map((x) => x.text));
  };
  const upd = () => {
    const c = check(rep.value, level); const p = el.querySelector('.devcheck'); p.innerHTML = c.html; p.className = 'devcheck ' + (c.ok ? 'ok' : 'bad');
    el.querySelector('.cardpv').innerHTML = cardPreview(info, { match: texts[idx], replace: rep.value.trim() });
    const w = wildcardFix(texts[idx], rep.value);
    el.querySelector('.wildpv').textContent = wild.checked ? (w.count ? `→ "${w.match}"` : '(no numbers in this text)') : '';
  };
  const load = () => {
    const t = texts[idx];
    el.querySelector('.orig').textContent = t;
    const f = existing(t);
    rep.value = f ? f.replace : ''; notes.value = f?.notes || ''; wild.checked = false;
    el.querySelector('[data-k=del]').style.display = f ? '' : 'none';
    setLevel(f?.level || (/^(when|whenever|at the beginning)/i.test(t) || /^[^.]*:/.test(t) ? 'paragraph' : 'sentence'));
  };
  const add = (line) => { if (line == null) { toast('Choose an effect first'); return; } rep.value = level === 'paragraph' ? [rep.value.trim(), line].filter(Boolean).join('\n') : (rep.value.trim() + ' ' + line).trim(); upd(); };
  el.querySelector('[name=which]')?.addEventListener('change', (e) => { idx = +e.target.value; load(); });
  el.addEventListener('change', (e) => {
    const b = e.target.closest('[data-b]'); if (!b) { if (e.target === wild) upd(); return; }
    const k = b.dataset.b; const p = k.replace(/(tpl|cond|each)$/, '');
    if (/tpl$/.test(k)) { const t = TEMPLATES[+b.value]; el.querySelector(`[data-tf="${p}"]`).innerHTML = t ? fieldHtml(t.fields, p) : ''; }
    if (/cond$/.test(k)) { const c = CONDITIONS[+b.value]; el.querySelector(`[data-cf="${p}"]`).innerHTML = c && c[2] ? fieldHtml(c[2], p + 'c') : ''; }
  });
  rep.addEventListener('input', upd);
  el.addEventListener('click', (e) => {
    const lv = e.target.closest('[data-lv]'); if (lv) { setLevel(lv.dataset.lv); return; }
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; renderPanel(); return; }
    const sg = e.target.closest('[data-sug]'); if (sg) { rep.value = JSON.parse(el.querySelector('.sugg').dataset.list)[+sg.dataset.sug]; upd(); return; }
    const b = e.target.closest('[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'addeff') return add(effectText('e'));
    if (k === 'addab') { const eff = effectText('a'); if (eff == null) { toast('Choose an effect first'); return; } return add(`${el.querySelector('[data-b=trig]').value} ${lowerFirst(eff)}`); }
    if (k === 'addst') { const t = STATICS[+el.querySelector('[data-b=st]').value]; return add(t.make(readFields(el.querySelector('[data-tf=s]'), 's'))); }
    if (k === 'addact') {
      const eff = effectText('x'); if (eff == null) { toast('Choose an effect first'); return; }
      const cost = buildCost({ mana: el.querySelector('[data-b=mana]').value, parts: [...el.querySelectorAll('[data-cp]:checked')].map((c) => c.dataset.cp), life: el.querySelector('[data-b=life]').value });
      if (!cost) { toast('Give the ability a cost (mana, {T}, sacrifice…)'); return; }
      const r = el.querySelector('[data-b=restr]').value;
      return add(`${cost}: ${eff}${r ? ' ' + r : ''}`);
    }
    if (k === 'clear') { rep.value = ''; upd(); return; }
    if (k === 'del') { saveLocalFixes(localFixes().filter((f) => normRule(f.match) !== normRule(texts[idx]))); toast('Fix deleted'); s.close(); onSaved?.(); return; }
    if (k === 'save') {
      const c = check(rep.value, level);
      if (!c.ok && !notes.value.trim()) { toast('The game doesn\'t understand part of that yet. Try a suggestion or the builder — or add a note and save it for Claude.', 4500); return; }
      let match = texts[idx]; let replace = rep.value.trim();
      if (wild.checked) { const w = wildcardFix(match, replace); if (w.count) { match = w.match; replace = w.replace; } }
      upsertFix({ match, replace, level, card: info.card || '', oracle: info.oracle || '', typeLine: info.typeLine || '', notes: notes.value.trim(), enabled: true, wildcard: wild.checked });
      toast('Fix saved — it works on this device now. Send it from the Dev menu to share it.', 3800);
      if (texts.length > 1 && idx < texts.length - 1) { idx++; const w = el.querySelector('[name=which]'); if (w) w.value = idx; load(); onSaved?.(); return; }
      s.close(); onSaved?.();
    }
  });
  load();
}

// The Dev screen (rendered into the app's main element).
export function devScreen(app, { screen, go, scanDecks }) {
  if (!devOn()) { go('settings'); return; }
  const state = devScreen.state ||= { tab: 'found' };
  const render = () => {
    const found = listFound().sort((a, b) => b.count - a.count);
    const fixes = localFixes();
    const shipped = shippedFixes();
    const status = (t) => (shipped.some((f) => normRule(f.match) === normRule(t)) ? '<span class="tag ok">shipped</span>' : fixFor(t) != null ? '<span class="tag mine">fixed here</span>' : '<span class="tag todo">needs fix</span>');
    const todo = found.filter((f) => fixFor(f.text) == null).length;
    const q = (state.q || '').toLowerCase();
    const shown = found.filter((f) => (!state.onlyTodo || fixFor(f.text) == null) && (!q || (f.text + ' ' + f.cards.join(' ')).toLowerCase().includes(q)));
    let body = '';
    if (state.tab === 'found') {
      body = `<p class="hint">Rules text the game couldn't automate, from your games (manual steps) and deck scans. Tap one to fix it.</p>
        <div class="acts"><button class="btn ghost" data-k="scan">Scan my decks</button><button class="btn ghost" data-k="clearfound">Clear fixed ones</button></div>
        <div class="devfilter"><input class="search" placeholder="Search text or card" value="${h(state.q || '')}"><label class="check"><input type="checkbox" data-k="todo" ${state.onlyTodo ? 'checked' : ''}> Needs fix only</label></div>
        ${shown.length ? `<ul class="devlist">${shown.map((f, i) => `<li data-i="${i}"><div class="dt">${h(f.text)}</div><small>${h(f.cards.slice(0, 3).join(', '))}${f.cards.length > 3 ? ` +${f.cards.length - 3}` : ''} · seen ${f.count}×</small>${status(f.text)}</li>`).join('')}</ul>` : '<p class="hint">Nothing yet. Play a game, or tap <b>Scan my decks</b>.</p>'}`;
    } else if (state.tab === 'fixes') {
      body = `<p class="hint">Fixes saved on this device. They apply to your games right away. ${shipped.length} fix${shipped.length === 1 ? '' : 'es'} already ship with the app.</p>
        ${fixes.length ? `<ul class="devlist">${fixes.map((f, i) => `<li data-fx="${i}" class="${f.enabled === false ? 'off' : ''}"><div class="dt">${h(f.match)}</div><div class="arrow">→ ${f.replace ? h(f.replace) : '<i>ignored</i>'}</div><small>${h(f.card || '')} · ${f.level === 'paragraph' ? 'whole ability' : 'sentence'}${f.notes ? ' · note' : ''}</small>
          <span class="rowbtns"><button class="btn ghost small" data-tog="${i}">${f.enabled === false ? 'Turn on' : 'Turn off'}</button></span></li>`).join('')}</ul>` : '<p class="hint">No fixes yet.</p>'}
        ${fixes.some((f) => shipped.some((x) => normRule(x.match) === normRule(f.match))) ? '<div class="acts"><button class="btn ghost" data-k="pruneshipped">Remove fixes that now ship with the app</button></div>' : ''}`;
    } else {
      const n = fixes.length;
      body = `<p class="lead">Send your fixes back so they can be built into the app for everyone.</p>
        <ol class="tips"><li>Tap <b>Copy for Claude</b> and paste it into your Commander Sim chat with Claude (or download the file and attach it).</li>
        <li>Claude reviews each fix, turns it into a proper rule (or ships it as-is), and pushes a new version.</li>
        <li>Everyone's app updates the next time it's opened. Then tap <b>Remove fixes that now ship with the app</b> under My fixes.</li></ol>
        <p class="hint">${n} fix${n === 1 ? '' : 'es'} ready · ${todo} text${todo === 1 ? '' : 's'} still unfixed (sent too, so they can be automated).</p>
        <div class="acts col"><button class="btn go" data-k="copy">Copy for Claude</button><button class="btn ghost" data-k="file">Download fixes file</button><button class="btn ghost" data-k="issue">Open a GitHub issue</button></div>
        <h4>Developer mode</h4><div class="acts"><button class="btn ghost" data-k="lock">Turn off Dev menu on this device</button></div>`;
    }
    screen('Dev', `<div class="tabs">${[['found', `Found${todo ? ` (${todo})` : ''}`], ['fixes', `My fixes (${fixes.length})`], ['send', 'Send']].map(([k, l]) => `<button class="${state.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>${body}`);
    const sb = app.querySelector('.devfilter .search');
    if (sb) { sb.oninput = () => { state.q = sb.value; const pos = sb.selectionStart; render(); const nb = app.querySelector('.devfilter .search'); nb.focus(); nb.setSelectionRange(pos, pos); }; }
    app.onclick = async (e) => {
      if (e.target.closest('[data-k=todo]')) { state.onlyTodo = !state.onlyTodo; return render(); }
      const tab = e.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; return render(); }
      const tog = e.target.closest('[data-tog]'); if (tog) { const list = localFixes(); const f = list[+tog.dataset.tog]; f.enabled = f.enabled === false; saveLocalFixes(list); return render(); }
      const li = e.target.closest('[data-i]'); if (li) { const f = shown[+li.dataset.i]; return fixEditor([f.text], { card: f.cards[0], oracle: f.oracle?.[f.cards[0]], typeLine: f.types?.[f.cards[0]] }, render); }
      const lf = e.target.closest('[data-fx]'); if (lf && !e.target.closest('[data-tog]')) { const f = fixes[+lf.dataset.fx]; return fixEditor([f.match], { card: f.card, oracle: f.oracle, typeLine: f.typeLine }, render); }
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k;
      if (k === 'scan') { const n = await scanDecks(); toast(`Scanned your decks: ${n} text${n === 1 ? '' : 's'} not automated`); return render(); }
      if (k === 'clearfound') { saveFound(listFound().filter((f) => fixFor(f.text) == null)); return render(); }
      if (k === 'pruneshipped') { const sh = shippedFixes().map((x) => normRule(x.match)); saveLocalFixes(localFixes().filter((f) => !sh.includes(normRule(f.match)))); toast('Removed'); return render(); }
      const bundle = exportBundle(APP_VERSION);
      const text = `Commander Sim — rule fixes from the Dev menu (app ${APP_VERSION}). Please review these and build them into the app for everyone.\n\n\`\`\`json\n${JSON.stringify(bundle, null, 1)}\n\`\`\``;
      if (k === 'copy') { try { await navigator.clipboard.writeText(text); toast('Copied — paste it into your chat with Claude'); } catch { download('commander-sim-rule-fixes.json', JSON.stringify(bundle, null, 1)); toast('Clipboard blocked — downloaded the file instead'); } }
      if (k === 'file') download(`commander-sim-rule-fixes-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle, null, 1));
      if (k === 'issue') {
        const body = text.length < 6000 ? text : `Commander Sim rule fixes (app ${APP_VERSION}): ${bundle.fixes.length} fixes, ${bundle.unfixed.length} unfixed texts. The list is too long for a link — the file is attached.`;
        if (text.length >= 6000) download('commander-sim-rule-fixes.json', JSON.stringify(bundle, null, 1));
        window.open(`https://github.com/${REPO}/issues/new?title=${encodeURIComponent(`Rule fixes (${bundle.fixes.length}) — ${new Date().toLocaleDateString()}`)}&body=${encodeURIComponent(body)}`, '_blank');
      }
      if (k === 'lock') { setDev(false); toast('Dev menu turned off'); go('settings'); }
    };
  };
  render();
}

// Unlock prompt (from Settings: tap the version number seven times).
export function devUnlock(checkDevCode, onDone) {
  const s = sheet(`<h3>Developer</h3><p class="hint">Enter the dev passcode to turn on the Dev menu on this device.</p>
    <form><input name="c" type="password" autocomplete="off" placeholder="Passcode"><button class="btn go">Unlock</button></form>`);
  s.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const ok = await checkDevCode(new FormData(e.target).get('c')).catch(() => false);
    if (!ok) { toast('Wrong passcode'); return; }
    setDev(true); s.close(); toast('Dev menu unlocked'); onDone?.();
  };
}
