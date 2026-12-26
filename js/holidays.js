// Holiday looks (v1.175): the app checks the date and dresses itself up around big US holidays, then goes back to normal by
// itself. Nothing here changes the rules of the game or the player's own theme. Settings → Holiday looks turns it off.
// To add a holiday: give it `days`, a `look` (home banner), a `mat` + `sleeve`, a `win` effect and a challenge, then its styles.

// The nth weekday of a month (month 1–12, weekday 0 = Sunday). n = -1 means the last one.
export function nthWeekday(year, month, weekday, n) {
  if (n > 0) { const first = new Date(year, month - 1, 1).getDay(); return new Date(year, month - 1, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7); }
  const last = new Date(year, month, 0); return new Date(year, month, -((last.getDay() - weekday + 7) % 7));
}

// days(year) gives the first and last day (both included) of the holiday that STARTS in that year.
export const HOLIDAYS = [
  {
    id: 'newyear', name: "New Year's", days: (y) => [new Date(y, 11, 31), new Date(y + 1, 0, 2)],
    mat: 'newyear', sleeve: '#26348f', win: 'fireworks', matName: 'New Year table', matText: 'a midnight playmat with fireworks and midnight-blue sleeves',
    challenge: { id: 'holiday-newyear', icon: '🎆', name: 'First win of the year', desc: "Win a game against AI opponents between New Year's Eve and January 2.", short: 'Win a game against the AI by January 2.' },
  },
];

const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
// The holiday on this date, or null. Also gives the year being celebrated and when it ends.
export function holidayOn(date = new Date()) {
  const today = dayStart(date).getTime();
  for (const h of HOLIDAYS) for (const y of [date.getFullYear() - 1, date.getFullYear()]) {
    const [a, b] = h.days(y);
    if (today >= a.getTime() && today <= b.getTime()) return { ...h, start: a, end: b, year: h.id === 'newyear' ? y + 1 : a.getFullYear() };
  }
  return null;
}

// What to show now. `?holiday=newyear` in the address shows a look early (to try it out); it never earns the challenge.
export function activeHoliday(settings = {}, now = new Date(), search = globalThis.location?.search || '') {
  if (settings.holidays === false) return null;
  const want = new URLSearchParams(search).get('holiday');
  if (want) { const h = HOLIDAYS.find((x) => x.id === want); if (h) { const [a, b] = h.days(now.getFullYear()); return { ...h, start: a, end: b, year: now.getMonth() < 6 && h.id === 'newyear' ? now.getFullYear() : b.getFullYear(), preview: true }; } }
  return holidayOn(now);
}

// The playmat and sleeve to use: the holiday's while it lasts and only if the player tapped "Use it", else their own.
export function tableLook(settings = {}, hol = activeHoliday(settings)) {
  return hol && settings.holidayTable === hol.id + hol.year ? { mat: hol.mat, sleeve: hol.sleeve } : { mat: settings.playmat || 'felt', sleeve: null };
}
// v1.175, online duels: each player's own playmat and sleeve travel with them, so both phones show everyone's choice.
export const myLook = (settings, sleeves) => { const t = tableLook(settings); return { mat: t.mat, sleeve: t.sleeve || sleeves[settings.sleeve] || sleeves.gold }; };
// What another player's phone sent goes into the page, so only known playmats and plain colours are accepted.
export const cleanLook = (look, mats) => ({ mat: mats.includes(look?.mat) || HOLIDAYS.some((x) => x.mat === look?.mat) ? look.mat : null, sleeve: /^#[0-9a-f]{6}$/i.test(look?.sleeve || '') ? look.sleeve : null });
export const tableKey = (hol) => hol.id + hol.year; // a new year asks again

// "5h 12m 09s" until midnight, or null once the new year has begun.
export function countdown(hol, now = new Date()) {
  if (hol?.id !== 'newyear') return null;
  const ms = new Date(hol.year, 0, 1).getTime() - now.getTime(); if (ms <= 0) return null;
  const s = Math.ceil(ms / 1000); const d = Math.floor(s / 86400); const p = (n) => String(n).padStart(2, '0');
  return `${d ? d + 'd ' : ''}${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}
