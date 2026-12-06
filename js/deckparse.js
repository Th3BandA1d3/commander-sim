// Parses deck lists from ManaBox, Moxfield, Archidekt, MTG Arena, MTGO, plain text and CSV exports.
// Output: { title, commanders: Entry[], cards: Entry[], sideboard: Entry[], warnings: string[] }
// Entry: { name, qty, set?, num?, foil? }

const SECTION_ALIASES = [
  [/^(commanders?|command zone|cmdr)$/i, 'commander'],
  [/^(deck|main ?deck|main|mainboard|library|companion)$/i, 'deck'],
  [/^(sideboard|side ?board|sb)$/i, 'sideboard'],
  [/^(maybe|maybeboard|considering|wishlist)$/i, 'skip'],
  [/^(tokens?|about)$/i, 'skip'],
];

function sectionFor(line) {
  const clean = line.replace(/^\/\/\s*/, '').replace(/^#+\s*/, '').replace(/:$/, '').replace(/\s*\(\d+\)$/, '').trim();
  for (const [re, s] of SECTION_ALIASES) if (re.test(clean)) return s;
  return null;
}

// "1x Sol Ring (CMR) 472 *F*", "Sol Ring", "1 Fire // Ice (MH2) 290", "1x Atraxa [Commander{top}]"
const LINE_RE = /^(?:(\d+)\s*[xX]?\s+)?(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([A-Za-z0-9★\-]+))?)?(\s+\*[FE]\*)?(?:\s+\[([^\]]*)\])?(?:\s+\^[^^]*\^)?\s*$/;

// Lists copied from some apps and web pages put a bullet in front: "• Sol Ring", "1 • 1 Sol Ring", "1 • 26 Swamp".
// The number after the bullet is the real count (the one in front is a line count), so "1 • 26 Swamp" is 26 Swamps.
const BULLET_RE = /^(?:(\d+)\s*[xX]?\s*)?[•·●▪◦‣\-–—*]\s+(?:(\d+)\s*[xX]?\s+)?(?=\S)/;
export function stripBullet(line) {
  const m = BULLET_RE.exec(line);
  if (!m || /^\*[A-Z]+\*/.test(line)) return line;
  const qty = (m[1] ? +m[1] : 1) * (m[2] ? +m[2] : 1);
  return `${qty} ${line.slice(m[0].length)}`;
}
// Repairs a saved deck entry whose name still has a bullet and count in it ("• 26 Swamp" → 26 × Swamp).
export function cleanEntry(e) {
  const m = /^[•·●▪◦‣\-–—*]\s*(?:(\d+)\s*[xX]?\s+)?(.+)$/.exec(e.name || '');
  if (!m || !m[2].trim()) return e;
  return { ...e, name: m[2].trim(), qty: (e.qty || 1) * (m[1] ? +m[1] : 1) };
}

export function parseLine(raw) {
  let line = stripBullet(raw.replace(/\t/g, ' ').trim());
  if (!line) return null;
  let isCmdr = false;
  if (/\*CMDR\*/i.test(line) || /#!?commander\b/i.test(line)) { isCmdr = true; line = line.replace(/\*CMDR\*/ig, '').replace(/#!?commander\b/ig, '').trim(); }
  line = line.replace(/\s+#\S+/g, '').trim(); // Moxfield tags like #ramp
  const m = LINE_RE.exec(line);
  if (!m) return null;
  let name = m[2].trim();
  const tag = m[6] || '';
  if (/commander/i.test(tag)) isCmdr = true;
  if (/maybeboard|sideboard/i.test(tag) && !isCmdr) return { skip: true };
  // Strip a set name in square brackets some sites append ("Sol Ring [CMR]").
  name = name.replace(/\s+\[[A-Za-z0-9]{2,6}\]$/, '').trim();
  if (!name || /^\d+$/.test(name)) return null;
  return {
    name, qty: m[1] ? parseInt(m[1], 10) : 1,
    set: m[3] ? m[3].toLowerCase() : undefined, num: m[4] || undefined,
    foil: !!m[5], isCmdr,
  };
}

function splitCsvLine(line, delim) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function looksLikeCsv(text) {
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  return /(^|[,;\t"])\s*"?(name|card name|card)"?\s*([,;\t"]|$)/i.test(first) && /[,;\t]/.test(first);
}

export function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0];
  const delim = [',', ';', '\t'].map((d) => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const cols = splitCsvLine(head, delim).map((c) => c.toLowerCase());
  const find = (...names) => cols.findIndex((c) => names.includes(c));
  const iName = find('name', 'card name', 'card');
  const iQty = find('quantity', 'qty', 'count', 'amount');
  const iSet = find('set code', 'set', 'edition code', 'edition');
  const iNum = find('collector number', 'collector_number', 'number', 'card number');
  const iBoard = find('board', 'section', 'category', 'binder name', 'list');
  const iFoil = find('foil', 'printing');
  const res = { title: '', commanders: [], cards: [], sideboard: [], warnings: [] };
  for (const l of lines.slice(1)) {
    const c = splitCsvLine(l, delim);
    const name = c[iName];
    if (!name) continue;
    const e = {
      name, qty: iQty >= 0 ? parseInt(c[iQty], 10) || 1 : 1,
      set: iSet >= 0 && /^[a-z0-9]{2,6}$/i.test(c[iSet] || '') ? c[iSet].toLowerCase() : undefined,
      num: iNum >= 0 ? c[iNum] || undefined : undefined,
      foil: iFoil >= 0 ? /foil|true|yes/i.test(c[iFoil] || '') && !/normal|false|no/i.test(c[iFoil]) : false,
    };
    const board = iBoard >= 0 ? (c[iBoard] || '').toLowerCase() : '';
    if (/command/.test(board)) res.commanders.push(e);
    else if (/side/.test(board)) res.sideboard.push(e);
    else if (/maybe|token/.test(board)) continue;
    else res.cards.push(e);
  }
  return res;
}

export function parseDeckText(text) {
  text = String(text || '').replace(/^﻿/, '');
  if (looksLikeCsv(text)) return finish(parseCsv(text));
  const res = { title: '', commanders: [], cards: [], sideboard: [], warnings: [] };
  let section = 'deck';
  let sawBlankAfterMain = false;
  const trailing = []; // entries after a blank line at the end (Moxfield/MTGO put commanders there)
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { if (res.cards.length) sawBlankAfterMain = true; continue; }
    const nm = /^name\s+(.+)$/i.exec(line);
    if (nm && !/^\d/.test(line)) { res.title = nm[1].trim(); continue; }
    if (/^(\/\/|#)\s*(deck ?name|title)\s*:?/i.test(line)) { res.title = line.replace(/^(\/\/|#)\s*(deck ?name|title)\s*:?\s*/i, ''); continue; }
    const sec = sectionFor(line);
    if (sec) { section = sec; sawBlankAfterMain = false; continue; }
    if (/^\/\//.test(line) || /^#/.test(line)) continue; // other comments
    const e = parseLine(line);
    if (!e) { res.warnings.push(`Could not read line: "${line}"`); continue; }
    if (e.skip || section === 'skip') continue;
    const target = e.isCmdr || section === 'commander' ? res.commanders : section === 'sideboard' ? res.sideboard : res.cards;
    delete e.isCmdr;
    if (sawBlankAfterMain && section === 'deck' && target === res.cards) trailing.push(e);
    target.push(e);
  }
  // Heuristic: no explicit commander, but 1-2 single cards after a final blank line (Moxfield export).
  if (!res.commanders.length && trailing.length >= 1 && trailing.length <= 2 && trailing.every((t) => t.qty === 1)) {
    res.cards = res.cards.filter((c) => !trailing.includes(c));
    res.commanders.push(...trailing);
  }
  // MTGO-style: commanders in sideboard.
  if (!res.commanders.length && res.sideboard.length >= 1 && res.sideboard.length <= 2) {
    res.commanders.push(...res.sideboard); res.sideboard = [];
  }
  return finish(res);
}

function finish(res) {
  const merge = (list) => {
    const map = new Map();
    for (const e of list) {
      const k = e.name.toLowerCase();
      if (map.has(k)) map.get(k).qty += e.qty; else map.set(k, { ...e });
    }
    return [...map.values()];
  };
  res.cards = merge(res.cards); res.commanders = merge(res.commanders);
  // A commander listed in the main list too should not be counted twice.
  const cn = new Set(res.commanders.map((c) => c.name.toLowerCase()));
  res.cards = res.cards.filter((c) => !cn.has(c.name.toLowerCase()));
  return res;
}

// Serialise back to the standard text format (also what the camera scanner writes).
export function deckToText(deck) {
  // A chosen printing (alternate art, v1.84) is written as "1 Card Name (SET) 123".
  const line = (e) => { const set = e.art?.set || e.set; const num = e.art?.set ? e.art.num : e.num; return `${e.qty} ${e.name}${set ? ` (${set.toUpperCase()})${num ? ' ' + num : ''}` : ''}`; };
  const out = [];
  if (deck.title) out.push(`Name ${deck.title}`, '');
  if (deck.commanders?.length) out.push('Commander', ...deck.commanders.map(line), '');
  out.push('Deck', ...deck.cards.map(line));
  return out.join('\n') + '\n';
}

export const deckCount = (d) => d.cards.reduce((s, c) => s + c.qty, 0) + d.commanders.reduce((s, c) => s + c.qty, 0);
