// Menus and Guide (v1.194): node tests/menus.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { GUIDE, GUIDE_GROUPS } = await import('../js/guide.js'); const { PROGRESS } = await import('../js/data/progress.js');
const { kwStatus, devTabsHtml, progressHtml } = await import('../js/ui/devui.js'); const { KEYWORDS } = await import('../js/data/keywords.js');
let pass = 0; let fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); } };
const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'); const board = src('js/ui/board.js'); const app = src('js/app.js');
test('every Guide section is in exactly one group', () => { assert.deepEqual(GUIDE_GROUPS.flatMap((g) => g.ids).sort(), GUIDE.map((g) => g.id).sort()); });
test('every button in the game menus does something', () => {
  for (const fn of ['menuSheet', 'toolsSheet']) { const at = board.indexOf(`  ${fn}() {`); const body = board.slice(at, board.indexOf('\n  }\n', at)); const keys = [...body.matchAll(/menuBtn\('(\w+)'/g)].map((m) => m[1]); assert.ok(keys.length > 5, fn); for (const k of keys) assert.ok(new RegExp(`k === '${k}'`).test(body), `${fn}: ${k}`); }
});
test('no setting was lost when Settings was grouped', () => { for (const n of ['name', 'aiSpeed', 'animations', 'shuffleAnim', 'holidays', 'coach', 'chatter', 'flipbook', 'showArt', 'stopForInstants', 'autoCommandZone', 'payChoice', 'myAssist', 'aiAssist', 'playmat', 'tilt', 'sleeve', 'edhrecProxy']) assert.equal([...app.matchAll(new RegExp(`name="${n}"|\\$\\{sw\\('${n}'`, 'g'))].length >= 1, true, n); });
test('the progress numbers make sense and the Guide uses them', () => { for (const k of ['legal', 'all', 'precons']) assert.ok(PROGRESS[k][0] > 0 && PROGRESS[k][0] <= PROGRESS[k][1], k); for (const [k, [a, b]] of Object.entries(PROGRESS.keywords)) assert.ok(a <= b && b > 0, k); assert.ok(GUIDE.find((g) => g.id === 'auto').html.includes(`${PROGRESS.precons[0]} of the ${PROGRESS.precons[1]}`)); assert.ok(!GUIDE.some((g) => /undefined|NaN/.test(g.html))); });
test('Dev keywords use real cards: Flying works, Suspect does not, Banding does nothing', () => { const st = (n) => kwStatus(KEYWORDS.find((k) => k.n === n)); assert.equal(st('Flying').s, 'auto'); assert.equal(st('Banding').s, 'manual'); assert.ok(/\d+ of the \d+ cards/.test(st('Suspect').why) || PROGRESS.keywords.Suspect[0] === PROGRESS.keywords.Suspect[1]); });
test('Dev tabs: every page is reachable, and a group reopens where you left it', () => {
  const dev = src('js/ui/devui.js'); const pages = new Set([...dev.matchAll(/state\.tab === '(\w+)'\) \{/g)].map((m) => m[1])); pages.add('send'); const seen = new Set(); const st = { tab: 'home' };
  for (const g of ['home', 'found', 'fixes', 'online', 'keywords']) { st.tab = g; for (const m of devTabsHtml(st, { todo: 3 }).matchAll(/data-tab="(\w+)"/g)) seen.add(m[1]); }
  assert.deepEqual([...seen].sort(), [...pages].sort()); st.tab = 'cards'; devTabsHtml(st); st.tab = 'home'; assert.ok(devTabsHtml(st).includes('data-tab="cards"')); assert.ok(!/undefined|NaN/.test(devTabsHtml(st) + progressHtml()));
});
test('slanted table: each angle fills its window exactly (the numbers in styles.css agree), and flat is the default', () => {
  const css = src('styles.css'); const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} vs ${b}`);
  for (const k of ['gentle', 'steep']) {
    const m = new RegExp(`\\.tilt-${k} \\{ --a: ([\\d.]+)deg; --h: ([\\d.]+)cqh; --d: ([\\d.]+)cqh`).exec(css); assert.ok(m, k);
    const [a, H, d] = [m[1] * Math.PI / 180, m[2] / 100, m[3] / 100]; const s = d / (d + H * Math.sin(a)); near(H * Math.cos(a) * s, 1);
  }
  assert.ok(/tilt: 'flat'/.test(src('js/storage.js')));
});
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
