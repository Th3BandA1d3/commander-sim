// "Report an issue": anyone using the app can describe a problem (a card that played wrong, a bug, an idea).
// Reports become GitHub issues titled "Player report: …" (label `user-report`). Claude lists them in the daily
// report for the owner to review — nothing is changed for a player report until the owner says so.
import { h, toast, sheet } from './dom.js';
import { APP_VERSION, REPO, ghToken } from '../devfixes.js';
import { autocomplete } from '../scryfall.js';
import { readSave } from '../save.js';

const SENT = 'edhsim.reports.v1';
const KINDS = [['card', 'A card did the wrong thing'], ['rules', 'A rules problem (not one card)'], ['bug', 'Something broke or froze'], ['idea', 'An idea or wish']];

function context(game) {
  const sv = game ? null : readSave();
  const log = game ? game.logLines : sv?.game?.log || [];
  const lines = log.slice(-30).map((l) => `${l.t != null ? `[T${l.t}] ` : ''}${l.msg}`);
  const ps = game ? game.players : sv?.players || [];
  return { lines, players: ps.map((p) => `${p.name}${p.deckName ? ` (${p.deckName})` : ''}`), round: ps.length ? Math.max(0, ...ps.map((p) => p.turnsTaken || 0)) : null };
}

export function reportIssue({ game } = {}) {
  const ctx = context(game);
  const s = sheet(`<h3>Report an issue</h3>
    <p class="hint">Tell us what went wrong. Reports are reviewed before anything is changed.</p>
    <label class="field">What kind of problem?<select name="kind">${KINDS.map(([v, l]) => `<option value="${v}">${h(l)}</option>`).join('')}</select></label>
    <label class="field">Which card? <small>(optional)</small><input name="card" list="rp-cards" autocomplete="off" placeholder="Card name"><datalist id="rp-cards"></datalist></label>
    <label class="field">What happened?<textarea name="what" rows="3" placeholder="e.g. Iron Man attacked but my equipped creature didn't get flying"></textarea></label>
    <label class="field">What should have happened? <small>(optional)</small><textarea name="should" rows="2"></textarea></label>
    <label class="field">Your name <small>(optional)</small><input name="who" autocomplete="nickname"></label>
    ${ctx.lines.length ? `<label class="check"><input type="checkbox" name="log" checked> Include the last ${ctx.lines.length} lines of the ${game ? 'current' : 'last'} game's log</label>` : ''}
    <div class="acts"><button class="btn go" data-k="send">Send report</button></div>
    <div class="after"></div>`, { tall: true });
  const el = s.el; const $f = (n) => el.querySelector(`[name=${n}]`);
  let tm; $f('card').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(async () => { const v = $f('card').value; const list = v.length > 1 ? await autocomplete(v).catch(() => []) : []; el.querySelector('#rp-cards').innerHTML = list.slice(0, 10).map((n) => `<option value="${h(n)}">`).join(''); }, 250); });
  el.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    if (k === 'send') {
      const what = $f('what').value.trim(); if (!what) { toast('Say what happened first'); return; }
      const card = $f('card').value.trim(); const kind = $f('kind').value; const should = $f('should').value.trim(); const who = $f('who').value.trim();
      const withLog = $f('log')?.checked;
      const title = `Player report: ${card ? card + ' — ' : ''}${what.replace(/\s+/g, ' ').slice(0, 60)}`;
      const body = [`**Kind:** ${KINDS.find((x) => x[0] === kind)[1]}`, card ? `**Card:** ${card}` : '', `**What happened:** ${what}`, should ? `**Should have happened:** ${should}` : '', who ? `**From:** ${who}` : '',
        `**App:** Commander Sim ${APP_VERSION} · ${navigator.userAgent.replace(/\s+/g, ' ').slice(0, 120)}`,
        ctx.players.length ? `**Players:** ${ctx.players.join(', ')}${ctx.round ? ` · round ${ctx.round}` : ''}` : '',
        withLog ? `\n<details><summary>Game log</summary>\n\n\`\`\`\n${ctx.lines.join('\n')}\n\`\`\`\n</details>` : '',
        '\n_Sent from the app\'s Report an issue form. The owner reviews player reports before any change is made._'].filter(Boolean).join('\n\n');
      const report = { title, body, at: Date.now() };
      const list = (() => { try { return JSON.parse(localStorage.getItem(SENT)) || []; } catch { return []; } })();
      if (ghToken()) {
        try {
          const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${ghToken()}`, Accept: 'application/vnd.github+json' }, body: JSON.stringify({ title, body, labels: ['user-report'] }) });
          if (r.ok) { const j = await r.json(); list.unshift({ ...report, n: j.number }); localStorage.setItem(SENT, JSON.stringify(list.slice(0, 50))); s.close(); toast(`Thanks! Report #${j.number} sent.`, 4000); return; }
        } catch { /* fall back below */ }
      }
      // No token (most players): open GitHub with the report filled in, or copy/share it to send to the owner.
      list.unshift(report); try { localStorage.setItem(SENT, JSON.stringify(list.slice(0, 50))); } catch { /* full */ }
      const url = `https://github.com/${REPO}/issues/new?labels=user-report&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.slice(0, 6000))}`;
      el.querySelector('.after').innerHTML = `<p class="hint">Almost done — choose how to send it:</p><div class="acts col">
        <a class="btn go" href="${h(url)}" target="_blank" rel="noopener">Open GitHub and tap Submit <small>(needs a free GitHub account)</small></a>
        ${navigator.share ? '<button class="btn ghost" data-k="share">Share it (text / email the owner)</button>' : ''}
        <button class="btn ghost" data-k="copy">Copy the report</button></div>`;
      el.dataset.report = `${title}\n\n${body}`;
    }
    if (k === 'copy') { try { await navigator.clipboard.writeText(el.dataset.report); toast('Report copied — paste it to the owner'); } catch { toast('Copy not allowed here'); } }
    if (k === 'share') { try { await navigator.share({ title: 'Commander Sim report', text: el.dataset.report }); } catch { /* cancelled */ } }
  });
}
