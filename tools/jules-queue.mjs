// Next small card-fix issues: the most important Commander-legal cards that need only a small fix (at most 2 unhandled
// sentences, none on the "needs a bigger change" skip list), as GitHub issue drafts (label `card-fix`).
// (Built for Google's Jules, which shut down on Dec 31, 2026; the Mon/Wed/Fri Claude run now works this queue itself.)
//   node tools/priority.mjs --json --top 3000 > /tmp/pr.json
//   node tools/jules-queue.mjs /tmp/pr.json 45 "<names with an open issue, one per line in a file>"  → JSON lines {title, body}
// The Mon/Wed/Fri Claude run creates these issues with label `jules-queue`; .github/workflows/jules-daily.yml moves 15 a
// day to label `jules`, which hands them to Jules. See AGENTS.md for what Jules is told to do.
import fs from 'node:fs';
const [prFile, nArg, skipFile] = process.argv.slice(2);
const n = +nArg || 45;
const pr = JSON.parse(fs.readFileSync(prFile, 'utf8'));
const open = new Set(skipFile && fs.existsSync(skipFile) ? fs.readFileSync(skipFile, 'utf8').split('\n').map((s) => s.trim().toLowerCase()).filter(Boolean) : []);
const norm = (x) => x.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\{[^}]+\}/g, '{M}').replace(/\b\d+\b|\b(one|two|three|four|five|six|seven|x)\b/g, 'N').replace(/[+-]N\/[+-]N/g, '±N/±N').replace(/\s+/g, ' ').replace(/\.$/, '').trim();
const big = new Set(fs.readFileSync(new URL('./cluster-skip.txt', import.meta.url), 'utf8').split('\n').filter((l) => !l.startsWith('#') && l.includes(' # ')).map((l) => l.replace(/\s+#.*$/, '').trim()));
const all = JSON.parse(fs.readFileSync(`${process.env.REALDATA || '/tmp/realdata'}/allcards.json`, 'utf8'));
const by = new Map(all.map((c) => [c.name, c]));
let k = 0;
for (const t of pr.next) {
  if (k >= n) break;
  if (open.has(t.name.toLowerCase()) || t.texts.length > 2 || t.texts.some((x) => big.has(norm(x)))) continue;
  const sf = by.get(t.name); if (!sf) continue;
  const why = [...t.why.map((w) => w.replace(/^deck:/, "owner's deck: ").replace(/^starter:/, 'starter deck: ')), t.precons ? `in ${t.precons} Commander precons` : ''].filter(Boolean).join('; ');
  const body = `**Card:** ${t.name} (${sf.type_line})\n**Why it matters:** ${why}\n\n**Oracle text:**\n> ${(sf.oracle_text || '').replace(/\n/g, '\n> ')}\n\n**Sentences the game can't read yet:**\n${t.texts.map((x) => `- ${x}`).join('\n')}\n\nFollow AGENTS.md: a general rule, plain English in js/ui/explain.js, a test in tests/tokens.mjs that plays it, all tests passing. One small PR titled "Card fix: ${t.name}".`;
  console.log(JSON.stringify({ title: `Card fix: ${t.name}`, body })); k++;
}
