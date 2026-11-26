// Dev menu screens: the list of text that wasn't automated, the rule-fix editor and the export.
import { $, h, sheet, toast, download } from './dom.js';
import { parseEffectText, makeDef } from '../cards.js';
import { TEMPLATES, TRIGGERS, normRule, fixFor, localFixes, saveLocalFixes, upsertFix, listFound, saveFound, shippedFixes, exportBundle, APP_VERSION, devOn, setDev } from '../devfixes.js';

const REPO = 'Th3BandA1d3/commander-sim';
const isAbility = (t) => /^(when|whenever|at the beginning|at the end|as long as|~ has|equipped|enchanted|creatures you control|other )/i.test(t.trim()) || /:/.test(t);

// Check replacement text: returns { ok, html } describing what the engine will do with it.
function check(text, level) {
  const t = text.trim();
  if (!t) return { ok: true, html: '✓ The text will be <b>ignored</b> (no effect).' };
  if (level === 'sentence') {
    const r = parseEffectText(t, 2);
    const ok = !r.unhandled.length && r.effects.length;
    return { ok, html: ok ? `✓ Understood: ${r.effects.map((e) => `<code>${h(e.type)}</code>`).join(' → ')}` : `✗ Not understood yet: <i>${h(r.unhandled.join(' ') || t)}</i>` };
  }
  const d = makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: t.replace(/~/g, 'Test Card'), oracle_id: 'dev:' + t, cmc: 2, color_identity: [], power: '2', toughness: '2' });
  const un = [...d.unhandledStatic, ...d.triggers.flatMap((x) => x.unhandled), ...d.activated.flatMap((a) => a.unhandled || []), ...(d.spell?.unhandled || [])];
  const got = [...d.triggers.map((x) => `trigger <code>${h(x.on?.[0]?.event || '?')}</code> → ${x.effects.map((e) => `<code>${h(e.type)}</code>`).join(', ')}`), ...d.activated.map((a) => `ability → ${(a.effects || []).map((e) => `<code>${h(e.type)}</code>`).join(', ')}`), ...d.statics.map((s) => `static <code>${h(s.kind)}</code>`), ...[...d.keywords].map((k) => `keyword <code>${h(k)}</code>`)];
  const ok = !un.length && got.length;
  return { ok, html: ok ? `✓ Understood: ${got.join('; ')}` : `✗ Not understood yet: <i>${h(un.join(' ') || t)}</i>` };
}

// The editor. texts: the not-automated text(s); info: { card, oracle } for context. onSaved runs after saving.
export function fixEditor(texts, info = {}, onSaved) {
  texts = [].concat(texts).filter(Boolean);
  let idx = 0;
  const existing = (t) => localFixes().find((f) => normRule(f.match) === normRule(t));
  const s = sheet(`<h3>Fix a rule</h3>
    ${info.card ? `<p class="hint">${h(info.card)}${info.oracle ? `<br><small class="oracle">${h(info.oracle)}</small>` : ''}</p>` : ''}
    ${texts.length > 1 ? `<label class="field">Which text<select name="which">${texts.map((t, i) => `<option value="${i}">${h(t.slice(0, 90))}</option>`).join('')}</select></label>` : ''}
    <div class="devorig"><small>Not automated</small><p class="orig"></p></div>
    <div class="field">Fix<div class="seg"><button data-lv="sentence">This sentence</button><button data-lv="paragraph">Whole ability</button></div></div>
    <p class="hint lvhint"></p>
    <label class="field">Replace with <small>(rules text the game understands — use ~ for this card's name; leave empty to ignore it)</small><textarea name="rep" rows="3"></textarea></label>
    <p class="devcheck"></p>
    <details class="builder" open><summary>Build it</summary>
      <div class="trigrow"><select name="trig"><option value="">Trigger opening…</option>${TRIGGERS.map((t) => `<option>${h(t)}</option>`).join('')}</select></div>
      <select name="tpl"><option value="">Effect…</option>${TEMPLATES.map((t, i) => `<option value="${i}">${h(t.label)}</option>`).join('')}</select>
      <div class="tplfields"></div>
      <div class="acts"><button class="btn ghost" data-k="add">Add to text</button><button class="btn ghost" data-k="clear">Clear text</button></div>
    </details>
    <label class="field">Notes for Claude <small>(what it should really do, if the fix is an approximation)</small><textarea name="notes" rows="2"></textarea></label>
    <div class="acts"><button class="btn go" data-k="save">Save fix</button><button class="btn ghost" data-k="del">Delete fix</button></div>`, { tall: true });
  const el = s.el; const rep = el.querySelector('[name=rep]'); const notes = el.querySelector('[name=notes]');
  let level = 'sentence';
  const setLevel = (lv) => {
    level = lv;
    el.querySelectorAll('[data-lv]').forEach((b) => b.classList.toggle('on', b.dataset.lv === lv));
    el.querySelector('.lvhint').textContent = lv === 'sentence' ? 'Replaces just this sentence inside the ability; the rest of the ability stays as it is.' : 'Replaces the whole ability, including when it triggers. Start with a trigger opening such as "When ~ enters,".';
    el.querySelector('.trigrow').style.display = lv === 'paragraph' ? '' : 'none';
    upd();
  };
  const load = () => {
    const t = texts[idx];
    el.querySelector('.orig').textContent = t;
    const f = existing(t);
    rep.value = f ? f.replace : ''; notes.value = f?.notes || '';
    el.querySelector('[data-k=del]').style.display = f ? '' : 'none';
    setLevel(f?.level || (isAbility(t) ? 'paragraph' : 'sentence'));
  };
  const upd = () => { const c = check(rep.value, level); const p = el.querySelector('.devcheck'); p.innerHTML = c.html; p.className = 'devcheck ' + (c.ok ? 'ok' : 'bad'); };
  const fields = () => {
    const t = TEMPLATES[+el.querySelector('[name=tpl]').value];
    el.querySelector('.tplfields').innerHTML = !t ? '' : t.fields.map((f) => `<label>${h(f.label)} ${f.type === 'select' ? `<select data-f="${f.name}">${f.options.map((o) => `<option>${h(o)}</option>`).join('')}</select>` : `<input data-f="${f.name}" type="${f.type === 'number' ? 'number' : 'text'}" value="${h(String(f.def ?? ''))}" ${f.type === 'number' ? 'min="0" max="20"' : ''}>`}</label>`).join('');
  };
  el.querySelector('[name=which]')?.addEventListener('change', (e) => { idx = +e.target.value; load(); });
  el.querySelector('[name=tpl]').addEventListener('change', fields);
  el.querySelector('[name=trig]').addEventListener('change', (e) => { const o = e.target.value; if (!o) return; rep.value = (o + ' ' + rep.value.replace(/^(when|whenever|at the beginning)[^,]*,\s*/i, '')).trim(); e.target.value = ''; upd(); });
  rep.addEventListener('input', upd);
  el.addEventListener('click', (e) => {
    const lv = e.target.closest('[data-lv]'); if (lv) { setLevel(lv.dataset.lv); return; }
    const b = e.target.closest('[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'add') {
      const t = TEMPLATES[+el.querySelector('[name=tpl]').value]; if (!t) { toast('Choose an effect first'); return; }
      const v = {}; el.querySelectorAll('.tplfields [data-f]').forEach((i) => { v[i.dataset.f] = i.value; });
      let sent = t.make(v);
      if (level === 'paragraph' && /,$/.test(rep.value.trim()) && sent) sent = sent[0].toLowerCase() + sent.slice(1);
      rep.value = (rep.value.trim() + ' ' + sent).trim(); upd(); return;
    }
    if (k === 'clear') { rep.value = ''; upd(); return; }
    if (k === 'del') { saveLocalFixes(localFixes().filter((f) => normRule(f.match) !== normRule(texts[idx]))); toast('Fix deleted'); s.close(); onSaved?.(); return; }
    if (k === 'save') {
      const c = check(rep.value, level);
      if (!c.ok) { toast('The game doesn\'t understand that text yet — try the builder, or save it anyway with a note.', 4000); if (!notes.value.trim()) return; }
      upsertFix({ match: texts[idx], replace: rep.value.trim(), level, card: info.card || '', oracle: info.oracle || '', notes: notes.value.trim(), enabled: true });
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
    let body = '';
    if (state.tab === 'found') {
      body = `<p class="hint">Rules text the game couldn't automate, from your games (manual steps) and deck scans. Tap one to fix it.</p>
        <div class="acts"><button class="btn ghost" data-k="scan">Scan my decks</button><button class="btn ghost" data-k="clearfound">Clear fixed ones</button></div>
        ${found.length ? `<ul class="devlist">${found.map((f, i) => `<li data-i="${i}"><div class="dt">${h(f.text)}</div><small>${h(f.cards.slice(0, 3).join(', '))}${f.cards.length > 3 ? ` +${f.cards.length - 3}` : ''} · seen ${f.count}×</small>${status(f.text)}</li>`).join('')}</ul>` : '<p class="hint">Nothing yet. Play a game, or tap <b>Scan my decks</b>.</p>'}`;
    } else if (state.tab === 'fixes') {
      body = `<p class="hint">Fixes saved on this device. They apply to your games right away. ${shipped.length} fix${shipped.length === 1 ? '' : 'es'} already ship with the app.</p>
        ${fixes.length ? `<ul class="devlist">${fixes.map((f, i) => `<li data-f="${i}" class="${f.enabled === false ? 'off' : ''}"><div class="dt">${h(f.match)}</div><div class="arrow">→ ${f.replace ? h(f.replace) : '<i>ignored</i>'}</div><small>${h(f.card || '')} · ${f.level === 'paragraph' ? 'whole ability' : 'sentence'}${f.notes ? ' · note' : ''}</small>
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
    app.onclick = async (e) => {
      const tab = e.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; return render(); }
      const tog = e.target.closest('[data-tog]'); if (tog) { const list = localFixes(); const f = list[+tog.dataset.tog]; f.enabled = f.enabled === false; saveLocalFixes(list); return render(); }
      const li = e.target.closest('[data-i]'); if (li) { const f = found[+li.dataset.i]; return fixEditor([f.text], { card: f.cards[0], oracle: f.oracle?.[f.cards[0]] }, render); }
      const lf = e.target.closest('[data-f]'); if (lf) { const f = fixes[+lf.dataset.f]; return fixEditor([f.match], { card: f.card, oracle: f.oracle }, render); }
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
