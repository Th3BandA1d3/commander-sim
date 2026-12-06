// Binder cover styles (v1.93): every Magic colour combination, "My theme", or a custom colour.
// A binder keeps its style key in binder.style: 'theme' (default), a colour combination like 'WU' / 'WUBRG' / 'C',
// or a custom colour '#rrggbb'. coverVars() turns a key into the CSS variables the flip-book cover uses.
import { mix, luminance } from './theme.js';

// Leather tones for each colour (darker than the mana pips so the gold trim reads on top).
export const LEATHER = { W: '#d6cba9', U: '#1d4a86', B: '#272131', R: '#8a2620', G: '#1d5532', C: '#5c5953' };
const GOLD = '#d9b35c';
const BRONZE = '#7a5a22';

export const STYLE_GROUPS = [
  ['Mono', [['W', 'White'], ['U', 'Blue'], ['B', 'Black'], ['R', 'Red'], ['G', 'Green'], ['C', 'Colourless']]],
  ['Two colours', [['WU', 'Azorius'], ['WB', 'Orzhov'], ['WR', 'Boros'], ['WG', 'Selesnya'], ['UB', 'Dimir'], ['UR', 'Izzet'], ['UG', 'Simic'], ['BR', 'Rakdos'], ['RG', 'Gruul'], ['BG', 'Golgari']]],
  ['Three colours', [['GWU', 'Bant'], ['WUB', 'Esper'], ['UBR', 'Grixis'], ['BRG', 'Jund'], ['RGW', 'Naya'], ['WBG', 'Abzan'], ['URW', 'Jeskai'], ['RWB', 'Mardu'], ['BGU', 'Sultai'], ['GUR', 'Temur']]],
  ['Four colours', [['WBRG', 'Dune'], ['UBRG', 'Glint'], ['WURG', 'Ink'], ['WUBG', 'Witch'], ['WUBR', 'Yore']]],
  ['Five colours', [['WUBRG', 'WUBRG']]],
];
export const STYLE_NAMES = Object.fromEntries(STYLE_GROUPS.flatMap(([, l]) => l));

// v1.97: the colour-combination key for a colour identity (['B','R'] → 'BR' Rakdos, [] → 'C' Colourless).
export function comboKey(ci = []) {
  const want = [...new Set(ci)].filter((c) => 'WUBRG'.includes(c)).sort().join('');
  if (!want) return 'C';
  return Object.keys(STYLE_NAMES).find((k) => k !== 'C' && [...k].sort().join('') === want) || 'C';
}
export const isHex = (s) => /^#[0-9a-f]{6}$/i.test(String(s || ''));
export function styleName(key) {
  if (!key || key === 'theme') return 'My theme';
  if (isHex(key)) return 'Custom colour';
  return STYLE_NAMES[key] || 'My theme';
}
// The mana symbols shown on a cover ([] for My theme and custom colours).
export const styleColors = (key) => (STYLE_NAMES[key] ? [...key] : []);

// CSS variables for a cover: --lea (leather background), --trim (gold lines), --trim2 (darker trim), --ink (title).
// 'theme' leaves the leather to the stylesheet (it follows the app theme's background and accent).
export function coverVars(key) {
  if (!key || key === 'theme' || (!isHex(key) && !STYLE_NAMES[key])) return '';
  let stops; let light;
  if (isHex(key)) { stops = [key, mix(key, '#000000', 0.35)]; light = luminance(key) > 0.35; }
  else {
    const cols = [...key];
    light = cols.length === 1 && cols[0] === 'W';
    // White in a multicolour cover is a darker cream so the gold trim still stands out against it.
    stops = cols.map((c) => (c === 'W' && !light ? '#a8996f' : LEATHER[c]));
    if (stops.length === 1) stops = [stops[0], mix(stops[0], '#000000', light ? 0.18 : 0.4)];
  }
  const trim = light ? BRONZE : GOLD;
  const lea = `linear-gradient(135deg, ${stops.join(', ')})`;
  return `--lea:${lea};--trim:${trim};--trim2:${mix(trim, '#000000', 0.35)};--cink:${light ? '#3a2a10' : '#f3dfa6'}`;
}

// ---------- page colours (v1.98) ----------
// The inside pages of a binder or deck book. 'black' (the default), 'match' = a dark shade of the cover's colours, a preset, or '#rrggbb'.
export const PAGE_STYLES = [['black', 'Black', '#141217'], ['match', 'Match cover'], ['charcoal', 'Charcoal', '#2a2a30'], ['navy', 'Navy', '#13203a'], ['burgundy', 'Burgundy', '#3a1020'], ['forest', 'Forest', '#12291b'], ['violet', 'Violet', '#251238'], ['parchment', 'Parchment', '#e8dcc0'], ['white', 'White', '#f1efe9']];
export function pageName(key) { if (isHex(key)) return 'Custom colour'; return (PAGE_STYLES.find((p) => p[0] === (key || 'black')) || PAGE_STYLES[0])[1]; }
// CSS variables for a page: --pg (background), --pgink (headings), --pgline (pocket edges), --pgempty (empty pockets).
// '' = the stylesheet's default page (also 'match' with a My theme cover, which follows the app theme).
export function pageVars(key = 'black', cover) {
  if (key === 'match') {
    if (!cover || cover === 'theme' || (!isHex(cover) && !STYLE_NAMES[cover])) return '';
    const cols = isHex(cover) ? [cover] : [...cover].map((c) => LEATHER[c]);
    const stops = cols.map((c) => mix(c, '#000000', c === LEATHER.W ? 0.78 : 0.6));
    return `--pg:linear-gradient(160deg, ${(stops.length > 1 ? stops : [stops[0], stops[0]]).join(', ')});--pgink:#ecd9a4;--pgline:#ffffff24;--pgempty:#ffffff06`;
  }
  const base = isHex(key) ? key : PAGE_STYLES.find((p) => p[0] === (key || 'black'))?.[2]; if (!base) return '';
  const light = luminance(base) > 0.4;
  return `--pg:${base};--pgink:${light ? '#4a3510' : '#ecd9a4'};--pgline:${light ? '#0000002e' : '#ffffff24'};--pgempty:${light ? '#00000008' : '#ffffff06'}`;
}
