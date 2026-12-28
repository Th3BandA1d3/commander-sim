// Dev menu screens: the list of text that wasn't automated, the rule-fix editor and the export.
import { $, h, sheet, toast, download } from './dom.js';
import { parseEffectText, makeDef, KW_EXPAND, unhandledOf } from '../cards.js';
import { COUNT_RULES, countRule, countPhrases, whyNot } from '../counts.js';
import { listDecks, saveDeck } from '../storage.js';
import { myCustomDecks, restoreCustomDeck } from '../custom.js';
import { KEYWORDS } from '../data/keywords.js';
import { labPageHtml, wireLabPage } from './onlinelab.js';
import { PROGRESS } from '../data/progress.js';
import { fuzzy, autocomplete, rulings, fetchCards } from '../scryfall.js';
import { inbox, saveInbox, addToInbox, githubReports, reportText, sendReportToClaude, KINDS } from './report.js';
import { localCards, upsertCard, deleteCard, saveLocalCards, cardOverride, setPreviewCard, sendCardToClaude, manualCardIssueUrl } from '../devfixes.js';
import { explainEffect, describeFilter, explainStatic, explainTrigger, explainCond } from './explain.js';
import { COST_PIECES, RESTRICTIONS, defaults as stepDefaults, stepText, abilityText, levelFor, fromText } from '../stepbuild.js';
import { publishFix, publishedFixes, isPublished } from '../devfixes.js';
import { TEMPLATES, TRIGGERS, CONDITIONS, COUNTS, STATICS, COST_PARTS, buildCost, GRANT_WHO, GRANT_FLAGS, GRANT_KWS, GRANT_PROT, GRANT_COLORS, grantSentence, condDefaultText, toGameWords, scriptToRules, looksLikeScript, WORD_CHIPS, devUnlocked, lockDev, checkDevCode, wildcardFix, setPreviewFix, normRule, fixFor, localFixes, saveLocalFixes, upsertFix, listFound, saveFound, shippedFixes, exportBundle, APP_VERSION, devOn, setDev, REPO, ghToken, setGhToken, sendFixToClaude, sendAllFixesToClaude, sentStatus, manualIssueUrl, deckIssue, sendIssue } from '../devfixes.js';


// ---------- live progress while typing (v1.66) ----------
// For text that isn't understood yet, say which part IS understood and what's missing:
//   "When ~ enters,"                → ✓ trigger understood … now add what happens
//   "When ~ enters, return target creature" → ✓ trigger, ✗ "return target creature" + ways to finish it
// Suggestions are real sentences the game understands (from the builder's templates and trigger list).
const testDef = (txt) => makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: txt.replace(/~/g, 'Test Card'), oracle_id: 'dev:pg:' + txt, cmc: 2, color_identity: [], power: '2', toughness: '2' });
const effectOk = (x) => { const r = parseEffectText(String(x || '').trim(), 2); return !r.unhandled.length && r.effects.length ? r : null; };
let SAMPLES = null;
function samples() {
  if (SAMPLES) return SAMPLES;
  const out = new Set();
  for (const t of TEMPLATES) {
    const v = {}; for (const f of t.fields || []) v[f.name] = f.def ?? f.options?.[0] ?? 1;
    try { const txt = String(t.make(v) || '').trim(); if (txt && effectOk(txt)) out.add(txt); } catch { /* skip */ }
  }
  for (const x of ['Draw a card.', 'Draw two cards.', 'You gain 3 life.', 'Each opponent loses 2 life.', 'Create a Treasure token.', 'Create a 1/1 white Soldier creature token.', 'Destroy target creature.', 'Destroy target artifact or enchantment.', 'Exile target creature.', 'Return target creature to its owner\'s hand.', 'Return target creature card from your graveyard to your hand.', 'Return target creature card from your graveyard to the battlefield.', 'Return target permanent card from your graveyard to your hand.', 'Put a +1/+1 counter on target creature.', 'Put a +1/+1 counter on each creature you control.', '~ deals 3 damage to any target.', 'Target creature gets +2/+2 until end of turn.', 'Creatures you control get +1/+1 until end of turn.', 'Scry 2.', 'Mill three cards.', 'Tap target creature.', 'Untap target permanent.', 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', 'Target player draws a card.', 'Each player sacrifices a creature.', 'The Ring tempts you.'])
    if (effectOk(x)) out.add(x);
  return (SAMPLES = [...out]);
}
const words = (x) => String(x || '').toLowerCase().replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
// Sentences that continue what's typed (same first words), best first.
function finishes(typed, list = samples(), n = 3) {
  const w = words(typed); if (!w.length) return [];
  const score = (cand) => { const c = words(cand); let k = 0; while (k < w.length && k < c.length && c[k] === w[k]) k++; return k; };
  return list.map((c) => [c, score(c)]).filter(([, k]) => k >= Math.min(2, w.length)).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, n).map(([c]) => c);
}
const sugBtns = (from, list, lower) => (list.length ? `<div class="pgsug"><small>Finish it like:</small>${list.map((x) => { const to = lower ? x[0].toLowerCase() + x.slice(1) : x; return `<button type="button" class="chip" data-pgfrom="${h(from)}" data-pgto="${h(to)}">${h(to)}</button>`; }).join('')}</div>` : '');
// Progress for one line/sentence that didn't fully parse. Returns html.
function progress(x, level) {
  const t = String(x || '').trim();
  const trig = /^((?:when|whenever|at)\b[^,]*)(?:,\s*([\s\S]*))?$/i.exec(t);
  if (trig) {
    const probe = testDef(`${trig[1]}, draw a card.`);
    const trigOk = probe.triggers.length && !probe.triggers.some((x2) => x2.unhandled?.length) && !probe.unhandledStatic.length;
    const lvNote = level === 'sentence' ? '<div class="pgnote">This sentence is already inside its card\'s ability, so the "When …" part is there already. Type only what happens, or switch to <b>Whole ability</b> to rewrite all of it.</div>' : '';
    if (!trigOk) {
      const opts = TRIGGERS.filter((tr) => tr.toLowerCase().startsWith(trig[1].toLowerCase().slice(0, Math.max(4, trig[1].length - 3)))).slice(0, 4);
      return `<div class="pgline">✗ Trigger not understood yet: <i>${h(trig[1])}</i></div>${opts.length ? `<div class="pgsug"><small>Triggers the game knows:</small>${opts.map((o) => `<button type="button" class="chip" data-pgfrom="${h(trig[1] + (trig[2] != null ? ',' : ''))}" data-pgto="${h(o)}">${h(o)}</button>`).join('')}</div>` : ''}${lvNote}`;
    }
    const head = `<div class="pgline">✓ Trigger understood: <b>${h(explainTrigger(probe.triggers[0]))}</b></div>`;
    const eff = (trig[2] || '').trim();
    if (!eff) return `${head}<div class="pgline todo">… Not complete yet: ${trig[2] == null ? 'add a comma, then ' : 'now add '}what happens — e.g. <i>draw a card.</i></div>${lvNote}`;
    const ok = effectOk(eff);
    if (ok) return `${head}<div class="pgline">✓ Then: ${h(ok.effects.map((e) => explainEffect(e)).join('; '))}</div>${lvNote}`;
    return `${head}<div class="pgline">✗ What happens isn't understood yet: <i>${h(eff)}</i></div>${sugBtns(eff, finishes(eff), true)}${lvNote}`;
  }
  const act = /^([^:"]+?):\s*([\s\S]*)$/.exec(t);
  if (act && /\{|sacrifice|pay|discard|exile|remove|tap/i.test(act[1])) {
    const probe = testDef(`${act[1]}: Draw a card.`);
    const costOk = probe.activated.length && !probe.activated[0].cost?.unhandled;
    if (!costOk) return `<div class="pgline">✗ Cost not understood: <i>${h(act[1])}</i> — e.g. <i>{2}, {T}, Sacrifice ~:</i></div>`;
    const eff = act[2].trim();
    if (!eff) return '<div class="pgline">✓ Cost understood.</div><div class="pgline todo">… Not complete yet: add what the ability does after the colon — e.g. <i>Draw a card.</i></div>';
    if (effectOk(eff)) return '<div class="pgline">✓ Cost and effect understood.</div>';
    return `<div class="pgline">✓ Cost understood.</div><div class="pgline">✗ The effect isn't understood yet: <i>${h(eff)}</i></div>${sugBtns(eff, finishes(eff))}`;
  }
  const fin = finishes(t);
  if (fin.length) return `<div class="pgline todo">… Not understood yet — maybe not finished: <i>${h(t)}</i></div>${sugBtns(t, fin)}`;
  return `<div class="pgline">✗ Not understood: <i>${h(t)}</i>. Try the <b>Build it</b> panel below, or start with words from <b>Words the game knows</b>.</div>`;
}

// Check replacement text sentence by sentence: returns { ok, html }.
const staticText = (st) => explainStatic(st);
export function check(text, level) {
  const t = text.trim();
  if (!t) return { ok: true, html: '✓ The text will be <b>ignored</b> (no effect).' };
  if (level === 'sentence') {
    const sents = t.split(/(?<=\.)\s+/).filter(Boolean);
    const rows = sents.map((x) => {
      const r = parseEffectText(x, 2); const ok = !r.unhandled.length && r.effects.length;
      if (!ok) { // Always-on wording ("Zombies you control have deathtouch.") is an ability, not an effect: check it as one.
        const d = makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: x.replace(/~/g, 'Test Card'), oracle_id: 'devs:' + x, cmc: 2, color_identity: [], power: '2', toughness: '2' });
        if (!d.unhandledStatic.length && d.statics.length && !d.triggers.length && !d.activated.length) return { ok: true, html: `✓ <i>${h(x)}</i> → always on: ${d.statics.map((st) => h(staticText(st))).join('; ')}` };
      } return { ok, html: ok ? `✓ <i>${h(x)}</i> → ${r.effects.map((e) => `<code>${h(e.type)}${e.cond ? ' (if)' : ''}${e.xCount ? ' ×' : ''}</code>`).join(' ')}<div class="explain">${r.effects.map((e) => h(explainEffect(e))).join('<br>')}</div><div class="pgline done">✓ Complete.</div>` : progress(x, 'sentence') }; });
    return { ok: rows.every((r) => r.ok), html: rows.map((r) => `<div>${r.html}</div>`).join('') };
  }
  const lines = t.split(/\n+/).filter(Boolean);
  const rows = lines.map((line) => {
    const d = makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: line.replace(/~/g, 'Test Card'), oracle_id: 'dev:' + line, cmc: 2, color_identity: [], power: '2', toughness: '2' });
    const un = [...d.unhandledStatic, ...d.triggers.flatMap((x) => x.unhandled), ...d.activated.flatMap((a) => [...(a.unhandled || []), ...(a.cost?.unhandled ? ['cost: ' + a.cost.raw] : [])]), ...(d.spell?.unhandled || [])];
    const got = [...d.statics.map((st) => `always on: ${h(explainStatic(st))}`), ...d.triggers.map((x) => `when ${h(explainTrigger(x))} → ${x.effects.map((e) => `<code>${h(e.type)}</code>`).join(' ')}<div class="explain">${x.effects.map((e) => h(explainEffect(e))).join('<br>')}</div>`), ...d.activated.map((a) => `${a.fromGy ? 'graveyard ' : ''}ability → ${(a.effects || []).map((e) => `<code>${h(e.type)}</code>`).join(' ')}<div class="explain">${(a.effects || []).map((e) => h(explainEffect(e))).join('<br>')}</div>`), ...d.mana.map(() => 'mana ability'), ...d.statics.map((x) => `static <code>${h(x.kind)}</code>`), ...[...d.keywords].map((k) => `keyword <code>${h(k)}</code>`), ...(d.entersTapped ? ['enters tapped'] : []), ...(d.etbCounters ? ['enters with counters'] : [])];
    const ok = !un.length && got.length;
    return { ok, html: ok ? `✓ <i>${h(line)}</i> → ${got.join('; ')}<div class="pgline done">✓ Complete.</div>` : progress(line, 'paragraph') };
  });
  return { ok: rows.every((r) => r.ok), html: rows.map((r) => `<div>${r.html}</div>`).join('') };
}

// Scryfall searches: cards whose rules text reads like this one (numbers can differ).
const scry = (q) => `https://scryfall.com/search?q=${encodeURIComponent(q)}&unique=cards&order=edhrec`;
export function similarQuery(text) {
  const t = text.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[.]$/, '').trim().slice(0, 90).replace(/\s+\S*$/, (x) => (text.length > 90 ? '' : x));
  const re = t.replace(/[\\^$.*+?()[\]{}|/]/g, (c) => '\\' + c).replace(/\\\{[^}]*\\\}/g, '\\{[^}]+\\}').replace(/\b\d+\b/g, '\\d+');
  return `o:/${re}/`;
}
export const similarUrl = (text) => scry(similarQuery(text));

// Is a keyword understood by the parser? Tests its sample line.
const kwCache = new Map();
const KW_ENGINE = {
  Protection: "can't be blocked, targeted, dealt damage, enchanted or equipped by what it has protection from",
  Rebound: 'cast from your hand, it is exiled and you may cast it again for free at your next upkeep',
  'Living weapon': 'a 0/0 Germ token is created and the Equipment is attached to it',
  Storm: 'it is copied once for each other spell cast before it this turn (v1.43)',
  Myriad: 'a token copy attacks each other opponent and is exiled at end of combat (v1.43)',
  Improvise: 'your untapped artifacts can each pay for one generic mana (v1.43)',
  Ravenous: 'enters with X +1/+1 counters; draws a card if X is 5 or more (v1.43)',
  'Split second': "while it's on the stack, nobody can cast spells or activate non-mana abilities (v1.43)",
  'Umbra armor': 'if the enchanted creature would be destroyed, the Aura is destroyed instead and damage is removed (v1.43)',
  Decayed: "can't block; sacrificed at end of combat when it attacks (v1.43)",
  'For Mirrodin!': 'a 2/2 red Rebel token is created and the Equipment is attached to it (v1.43)',
  'Job select': 'a 1/1 Hero token is created and the Equipment is attached to it (v1.43)',
  Unleash: "you may have it enter with a +1/+1 counter; it can't block while it has one (v1.43)",
  Flanking: 'blockers without flanking get -1/-1 until end of turn (v1.43)',
  Demonstrate: 'you may copy it; if you do, an opponent you choose copies it too (v1.43)',
};
const NOTHING = new Set(['Banding', 'Phasing', 'Provoke', 'Read ahead', 'Living metal']); // read, then ignored (KW_EXPAND in cards.js)
export function kwStatus(k) {
  if (kwCache.has(k.n)) return kwCache.get(k.n);
  let st;
  if (k.k === 'abilityWord') st = { s: 'label', why: 'An ability word is only a name. The text after the dash is what the game reads.' };
  else if (['Enchant', 'Partner', 'Devoid', 'Changeling', 'Equip'].includes(k.n)) st = { s: 'auto', why: 'Handled by the deck and attachment rules.' };
  else if (['Cast', 'Play', 'Activate'].includes(k.n)) st = { s: 'builtin', why: 'Built in: a basic game action (casting spells, playing lands, activating abilities) that the game does for every card.' };
  // Keywords the engine handles directly by name (v1.43).
  else if (KW_ENGINE[k.n]) st = { s: 'auto', why: `Automated: ${KW_ENGINE[k.n]}.` };
  else if (k.n === 'Max speed' || k.n === 'Start your engines!') st = { s: 'auto', why: 'Automated (v1.175): your speed starts at 1 and goes up by 1 (to 4) once on each of your turns when an opponent loses life. Max speed abilities work only at speed 4.' };
  else if (k.n === 'Ascend') st = { s: 'auto', why: "Automated (v1.38): with ten or more permanents while you control an ascend card (or cast an ascend spell) you get the city's blessing for the rest of the game." };
  else if (k.n === 'Boast') st = { s: 'auto', why: 'Automated (v1.42): a boast ability can be activated only if the creature attacked this turn, and only once each turn (twice during your turn with Birgi). "Whenever you activate a boast ability" triggers.' };
  else if (k.n === 'Fuse') st = { s: 'auto', why: 'Automated: split cards with fuse offer both halves together from your hand (v35).' };
  else if (!k.p && ['Planeswalk', 'Set in motion', 'Abandon', 'Assemble', 'Open an Attraction', 'Roll to visit your Attractions', 'Visit'].includes(k.n)) st = { s: 'core', why: 'Skipped: it only exists in other formats (Planechase, Archenemy) or Un-sets.' };
  else if (NOTHING.has(k.n)) st = { s: 'manual', why: 'The game knows the name but does nothing with it yet, so cards with it can look automated.' };
  else if (PROGRESS.keywords[k.n]) { // v1.194: counted on real cards (tools/build-progress.mjs), not on a made-up sentence
    const [n, of] = PROGRESS.keywords[k.n]; const part = n / of;
    st = part >= 0.8 ? { s: 'auto', why: `Works on ${n} of the ${of} cards that have it. On the others, it's in a sentence the game can't read yet.` } : part > 0.3 ? { s: 'approx', why: `Works on ${n} of the ${of} cards that have it.` } : { s: 'manual', why: n ? `Works on only ${n} of the ${of} cards that have it.` : `None of the ${of} cards that have it work yet.` };
    if (n === of) st.why = `Works on all ${of} cards that have it.`;
  } else if (!k.p) st = { s: 'manual', why: 'Not automated yet: it shows up as a manual step.' };
  else {
    let un = []; let what = [];
    try {
      if (k.k === 'action' && !/^\{/.test(k.p)) { const r = parseEffectText(k.p, 2); un = r.effects.length ? r.unhandled : [k.p]; what = r.effects.map((e) => e.type); }
      else {
        const d = makeDef({ name: 'Test Card', type_line: 'Creature — Test', oracle_text: k.p.replace(/~/g, 'Test Card'), oracle_id: 'kw:' + k.n, cmc: 2, color_identity: [], power: '2', toughness: '2' });
        un = [...d.unhandledStatic, ...(d.spell?.unhandled || []), ...d.triggers.flatMap((t) => t.unhandled), ...d.activated.flatMap((a) => [...(a.unhandled || []), ...(a.cost?.unhandled ? ['cost'] : [])])];
        what = [...d.triggers.map(() => 'trigger'), ...d.activated.map(() => 'ability'), ...d.statics.map((x) => x.kind), ...Object.keys(d.kw)];
      }
    } catch { un = ['error']; }
    const exp = KW_EXPAND.find(([re]) => re.test(k.p.toLowerCase()));
    if (un.length) st = { s: 'manual', why: 'Not automated yet: it shows up as a manual step.' };
    else if (exp && exp[2]) st = { s: 'approx', why: `Approximated: ${exp[2]}.` };
    else if (exp || what.length || k.e) st = { s: 'auto', why: 'Automated.' };
    else st = { s: 'label', why: 'Recognised, but it has no effect in the game yet.' };
  }
  kwCache.set(k.n, st); return st;
}
const KW_TAG = { auto: ['ok', 'automated'], builtin: ['ok', 'built in'], approx: ['mine', 'partly'], label: ['', 'label only'], manual: ['todo', 'not automated'], core: ['', 'core / skipped'] };

const SCRIPT_HELP = `<p class="hint">Write the card like a tiny Python program. A line ending in <code>:</code> starts a block; indent the lines inside it (4 spaces, or press Tab). Lines starting with <code>#</code> are notes and are ignored. "this" means the card itself.</p>
<table class="scripttab"><tr><th>You write</th><th>The app reads</th></tr>
<tr><td><code>when this enters:</code> / <code>whenever a creature you control dies:</code></td><td>a triggered ability ("When ~ enters, …")</td></tr>
<tr><td><code>at your upkeep:</code> / <code>at each end step:</code></td><td>"At the beginning of your upkeep, …"</td></tr>
<tr><td><code>if you control a Zombie:</code></td><td>"If you control a Zombie, …" (only then)</td></tr>
<tr><td><code>else:</code> (right after an <code>if</code> block)</td><td>the opposite: "If you control no Zombies, …" — works for "you control a …", life totals, "it's your turn", "was kicked", the city's blessing</td></tr>
<tr><td><code>while you control your commander:</code></td><td>"As long as …" — always on while it's true</td></tr>
<tr><td><code>for each creature you control:</code></td><td>"… for each creature you control"</td></tr>
<tr><td><code>activate {2}{G}, tap:</code></td><td>an activated ability "{2}{G}, {T}: …"</td></tr>
<tr><td><code>until end of turn:</code> / <code>repeat 2:</code></td><td>"… until end of turn" / the lines inside twice</td></tr>
<tr><td><code>draw 2</code> · <code>gain 3 life</code> · <code>lose 1</code> · <code>scry 1</code> · <code>mill 3</code> · <code>create 2 1/1 white Soldier creature tokens</code></td><td>short forms of the usual sentences; anything else is read as normal card wording</td></tr></table>
<pre class="scriptex"># Example: a Zombie lord
when this enters:
    draw 2
    if you control a Zombie:
        gain 3 life
while you control your commander:
    this gets +2/+2</pre>
<p class="hint">There's no <code>else</code> yet: write a second <code>if</code> with the opposite ("if you control no Zombies:"). Each line shows ✓ or ✗ below, with the exact problem line number.</p>`;
const SYNTAX_TIPS = [
  ['Script mode (Python-style)', 'In the fix editor\'s <b>Check it</b> box you can write blocks: <code>when this enters:</code>, <code>if …:</code> (and <code>else:</code> right after it), <code>while …:</code> (always on), <code>for each …:</code>, <code>activate {2}, tap:</code>, then indented lines like <code>draw 2</code>. Open "Script mode" under the box for the full table.'],
  ['This card', 'Write <code>~</code> for the card’s own name. "this creature", "this artifact" and the card name all work too.'],
  ['One sentence, one effect', 'The game reads text a sentence at a time. Split long sentences: "Draw a card. You gain 2 life." Start a follow-up with <code>Then</code> if it needs the first part.'],
  ['Triggers', 'Begin with <b>When</b>, <b>Whenever</b> or <b>At the beginning of</b>, then a comma: <code>Whenever ~ attacks, draw a card.</code> Use <b>enters</b>, not "enters the battlefield" (both work).'],
  ['Activated abilities', 'Cost, colon, effect: <code>{2}{G}, {T}, Sacrifice ~: Draw two cards.</code> Add <code>Activate only as a sorcery.</code> as its own sentence.'],
  ['Conditions', 'Put the condition first: <code>If you control a commander, draw a card.</code> Conditions listed in the builder are the ones the game can check.'],
  ['Counting', 'End with <code>for each …</code> or use <code>X, where X is …</code> with one of the counts in the builder (creatures you control, cards in your hand, your life total…).'],
  ['Targets', '<code>target creature</code>, <code>target creature an opponent controls</code>, <code>up to two target creatures</code>, <code>target player</code>. Words like nontoken, nonland, attacking and tapped are understood.'],
  ['Tokens', '<code>Create two 1/1 white Soldier creature tokens with flying.</code> Named tokens (Treasure, Food, Clue, Blood, Map) can be created just by name.'],
  ['Keywords', 'Keyword lines ("Flying, haste") and keyword actions (scry, surveil, mill, goad, proliferate, explore, connive, bolster…) are read directly. See the Keywords tab.'],
  ['Ignoring text', 'Leave the replacement empty to ignore reminder-style text that has no game effect. Use the notes box to say what it should really do.'],
  ['"That player" and defending player', 'In a trigger about a player (combat damage, attacks, curses), <code>target creature that player controls</code> or <code>target creature defending player controls</code> only offers that player\'s permanents.'],
  ['Optional payments', '<code>You may pay {2}{B}.</code> as its own sentence: everything after it happens only if you pay. <code>If you do, …</code> after a sacrifice or search works the same way.'],
  ['Groups with abilities', 'Quote the ability: <code>Sliver creatures you control have "Whenever this creature attacks, draw a card."</code> Write it as if it were printed on each creature (this creature / ~).'],
  ['Copies', '<code>~ becomes a copy of target creature you control until end of turn</code> lasts until the cleanup step; it ends early if the card leaves the battlefield.'],
  ['Command zone', 'Start with <code>Eminence — As long as ~ is in the command zone or on the battlefield,</code> for abilities that work from the command zone (cost reductions).'],
  ['Playing from the top of your library', 'Write it as one whole ability: <code>You may look at the top card of your library any time, and you may cast Dragon spells from the top of your library.</code> Any spell kind works: card types (<code>creature spells</code>, <code>instant and sorcery spells</code>), creature types (<code>Elf spells</code>), colors (<code>red spells</code>), <code>spells with mana value 3 or less</code>, and combinations (<code>artifact spells and colorless spells</code>). <b>cast</b> means spells only; <b>play lands and cast …</b> also lets you play lands (using your land drop). Add <code>once each turn, </code> before "you may" for once-a-turn cards. <code>Play with the top card of your library revealed.</code> shows it to everyone. In script mode, write the same sentence on its own line.'],
  ['Any numbers', 'Tick <b>any numbers</b> so one fix covers "Draw 2", "Draw 3" and so on. Scryfall’s "Find similar cards" link shows which cards share the wording.'],
];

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
// v1.43: sentences that lean on the one before them ("If it was an artifact, …", "If you do, …", "Then …").
export function followUpTip(t) {
  const l = String(t || '').trim().toLowerCase();
  if (!/^(if (it|that card|that creature|they|you do|you don't|you can't|it was|it's|a card)\b|then\b|otherwise\b|when you do\b|that (player|creature|card)\b)/.test(l)) return '';
  return '💡 This sentence depends on the one before it (what was returned, paid or revealed). Tap <b>Whole ability</b> so both parts are fixed together, or use the builder\'s <b>Follow-up: if it was a type…</b>. Example: <code>Return up to one other target artifact you control to its owner\'s hand. If it was an artifact, put a +1/+1 counter on ~.</code>';
}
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
  let idx = 0; let tab = 'steps';
  // v1.86 step builder state (see js/stepbuild.js)
  let ab = { kind: 'spell', trigger: TRIGGERS[0], cost: [], restr: '', steps: [{ t: '', v: {} }], st: { t: 0, v: {} } };
  const existing = (t) => localFixes().find((f) => normRule(f.match) === normRule(t));
  const s = sheet(`<h3>Fix a rule</h3>
    ${info.card ? `<p class="hint"><b>${h(info.card)}</b>${info.typeLine ? ` · ${h(info.typeLine)}` : ''}${info.oracle ? `<br><small class="oracle">${h(info.oracle)}</small>` : ''}</p>` : ''}
    ${info.hint ? `<p class="hint">Simple version: ${h(info.hint)}</p>` : ''}
    ${texts.length > 1 ? `<label class="field">Which text<select name="which">${texts.map((t, i) => `<option value="${i}">${h(t.slice(0, 90))}</option>`).join('')}</select></label>` : ''}
    <div class="devorig"><small>The game can't do this yet</small><p class="orig"></p><p class="hint followhint" hidden></p><a class="simlink" target="_blank" rel="noopener">Find similar cards on Scryfall ↗</a></div>
    <section class="fxpath"><h4><span class="fxn">1</span> Easiest: tell Claude what it should do</h4>
      <label class="field">What should this card really do? <small>Write it in your own words. Claude builds it into the app for everyone in one of its card-fix runs (Monday, Wednesday and Friday nights).</small><textarea name="notes" rows="3" placeholder="e.g. Only modified creatures should get flying, not all of them"></textarea></label>
      <div class="acts"><button class="btn go" data-k="claude">📤 Send to Claude</button></div>
      <p class="hint">Sending doesn't change your games yet. To make it work on this phone today, use step 2.</p></section>
    <details class="fxself"><summary><span class="fxn">2</span> Or fix it yourself <small>(works on this phone right away)</small></summary>
    <div class="sugg"></div>
    <div class="field">Fix<div class="seg"><button data-lv="sentence">This sentence</button><button data-lv="paragraph">Whole ability</button></div></div>
    <p class="hint lvhint"></p>
    <label class="field">Replace with <small>(rules text the game understands — ~ means this card; empty = ignore it). You can also type it in your own words: the game suggests its wording below.</small><textarea name="rep" rows="3"></textarea></label>
    <div class="plain"></div>
    <details class="chips"><summary>Words the game knows — tap to insert</summary>${WORD_CHIPS.map(([g, list]) => `<div class="chipgrp"><small>${h(g)}</small>${list.map((c) => `<button type="button" class="chip" data-chip="${h(c)}">${h(c.length > 46 ? c.slice(0, 44) + '…' : c)}</button>`).join('')}</div>`).join('')}</details>
    <div class="devcheck"></div>
    <p class="hint cardpv"></p>
    <details class="builder" open><summary>Build it with menus <small>(no typing needed)</small></summary>
      <div class="tabs small">${[['steps', '⭐ Step by step'], ['effect', 'Effect'], ['grant', 'Grant'], ['ability', 'Triggered'], ['static', 'Static'], ['activated', 'Activated']].map(([k, l]) => `<button data-tab="${k}">${l}</button>`).join('')}</div>
      <p class="hint tabwhat"></p>
      <div class="bpanel"></div>
      <div class="bxbox"><label class="field">Check it <small>(type what the card should do — game words or your own. The app shows what it understands, and this also goes into the note for Claude.)</small><textarea name="bx" rows="4" spellcheck="false" style="font-family:ui-monospace,Menlo,Consolas,monospace" placeholder="e.g. When this enters, search your library for a basic land, put it into your hand&#10;&#10;…or Python style:&#10;when this enters:&#10;    draw 2&#10;    if you control a Zombie:&#10;        gain 3 life"></textarea></label>
        <details class="scripthelp"><summary>Script mode (Python-style) — how it works</summary>${SCRIPT_HELP}</details><div class="bxout"></div></div>
    </details>
    <label class="check"><input type="checkbox" name="wild"> Also fix the same wording with <b>any numbers</b> <small class="wildpv"></small></label>
    <div class="acts"><button class="btn go" data-k="save">Save fix</button><button class="btn go" data-k="publish">Save and publish to the app</button><button class="btn ghost" data-k="del">Delete fix</button></div>
    <p class="hint"><b>Save fix:</b> works on this phone now (if you wrote something in step 1, it's sent to Claude too). <b>Publish:</b> sends it to every phone right away (needs a GitHub token, Dev → Sending). Claude checks published fixes in the weekly run.</p>
    </details>`, { tall: true });
  const el = s.el; const rep = el.querySelector('[name=rep]'); const notes = el.querySelector('[name=notes]'); const wild = el.querySelector('[name=wild]'); const bx = el.querySelector('[name=bx]');
  // Tab indents by 4 spaces (like a Python editor) instead of leaving the box.
  bx.addEventListener('keydown', (ev) => { if (ev.key !== 'Tab') return; ev.preventDefault(); const a = bx.selectionStart; bx.value = bx.value.slice(0, a) + '    ' + bx.value.slice(bx.selectionEnd); bx.selectionStart = bx.selectionEnd = a + 4; bx.dispatchEvent(new Event('input')); });
  let level = 'sentence';
  // "Check it" box: what does the app make of the entered text? The result is mirrored into the note for Claude.
  const BX = /^Build it: .*$/m;
  const bxResult = () => {
    const src = bx.value.replace(/\s+$/, ''); if (!src.trim()) return null;
    // Script mode: Python-style blocks ("when this enters:" / "if …:" / "while …:") become card text first.
    const sc = looksLikeScript(src) ? scriptToRules(src) : null;
    const lines = (sc ? sc.lines : src.split(/\n+/).map((x) => x.trim()).filter(Boolean)).map((line) => {
      const gw = (toGameWords(line, info.card || '') || line).replace(/\bthis (?:creature|card|permanent|artifact|enchantment)\b|\bthis(?= (?:enters|dies|attacks|blocks|leaves|deals|becomes|is)\b)/gi, '~');
      const whole = /^(when|whenever|at the beginning|~ enters|as an additional|as long as|during your turn|\{)/i.test(gw) || /^[^.]*:/.test(gw);
      const c = check(gw, whole ? 'paragraph' : 'sentence');
      const bad = c.ok ? [] : (whole ? [gw] : gw.split(/(?<=\.)\s+/).filter((x) => !check(x, 'sentence').ok));
      return { line, gw, whole, ok: c.ok, html: c.html, bad };
    });
    if (sc) for (const er of sc.errors) lines.push({ line: er, gw: er, whole: false, ok: false, html: `<div class="bad">✗ ${h(er)}</div>`, bad: [er] });
    return { lines, ok: lines.every((l) => l.ok), whole: lines.some((l) => l.whole), script: !!sc };
  };
  const bxUpd = () => {
    const r = bxResult(); const out = el.querySelector('.bxout');
    out.innerHTML = !r ? '' : `<div class="devcheck ${r.ok ? 'ok' : 'bad'}">${r.lines.map((l) => `${l.gw !== l.line ? `<div><small>In game words:</small> <b>${h(l.gw)}</b></div>` : ''}${l.html}`).join('')}<div>${r.ok ? '<b>✓ The app understands this.</b>' : `<b>✗ The app doesn't understand ${r.lines.flatMap((l) => l.bad).length > 1 ? 'these parts' : 'this part'} yet</b> — it goes to Claude in the note.`}</div></div>${r.ok ? '<div class="acts"><button type="button" class="btn ghost" data-k="bxuse">Use as the replacement</button></div>' : ''}`;
    // Mirror into the note for Claude, replacing an earlier "Build it:" line.
    const own = notes.value.replace(BX, '').replace(/\n{2,}/g, '\n').trim();
    const line = r ? `Build it: ${bx.value.trim().replace(/\s*\n\s*/g, ' / ')} (app: ${r.ok ? 'understood ✓' : 'not understood — ' + r.lines.flatMap((l) => l.bad).join(' | ')})` : '';
    notes.value = [own, line].filter(Boolean).join('\n');
    upd();
  };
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
  // ---------- Step by step (v1.86) ----------
  // When it happens (spell / trigger / activated cost / always on), then any number of steps. Each step shows ✓ or ✗
  // as you build it, and the whole ability is checked before "Use this" puts it in "Replace with".
  const tplOpts = (sel) => `<option value="">Choose a step…</option>${TEMPLATES.map((t, i) => `<option value="${i}"${String(sel) === String(i) ? ' selected' : ''}>${h(t.label)}</option>`).join('')}<option value="text"${sel === 'text' ? ' selected' : ''}>✎ My own words</option>`;
  const condOpts = (sel, none) => `<option value="">${none}</option>${CONDITIONS.map((c, i) => `<option value="${i}"${String(sel) === String(i) ? ' selected' : ''}>${h(c[0])}</option>`).join('')}`;
  const fieldsWith = (fields, v, prefix) => fieldHtml((fields || []).map((f) => ({ ...f, def: v?.[f.name] ?? f.def })), prefix);
  const stepRow = (st, i) => {
    const t = st.t === 'text' ? null : TEMPLATES[+st.t];
    const c = CONDITIONS[+st.cond]; const ic = CONDITIONS[+st.instead];
    return `<div class="sbstep" data-si="${i}"><div class="sbhead"><b>Step ${i + 1}</b><span class="sbok" data-sbok="${i}"></span><span class="sbbtns">${i ? `<button type="button" class="chip" data-sbmv="${i}:-1" aria-label="Move up">↑</button>` : ''}${i < ab.steps.length - 1 ? `<button type="button" class="chip" data-sbmv="${i}:1" aria-label="Move down">↓</button>` : ''}<button type="button" class="chip" data-sbdel="${i}" aria-label="Remove step">✕</button></span></div>
      <select data-sbs="${i}:t">${tplOpts(st.t)}</select>
      ${st.t === 'text' ? `<input data-sbs="${i}:text" value="${h(st.text || '')}" placeholder="e.g. Return target creature card from your graveyard to the battlefield.">` : `<div class="tplfields">${fieldsWith(t?.fields, st.v, `sb${i}_`)}</div>`}
      <details class="sbopts"${st.may || st.cond !== undefined && st.cond !== '' || st.each || st.instead !== undefined && st.instead !== '' ? ' open' : ''}><summary>Options: you may · only if · for each · instead</summary>
        <label class="ck"><input type="checkbox" data-sbs="${i}:may"${st.may ? ' checked' : ''}><span>You may (optional)</span></label>
        <label>Only if <select data-sbs="${i}:cond">${condOpts(st.cond, 'always')}</select></label>${c?.[2] ? `<div class="tplfields">${fieldsWith(c[2], st.cv, `sbc${i}_`)}</div>` : ''}
        <label>Repeat <select data-sbs="${i}:each"><option value="">once</option>${COUNTS.map((x) => `<option${st.each === 'for each ' + x ? ' selected' : ''} value="for each ${h(x)}">for each ${h(x)}</option>`).join('')}</select></label>
        ${i ? `<label>Instead of step ${i} if <select data-sbs="${i}:instead">${condOpts(st.instead, '— (not a replacement)')}</select></label>${ic?.[2] ? `<div class="tplfields">${fieldsWith(ic[2], st.iv, `sbi${i}_`)}</div>` : ''}` : ''}
      </details></div>`;
  };
  const stepsPanel = () => {
    const trigOther = !TRIGGERS.includes(ab.trigger);
    const head = ab.kind === 'trigger' ? `<div class="brow"><label class="wide">When <select data-sb="trig">${TRIGGERS.map((t) => `<option${t === ab.trigger ? ' selected' : ''}>${h(t)}</option>`).join('')}<option value="__other"${trigOther ? ' selected' : ''}>✎ Other (type it)…</option></select></label></div>${trigOther ? `<input data-sb="trigx" value="${h(ab.trigger)}" placeholder="e.g. Whenever a Zombie you control dies,">` : ''}`
      : ab.kind === 'activated' ? `<fieldset class="bgroup"><legend>Cost — every piece is paid together</legend>${ab.cost.map((pc, i) => { const d = COST_PIECES.find((x) => x.k === pc.k); return `<div class="sbcost" data-ci="${i}"><b>${h(d?.label || pc.k)}</b><div class="tplfields">${fieldsWith(d?.fields, pc.v, `cp${i}_`)}</div><button type="button" class="chip" data-cpdel="${i}" aria-label="Remove">✕</button></div>`; }).join('') || '<p class="hint">Add the cost pieces in the order the card lists them.</p>'}
          <select data-sb="addcost"><option value="">＋ Add a cost piece…</option>${COST_PIECES.map((x) => `<option value="${x.k}">${h(x.label)}</option>`).join('')}</select>
          <label>Restriction <select data-sb="restr">${RESTRICTIONS.map((r) => `<option value="${h(r)}"${r === ab.restr ? ' selected' : ''}>${h(r || 'Any time')}</option>`).join('')}</select></label></fieldset>`
      : ab.kind === 'static' ? `<div class="brow"><select data-sb="st">${STATICS.map((t, i) => `<option value="${i}"${+ab.st.t === i ? ' selected' : ''}>${h(t.label)}</option>`).join('')}</select><div class="tplfields">${fieldsWith(STATICS[+ab.st.t]?.fields, ab.st.v, 'sst_')}</div></div>` : '';
    return `<p class="hint">Build the ability in steps: choose when it happens, then add what happens, one step at a time. Several steps can make one outcome (e.g. Strands of Night: pay {B}{B}, 2 life and sacrifice a Swamp → return a creature).</p>
      <div class="seg sbkind">${[['spell', 'Spell / sentence'], ['trigger', 'Triggered'], ['activated', 'Activated'], ['static', 'Always on']].map(([k, l]) => `<button type="button" data-sbk="${k}" class="${ab.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${head}
      ${ab.kind === 'static' ? '' : `<div class="sbsteps">${ab.steps.map(stepRow).join('')}</div><div class="acts"><button type="button" class="btn ghost small" data-k="sbadd">＋ Add a step</button><button type="button" class="btn ghost small" data-k="sbfrom">Start from the card's text</button></div>`}
      <div class="sbprev"></div>
      <div class="acts"><button type="button" class="btn go" data-k="sbuse">Use this</button><button type="button" class="btn ghost" data-k="sbreset">Start over</button></div>`;
  };
  const readStep = () => {
    const box = el.querySelector('.bpanel'); if (!box || tab !== 'steps') return;
    ab.steps.forEach((st, i) => {
      if (st.t !== 'text' && TEMPLATES[+st.t]) st.v = readFields(box, `sb${i}_`);
      if (CONDITIONS[+st.cond]?.[2]) st.cv = readFields(box, `sbc${i}_`);
      if (CONDITIONS[+st.instead]?.[2]) st.iv = readFields(box, `sbi${i}_`);
    });
    ab.cost.forEach((pc, i) => { pc.v = readFields(box, `cp${i}_`); });
    if (ab.kind === 'static') ab.st.v = readFields(box, 'sst_');
  };
  const sbPreview = () => {
    const box = el.querySelector('.sbprev'); if (!box) return;
    readStep();
    ab.steps.forEach((st, i) => {
      const okEl = el.querySelector(`[data-sbok="${i}"]`); if (!okEl) return;
      const t = stepText(st);
      if (t == null) { okEl.textContent = '— choose a step'; okEl.className = 'sbok'; return; }
      const c = t ? check(t, 'sentence') : { ok: true };
      okEl.textContent = c.ok ? `✓ ${t || '(ignored)'}` : `✗ ${t}`; okEl.className = 'sbok ' + (c.ok ? 'ok' : 'bad');
    });
    const txt = abilityText(ab);
    if (txt == null) { box.innerHTML = `<p class="hint">${ab.kind === 'activated' && !ab.cost.length ? 'Add at least one cost piece.' : 'Finish every step to see the whole ability.'}</p>`; return; }
    const c = check(txt, levelFor(ab));
    box.innerHTML = `<div class="devcheck ${c.ok ? 'ok' : 'bad'}"><div><small>The whole ability:</small> <b>${manaSymbolsSafe(txt)}</b></div>${c.html}</div>`;
  };
  const manaSymbolsSafe = (x) => h(x);
  const panels = {
    steps: () => stepsPanel(),
    effect: () => `${effectBuilder('e')}<div class="acts"><button class="btn ghost" data-k="addeff">Add to text</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    grant: () => `<p class="hint">Give creatures a bonus or keywords for a while — e.g. "modified creatures you control gain flying until end of turn".</p>
      <fieldset class="bgroup"><legend>Who gets it</legend>
        <div class="brow"><label class="wide">Who <select data-g="who">${GRANT_WHO.map(([k, l]) => `<option value="${k}">${h(l)}</option>`).join('')}</select></label></div>
        <small class="bsub">Only creatures that are… <i>(optional)</i></small>
        <div class="ckgrid">${GRANT_FLAGS.map(([k, l]) => `<label class="ck"><input type="checkbox" data-gf="${k}"><span>${h(l)}</span></label>`).join('')}</div>
        <div class="bgrid3"><label>Creature type <input data-g="type" placeholder="e.g. Elf"></label><label>Colour <select data-g="color">${GRANT_COLORS.map((c) => `<option value="${c}">${c || 'any'}</option>`).join('')}</select></label><label>Power ≥ <input data-g="minPower" type="number" min="0" max="20" inputmode="numeric"></label></div>
      </fieldset>
      <fieldset class="bgroup"><legend>What they get</legend>
        <div class="bgrid3"><label>+ Power <input data-g="p" type="number" value="0" min="-20" max="20" inputmode="numeric"></label><label>+ Toughness <input data-g="t" type="number" value="0" min="-20" max="20" inputmode="numeric"></label><label>Protection from <select data-g="prot">${GRANT_PROT.map((c) => `<option value="${c}">${c || '—'}</option>`).join('')}</select></label></div>
        <small class="bsub">Keywords</small>
        <div class="ckgrid">${GRANT_KWS.map((k) => `<label class="ck"><input type="checkbox" data-gk="${k}"><span>${h(k)}</span></label>`).join('')}</div>
        <div class="ckgrid"><label class="ck"><input type="checkbox" data-g2="choice"><span><b>Choose one</b> of the ticked keywords</span></label></div>
        <small class="bsub">Other</small>
        <div class="ckgrid"><label class="ck"><input type="checkbox" data-g2="cantBlock"><span>can't block</span></label><label class="ck"><input type="checkbox" data-g2="unblockable"><span>can't be blocked</span></label><label class="ck"><input type="checkbox" data-g2="loseAll"><span>loses all abilities</span></label></div>
      </fieldset>
      <fieldset class="bgroup"><legend>When</legend>
        <div class="bgrid2"><label>For <select data-g="dur"><option>until end of turn</option><option>until your next turn</option><option value="always">always (static ability)</option></select></label><label>Only if <select data-g="condi"><option value="">always</option>${CONDITIONS.map((c, i) => `<option value="${i}">${h(c[0])}</option>`).join('')}</select></label></div>
        <div class="brow"><label class="wide">Trigger <select data-g="trig"><option value="">No trigger — just this effect</option>${TRIGGERS.map((t) => `<option>${h(t)}</option>`).join('')}</select></label></div>
        <div class="brow"><label class="wide">…or an activation cost <input data-g="cost" placeholder="e.g. {1}{W}, {T}"></label></div>
      </fieldset>
      <p class="hint gprev"></p>
      <div class="acts"><button class="btn ghost" data-k="addgrant">Add to text</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    ability: () => `<div class="brow"><select data-b="trig">${TRIGGERS.map((t) => `<option>${h(t)}</option>`).join('')}</select></div>${effectBuilder('a')}<div class="acts"><button class="btn ghost" data-k="addab">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    static: () => `<div class="brow"><select data-b="st">${STATICS.map((t, i) => `<option value="${i}">${h(t.label)}</option>`).join('')}</select><div class="tplfields" data-tf="s"></div></div><div class="acts"><button class="btn ghost" data-k="addst">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
    activated: () => `<fieldset class="bgroup"><legend>Cost</legend><div class="bgrid2"><label>Mana <input data-b="mana" placeholder="e.g. 2G"></label><label>Life (if ticked) <input data-b="life" type="number" value="2" min="1" max="20" inputmode="numeric"></label></div>
      <div class="ckgrid">${COST_PARTS.map(([k, l]) => `<label class="ck"><input type="checkbox" data-cp="${k}"><span>${h(l.replace('~', 'this'))}</span></label>`).join('')}</div></fieldset>
      ${effectBuilder('x')}
      <div class="brow"><select data-b="restr"><option value="">Any time</option><option>Activate only as a sorcery.</option><option>Activate only once each turn.</option></select></div>
      <div class="acts"><button class="btn ghost" data-k="addact">Add ability</button><button class="btn ghost" data-k="clear">Clear text</button></div>`,
  };
  // v1.102: one line under the builder tabs saying what each one is for.
  const TAB_WHAT = { steps: '', effect: 'One thing that happens, like "draw a card" or "destroy target creature".', grant: 'Give creatures a keyword or a boost, like "creatures you control get +1/+1".', ability: 'Something that happens on its own: "When…", "Whenever…" or "At the beginning of…".', static: 'A rule that is always on while the card is out.', activated: 'Something you pay to use, like "{T}: Draw a card."' };
  const renderPanel = () => {
    el.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    { const tw = el.querySelector('.tabwhat'); if (tw) { tw.textContent = TAB_WHAT[tab] || ''; tw.hidden = !TAB_WHAT[tab]; } }
    el.querySelector('.bpanel').innerHTML = panels[tab]();
    grantPreview();
    if (tab === 'steps') sbPreview();
    const st = el.querySelector('[data-b=st]'); if (st) { const f = () => { el.querySelector('[data-tf=s]').innerHTML = fieldHtml(STATICS[+st.value].fields, 's'); }; st.onchange = f; f(); }
  };
  const setLevel = (lv, quiet) => {
    level = lv;
    el.querySelectorAll('[data-lv]').forEach((b) => b.classList.toggle('on', b.dataset.lv === lv));
    el.querySelector('.lvhint').textContent = lv === 'sentence' ? 'Replaces just this sentence; the rest of the ability stays. Use the Effect builder.' : 'Replaces the whole ability (put each new ability on its own line). Use the Triggered, Static or Activated builders.';
    if (!quiet) { const t0 = texts[idx]; ab.kind = lv === 'sentence' ? 'spell' : /^(when|whenever|at )/i.test(t0) ? 'trigger' : /^[^.]*:/.test(t0) ? 'activated' : 'static'; tab = 'steps'; renderPanel(); }
    upd(); sugg();
  };
  const sugg = () => {
    const list = suggestions(texts[idx], level);
    el.querySelector('.sugg').innerHTML = list.length ? `<small>Suggestions the game understands — tap to use:</small>${list.map((x, i) => `<button class="sug" data-sug="${i}"><span>${h(x.text)}</span><small>${h(x.why)}</small></button>`).join('')}` : '';
    el.querySelector('.sugg').dataset.list = JSON.stringify(list.map((x) => x.text));
  };
  // "Plain words": turn what's typed (or the note) into game wording, and offer it when it parses.
  const plain = (cur) => {
    const box = el.querySelector('.plain'); const out = [];
    for (const [src, label] of [[rep.value, 'Your text in game words'], [notes.value, 'Your note in game words']]) {
      if (!src.trim()) continue;
      const t = toGameWords(src, info.card || '');
      if (!t || t === rep.value.trim() || out.some((o) => o.t === t)) continue;
      const whole = /^(when|whenever|at the beginning|~ enters|as an additional|as long as|during your turn|\{)/i.test(t) || /^[^.]*:/.test(t);
      const lv = whole ? 'paragraph' : level;
      if (check(t, lv).ok) out.push({ t, label, lv });
    }
    box.innerHTML = out.length && !cur.ok ? out.map((o, i) => `<button type="button" class="sug" data-plain="${i}"><span>${h(o.t)}</span><small>✓ ${h(o.label)}${o.lv !== level ? ' (whole ability)' : ''} — tap to use</small></button>`).join('') : '';
    box.dataset.list = JSON.stringify(out);
  };
  const upd = () => {
    const c = check(rep.value, level); const p = el.querySelector('.devcheck'); p.innerHTML = c.html; p.className = 'devcheck ' + (c.ok ? 'ok' : 'bad');
    plain(c);
    el.querySelector('.cardpv').innerHTML = cardPreview(info, { match: texts[idx], replace: rep.value.trim() });
    const w = wildcardFix(texts[idx], rep.value);
    el.querySelector('.wildpv').textContent = wild.checked ? (w.count ? `→ "${w.match}"` : '(no numbers in this text)') : '';
  };
  const load = () => {
    const t = texts[idx];
    el.querySelector('.orig').textContent = t;
    { const fh = el.querySelector('.followhint'); const tip = followUpTip(t); fh.hidden = !tip; fh.innerHTML = tip || ''; }
    el.querySelector('.simlink').href = similarUrl(t);
    const f = existing(t);
    rep.value = f ? f.replace : ''; notes.value = f?.notes || ''; wild.checked = false;
    const bm = BX.exec(notes.value); bx.value = bm ? bm[0].replace(/^Build it: /, '').replace(/ \(app: .*\)$/, '').replace(/ \/ /g, '\n') : ''; el.querySelector('.bxout').innerHTML = '';
    el.querySelector('[data-k=del]').style.display = f ? '' : 'none';
    el.querySelector('.fxself').open = !!(f && f.enabled !== false);
    setLevel(f?.level || (/^(when|whenever|at the beginning)/i.test(t) || /^[^.]*:/.test(t) ? 'paragraph' : 'sentence'));
  };
  const grantText = () => {
    const v = { flags: [...el.querySelectorAll('[data-gf]:checked')].map((c) => c.dataset.gf), kws: [...el.querySelectorAll('[data-gk]:checked')].map((c) => c.dataset.gk) };
    el.querySelectorAll('[data-g]').forEach((i) => { v[i.dataset.g] = i.value; });
    el.querySelectorAll('[data-g2]').forEach((i) => { v[i.dataset.g2] = i.checked; });
    if (v.condi !== '' && v.condi != null) v.cond = condDefaultText(+v.condi);
    let sent = grantSentence(v); if (!sent) return null;
    if (v.dur === 'always') return sent;
    if (v.cost.trim()) sent = `${v.cost.trim().replace(/:$/, '')}: ${sent}`;
    else if (v.trig) sent = `${v.trig} ${lowerFirst(sent.replace(/^~/, '~'))}`;
    return sent;
  };
  const grantPreview = () => { const g = el.querySelector('.gprev'); if (g) { const t = grantText(); g.textContent = t ? `Will add: ${t}` : 'Tick a keyword, a bonus or an option.'; } };
  const add = (line) => { if (line == null) { toast('Choose an effect first'); return; } rep.value = level === 'paragraph' ? [rep.value.trim(), line].filter(Boolean).join('\n') : (rep.value.trim() + ' ' + line).trim(); upd(); };
  el.querySelector('[name=which]')?.addEventListener('change', (e) => { idx = +e.target.value; load(); });
  el.addEventListener('change', (e) => {
    const b = e.target.closest('[data-b]'); if (!b) { if (e.target === wild) upd(); return; }
    const k = b.dataset.b; const p = k.replace(/(tpl|cond|each)$/, '');
    if (/tpl$/.test(k)) { const t = TEMPLATES[+b.value]; el.querySelector(`[data-tf="${p}"]`).innerHTML = t ? fieldHtml(t.fields, p) : ''; }
    if (/cond$/.test(k)) { const c = CONDITIONS[+b.value]; el.querySelector(`[data-cf="${p}"]`).innerHTML = c && c[2] ? fieldHtml(c[2], p + 'c') : ''; }
  });
  // Step builder events.
  const sbRender = () => { readStep(); renderPanel(); };
  el.addEventListener('input', (e) => { if (tab === 'steps' && e.target.closest('.bpanel')) { const x = e.target.closest('[data-sbs]'); if (x && /:text$/.test(x.dataset.sbs)) ab.steps[+x.dataset.sbs.split(':')[0]].text = x.value; const tx = e.target.closest('[data-sb=trigx]'); if (tx) ab.trigger = tx.value; sbPreview(); } });
  el.addEventListener('change', (e) => {
    if (tab !== 'steps' || !e.target.closest('.bpanel')) return;
    const x = e.target.closest('[data-sbs]');
    if (x) {
      readStep();
      const [i, k] = x.dataset.sbs.split(':'); const st = ab.steps[+i];
      if (k === 't') { st.t = x.value; st.v = x.value !== 'text' && TEMPLATES[+x.value] ? stepDefaults(TEMPLATES[+x.value].fields) : {}; return renderPanel(); }
      if (k === 'may') st.may = x.checked;
      if (k === 'cond' || k === 'instead') { st[k] = x.value; st[k === 'cond' ? 'cv' : 'iv'] = {}; return renderPanel(); }
      if (k === 'each') st.each = x.value;
      return sbPreview();
    }
    const b = e.target.closest('[data-sb]'); if (!b) { sbPreview(); return; }
    readStep();
    const k = b.dataset.sb;
    if (k === 'trig') { ab.trigger = b.value === '__other' ? '' : b.value; return renderPanel(); }
    if (k === 'addcost' && b.value) { const d = COST_PIECES.find((y) => y.k === b.value); ab.cost.push({ k: d.k, v: stepDefaults(d.fields) }); return renderPanel(); }
    if (k === 'restr') ab.restr = b.value;
    if (k === 'st') { ab.st = { t: +b.value, v: stepDefaults(STATICS[+b.value].fields) }; return renderPanel(); }
    sbPreview();
  });
  el.addEventListener('click', (e) => {
    if (tab !== 'steps') return;
    const kb = e.target.closest('[data-sbk]'); if (kb) { readStep(); ab.kind = kb.dataset.sbk; return renderPanel(); }
    const mv = e.target.closest('[data-sbmv]'); if (mv) { readStep(); const [i, d] = mv.dataset.sbmv.split(':').map(Number); const a = ab.steps; [a[i], a[i + d]] = [a[i + d], a[i]]; return renderPanel(); }
    const dl = e.target.closest('[data-sbdel]'); if (dl) { readStep(); ab.steps.splice(+dl.dataset.sbdel, 1); if (!ab.steps.length) ab.steps.push({ t: '', v: {} }); return renderPanel(); }
    const cd = e.target.closest('[data-cpdel]'); if (cd) { readStep(); ab.cost.splice(+cd.dataset.cpdel, 1); return renderPanel(); }
  }, true);
  rep.addEventListener('input', upd);
  notes.addEventListener('input', upd);
  let bxT; bx.addEventListener('input', () => { clearTimeout(bxT); bxT = setTimeout(bxUpd, 250); });
  el.addEventListener('input', (e) => { if (e.target.closest('[data-g],[data-gf],[data-gk],[data-g2]')) grantPreview(); });
  el.addEventListener('change', (e) => { if (e.target.closest('[data-g],[data-gf],[data-gk],[data-g2]')) grantPreview(); });
  el.addEventListener('click', async (e) => {
    const lv = e.target.closest('[data-lv]'); if (lv) { setLevel(lv.dataset.lv); return; }
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; renderPanel(); return; }
    const pl = e.target.closest('[data-plain]'); if (pl) { const o = JSON.parse(el.querySelector('.plain').dataset.list)[+pl.dataset.plain]; if (o.lv !== level) setLevel(o.lv, true); rep.value = o.t; upd(); return; }
    const pg = e.target.closest('[data-pgfrom]'); if (pg) { const from = pg.dataset.pgfrom; const i = rep.value.lastIndexOf(from); rep.value = i >= 0 ? rep.value.slice(0, i) + pg.dataset.pgto + rep.value.slice(i + from.length) : (rep.value.trim() ? rep.value.trim() + ' ' : '') + pg.dataset.pgto; if (/^(When|Whenever|At )/.test(pg.dataset.pgto) && level === 'sentence') setLevel('paragraph', true); rep.focus(); upd(); return; }
    const ch = e.target.closest('[data-chip]'); if (ch) {
      let ins = ch.dataset.chip; const a0 = rep.selectionStart ?? rep.value.length; const a1 = rep.selectionEnd ?? a0;
      const before = rep.value.slice(0, a0); if (/,\s*$/.test(before) && /^[A-Z]/.test(ins) && !/^~/.test(ins)) ins = ins[0].toLowerCase() + ins.slice(1);
      const pad = before && !/\s$/.test(before) && !/^[,.]/.test(ins) ? ' ' : '';
      rep.value = before + pad + ins + rep.value.slice(a1); const pos = (before + pad + ins).length;
      if (/^(When|Whenever|At the beginning|~ enters|As an additional)/.test(ins) && level !== 'paragraph') setLevel('paragraph', true);
      rep.focus(); rep.setSelectionRange(pos, pos); upd(); return;
    }
    const sg = e.target.closest('[data-sug]'); if (sg) { rep.value = JSON.parse(el.querySelector('.sugg').dataset.list)[+sg.dataset.sug]; upd(); return; }
    const b = e.target.closest('[data-k]'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'sbadd') { readStep(); ab.steps.push({ t: '', v: {} }); return renderPanel(); }
    if (k === 'sbreset') { ab = { kind: ab.kind, trigger: TRIGGERS[0], cost: [], restr: '', steps: [{ t: '', v: {} }], st: { t: 0, v: {} } }; return renderPanel(); }
    if (k === 'sbfrom') { const f = fromText(texts[idx].replace(new RegExp((info.card || '\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '~')); ab = { ...ab, ...f, st: ab.st }; if (!f.steps.length) ab.steps = [{ t: '', v: {} }]; toast('Loaded the card\'s text as steps — fix the ones marked ✗', 3500); return renderPanel(); }
    if (k === 'sbuse') {
      readStep(); const txt = abilityText(ab);
      if (txt == null) { toast('Finish every step first'); return; }
      const lv = levelFor(ab); if (lv !== level) setLevel(lv, true);
      rep.value = txt; upd();
      toast(check(txt, lv).ok ? 'Copied into "Replace with" ✓' : 'Copied — part of it isn\'t understood yet (see ✗). You can still save it with a note for Claude.', 3500); return;
    }
    if (k === 'addeff') return add(effectText('e'));
    if (k === 'addgrant') {
      const t = grantText(); if (!t) { toast('Tick a keyword, a bonus or an option first'); return; }
      if (/^(when|whenever|at )/i.test(t) || /^\{|^[^.]*:/.test(t)) { if (level !== 'paragraph') setLevel('paragraph', true); }
      return add(t);
    }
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
    if (k === 'bxuse') { const r = bxResult(); if (!r?.ok) return; if (r.whole !== (level === 'paragraph')) setLevel(r.whole ? 'paragraph' : 'sentence', true); rep.value = r.lines.map((l) => l.gw).join(r.whole ? '\n' : ' '); upd(); toast('Copied into "Replace with"'); return; }
    if (k === 'del') { saveLocalFixes(localFixes().filter((f) => normRule(f.match) !== normRule(texts[idx]))); toast('Fix deleted'); s.close(); onSaved?.(); return; }
    // v1.102: "Send to Claude" — sends the note only. It is kept in My fixes (turned off, so it changes nothing on this
    // phone) so you can see when it's been sent and built in. An existing working fix of yours is kept as it is.
    if (k === 'claude') {
      const note = notes.value.trim();
      if (!note) { toast('First write what the card should do.'); notes.focus(); return; }
      const match = texts[idx]; const prev = localFixes().find((f) => normRule(f.match) === normRule(match));
      const fix = prev ? { ...prev, notes: note } : { match, replace: '', level, card: info.card || '', oracle: info.oracle || '', typeLine: info.typeLine || '', notes: note, enabled: false, wildcard: false, noteOnly: true };
      upsertFix(fix);
      if (!ghToken()) { window.open(manualIssueUrl(fix), '_blank'); upsertFix({ ...fix, sent: { manual: true, at: Date.now() } }); toast('GitHub opened with it filled in — tap Submit there to send it. (Add a GitHub token under Dev → Sending to skip this step.)', 6000); }
      else {
        const r = await sendFixToClaude(fix);
        if (r.ok && !r.manual) { upsertFix({ ...fix, sent: { n: r.number, at: Date.now() } }); toast(`Sent to Claude (#${r.number}). It's built in by the weekly run on Sunday.`, 4500); }
        else if (r.ok) { upsertFix({ ...fix, sent: { manual: true, at: Date.now() } }); window.open(r.url, '_blank'); toast('GitHub opened with it filled in — tap Submit there to send it.', 6000); }
        else { toast(`Not sent: ${r.error}. Try again from Dev → Fixes.`, 5000); return; }
      }
      if (texts.length > 1 && idx < texts.length - 1) { idx++; const w = el.querySelector('[name=which]'); if (w) w.value = idx; load(); onSaved?.(); return; }
      s.close(); onSaved?.(); return;
    }
    if (k === 'publish') {
      const c = check(rep.value, level);
      if (!c.ok) { toast('Only a fix the game fully understands (✓) can be published. Finish it, or save it with a note for Claude.', 4500); return; }
      let match = texts[idx]; let replace = rep.value.trim();
      if (wild.checked) { const w = wildcardFix(match, replace); if (w.count) { match = w.match; replace = w.replace; } }
      const prev = localFixes().find((f) => normRule(f.match) === normRule(match));
      const fix = { match, replace, level, card: info.card || '', oracle: info.oracle || '', typeLine: info.typeLine || '', notes: notes.value.trim(), enabled: true, wildcard: wild.checked, sent: prev?.sent };
      upsertFix(fix);
      b.disabled = true; b.textContent = 'Publishing…';
      const r = await publishFix(fix, { by: settingsName() });
      b.disabled = false; b.textContent = 'Save and publish to the app';
      if (!r.ok) { toast(`Saved on this phone, but not published: ${r.error}`, 6000); return; }
      toast('Published ✓ Every phone gets this fix the next time Commander Realms opens (about a minute). Claude reviews it in the weekly report.', 5500);
      if (texts.length > 1 && idx < texts.length - 1) { idx++; const w = el.querySelector('[name=which]'); if (w) w.value = idx; load(); onSaved?.(); return; }
      s.close(); onSaved?.(); return;
    }
    if (k === 'save') {
      const c = check(rep.value, level);
      if (!c.ok && !notes.value.trim()) { toast('The game doesn\'t understand part of that yet. Try a suggestion or the builder — or add a note and save it for Claude.', 4500); return; }
      let match = texts[idx]; let replace = rep.value.trim();
      if (wild.checked) { const w = wildcardFix(match, replace); if (w.count) { match = w.match; replace = w.replace; } }
      const prev = localFixes().find((f) => normRule(f.match) === normRule(match));
      const fix = { match, replace, level, card: info.card || '', oracle: info.oracle || '', typeLine: info.typeLine || '', notes: notes.value.trim(), enabled: true, wildcard: wild.checked, sent: prev?.sent };
      upsertFix(fix);
      const noteChanged = fix.notes && (fix.notes !== prev?.notes || fix.replace !== prev?.replace || !prev?.sent);
      if (noteChanged && !ghToken()) {
        // Open GitHub straight away (still inside the tap, so the browser allows the new tab).
        window.open(manualIssueUrl(fix), '_blank'); upsertFix({ ...fix, sent: { manual: true, at: Date.now() } });
        toast('Fix saved. GitHub opened with it filled in — tap Submit there to send it to Claude. (Add a GitHub token under Dev → Send to skip this step.)', 6000);
      } else if (noteChanged) {
        const r = await sendFixToClaude(fix);
        if (r.ok && !r.manual) { upsertFix({ ...fix, sent: { n: r.number, at: Date.now() } }); toast(`Fix saved and sent to Claude (#${r.number}). It will be built in and shipped in a coming update.`, 4500); }
        else if (r.ok) { upsertFix({ ...fix, sent: { manual: true, at: Date.now() } }); window.open(r.url, '_blank'); toast('Fix saved. GitHub opened with it filled in — tap Submit there to send it to Claude. (Add a GitHub token under Dev → Send to skip this step.)', 6000); }
        else toast(`Fix saved here, but sending failed: ${r.error}. Try again from Dev → Fixes.`, 5000);
      } else toast('Fix saved — it works on this device now.' + (fix.notes ? '' : ' Add a note for Claude to have it built in for everyone.'), 3800);
      if (texts.length > 1 && idx < texts.length - 1) { idx++; const w = el.querySelector('[name=which]'); if (w) w.value = idx; load(); onSaved?.(); return; }
      s.close(); onSaved?.();
    }
  });
  load();
}

// Text recorded by an older version may be automated now: re-check it against the current parser.
const autoCache = new Map();
export function nowAutomated(f) {
  const k = normRule(f.text);
  if (autoCache.has(k)) return autoCache.get(k);
  let ok = false;
  try {
    const cards = (f.cards || []).filter((c) => f.oracle?.[c]);
    if (cards.length) ok = cards.every((c) => {
      const d = makeDef({ name: c, type_line: f.types?.[c] || (/^(when|whenever|at the|\{)/im.test(f.oracle[c]) ? 'Creature — Test' : 'Sorcery'), oracle_text: f.oracle[c], oracle_id: 'na:' + c, cmc: 2, color_identity: [], power: '2', toughness: '2' });
      const un = [...(d.spell?.unhandled || []), ...d.unhandledStatic, ...d.triggers.flatMap((t) => t.unhandled), ...d.activated.flatMap((a) => a.unhandled || []), ...d.loyaltyAbilities.flatMap((a) => a.unhandled)];
      return !un.some((t) => { const u = normRule(t); return u && (u === k || u.includes(k) || k.includes(u)); });
    });
    else { const r = parseEffectText(f.text, 2); ok = !!r.effects.length && !r.unhandled.length; }
  } catch { ok = false; }
  autoCache.set(k, ok); return ok;
}

// The Dev screen (rendered into the app's main element).
// Dev → Counts (v1.65): every "for each …" / "equal to the number of …" in your saved decks, and whether the game
// can count it. Rows: { phrase, ok, label, cards: [{ name, line, oracle, typeLine }] }, unknown ones first.
async function scanCounts(progress) {
  const names = [...new Set(listDecks().flatMap((d) => [...d.commanders, ...d.cards].map((c) => c.name)))];
  const { found } = await fetchCards(names.map((name) => ({ name })), progress);
  const rows = new Map();
  for (const sf of new Set(found.values())) {
    const d = makeDef(sf); const un = unhandledOf(d);
    for (const ph of countPhrases(d.oracle, d.name)) {
      const hit = countRule(ph);
      const r = rows.get(ph) || { phrase: ph, ok: !!hit, label: hit?.rule.label || '', cards: [] };
      if (!r.cards.some((c) => c.name === d.name)) {
        const line = un.find((x) => x.toLowerCase().includes(ph.split(' ').slice(0, 3).join(' '))) || String(d.oracle || '').split('\n').find((x) => x.toLowerCase().includes(ph.split(' ')[0])) || d.oracle;
        r.cards.push({ name: d.name, line, oracle: d.oracle, typeLine: d.typeLine });
      }
      rows.set(ph, r);
    }
  }
  return [...rows.values()].sort((a, b) => a.ok - b.ok || b.cards.length - a.cards.length);
}

// v1.194: how much of Magic plays by itself, from js/data/progress.js.
export function progressHtml() {
  const bar = (label, [n, of]) => { const p = (100 * n) / of; return `<div class="devbar"><div><span>${label}</span><b>${p.toFixed(1)}%</b></div><i><u style="width:${p.toFixed(1)}%"></u></i><small>${n.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}</small></div>`; };
  return `<h3 class="sub">How much plays by itself</h3><div class="devbars">${bar('Commander-legal cards', PROGRESS.legal)}${bar('All Magic cards', PROGRESS.all)}${bar('Precon decks, every card', PROGRESS.precons)}</div><p class="hint">Counted on ${h(PROGRESS.date)} for ${h(PROGRESS.version)}. ${PROGRESS.left.toLocaleString('en-US')} cards from precons are left.</p>`;
}
// The Dev tabs in groups: a main row, and a second row for the group that's open.
const DEV_GROUPS = [['home', '🏠 Home', ['home']], ['fix', 'Fix cards', ['found', 'decks', 'cards', 'reports']], ['send', 'Send', ['fixes', 'send']], ['online', '📱 Online lab', ['online']], ['look', 'Reference', ['keywords', 'counts', 'syntax']]];
export function devTabsHtml(state, { todo = 0, news = 0, fixes = 0 } = {}) {
  const num = (n) => (n ? ` (${n})` : '');
  const names = { found: `To fix${num(todo)}`, decks: 'Decks', cards: 'Cards', reports: `Reports${num(news)}`, fixes: `My fixes${num(fixes)}`, send: 'Setup', keywords: 'Keywords', counts: 'Counts', syntax: 'How to write a fix' };
  const grp = DEV_GROUPS.find(([, , tabs]) => tabs.includes(state.tab)) || DEV_GROUPS[0]; (state.last ||= {})[grp[0]] = state.tab; // each group reopens on the tab you left
  return `<div class="tabs devtabs">${DEV_GROUPS.map(([k, l, tabs]) => `<button class="${grp[0] === k ? 'on' : ''}" data-tab="${state.last[k] || tabs[0]}">${l}</button>`).join('')}</div>${grp[2].length > 1 ? `<div class="gchips devsub">${grp[2].map((t) => `<button class="chip${state.tab === t ? ' on' : ''}" data-tab="${t}">${names[t]}</button>`).join('')}</div>` : ''}`;
}
export function devScreen(app, { screen, go, scanDecks, testCard, decks }) {
  if (!devOn()) { go('settings'); return; }
  if (!devUnlocked()) { app.innerHTML = '<div class="screen"><p class="hint center">The Dev menu is locked.</p></div>'; devUnlock(checkDevCode, () => devScreen(app, { screen, go, scanDecks, testCard, decks }), () => go('home')); return; }
  const state = devScreen.state ||= { tab: 'home' }; // v1.102: opens on the Dev home page
  const render = () => {
    const found = listFound().sort((a, b) => b.count - a.count);
    const fixes = localFixes();
    const shipped = shippedFixes();
    const status = (t, f) => (f && fixFor(t) == null && nowAutomated(f) ? '<span class="tag ok">automated now</span>' : shipped.some((f) => normRule(f.match) === normRule(t)) ? '<span class="tag ok">shipped</span>' : fixFor(t) != null ? '<span class="tag mine">fixed here</span>' : '<span class="tag todo">needs fix</span>');
    const todo = found.filter((f) => fixFor(f.text) == null && !nowAutomated(f)).length;
    const q = (state.q || '').toLowerCase();
    const shown = found.filter((f) => (!state.onlyTodo || (fixFor(f.text) == null && !nowAutomated(f))) && (!q || (f.text + ' ' + f.cards.join(' ')).toLowerCase().includes(q)));
    let body = '';
    if (state.tab === 'home') {
      // v1.102: Dev home — what needs you, and one clear button per job. Each button opens the tab that does it.
      const newReports = inbox().filter((r) => r.status === 'new').length;
      const unsent = fixes.filter((f) => !f.sent?.n).length; // same rule as "Send all unsent fixes"
      const waiting = fixes.filter((f) => f.sent?.n && !shipped.some((x) => normRule(x.match) === normRule(f.match))).length;
      const tile = (n, label, tab, tone) => `<button class="devtile ${n ? tone : ''}" data-tab="${tab}"><b>${n}</b><span>${label}</span></button>`;
      const job = (icon, title, what, tab, extra = '') => `<button class="devjob" data-tab="${tab}"><span class="ji">${icon}</span><span class="jt"><b>${title}</b><small>${what}</small></span>${extra}<span class="jgo">›</span></button>`;
      body = `<p class="lead">What needs you</p>
        <div class="devtiles">${tile(todo, 'card texts to fix', 'found', 'todo')}${tile(newReports, 'new player reports', 'reports', 'todo')}${tile(unsent, 'fixes not sent to Claude', 'fixes', 'todo')}${tile(waiting, 'sent, waiting to be built in', 'fixes', 'mine')}</div>
        ${progressHtml()}
        <h3 class="sub">Fix cards</h3>
        <div class="devjobs">
          ${job('🔎', 'Fix text the game couldn\'t do', 'Lines from your games and deck scans that became a Manual step. Tap one to fix it or send it to Claude.', 'found')}
          ${job('🗂️', 'Check a whole deck', 'Pick a deck and see which of its cards still need work.', 'decks')}
          ${job('🃏', 'Look up any card', 'See exactly how the game reads a card, edit it and test it on a practice table.', 'cards')}
          ${job('🚩', 'Player reports', 'Problems your playtesters flagged and sent you.', 'reports')}
        </div>
        <h3 class="sub">Hand it to Claude</h3>
        <p class="hint"><b>Mon, Wed and Fri nights:</b> Claude builds the notes and fixes you sent, then finishes precon decks. <b>Sunday afternoons:</b> it checks your decks, reviews fixes you published, and emails you the weekly report.</p>
        <div class="devjobs">
          ${job('📋', 'My fixes', `${fixes.length} saved on this phone${unsent ? ` · ${unsent} not sent yet` : ''}.`, 'fixes')}
          ${job('⚙️', 'GitHub token & sending', 'Set up once so "Send to Claude" works with one tap.', 'send')}
        </div>
        ${unsent > 1 ? `<div class="acts"><button class="btn go" data-k="sendallfixes">📤 Send all ${unsent} unsent fixes to Claude</button></div>` : ''}
        <h3 class="sub">Test online play</h3>
        <div class="devjobs">${job('📱', 'Online test lab', 'Host, join, drop out and rejoin by yourself with 2 to 4 virtual phones.', 'online')}</div>
        <h3 class="sub">Help &amp; reference</h3>
        <div class="chipgrp">
          <button class="chip" data-tab="syntax">✍️ How to write a fix</button>
          <button class="chip" data-tab="keywords">🏷️ Keywords the game knows</button>
          <button class="chip" data-tab="counts">🔢 "For each…" counts</button>
        </div>`;
    } else if (state.tab === 'online') {
      body = labPageHtml();
    } else if (state.tab === 'found') {
      body = `<p class="hint">Rules text the game couldn't automate, from your games (manual steps) and deck scans. Tap one to fix it.</p>
        <div class="acts"><button class="btn ghost" data-k="scan">Scan my decks</button><button class="btn ghost" data-k="clearfound">Clear fixed ones</button></div>
        <div class="devfilter"><input class="search" placeholder="Search text or card" value="${h(state.q || '')}"><label class="check"><input type="checkbox" data-k="todo" ${state.onlyTodo ? 'checked' : ''}> Needs fix only</label></div>
        ${shown.length ? `<ul class="devlist">${shown.map((f, i) => `<li data-i="${i}"><div class="dt">${h(f.text)}</div><small>${h(f.cards.slice(0, 3).join(', '))}${f.cards.length > 3 ? ` +${f.cards.length - 3}` : ''} · seen ${f.count}×</small>${status(f.text, f)}</li>`).join('')}</ul>` : '<p class="hint">Nothing yet. Play a game, or tap <b>Scan my decks</b>.</p>'}`;
    } else if (state.tab === 'decks') {
      const opts = decks ? decks.list() : [];
      const key = (sel) => JSON.stringify(sel);
      const cur = state.dsel ? key(state.dsel) : '';
      const groups = [...new Set(opts.map((o) => o.group))];
      const r = state.dres;
      const bad = r ? r.rows.filter((x) => x.texts.length) : [];
      const rows = r ? (state.donly ? bad : r.rows) : [];
      const cust = myCustomDecks(listDecks);
      body = `${cust.length ? `<div class="custdecks"><h3 class="sub">Your custom starter decks</h3>${cust.map((d) => `<div class="custrow"><span><b>${h(d.title)}</b><small>${d.present ? 'in My decks' : 'not in My decks (deleted)'}</small></span><button class="btn ${d.present ? 'ghost' : 'go'} small" data-cdeck="${h(d.id)}" data-present="${d.present ? 1 : 0}">${d.present ? 'Reset to original list' : 'Add back to My decks'}</button></div>`).join('')}</div>` : ''}
        <p class="hint">Check a whole deck card by card: <b>✓</b> means every line of its text is automated, <b>⚠</b> lists the text the game leaves to you. Tap a card to fix it or open it in the card lab, then test the deck.</p>
        <div class="devfilter"><select data-dsel><option value="">Choose a deck…</option>${groups.map((g) => `<optgroup label="${h(g)}">${opts.filter((o) => o.group === g).map((o) => `<option value="${h(key(o.sel))}" ${key(o.sel) === cur ? 'selected' : ''}>${h(o.label)}</option>`).join('')}</optgroup>`).join('')}
          ${state.dsel?.kind === 'precon' && !opts.some((o) => key(o.sel) === cur) ? `<option value="${h(cur)}" selected>${h(state.dsel.pc.deckName)}</option>` : ''}<option value="pc:pick">Any precon…</option></select>
          <button class="btn ghost small" data-k="dcheck" ${state.dsel ? '' : 'disabled'}>${r ? 'Check again' : 'Check it'}</button></div>
        ${r ? `<p class="lead">${h(r.title)}: <b>${r.rows.length - bad.length} of ${r.rows.length}</b> cards fully automated${bad.length ? ` · <b>${bad.length}</b> with ⚠ text` : ' — nothing left to fix'}.</p>
          ${r.missing?.length ? `<p class="hint">Not found on Scryfall (left out): ${h(r.missing.join(', '))}</p>` : ''}${r.count && r.count !== 100 ? `<p class="hint">This list has ${r.count} cards; a game needs exactly 100.</p>` : ''}
          <div class="acts"><button class="btn go small" data-k="dtest">▶ Practice table</button><button class="btn ghost small" data-k="dtestai">▶ Quick game vs AI</button>${bad.length ? '<button class="btn ghost small" data-k="dsend">Send all to Claude</button><button class="btn ghost small" data-k="dcopy">Copy list</button>' : '<button class="btn ghost small" data-k="dsend">Send deck to Claude</button>'}</div>
          ${bad.length ? `<p class="hint"><b>Send all to Claude</b> posts one GitHub issue listing every ⚠ card, with your whole list attached. Your decks come first in Claude's weekly run (Sunday afternoons), before anything else, and it keeps playing them in test games. It isn't sent to a chat: the weekly run picks it up, builds the fixes in and closes the issue. To get it done sooner, open a chat with Claude and ask it to fix the open "Deck check" issue, or use <b>Copy list</b> and paste it in.</p>` : ''}
          ${bad.length ? `<label class="field">Note for Claude <small>(optional, sent with “Send all”)</small><textarea data-dnote rows="2" placeholder="e.g. Hatchery Sliver copies should be tokens">${h(state.dnote || '')}</textarea></label>` : ''}
          <label class="check"><input type="checkbox" data-k="donly" ${state.donly ? 'checked' : ''}> ⚠ only</label>
          <ul class="devlist decklist">${rows.map((x) => `<li data-drow="${h(x.name)}"><div class="dt"><b>${h(x.name)}</b>${x.qty > 1 ? ` <small>×${x.qty}</small>` : ''}${x.commander ? ' <small>commander</small>' : ''}</div>
            ${x.texts.length ? `<small class="oracle">${h(x.texts.join(' · '))}</small>` : ''}<span class="tag ${x.texts.length ? 'todo' : 'ok'}">${x.texts.length ? `⚠ ${x.texts.length}` : '✓'}</span>
            <span class="rowbtns">${x.texts.length ? '<button class="btn ghost small" data-da="fix">Fix</button>' : ''}<button class="btn ghost small" data-da="lab">Card lab</button></span></li>`).join('')}</ul>` : '<p class="hint">Pick one of your decks, a starter deck or any precon, then tap <b>Check it</b>.</p>'}`;
    } else if (state.tab === 'cards') {
      const edits = localCards();
      const recent = [...new Set(found.flatMap((f) => f.cards))].slice(0, 14);
      body = `<p class="hint">Look up any card to see exactly how the game reads it — every ability, what it does and what it can't do — and edit its rules text, type line or power/toughness to debug it, even if it already looks automated. Test it on a practice table against a dummy.</p>
        <form class="cardsearch"><input name="cq" list="cq-list" placeholder="Card name" autocomplete="off" value="${h(state.cq || '')}"><datalist id="cq-list"></datalist><button class="btn go">Open</button></form>
        ${edits.length ? `<h4>Your card edits</h4><ul class="devlist">${edits.map((c, i) => `<li data-card="${h(c.name)}"><div class="dt"><b>${h(c.name)}</b></div><small>${h((c.oracle_text || '').slice(0, 90))}${c.notes ? ' · note' : ''}</small>${c.enabled === false ? '<span class="tag">off</span>' : '<span class="tag mine">on</span>'}${c.sent ? `<span class="tag mine">${c.sent.n ? `sent #${c.sent.n}` : 'sent via GitHub'}</span>` : ''}<span class="acts"><button class="btn ghost small" data-ctog="${i}">${c.enabled === false ? 'Turn on' : 'Turn off'}</button></span></li>`).join('')}</ul>` : ''}
        ${recent.length ? `<h4>Cards from Found</h4><div class="chipgrp">${recent.map((n) => `<button type="button" class="chip" data-card="${h(n)}">${h(n)}</button>`).join('')}</div>` : ''}`;
    } else if (state.tab === 'reports') {
      const all = inbox(); const show = all.filter((r) => state.rAll || r.status === 'new' || r.status === 'claude');
      if (!state.ghr && !state.ghrLoading) { state.ghrLoading = true; githubReports().then((l) => { state.ghr = l || []; state.ghrLoading = false; if (state.tab === 'reports') render(); }); }
      const kl = (k) => (KINDS.find((x) => x[0] === k) || KINDS[2])[1];
      const st = { new: ['todo', 'to review'], claude: ['mine', 'sent to Claude'], fixed: ['ok', 'fixed'], dismissed: ['', 'dismissed'] };
      body = `<p class="hint">Issues your playtesters flagged. They arrive when you tap the link they send you (or paste it below). Review each one: <b>Fix it</b> yourself in the card editor, <b>Send to Claude</b> with your note (built in by the weekly run on Sunday), or dismiss it. Nothing goes to Claude unless you send it.</p>
        ${show.length ? `<ul class="devlist rlist">${show.map((r) => `<li data-rid="${h(r.id)}"><div class="dt"><b>${h(r.card || kl(r.kind))}</b> <small>${h(r.from || 'someone')} · ${new Date(r.at).toLocaleDateString()} · ${h(r.app || '')}</small></div>
          <small>${h(r.what)}${r.should ? ` <br><i>Should:</i> ${h(r.should)}` : ''}</small>${r.texts?.length ? `<small class="oracle">Not automated: ${h(r.texts.join(' '))}</small>` : ''}<span class="tag ${st[r.status]?.[0] || ''}">${st[r.status]?.[1] || r.status}${r.issue ? ` #${r.issue}` : ''}</span>
          ${state.ropen === r.id ? `${r.log?.length ? `<details><summary>Game log</summary><pre class="rlog">${h(r.log.join('\n'))}</pre></details>` : ''}<label class="field">Your note for Claude <small>(optional)</small><textarea data-rnote rows="2" placeholder="What should it really do?">${h(r.note || '')}</textarea></label>` : ''}
          <span class="rowbtns">${state.ropen === r.id ? `${r.card || r.texts?.length ? '<button class="btn ghost small" data-ra="fix">Fix it</button>' : ''}<button class="btn go small" data-ra="claude">Send to Claude</button><button class="btn ghost small" data-ra="fixed">Mark fixed</button><button class="btn ghost small" data-ra="dismiss">Dismiss</button><button class="btn ghost small" data-ra="copy">Copy</button>` : '<button class="btn ghost small" data-ra="open">Review</button>'}</span></li>`).join('')}</ul>` : '<p class="hint">No reports waiting.</p>'}
        <div class="acts"><button class="btn ghost small" data-k="rall">${state.rAll ? 'Hide fixed & dismissed' : `Show all (${all.length})`}</button></div>
        <h4>Add a report link</h4><p class="hint">If tapping the link opened a different browser than your app, paste the link or message here.</p>
        <textarea class="rpaste" rows="2" placeholder="https://…#report=…"></textarea><div class="acts"><button class="btn ghost" data-k="rpaste">Add</button></div>
        <h4>Posted on GitHub</h4>${state.ghrLoading ? '<p class="hint">Loading…</p>' : state.ghr?.length ? `<ul class="devlist">${state.ghr.map((i) => `<li><div class="dt"><a href="${h(i.url)}" target="_blank" rel="noopener">#${i.n} ${h(i.title)}</a></div><small>${h(i.at.slice(0, 10))} · the weekly run lists these for you to review with Claude</small></li>`).join('')}</ul>` : '<p class="hint">None open.</p>'}`;
    } else if (state.tab === 'counts') {
      const res = state.cres; const t = state.ctest || '';
      const hit = t.trim() ? countRule(t) : null;
      const bad = res ? res.filter((r) => !r.ok) : [];
      body = `<p class="hint">Cards that say <b>"for each …"</b> or <b>"equal to the number of …"</b> need the game to count something. <b>✓</b> = the game counts it. <b>⚠</b> = it can't yet: the card shows as a Manual step, and a creature whose size depends on it won't die for having 0 toughness (give it +1/+1 counters). Fix ⚠ ones by rewriting the line with a wording from the list at the bottom, or send them to Claude.</p>
        <h3 class="sub">Test a wording</h3>
        <div class="devfilter"><input class="search ctest" placeholder="e.g. color among permanents you control" value="${h(t)}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
        <div class="ctres">${!t.trim() ? '<p class="hint">Type what comes after "for each" or "the number of".</p>' : hit ? `<p class="okline">✓ The game counts this: <b>${h(hit.rule.label)}</b>.</p>` : `<p class="warnline">⚠ The game can't count this yet. ${h(whyNot(t))}</p>`}</div>
        <h3 class="sub">In my decks</h3>
        <div class="acts"><button class="btn ghost" data-k="cscan">${res ? 'Check again' : 'Check my decks'}</button></div>
        ${res ? `<p class="lead">${res.length - bad.length} of ${res.length} count${res.length === 1 ? '' : 's'} work${bad.length ? ` · <b>${bad.length}</b> ⚠` : ' — nothing to fix'}.</p>
          <ul class="devlist">${res.map((r, i) => `<li><div class="dt">${r.ok ? '✓' : '⚠'} <b>${h(r.phrase)}</b></div><small>${r.ok ? h(r.label) + ' · ' : `${h(whyNot(r.phrase))} · `}${h(r.cards.map((c) => c.name).slice(0, 4).join(', '))}${r.cards.length > 4 ? ` +${r.cards.length - 4}` : ''}</small>${r.ok ? '' : `<span class="rowbtns">${r.cards.slice(0, 3).map((c, j) => `<button class="btn ghost small" data-cfix="${i}:${j}">Fix ${h(c.name.split(',')[0])}</button>`).join('')}</span>`}</li>`).join('') || '<li><small>No cards in your decks count anything.</small></li>'}</ul>` : '<p class="hint">Looks through every deck in My decks.</p>'}
        <details class="hint"><summary>Everything the game can count (${COUNT_RULES.length})</summary><ul class="devlist">${COUNT_RULES.map((r) => `<li data-cuse="${h(r.example)}"><div class="dt">${h(r.label)}</div><small>e.g. “for each <b>${h(r.example)}</b>” · tap to test</small></li>`).join('')}</ul></details>`;
    } else if (state.tab === 'keywords') {
      const kq = (state.kq || '').toLowerCase();
      const all = KEYWORDS.map((k) => ({ k, st: kwStatus(k) }));
      const counts = all.reduce((o, x) => { o[x.st.s] = (o[x.st.s] || 0) + 1; return o; }, {});
      const list = all.filter(({ k, st }) => (!state.kk || k.k === state.kk) && (!state.ks || st.s === state.ks) && (!kq || (k.n + ' ' + k.s + ' ' + k.c).toLowerCase().includes(kq)));
      const sel = (name, val, opts) => `<select data-ksel="${name}">${opts.map(([v, l]) => `<option value="${v}" ${val === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      body = `<p class="hint">Every keyword, keyword action and ability word, and whether the game understands it. <b>${counts.auto || 0}</b> work · <b>${counts.approx || 0}</b> partly · <b>${counts.manual || 0}</b> not yet · ${counts.label || 0} are only names. Counted on the real cards for ${h(PROGRESS.version)}.</p>
        <div class="devfilter"><input class="search ksearch" placeholder="Search keywords" value="${h(state.kq || '')}">
          ${sel('kk', state.kk || '', [['', 'All kinds'], ['ability', 'Keyword abilities'], ['action', 'Keyword actions'], ['abilityWord', 'Ability words']])}
          ${sel('ks', state.ks || '', [['', 'Any status'], ['manual', 'Not automated'], ['approx', 'Partly'], ['label', 'Label only'], ['auto', 'Automated'], ['builtin', 'Built in'], ['core', 'Core / skipped']])}</div>
        <ul class="devlist kwlist">${list.slice(0, 200).map(({ k, st }, i) => `<li data-kw="${h(k.n)}"><div class="dt"><b>${h(k.n)}</b> <small>${k.k === 'abilityWord' ? 'ability word' : k.k === 'action' ? 'action' : 'keyword'} · ${h(k.c)}${k.r ? ` · ${h(k.r)}` : ''}</small></div><small>${h(k.s)}</small><span class="tag ${KW_TAG[st.s][0]}">${KW_TAG[st.s][1]}</span>
          ${state.kopen === k.n ? `<div class="kwmore"><p><b>Status:</b> ${h(st.why)}</p>${k.a ? `<p><b>Simple version:</b> ${h(k.a)}</p>` : ''}${k.p ? `<p><b>Test line:</b> <code>${h(k.p)}</code></p>` : ''}
            <div class="acts"><a class="btn ghost small" target="_blank" rel="noopener" href="${scry(k.k === 'ability' ? `keyword:"${k.n}"` : `o:"${k.n.toLowerCase()}"`)}">Cards with it ↗</a>${k.p && st.s !== 'auto' ? `<button class="btn ghost small" data-kfix="${h(k.n)}">Fix this keyword</button>` : ''}</div></div>` : ''}</li>`).join('')}</ul>
        ${list.length > 200 ? `<p class="hint">Showing 200 of ${list.length}. Search to narrow it down.</p>` : ''}`;
    } else if (state.tab === 'syntax') {
      body = `<p class="hint">How to write replacement text the game understands. The builder in the fix editor writes these forms for you.</p>
        <dl class="syntax">${SYNTAX_TIPS.map(([t, d]) => `<dt>${h(t)}</dt><dd>${d}</dd>`).join('')}</dl>
        <h4>Scryfall searches that help</h4><ul class="tips">
          <li><a target="_blank" rel="noopener" href="${scry('is:commander f:commander')}">Commander-legal commanders</a></li>
          <li><a target="_blank" rel="noopener" href="${scry('o:/whenever ~ attacks/ f:commander')}">Cards with "Whenever ~ attacks"</a> (<code>~</code> means the card's name)</li>
          <li><a target="_blank" rel="noopener" href="${scry('o:/create (a|\\d+|one|two|three) .* tokens?/ f:commander')}">Cards that make tokens</a></li>
          <li><a target="_blank" rel="noopener" href="${scry('is:etb o:"draw a card" f:commander')}">Enters-the-battlefield card draw</a></li>
        </ul>`;
    } else if (state.tab === 'fixes') {
      const nums = fixes.map((f) => f.sent?.n).filter(Boolean);
      if (nums.length && !state.issueState && !state.loadingIssues) { state.loadingIssues = true; sentStatus(nums).then((st) => { state.issueState = st; state.loadingIssues = false; if (state.tab === 'fixes') render(); }); }
      body = `<p class="hint">Fixes saved on this device. They apply to your games right away. ${shipped.length} fix${shipped.length === 1 ? '' : 'es'} already ship with the app.</p>
        ${fixes.length ? `<ul class="devlist">${fixes.map((f, i) => `<li data-fx="${i}" class="${f.enabled === false ? 'off' : ''}"><div class="dt">${h(f.match)}</div><div class="arrow">${f.noteOnly ? `<i>Note for Claude:</i> ${h(f.notes || '')}` : `→ ${f.replace ? h(f.replace) : '<i>ignored</i>'}`}</div><small>${h(f.card || '')} · ${f.level === 'paragraph' ? 'whole ability' : 'sentence'}${f.notes ? ' · note' : ''}</small>${f.sent ? (f.sent.n ? `<span class="tag ${state.issueState?.[f.sent.n] === 'closed' ? 'ok' : 'mine'}">${state.issueState?.[f.sent.n] === 'closed' ? 'built in ✓' : `sent #${f.sent.n}`}</span>` : '<span class="tag mine">sent via GitHub</span>') : '<span class="tag todo">not sent</span>'}${pubTag(f)}
          <span class="rowbtns"><button class="btn ghost small" data-pub="${i}">${isPublished(f) ? 'Unpublish' : 'Publish to the app'}</button><button class="btn ghost small" data-tog="${i}">${f.enabled === false ? 'Turn on' : 'Turn off'}</button>${!f.sent?.n ? `<button class="btn ghost small" data-resend="${i}">${f.sent ? 'Send again' : 'Send to Claude'}</button>` : ''}</span></li>`).join('')}</ul>` : '<p class="hint">No fixes yet.</p>'}
        ${fixes.filter((f) => !f.sent?.n).length > 1 ? `<div class="acts"><button class="btn" data-k="sendallfixes">Send all ${fixes.filter((f) => !f.sent?.n).length} unsent fixes to Claude</button></div><p class="hint">Sends every fix that hasn't gone to GitHub yet in one issue, so the next card-fix run can build them all in.</p>` : ''}
        ${fixes.some((f) => shipped.some((x) => normRule(x.match) === normRule(f.match))) ? '<div class="acts"><button class="btn ghost" data-k="pruneshipped">Remove fixes that now ship with the app</button></div>' : ''}`;
    } else {
      const n = fixes.length;
      body = `<p class="lead">Send your fixes back so they can be built into the app for everyone.</p>
        <ol class="tips"><li>Tap <b>Copy for Claude</b> and paste it into your Commander Realms chat with Claude (or download the file and attach it).</li>
        <li>Claude reviews each fix, turns it into a proper rule (or ships it as-is), and pushes a new version.</li>
        <li>Everyone's app updates the next time it's opened. Then tap <b>Remove fixes that now ship with the app</b> under My fixes.</li></ol>
        <p class="hint">${n} fix${n === 1 ? '' : 'es'} ready · ${todo} text${todo === 1 ? '' : 's'} still unfixed (sent too, so they can be automated).</p>
        <div class="acts col"><button class="btn go" data-k="copy">Copy for Claude</button><button class="btn ghost" data-k="file">Download fixes file</button><button class="btn ghost" data-k="issue">Open a GitHub issue</button></div>
        <h4>Send fixes to Claude automatically</h4>
        <p class="hint">When you save a fix with a <b>note for Claude</b>, it's sent as a GitHub issue. Claude's card-fix run checks for new ones on Monday, Wednesday and Friday nights, builds the fix in properly and pushes an update (or ask Claude in a chat to handle open rule-fix issues); the fix then shows <b>built in ✓</b> under Fixes. Without a token, GitHub opens with the fix filled in and you tap Submit. With a token it's sent silently. To make one: GitHub → Settings → Developer settings → Fine-grained tokens → only this repository → Issues: Read and write.</p>
        <p class="hint"><b>Publishing fixes:</b> "Publish to the app" writes the fix into the app itself (data/published-fixes.json), so every phone gets it on its next start. For that, the token needs <b>Contents: Read and write</b> on the commander-sim repo, as well as <b>Issues: Read and write</b> for sending to Claude. Make one at github.com → Settings → Developer settings → Fine-grained tokens.</p>
        <label class="field">GitHub token <small>(kept on this device only)</small><input name="ghtoken" type="password" placeholder="github_pat_…" value="${h(ghToken())}"></label>
        <div class="acts"><button class="btn ghost" data-k="savetoken">Save token</button>${ghToken() ? '<button class="btn ghost" data-k="cleartoken">Remove token</button>' : ''}</div>
        <h4>Developer mode</h4><p class="hint">The Dev menu locks every time the app is reopened; enter the passcode again to come back.</p><div class="acts"><button class="btn ghost" data-k="relock">Lock now</button><button class="btn ghost" data-k="lock">Turn off Dev menu on this device</button></div>`;
    }
    screen('Dev', `${devTabsHtml(state, { todo, news: inbox().filter((r) => r.status === 'new').length, fixes: fixes.length })}${body}`);
    { const row = document.querySelector('.tabs.devtabs'); const on = row?.querySelector('.on'); if (row && on) row.scrollLeft = Math.max(0, on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2); }
    if (state.tab === 'online') wireLabPage(app, render); // v1.198: the lab's buttons did nothing
    const ks = app.querySelector('.ksearch');
    if (ks) { ks.oninput = () => { state.kq = ks.value; const pos = ks.selectionStart; render(); const nb = app.querySelector('.ksearch'); nb.focus(); nb.setSelectionRange(pos, pos); }; }
    app.querySelectorAll('[data-ksel]').forEach((sl) => { sl.onchange = () => { state[sl.dataset.ksel] = sl.value; render(); }; });
    const dsl = app.querySelector('[data-dsel]');
    if (dsl) dsl.onchange = async () => {
      let sel = null;
      if (dsl.value === 'pc:pick') sel = await decks.pickPrecon(); else if (dsl.value) sel = JSON.parse(dsl.value);
      if (sel) { state.dsel = sel; state.dres = null; } render();
    };
    const dn = app.querySelector('[data-dnote]'); if (dn) dn.oninput = () => { state.dnote = dn.value; };
    const ct = app.querySelector('.ctest'); if (ct) ct.oninput = () => { state.ctest = ct.value; const pos = ct.selectionStart; render(); const nb = app.querySelector('.ctest'); nb.focus(); nb.setSelectionRange(pos, pos); };
    const sb = app.querySelector('.devfilter .search:not(.ksearch):not(.ctest)');
    if (sb) { sb.oninput = () => { state.q = sb.value; const pos = sb.selectionStart; render(); const nb = app.querySelector('.devfilter .search'); nb.focus(); nb.setSelectionRange(pos, pos); }; }
    const cf = app.querySelector('.cardsearch');
    if (cf) {
      const inp = cf.querySelector('input'); let tm;
      inp.oninput = () => { state.cq = inp.value; clearTimeout(tm); tm = setTimeout(async () => { const list = inp.value.length > 1 ? await autocomplete(inp.value).catch(() => []) : []; const dl = cf.querySelector('datalist'); if (dl) dl.innerHTML = list.slice(0, 12).map((n) => `<option value="${h(n)}">`).join(''); }, 250); };
      cf.onsubmit = (e) => { e.preventDefault(); if (inp.value.trim()) cardLab(inp.value.trim(), { testCard, onSaved: render }); };
    }
    app.onclick = async (e) => {
      const ct = e.target.closest('[data-ctog]'); if (ct) { const l = localCards(); const c = l[+ct.dataset.ctog]; c.enabled = c.enabled === false; saveLocalCards(l); return render(); }
      const ra = e.target.closest('[data-ra]'); if (ra) {
        const id = ra.closest('[data-rid]').dataset.rid; const list = inbox(); const r = list.find((x) => x.id === id); if (!r) return;
        const note = ra.closest('li').querySelector('[data-rnote]')?.value.trim() ?? r.note; r.note = note;
        const a = ra.dataset.ra;
        if (a === 'open') { state.ropen = id; return render(); }
        if (a === 'fix') { saveInbox(list); return r.texts?.length ? fixEditor(r.texts, { card: r.card, oracle: r.oracle }, render) : cardLab(r.card, { testCard, onSaved: render }); }
        if (a === 'copy') { try { await navigator.clipboard.writeText(reportText(r)); toast('Copied'); } catch { toast('Copy not allowed here'); } return; }
        if (a === 'fixed' || a === 'dismiss') { r.status = a === 'fixed' ? 'fixed' : 'dismissed'; state.ropen = null; saveInbox(list); return render(); }
        if (a === 'claude') {
          const res = await sendReportToClaude(r, note);
          if (res.ok && res.manual) { window.open(res.url, '_blank'); r.status = 'claude'; toast('GitHub opened with it filled in — tap Submit. (A token under Send → Setup skips this.)', 5000); }
          else if (res.ok) { r.status = 'claude'; r.issue = res.number; toast(`Sent to Claude (#${res.number}) — built in by Claude's weekly run on Sunday.`, 4000); }
          else { toast(res.error, 4000); }
          state.ropen = null; saveInbox(list); return render();
        }
      }
      if (e.target.closest('[data-k=rall]')) { state.rAll = !state.rAll; return render(); }
      if (e.target.closest('[data-k=rpaste]')) { const v = app.querySelector('.rpaste').value; try { const r = await addToInbox(v); toast(r.added ? `${r.added} report${r.added > 1 ? 's' : ''} added` : 'Already added'); } catch { toast('That isn\'t a report link'); } return render(); }
      const da = e.target.closest('[data-da]') || (e.target.closest('[data-drow]') && !e.target.closest('button') ? e.target.closest('[data-drow]') : null);
      if (da && state.dres) {
        const row = state.dres.rows.find((x) => x.name === da.closest('[data-drow]').dataset.drow); if (!row) return;
        const after = () => { decks.recheck(state.dres.rows); render(); };
        if ((da.dataset.da || (row.texts.length ? 'fix' : 'lab')) === 'fix') return fixEditor(row.texts, { card: row.name, oracle: row.oracle, typeLine: row.typeLine }, after);
        return cardLab(row.name, { testCard, onSaved: after });
      }
      const oc = e.target.closest('[data-card]'); if (oc) return cardLab(oc.dataset.card, { testCard, onSaved: render });
      if (e.target.closest('[data-k=todo]')) { state.onlyTodo = !state.onlyTodo; return render(); }
      if (e.target.closest('[data-k=donly]')) { state.donly = !state.donly; return render(); }
      const tab = e.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; return render(); }
      if (e.target.closest('a, select, input')) return;
      if (e.target.closest('[data-k="sendallfixes"]')) {
        const list = localFixes().filter((f) => !f.sent?.n);
        const r = await sendAllFixesToClaude(list);
        if (r.ok && !r.manual) { for (const f of list) upsertFix({ ...f, sent: { n: r.number, at: Date.now() } }); toast(`Sent ${list.length} fixes to Claude (#${r.number})`); }
        else if (r.ok) { for (const f of list) upsertFix({ ...f, sent: { manual: true, at: Date.now() } }); window.open(r.url, '_blank'); }
        else toast(r.error, 4000);
        return render();
      }
      const rs = e.target.closest('[data-resend]'); if (rs) { const f = localFixes()[+rs.dataset.resend]; if (!ghToken()) { window.open(manualIssueUrl(f), '_blank'); upsertFix({ ...f, sent: { manual: true, at: Date.now() } }); return render(); } const r = await sendFixToClaude(f); if (r.ok && !r.manual) { upsertFix({ ...f, sent: { n: r.number, at: Date.now() } }); toast(`Sent to Claude (#${r.number})`); } else if (r.ok) { upsertFix({ ...f, sent: { manual: true, at: Date.now() } }); window.open(r.url, '_blank'); } else toast(r.error, 4000); return render(); }
      const kf = e.target.closest('[data-kfix]'); if (kf) { const k = KEYWORDS.find((x) => x.n === kf.dataset.kfix); return fixEditor([k.p], { card: `${k.n} (sample line)`, typeLine: k.k === 'action' ? 'Sorcery' : 'Creature — Test', hint: k.a }, () => { kwCache.clear(); render(); }); }
      const kli = e.target.closest('[data-kw]'); if (kli) { state.kopen = state.kopen === kli.dataset.kw ? null : kli.dataset.kw; return render(); }
      const pb = e.target.closest('[data-pub]'); if (pb) {
        const f = localFixes()[+pb.dataset.pub]; const un = isPublished(f);
        if (!un && !check(f.replace || '', f.level || 'sentence').ok && f.replace) { toast('The game doesn\'t fully understand this fix yet, so it can\'t be published. Open it and finish it first.', 4500); return; }
        pb.disabled = true; pb.textContent = un ? 'Unpublishing…' : 'Publishing…';
        const r = await publishFix(f, { remove: un, by: settingsName() });
        toast(r.ok ? (un ? 'Unpublished — phones drop it on their next start.' : 'Published ✓ Every phone gets this fix the next time Commander Realms opens (about a minute). Claude reviews it in the weekly report.') : `Not published: ${r.error}`, 5500);
        return render();
      }
      const tog = e.target.closest('[data-tog]'); if (tog) { const list = localFixes(); const f = list[+tog.dataset.tog]; f.enabled = f.enabled === false; saveLocalFixes(list); return render(); }
      const li = e.target.closest('[data-i]'); if (li) { const f = shown[+li.dataset.i]; return fixEditor([f.text], { card: f.cards[0], oracle: f.oracle?.[f.cards[0]], typeLine: f.types?.[f.cards[0]] }, render); }
      const lf = e.target.closest('[data-fx]'); if (lf && !e.target.closest('[data-tog]')) { const f = fixes[+lf.dataset.fx]; return fixEditor([f.match], { card: f.card, oracle: f.oracle, typeLine: f.typeLine }, render); }
      const cdk = e.target.closest('[data-cdeck]'); if (cdk) {
        const go2 = () => { const d = restoreCustomDeck(cdk.dataset.cdeck, saveDeck); toast(d ? `"${d.title}" is in My decks with its original list` : 'That deck isn\'t yours', 3500); render(); };
        if (cdk.dataset.present === '1') { const s2 = sheet(`<h3>Reset this deck?</h3><p>Your saved copy goes back to the original 100-card list. Changes you made to it are lost.</p><div class="acts"><button class="btn danger" data-y>Reset</button><button class="btn ghost" data-n>Cancel</button></div>`); s2.el.onclick = (ev) => { if (ev.target.closest('[data-y]')) { s2.close(); go2(); } else if (ev.target.closest('[data-n]')) s2.close(); }; return; }
        return go2();
      }
      const cu = e.target.closest('[data-cuse]'); if (cu) { state.ctest = cu.dataset.cuse; render(); app.querySelector('.ctest')?.scrollIntoView({ block: 'center' }); return; }
      const cfx = e.target.closest('[data-cfix]'); if (cfx && state.cres) { const [i, j] = cfx.dataset.cfix.split(':').map(Number); const c = state.cres[i]?.cards[j]; if (c) return fixEditor([c.line], { card: c.name, oracle: c.oracle, typeLine: c.typeLine, hint: `The game can't count "${state.cres[i].phrase}". Rewrite it with a wording from Dev → Counts (for example "for each color among permanents you control"), or describe what it should do and send it to Claude.` }, render); }
      const b = e.target.closest('[data-k]'); if (!b) return;
      const k = b.dataset.k;
      if (k === 'cscan') { const w = sheet('<div class="busy"><div class="spin"></div><p>Reading your decks…</p></div>', { dismissable: false }); try { state.cres = await scanCounts((d, t) => { const p = w.el.querySelector('p'); if (p) p.textContent = `Reading your decks… ${d}/${t}`; }); } catch (err) { toast(err.message, 5000); } w.close(); return render(); }
      if (k === 'dcheck' && state.dsel) { try { state.dres = await decks.check(state.dsel); } catch (err) { toast(err.message, 5000); } return render(); }
      if ((k === 'dtest' || k === 'dtestai') && state.dsel) return decks.test(state.dsel, k === 'dtestai' ? 'ai' : 'table');
      if ((k === 'dsend' || k === 'dcopy') && state.dres) {
        const issue = deckIssue(state.dres.title, state.dres.rows, state.dnote || '');
        if (k === 'dcopy') { try { await navigator.clipboard.writeText(`${issue.title}\n\n${issue.body}`); toast('Copied — paste it into your chat with Claude'); } catch { download('deck-check.md', `${issue.title}\n\n${issue.body}`); toast('Clipboard blocked — downloaded it instead'); } return; }
        const res = await sendIssue(issue);
        if (res.ok && res.manual) { if (res.cut) { try { await navigator.clipboard.writeText(issue.body); } catch { /* ignore */ } } window.open(res.url, '_blank'); toast(res.cut ? 'The list is long: GitHub has the start of it, and the whole list is on your clipboard — paste it in before Submit.' : 'GitHub opened with it filled in — tap Submit. (A token under Send → Setup skips this.)', 6000); }
        else if (res.ok) toast(`Sent to Claude (#${res.number}) — built in by Claude's weekly run on Sunday.`, 4000);
        else toast(res.error, 4000);
        return;
      }
      if (k === 'scan') { const n = await scanDecks(); toast(`Scanned your decks: ${n} text${n === 1 ? '' : 's'} not automated`); return render(); }
      if (k === 'clearfound') { saveFound(listFound().filter((f) => fixFor(f.text) == null && !nowAutomated(f))); return render(); }
      if (k === 'pruneshipped') { const sh = shippedFixes().map((x) => normRule(x.match)); saveLocalFixes(localFixes().filter((f) => !sh.includes(normRule(f.match)))); toast('Removed'); return render(); }
      const bundle = exportBundle(APP_VERSION);
      const text = `Commander Realms — rule fixes from the Dev menu (app ${APP_VERSION}). Please review these and build them into the app for everyone.\n\n\`\`\`json\n${JSON.stringify(bundle, null, 1)}\n\`\`\``;
      if (k === 'copy') { try { await navigator.clipboard.writeText(text); toast('Copied — paste it into your chat with Claude'); } catch { download('commander-sim-rule-fixes.json', JSON.stringify(bundle, null, 1)); toast('Clipboard blocked — downloaded the file instead'); } }
      if (k === 'file') download(`commander-sim-rule-fixes-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle, null, 1));
      if (k === 'savetoken') { setGhToken(app.querySelector('[name=ghtoken]').value); toast(ghToken() ? 'Token saved on this device' : 'Token removed'); return render(); }
      if (k === 'cleartoken') { setGhToken(''); toast('Token removed'); return render(); }
      if (k === 'issue') {
        const body = text.length < 6000 ? text : `Commander Realms rule fixes (app ${APP_VERSION}): ${bundle.fixes.length} fixes, ${bundle.unfixed.length} unfixed texts. The list is too long for a link — the file is attached.`;
        if (text.length >= 6000) download('commander-sim-rule-fixes.json', JSON.stringify(bundle, null, 1));
        window.open(`https://github.com/${REPO}/issues/new?title=${encodeURIComponent(`Rule fixes (${bundle.fixes.length}) — ${new Date().toLocaleDateString()}`)}&body=${encodeURIComponent(body)}`, '_blank');
      }
      if (k === 'lock') { setDev(false); toast('Dev menu turned off'); go('settings'); }
      if (k === 'relock') { lockDev(); toast('Dev menu locked'); go('home'); }
    };
  };
  render();
}

// Unlock prompt (from Settings: tap the version number seven times).
export function devUnlock(checkDevCode, onDone, onCancel) {
  let done = false;
  const s = sheet(`<h3>Developer</h3><p class="hint">Enter the dev passcode${devOn() ? ' to open the Dev menu (it locks again when the app is reopened)' : ' to turn on the Dev menu on this device'}.</p>
    <form><input name="c" type="password" autocomplete="off" placeholder="Passcode"><button class="btn go">Unlock</button></form>`, { onClose: () => { if (!done) onCancel?.(); } });
  s.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const ok = await checkDevCode(new FormData(e.target).get('c')).catch(() => false);
    if (!ok) { toast('Wrong passcode'); return; }
    done = true; setDev(true); s.close(); toast('Dev menu unlocked'); onDone?.();
  };
}


// ---------- Card editor: how the game reads one card, with live editing ----------
const trigText = (t) => explainTrigger(t);
// v1.86: published-fix status on the Fixes tab.
function pubTag(f) {
  const p = publishedFixes().find((x) => normRule(x.match) === normRule(f.match)); if (!p) return '';
  return p.review === 'ok' ? '<span class="tag ok">published · reviewed ✓</span>' : p.review === 'rejected' ? `<span class="tag todo" title="${h(p.reviewNote || '')}">published · needs a change${p.reviewNote ? ': ' + h(p.reviewNote) : ''}</span>` : '<span class="tag mine">published · review pending</span>';
}
const settingsName = () => { try { return JSON.parse(localStorage.getItem('edhsim.settings.v1') || '{}').name || ''; } catch { return ''; } };
export function cardBreakdown(d) {
  const li = (ok, head, body = '') => `<li class="${ok ? 'ok' : 'warnline'}">${ok ? '✓' : '✗'} ${head}${body ? `<div class="explain">${body}</div>` : ''}</li>`;
  const ex = (effs) => (effs || []).map((e) => h(explainEffect(e))).join('<br>');
  const rows = [];
  const kws = [...(d.keywords || [])].filter((k) => !/^prot:/.test(k));
  if (kws.length) rows.push(li(true, `<b>Keywords</b>: ${h(kws.join(', '))}`));
  if (d.addCost) rows.push(li(true, '<b>Extra cost to cast</b>', h(d.addCost)));
  if (d.entersTapped) rows.push(li(true, '<b>Enters tapped</b>'));
  for (const st of d.statics || []) rows.push(li(true, '<b>Always on</b>', h(staticText(st))));
  for (const t of d.triggers || []) rows.push(li(!t.unhandled?.length, `<b>When</b> ${h(trigText(t))}${t.cond ? ` <small>(only if ${h(explainCond(t.cond))})</small>` : ''}${t.optional ? ' <small>(optional)</small>' : ''}`, ex(t.effects) + (t.unhandled?.length ? `<br>Not understood: ${t.unhandled.map(h).join(' / ')}` : '')));
  for (const a of d.activated || []) rows.push(li(!a.unhandled?.length && !a.cost?.unhandled, `<b>Ability</b> <code>${h(a.cost?.raw || a.costText || '')}</code>${a.sorcery ? ' <small>(sorcery speed)</small>' : ''}${a.cond ? ` <small>(only if ${h(explainCond(a.cond))})</small>` : ''}`, ex(a.effects) + (a.unhandled?.length ? `<br>Not understood: ${a.unhandled.map(h).join(' / ')}` : '')));
  if (d.spell) rows.push(li(!d.spell.unhandled?.length, '<b>When it resolves</b>', ex(d.spell.effects) + (d.spell.unhandled?.length ? `<br>Not understood: ${d.spell.unhandled.map(h).join(' / ')}` : '')));
  for (const u of d.unhandledStatic || []) rows.push(li(false, h(u)));
  const bad = rows.filter((r) => r.includes('warnline')).length;
  return { html: `<ul class="devcheck">${rows.join('') || '<li class="hint">No rules text.</li>'}</ul>`, bad };
}
export async function cardLab(name, { testCard, onSaved } = {}) {
  let sf;
  try { sf = await fuzzy(name); } catch { sf = null; }
  if (!sf) { toast(`Couldn't find “${name}” (offline?)`); return; }
  const face = sf.card_faces?.[0] || sf;
  const original = { oracle_text: face.oracle_text || sf.oracle_text || '', type_line: face.type_line || sf.type_line || '', power: face.power ?? sf.power ?? '', toughness: face.toughness ?? sf.toughness ?? '' };
  const saved = localCards().find((c) => c.name.toLowerCase() === sf.name.toLowerCase());
  const cur = saved || original;
  const s = sheet(`<h3>${h(sf.name)}</h3>
    <p class="hint">${h(original.type_line)}${sf.mana_cost ? ` · ${h(sf.mana_cost)}` : ''}${original.power !== '' ? ` · ${h(original.power)}/${h(original.toughness)}` : ''} · <a href="${h(sf.scryfall_uri || `https://scryfall.com/search?q=!%22${encodeURIComponent(sf.name)}%22`)}" target="_blank" rel="noopener">Scryfall ↗</a></p>
    ${saved ? '<p class="tag mine">You have an edit for this card</p>' : cardOverride(sf.name) ? '<p class="tag ok">An edit ships with the app</p>' : ''}
    <h4>How the game reads it</h4><div class="labout"></div>
    <h4>Edit the card <small>(changes apply to new games; ~ means this card)</small></h4>
    <label class="field">Rules text<textarea name="ot" rows="7">${h(cur.oracle_text)}</textarea></label>
    <div class="plain"></div>
    <div class="brow"><label class="field" style="flex:2">Type line<input name="tl" value="${h(cur.type_line)}"></label><label class="field">Power<input name="pw" value="${h(cur.power ?? '')}"></label><label class="field">Toughness<input name="tg" value="${h(cur.toughness ?? '')}"></label></div>
    <details class="chips"><summary>Words the game knows — tap to insert</summary>${WORD_CHIPS.map(([g, list]) => `<div class="chipgrp"><small>${h(g)}</small>${list.map((c) => `<button type="button" class="chip" data-chip="${h(c)}">${h(c.length > 46 ? c.slice(0, 44) + '…' : c)}</button>`).join('')}</div>`).join('')}</details>
    <label class="field">Notes for Claude <small>(what the card should really do — writing a note also <b>sends this edit to Claude</b>)</small><textarea name="notes" rows="2">${h(saved?.notes || '')}</textarea></label>
    <div class="acts"><button class="btn go" data-k="save">Save edit</button>${saved ? '<button class="btn ghost danger" data-k="del">Remove my edit</button>' : ''}<button class="btn ghost" data-k="reset">Back to the printed text</button></div>
    <div class="acts">${testCard ? '<button class="btn ghost" data-k="test">▶ Test it on a practice table</button>' : ''}<button class="btn ghost" data-k="rul">Official rulings</button></div><div class="rulings"></div>`, { tall: true, onClose: () => setPreviewCard(null) });
  const el = s.el; const $f = (n) => el.querySelector(`[name=${n}]`);
  const vals = () => ({ name: sf.name, oracle_text: $f('ot').value, type_line: $f('tl').value, power: $f('pw').value, toughness: $f('tg').value });
  const upd = () => {
    setPreviewCard(vals());
    const d = makeDef(sf);
    const r = cardBreakdown(d);
    el.querySelector('.labout').innerHTML = `${r.html}<p class="hint">${r.bad ? `${r.bad} part${r.bad > 1 ? 's' : ''} the game can't do yet (they become manual steps).` : 'Everything on this card is automated.'}</p>`;
    // Plain words: offer game wording for lines that aren't understood.
    const box = el.querySelector('.plain'); const lines = $f('ot').value.split('\n');
    const better = lines.map((l) => { if (!l.trim()) return l; const t = toGameWords(l, sf.name); return t === l.trim() + '.' ? l : t; });
    const changed = better.join('\n') !== lines.join('\n');
    if (changed) { setPreviewCard({ ...vals(), oracle_text: better.join('\n') }); const r2 = cardBreakdown(makeDef(sf)); setPreviewCard(vals()); box.innerHTML = r2.bad < r.bad ? `<button type="button" class="sug" data-plainall><span>${h(better.join(' / '))}</span><small>✓ in game words: ${r.bad - r2.bad} more part${r.bad - r2.bad > 1 ? 's' : ''} understood — tap to use</small></button>` : ''; box.dataset.text = better.join('\n'); }
    else box.innerHTML = '';
  };
  upd();
  el.addEventListener('input', (e) => { if (e.target.closest('textarea, input')) upd(); });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-plainall]')) { $f('ot').value = el.querySelector('.plain').dataset.text; return upd(); }
    const ch = e.target.closest('[data-chip]'); if (ch) { const t = $f('ot'); const a0 = t.selectionStart ?? t.value.length; t.value = t.value.slice(0, a0) + ch.dataset.chip + t.value.slice(t.selectionEnd ?? a0); t.focus(); return upd(); }
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    if (k === 'reset') { $f('ot').value = original.oracle_text; $f('tl').value = original.type_line; $f('pw').value = original.power; $f('tg').value = original.toughness; return upd(); }
    if (k === 'del') { deleteCard(sf.name); setPreviewCard(null); s.close(); toast('Edit removed'); onSaved?.(); return; }
    if (k === 'rul') { const box = el.querySelector('.rulings'); box.innerHTML = '<p class="hint">Loading…</p>'; try { const list = await rulings(sf.id); box.innerHTML = list.length ? `<ul class="tips">${list.map((r) => `<li><small>${h(r.published_at || '')}</small> ${h(r.comment)}</li>`).join('')}</ul>` : '<p class="hint">No rulings.</p>'; } catch { box.innerHTML = '<p class="hint">Couldn\'t load rulings.</p>'; } return; }
    if (k === 'test') { setPreviewCard(null); s.close(); testCard(sf.name); return; }
    if (k === 'save') {
      const v = vals(); const notes = $f('notes').value.trim();
      const same = v.oracle_text === original.oracle_text && v.type_line === original.type_line && String(v.power) === String(original.power) && String(v.toughness) === String(original.toughness);
      if (same && !notes) { toast('Nothing changed — nothing to save'); return; }
      const ov = { ...v, original: original.oracle_text, notes, enabled: true, sent: saved?.sent };
      upsertCard(ov); setPreviewCard(null);
      if (notes && notes !== saved?.notes) {
        if (!ghToken()) { window.open(manualCardIssueUrl(ov), '_blank'); upsertCard({ ...ov, sent: { manual: true, at: Date.now() } }); toast('Edit saved. GitHub opened with it filled in — tap Submit to send it to Claude.', 6000); }
        else { const r = await sendCardToClaude(ov); if (r.ok) { upsertCard({ ...ov, sent: { n: r.number, at: Date.now() } }); toast(`Edit saved and sent to Claude (#${r.number}).`, 4500); } else toast(`Saved here, but sending failed: ${r.error}`, 5000); }
      } else toast('Edit saved — it applies to new games on this device.' + (notes ? '' : ' Add a note to have it built in for everyone.'), 4000);
      s.close(); onSaved?.();
    }
  });
}
