// Visitor counter (v1.89): counts visits and a few actions with GoatCounter, a free, cookie-free
// counter. Numbers are on the GoatCounter dashboard (https://<CODE>.goatcounter.com).
// Nothing personal is sent: no player name, no decks, no IDs. It only runs on the live site,
// and never on the owner's phone (Dev features on), so your own testing doesn't count.
import { devOn } from './devfixes.js';

export const GOATCOUNTER_CODE = 'th3banda1d3'; // the code chosen when signing up at goatcounter.com
const LIVE_HOST = 'th3banda1d3.github.io';
const queue = [];
let started = false;

const allowed = () => GOATCOUNTER_CODE && location.hostname === LIVE_HOST && !devOn() && !globalThis.__labPhone; // nor in the online test lab's virtual phones

// Load the counter once at start-up; it counts this visit by itself.
export function startStats() {
  if (started || !allowed()) return;
  started = true;
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://gc.zgo.at/count.js';
  s.dataset.goatcounter = `https://${GOATCOUNTER_CODE}.goatcounter.com/count`;
  s.onload = () => { while (queue.length) send(queue.shift()); };
  document.head.appendChild(s);
}

function send(name) {
  try { window.goatcounter?.count?.({ path: name, title: name, event: true }); } catch {}
}

// Count an action, e.g. track('game-start'). Waits for the counter to load if needed.
export function track(name) {
  if (!allowed()) return;
  if (window.goatcounter?.count) send(name); else queue.push(name);
}
