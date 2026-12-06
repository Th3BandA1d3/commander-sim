// v1.93 flip-book view: binder cover styles (js/binderstyles.js). Run: node tests/flipbook.mjs
import { STYLE_GROUPS, STYLE_NAMES, coverVars, styleName, styleColors, isHex, comboKey } from '../js/binderstyles.js';
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const keys = STYLE_GROUPS.flatMap(([, l]) => l.map(([k]) => k));
ok(keys.length === 32, `32 colour combinations (got ${keys.length})`);
ok(new Set(keys).size === keys.length, 'no duplicate combinations');
const norm = (k) => [...k].sort().join('');
ok(new Set(keys.map(norm)).size === keys.length, 'every combination is a different set of colours');
ok(keys.filter((k) => k.length === 2).length === 10 && keys.filter((k) => k.length === 3).length === 10 && keys.filter((k) => k.length === 4).length === 5, '10 guilds, 10 three-colour, 5 four-colour');
ok(STYLE_NAMES.UBR === 'Grixis' && STYLE_NAMES.WURG === 'Ink' && STYLE_NAMES.BG === 'Golgari', 'names match the guide');
ok(coverVars('theme') === '' && coverVars(undefined) === '' && coverVars('XYZ') === '', 'My theme / unknown → stylesheet defaults');
for (const k of keys) { const v = coverVars(k); ok(/--lea:linear-gradient/.test(v) && /--trim:#/.test(v) && /--cink:#/.test(v), `${k} has leather, trim and title colours`); }
ok(coverVars('W').includes('--trim:#7a5a22'), 'white leather gets bronze trim so it stays readable');
ok(coverVars('UB').includes('--trim:#d9b35c'), 'dark leather gets gold trim');
ok(/--lea:linear-gradient\(135deg, #123456/.test(coverVars('#123456')), 'custom colour');
ok(isHex('#a1b2c3') && !isHex('a1b2c3') && !isHex('#abc'), 'isHex');
ok(styleName('#123456') === 'Custom colour' && styleName('theme') === 'My theme' && styleName('RG') === 'Gruul', 'styleName');
ok(styleColors('WUBRG').join('') === 'WUBRG' && styleColors('theme').length === 0 && styleColors('#123456').length === 0, 'styleColors');
ok(comboKey(['B', 'R']) === 'BR' && STYLE_NAMES[comboKey(['R', 'B'])] === 'Rakdos', 'Rakdos from B+R in any order');
ok(comboKey(['G', 'R', 'B']) === 'BRG' && comboKey(['W', 'U', 'B', 'R', 'G']) === 'WUBRG' && comboKey([]) === 'C', 'Jund, WUBRG, colourless');
for (const k of keys) ok(comboKey([...k].filter((c) => c !== 'C')) === k, `every combination maps back: ${k}`);
console.log(`flipbook: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
