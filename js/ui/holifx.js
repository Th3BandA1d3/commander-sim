// Drawings and effects for the holiday looks (js/holidays.js). All of it is drawn here: no pictures, no outside art.
import { countdown, tableKey } from '../holidays.js';
import { h } from './dom.js';
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// One firework burst as SVG: rays with a dot at the end.
function burst(x, y, r, color, n = 14, delay = 0) {
  const rays = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; const k = i % 2 ? 0.72 : 1; const c = Math.cos(a), s = Math.sin(a); const f = (v) => v.toFixed(1);
    return `<path d="M${f(c * r * 0.28)} ${f(s * r * 0.28)}L${f(c * r * k)} ${f(s * r * k)}"/><circle cx="${f(c * r * k * 1.1)}" cy="${f(s * r * k * 1.1)}" r="${(r / 22).toFixed(1)}"/>`; }).join('');
  return `<g transform="translate(${x} ${y})"><g class="hb" style="--d:${delay}s" stroke="${color}" fill="${color}" stroke-width="1.6" stroke-linecap="round">${rays}</g></g>`;
}
const SKY = {
  newyear: () => `<svg class="holisky" viewBox="0 0 390 190" preserveAspectRatio="xMidYMin slice" aria-hidden="true">${burst(60, 60, 38, '#ffd76a', 16, 0)}${burst(330, 52, 34, '#7fd4ff', 14, 0.9)}${burst(128, 26, 15, '#ff8fb8', 10, 1.7)}${burst(264, 22, 13, '#b69bff', 10, 2.4)}${burst(20, 112, 10, '#8ff0c4', 8, 1.3)}${burst(374, 108, 10, '#ffd76a', 8, 0.5)}</svg>`,
};

// The home screen banner: sky behind the logo, and a card with the greeting, the challenge and the table offer.
export function holidaySky(hol) { return hol ? (SKY[hol.id]?.() || '') : ''; }
export function holidayCard(hol, settings, done) {
  if (!hol) return '';
  const left = countdown(hol); const on = settings.holidayTable === tableKey(hol); const c = hol.challenge;
  return `<section class="holicard holi-${hol.id}" aria-label="${h(hol.name)}">
    <h3>${left ? `Countdown to ${hol.year}` : `Happy New Year ${hol.year}!`}</h3>
    ${left ? `<div class="holitime" role="timer" aria-live="off">${left}</div>` : ''}
    <p class="holich"><span>${c.icon}</span><span><b>${done ? 'Challenge done!' : 'Challenge'}</b> ${done ? h(c.name) + ' is in your achievements.' : h(c.short)}</span></p>
    <button class="btn ${on ? 'ghost' : 'go'} small" data-k="holitable" aria-pressed="${on}">${on ? '✓ Using the ' + h(hol.matName) + ' (tap to undo)' : 'Use the ' + h(hol.matName)}</button>
  </section>`;
}
// Keep the countdown running while the home screen is open; onZero redraws it at midnight.
export function runCountdown(root, hol, onZero) {
  const el = root.querySelector('.holitime'); if (!el) return;
  const t = setInterval(() => { if (!el.isConnected) { clearInterval(t); return; } const left = countdown(hol); if (left) el.textContent = left; else { clearInterval(t); onZero(); } }, 1000);
}

// Fireworks over the win screen: about five seconds, never blocks a tap, and skipped for people who asked for less motion.
export function winEffect(hol, settings = {}) {
  if (hol?.win !== 'fireworks' || settings.animations === false || calm() || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.className = 'holiwin'; cv.setAttribute('aria-hidden', 'true'); document.body.append(cv);
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1); const W = innerWidth, H = innerHeight; cv.width = W * dpr; cv.height = H * dpr;
  const x = cv.getContext('2d'); x.scale(dpr, dpr);
  const colors = ['#ffd76a', '#7fd4ff', '#ff8fb8', '#b69bff', '#8ff0c4', '#ffffff']; let bits = []; let next = 0; let t0 = null; let last = 0;
  const pop = () => { const cx = W * (0.15 + Math.random() * 0.7), cy = H * (0.1 + Math.random() * 0.35), c = colors[Math.floor(Math.random() * colors.length)]; const n = 46;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, v = (i % 2 ? 95 : 150) * (0.85 + Math.random() * 0.3); bits.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.25, c }); } };
  const step = (ts) => {
    if (!cv.isConnected) return; t0 ??= ts; const t = (ts - t0) / 1000; const dt = Math.min(0.05, (ts - (last || ts)) / 1000); last = ts;
    if (t < 4 && t >= next) { pop(); next = t + 0.32; }
    x.clearRect(0, 0, W, H); x.lineWidth = 2; x.lineCap = 'round';
    for (const b of bits) { b.life -= dt; const px = b.x, py = b.y; b.vx *= 0.975; b.vy = b.vy * 0.975 + 70 * dt; b.x += b.vx * dt; b.y += b.vy * dt; x.globalAlpha = Math.max(0, Math.min(1, b.life)); x.strokeStyle = b.c; x.beginPath(); x.moveTo(px - b.vx * 0.03, py - b.vy * 0.03); x.lineTo(b.x, b.y); x.stroke(); }
    bits = bits.filter((b) => b.life > 0);
    if (t < 4 || bits.length) requestAnimationFrame(step); else cv.remove();
  };
  requestAnimationFrame(step); return cv;
}
