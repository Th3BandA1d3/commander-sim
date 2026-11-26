// Web Worker wrapper around sim.js so batch games don't freeze the page.
import { runBatch } from './sim.js';

let stop = false;
self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'stop') { stop = true; return; }
  if (m.type !== 'run') return;
  stop = false;
  try {
    const summary = await runBatch(m.decks, { ...m.opts, shouldStop: () => stop, onGame: (r, i) => self.postMessage({ type: 'game', i, r }) });
    self.postMessage({ type: 'done', summary });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
