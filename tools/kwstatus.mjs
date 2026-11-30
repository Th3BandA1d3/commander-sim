// Keyword coverage, exactly as Dev → Keywords shows it: node tools/kwstatus.mjs [--all] [/tmp/realdata]
// With the real-card corpus (tools/get-realdata.sh), each keyword also shows how many precon card copies use it,
// and the lists are sorted by that, so the most-played keywords get fixed first.
// Lists keywords that are not automated, approximated or label-only (with the approximation used).
import fs from 'node:fs';
import { KEYWORDS } from '../js/data/keywords.js';
const DATA = process.argv.slice(2).find((a) => a.startsWith('/')) || '/tmp/realdata';
const uses = new Map();
try {
  const cards = new Map(JSON.parse(fs.readFileSync(`${DATA}/cards.json`, 'utf8')).map((c) => [c.name, c]));
  for (const d of JSON.parse(fs.readFileSync(`${DATA}/precons.json`, 'utf8'))) for (const e of [...d.commanders, ...d.cards]) {
    const c = cards.get(e.name); if (!c) continue;
    const txt = `${(c.keywords || []).join(' ')} ${c.oracle_text || ''}`.toLowerCase();
    for (const k of KEYWORDS) if (txt.includes(k.n.toLowerCase())) uses.set(k.n, (uses.get(k.n) || 0) + (e.qty || 1));
  }
} catch { /* no corpus: lists stay in rules order */ }
globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { kwStatus } = await import('../js/ui/devui.js');
const by = { auto: [], builtin: [], approx: [], label: [], manual: [], core: [] };
for (const k of KEYWORDS) { const st = kwStatus(k); by[st.s].push({ k, st }); }
console.log(`Keywords: ${KEYWORDS.length} · automated ${by.auto.length} · approximated ${by.approx.length} · not automated ${by.manual.length} · label only ${by.label.length} · built in ${by.builtin.length} · core/skipped ${by.core.length}`);
for (const [s, title] of [['manual', 'NOT AUTOMATED'], ['approx', 'APPROXIMATED'], ['label', 'LABEL ONLY (recognised, no effect)']]) {
  console.log(`\n## ${title} (${by[s].length})`);
  for (const { k, st } of [...by[s]].sort((a, b) => (uses.get(b.k.n) || 0) - (uses.get(a.k.n) || 0))) console.log(`- ${k.n} [${k.k}, ${k.r}] ${uses.size ? `${uses.get(k.n) || 0} precon copies · ` : ''}sample: ${JSON.stringify(k.p)}${s === 'approx' ? ` — ${st.why}` : ''}`);
}
if (process.argv.includes('--all')) for (const { k } of by.auto) console.log(`auto: ${k.n}`);
