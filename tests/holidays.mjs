// Holiday looks: they start and end on the right day, by themselves, every year.
import assert from 'node:assert/strict';
const store = {}; globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
const { holidayOn, activeHoliday, tableLook, tableKey, myLook, cleanLook, countdown, nthWeekday, HOLIDAYS } = await import('../js/holidays.js');
const { checkAchievements, ACHIEVEMENTS } = await import('../js/achievements.js'); const { holidayCard, holidaySky } = await import('../js/ui/holifx.js');
let pass = 0; const test = (n, f) => { f(); pass++; console.log('  ✓ ' + n); };
const D = (y, m, d, hh = 12, mm = 0, ss = 0) => new Date(y, m - 1, d, hh, mm, ss); const id = (d) => holidayOn(d)?.id || null;
test("New Year's runs from Dec 31, 00:00 to Jan 2, 23:59 and is off on the days around it", () => {
  assert.equal(id(D(2026, 12, 30, 23, 59, 59)), null); for (const d of [D(2026, 12, 31, 0), D(2026, 12, 31, 23, 59, 59), D(2027, 1, 1, 0), D(2027, 1, 2, 23, 59, 59)]) { assert.equal(id(d), 'newyear'); assert.equal(holidayOn(d).year, 2027); }
  assert.equal(id(D(2027, 1, 3, 0)), null); assert.equal(id(D(2027, 7, 4)), null);
});
test('it repeats every year without an update', () => { for (let y = 2027; y < 2040; y++) { assert.equal(id(D(y, 1, 1)), 'newyear'); assert.equal(holidayOn(D(y, 12, 31)).year, y + 1); assert.equal(id(D(y, 6, 1)), null); } });
test('holidays that move: Thanksgiving, Labor Day and Memorial Day', () => {
  const f = (d) => `${d.getMonth() + 1}/${d.getDate()}`; assert.equal(f(nthWeekday(2027, 11, 4, 4)), '11/25'); assert.equal(f(nthWeekday(2026, 11, 4, 4)), '11/26'); assert.equal(f(nthWeekday(2027, 9, 1, 1)), '9/6'); assert.equal(f(nthWeekday(2027, 5, 1, -1)), '5/31'); assert.equal(f(nthWeekday(2026, 5, 1, -1)), '5/25');
});
test('the switch in Settings turns it off; the look can be tried early with ?holiday=newyear', () => {
  const ny = D(2027, 1, 1); assert.ok(activeHoliday({}, ny, '')); assert.equal(activeHoliday({ holidays: false }, ny, ''), null); assert.equal(activeHoliday({ holidays: false }, ny, '?holiday=newyear'), null);
  const t = activeHoliday({}, D(2026, 12, 26), '?holiday=newyear'); assert.ok(t.preview); assert.equal(t.year, 2027); assert.equal(activeHoliday({}, D(2026, 12, 26), '?holiday=nope'), null);
});
test("the playmat and sleeves are only used after 'Use', and the player's own come back afterwards", () => {
  const hol = holidayOn(D(2027, 1, 1)); const s = { playmat: 'ocean' }; assert.equal(tableLook(s, hol).mat, 'ocean'); s.holidayTable = tableKey(hol); assert.equal(tableLook(s, hol).mat, 'newyear'); assert.ok(tableLook(s, hol).sleeve);
  assert.deepEqual(tableLook(s, null), { mat: 'ocean', sleeve: null }); assert.equal(tableLook(s, holidayOn(D(2027, 12, 31))).mat, 'ocean', 'next year asks again');
});
test('the countdown ends at midnight', () => { const hol = holidayOn(D(2026, 12, 31)); assert.equal(countdown(hol, D(2026, 12, 31, 18, 30, 15)), '05:29:45'); assert.equal(countdown(hol, D(2026, 12, 31, 23, 59, 59)), '00:00:01'); assert.equal(countdown(hol, D(2027, 1, 1, 0)), null); });
test('the challenge is earned only by a win against the AI on the real days, and is kept', () => {
  const ctx = (o) => ({ g: { stats: { kills: [], cast: [] } }, me: { index: 0, life: 20 }, opps: [{}], gamesPlayed: 1, rounds: 9, won: true, ...o }); const got = (o) => checkAchievements(ctx(o)).some((a) => a.id === 'holiday-newyear');
  assert.ok(!got({ now: D(2026, 12, 30) })); assert.ok(!got({ now: D(2027, 1, 1), won: false })); assert.ok(!got({ now: D(2027, 1, 1), goldfish: true })); assert.ok(got({ now: D(2027, 1, 1) })); assert.ok(JSON.parse(store['edhsim.ach.v1'])['holiday-newyear']);
});
test('every holiday is complete and its files are kept for offline use', async () => {
  for (const x of HOLIDAYS) { assert.ok(ACHIEVEMENTS.some((a) => a.id === x.challenge.id)); assert.ok(holidaySky(x).includes('<svg')); assert.ok(holidayCard({ ...x, year: 2027 }, {}, false).includes('Challenge')); }
});
test('online: each player brings their own playmat and sleeves, and only safe values are accepted', () => {
  const S = { gold: '#c9a23c', azure: '#2f6ea8' }; const M = ['felt', 'ocean']; assert.deepEqual(myLook({ playmat: 'ocean', sleeve: 'azure', holidays: false }, S), { mat: 'ocean', sleeve: '#2f6ea8' }); assert.deepEqual(myLook({ holidays: false }, S), { mat: 'felt', sleeve: '#c9a23c' });
  assert.deepEqual(cleanLook({ mat: 'ocean', sleeve: '#2f6ea8' }, M), { mat: 'ocean', sleeve: '#2f6ea8' }); assert.equal(cleanLook({ mat: 'newyear' }, M).mat, 'newyear');
  assert.deepEqual(cleanLook({ mat: 'x" onclick="', sleeve: 'red;background:url(//x)' }, M), { mat: null, sleeve: null }); assert.deepEqual(cleanLook(undefined, M), { mat: null, sleeve: null });
});
const sw = (await import('node:fs')).readFileSync(new URL('../sw.js', import.meta.url), 'utf8'); test('offline list', () => assert.ok(sw.includes("'js/holidays.js'") && sw.includes("'js/ui/holifx.js'")));
console.log(`\n${pass} passed, 0 failed`);
