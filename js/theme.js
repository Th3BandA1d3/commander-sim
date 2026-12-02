// App colour theme: 'dark' (the original look), 'light' (bright surfaces, blue accent) or 'custom'
// (your own accent, background, panel and text colours; the rest is worked out from those four).
// The theme lives in settings.theme / settings.customTheme and is applied to <html> as data-theme plus CSS variables.

// The default look (v1.58): Commander Realms purple — white accent on deep purple.
export const CUSTOM_DEFAULT = { accent: '#ffffff', bg: '#2e0655', panel: '#211c33', ink: '#ede8ff' };
export const CUSTOM_PRESETS = [
  { name: 'Realms', accent: '#ffffff', bg: '#2e0655', panel: '#211c33', ink: '#ede8ff' },
  { name: 'Violet', accent: '#8f6bff', bg: '#14111f', panel: '#211c33', ink: '#ede8ff' },
  { name: 'Ocean', accent: '#2ec4d6', bg: '#0b1a24', panel: '#12293a', ink: '#e4f4fa' },
  { name: 'Forest', accent: '#7cc46a', bg: '#101a12', panel: '#1a2a1c', ink: '#e8f2e2' },
  { name: 'Ember', accent: '#ff7a3d', bg: '#1a0f0c', panel: '#2a1914', ink: '#fbe9df' },
  { name: 'Sky', accent: '#0a84ff', bg: '#f2f7ff', panel: '#ffffff', ink: '#0f1c2e' },
  { name: 'Blossom', accent: '#e0407a', bg: '#fff4f7', panel: '#ffffff', ink: '#2a1420' },
];

const VARS = ['--bg', '--felt', '--panel', '--panel2', '--line', '--ink', '--muted', '--gold', '--gold2', '--accent-ink', '--tint', '--bg-glow', '--board-a', '--board-b', '--felt-a',
  '--seat-bg', '--seat-head', '--mat-a', '--mat-b', '--handbar', '--card-bg', '--cardtxt-a', '--cardtxt-b', '--picked-bg', '--warn-bg', '--stack-bg', '--stack-line', '--overlay-panel'];

const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim()); return m ? '#' + m[1].toLowerCase() : null; };
const rgb = (c) => { const n = parseInt(hex(c).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
// Mix a into b: t = share of b (0..1).
export const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return toHex(...x.map((v, i) => v + (y[i] - v) * t)); };
// Relative luminance (WCAG), 0 = black, 1 = white.
export const luminance = (c) => { const l = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Every theme variable for a custom palette. Light or dark styling follows the background's brightness.
export function customVars(c) {
  const accent = hex(c.accent) || CUSTOM_DEFAULT.accent; const bg = hex(c.bg) || CUSTOM_DEFAULT.bg;
  const panel = hex(c.panel) || CUSTOM_DEFAULT.panel; let ink = hex(c.ink) || CUSTOM_DEFAULT.ink;
  const light = luminance(bg) > 0.4;
  if (contrast(ink, panel) < 4.5) ink = light ? '#111418' : '#f4f4f4'; // keep text readable whatever was picked
  const a = (h, alpha) => h + alpha;
  return {
    light,
    vars: {
      '--bg': bg, '--felt': mix(bg, accent, 0.08), '--panel': panel, '--panel2': mix(panel, ink, 0.07), '--line': mix(panel, ink, 0.2),
      '--ink': ink, '--muted': mix(ink, bg, 0.4), '--gold': accent, '--gold2': mix(accent, light ? '#000000' : '#ffffff', 0.3),
      '--accent-ink': contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111',
      '--tint': light ? '20 30 60' : '255 255 255', '--bg-glow': mix(bg, accent, 0.12), '--board-a': mix(bg, accent, 0.14), '--board-b': bg, '--felt-a': mix(bg, accent, 0.18),
      '--seat-bg': a(panel, 'd9'), '--seat-head': a(mix(panel, bg, 0.3), 'f0'), '--mat-a': mix(panel, accent, 0.05), '--mat-b': mix(bg, panel, 0.5), '--handbar': mix(bg, light ? '#ffffff' : '#000000', 0.25),
      '--card-bg': mix(panel, ink, 0.1), '--cardtxt-a': mix(panel, ink, light ? 0.02 : 0.1), '--cardtxt-b': mix(panel, bg, 0.5),
      '--picked-bg': mix(panel, accent, 0.22), '--warn-bg': mix(panel, '#d0574e', 0.18), '--stack-bg': mix(panel, '#8a5ad0', 0.18), '--stack-line': mix(panel, '#8a5ad0', 0.5),
      '--overlay-panel': a(bg, 'f2'),
    },
  };
}

// Apply the theme from settings to the page (call on start and whenever the setting changes).
export function applyTheme(settings = {}, root = document.documentElement) {
  const mode = ['light', 'custom', 'dark'].includes(settings.theme) ? settings.theme : 'custom';
  for (const v of VARS) root.style.removeProperty(v);
  let bar = '#0f1417';
  if (mode === 'custom') {
    const { light, vars } = customVars({ ...CUSTOM_DEFAULT, ...(settings.customTheme || {}) });
    root.dataset.theme = light ? 'light' : 'dark';
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.style.colorScheme = light ? 'light' : 'dark';
    bar = vars['--bg'];
  } else {
    root.dataset.theme = mode;
    root.style.removeProperty('color-scheme');
    bar = mode === 'light' ? '#eef4fb' : '#0f1417';
  }
  root.dataset.themeMode = mode;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', bar);
}
