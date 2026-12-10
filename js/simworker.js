// Web Worker wrapper around sim.js so batch games don't freeze the page.
// It sends a 'beat' while games are being played (at most every 2 s): the page restarts the worker if the beats stop.
import { runBatch } from './sim.js';

let stop = false;
self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'stop') { stop = true; return; }
  if (m.type !== 'run') return;
  stop = false;
  let last = 0;
  const onBeat = () => { const t = Date.now(); if (t - last > 2000) { last = t; self.postMessage({ type: 'beat' }); } };
  try {
    const summary = await runBatch(m.decks, { ...m.opts, shouldStop: () => stop, onBeat, onGame: (r, i) => { last = Date.now(); self.postMessage({ type: 'game', i, r }); } });
    self.postMessage({ type: 'done', summary });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
