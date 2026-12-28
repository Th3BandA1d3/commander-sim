// Online test lab (v1.196): node tests/onlinelab.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { memStorage, seedFor, fakeNet, autopilot, manual, labPageHtml } = await import('../js/ui/onlinelab.js'); const net = await import('../js/net.js');
let pass = 0; let fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ✓ ' + name); } catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); } };
const phone = () => ({ peers: new Set(), lag: 0, offline: false }); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const PRE = 'cmdrsim-v1-';
const host = async (N, p, id, got) => { const P = N.peerFor(p); return new Promise((res, rej) => { const x = new P(PRE + id); x.on('open', () => res(x)); x.on('error', (e) => rej(new Error(e.type))); x.on('connection', (c) => { const l = new net.Link(c); c.on('open', () => got(l)); }); }); };
const join = async (N, p, id) => { const P = N.peerFor(p); return new Promise((res, rej) => { const x = new P(); x.on('error', (e) => rej(new Error(e.type))); x.on('open', () => { const c = x.connect(PRE + id); const l = new net.Link(c); c.on('open', () => res(l)); }); }); };
const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
await test('a phone gets decks and settings, never tokens, saves or the Dev unlock', () => {
  const real = memStorage({ 'edhsim.decks.v1': '[1]', 'edhsim.settings.v1': '{"name":"Me","aiSpeed":5}', 'edhsim.dev.ghtoken': 'T', 'edhsim.dev.on': '1', 'edhsim.backup.token': 'T', 'edhsim.save.v1': 'S', 'edhsim.save.pvp.v1': 'S', 'edhsim.friends.v1': 'K' });
  const s = seedFor(1, real); assert.deepEqual(Object.keys(s).sort(), ['edhsim.decks.v1', 'edhsim.settings.v1', 'edhsim.tips.v1']); assert.deepEqual(JSON.parse(s['edhsim.settings.v1']), { name: 'Bob', aiSpeed: 5 });
  const m = memStorage(s); m.setItem('a', 5); assert.equal(m.getItem('a'), '5'); assert.equal(m.getItem('zz'), null); assert.equal(m.length, 4); assert.equal(real.getItem('a'), null);
});
await test('two phones talk through net.js links, in order, even when the delay changes', async () => {
  const N = fakeNet(); const a = phone(), b = phone(); let L; const h = await host(N, a, 'AAAAA', (l) => { L = l; }); const g = await join(N, b, 'AAAAA'); const got = []; L.on('x', (m) => got.push(m.n)); let big = 0; L.on('big', (m) => { big = m.s.length; });
  b.lag = 120; g.send({ t: 'x', n: 1 }); b.lag = 0; g.send({ t: 'x', n: 2 }); g.send({ t: 'big', s: 'z'.repeat(50000) }); await wait(30); assert.deepEqual(got, []); await wait(160); assert.deepEqual(got, [1, 2]); assert.equal(big, 50000);
  N.forget(a); N.forget(b); await wait(5); assert.ok(L.closed && g.closed); assert.equal(N.rooms.size, 0); void h;
});
await test('going offline drops only that phone, blocks rejoining, and works again after', async () => {
  const N = fakeNet(); const a = phone(), b = phone(), c = phone(); await host(N, a, 'BBBBB', () => {}); const gb = await join(N, b, 'BBBBB'); const gc = await join(N, c, 'BBBBB');
  b.offline = true; N.cut(b); await wait(5); assert.ok(gb.closed); assert.ok(!gc.closed); await assert.rejects(join(N, b, 'BBBBB'), /network/); b.offline = false; const again = await join(N, b, 'BBBBB'); assert.ok(again.open);
  await assert.rejects(join(N, b, 'ZZZZZ'), /peer-unavailable/); await assert.rejects(host(N, c, 'BBBBB', () => {}), /unavailable-id/); for (const p of [a, b, c]) N.forget(p); await wait(5);
});
await test('the autopilot answers every question a guest can be asked, and gives the controls back', () => {
  const asks = /const METHODS = (\[[^\]]+\])/.exec(src('js/net.js'))[1]; class H { mainAction() { return 'me'; } } const hu = new H(); autopilot(hu);
  for (const m of JSON.parse(asks.replace(/'/g, '"'))) assert.equal(typeof hu[m], 'function', m); assert.notEqual(hu.mainAction, H.prototype.mainAction); manual(hu); assert.equal(hu.mainAction(), 'me'); assert.deepEqual(Object.keys(hu), []);
});
await test('phones are set up before any app code, and visits are not counted', () => { const i = src('index.html'); assert.ok(i.indexOf('__onlineLab.boot') > 0 && i.indexOf('__onlineLab.boot') < i.indexOf('localStorage')); assert.ok(src('js/stats.js').includes('__labPhone')); assert.ok(src('sw.js').includes('js/ui/onlinelab.js')); assert.ok(!/undefined|NaN/.test(labPageHtml())); });
await test('v1.198: the Dev menu connects the lab page, and every button on it does something', async () => {
  const dev = src('js/ui/devui.js'); assert.match(dev, /state\.tab === 'online'\) wireLabPage\(app, render\)/); assert.ok(dev.indexOf('wireLabPage(app, render)') > dev.indexOf("screen('Dev'"), 'after the page is drawn');
  const { wireLabPage } = await import('../js/ui/onlinelab.js'); const btns = () => [...labPageHtml().matchAll(/data-lab="(\w+)"(?: data-v="(\w+)")? class="([^"]*)"|data-lab="(\w+)"/g)].map((m) => ({ dataset: { lab: m[1] || m[4], v: m[2] }, on: m[3] === 'on' }));
  let draws = 0; const page = () => { const bs = btns(); wireLabPage({ querySelectorAll: () => bs }, () => { draws++; }); return bs; }; let bs = page(); assert.ok(bs.length >= 11 && bs.every((b) => typeof b.onclick === 'function'));
  const pick = (k, v) => { page().find((b) => b.dataset.lab === k && b.dataset.v === v).onclick(); return page().find((b) => b.dataset.lab === k && b.dataset.v === v).on; }; for (const [k, v] of [['phones', '3'], ['ais', '1'], ['auto', 'false'], ['real', 'true'], ['phones', '2'], ['real', 'false']]) assert.ok(pick(k, v), `${k} ${v}`); assert.equal(draws, 6); void bs;
});
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
