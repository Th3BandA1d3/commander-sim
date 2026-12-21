// Search cards (v1.69, was "Scan cards"): a search bar to find any card and preview it (tap a result; hold works too),
// and a 📷 button that opens the camera to scan a batch of cards. Both add to the same list.
// Camera card scanner: reads the card's title line with on-device OCR (Tesseract.js), matches it
// against Scryfall's fuzzy search, and builds a deck list you can save or download as a .txt file
// in the same format the importer reads.
import { fuzzy, cardSuggest } from '../scryfall.js';
import { openHold } from './hold.js';
import { myCustomCards, customImg } from '../custom.js';
import { deckToText } from '../deckparse.js';
import { $, h, toast, download } from './dom.js';

const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const KEY = 'edhsim.scan.v1';
let workerP = null;

function loadTesseract() {
  if (workerP) return workerP;
  workerP = new Promise((res, rej) => {
    if (window.Tesseract) return res();
    const s = document.createElement('script'); s.src = TESS; s.onload = res; s.onerror = () => rej(new Error('Could not load the text-recognition library (needs internet the first time).'));
    document.head.appendChild(s);
  }).then(async () => {
    const w = await window.Tesseract.createWorker('eng');
    await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz ,'-áéíóúâû" });
    return w;
  });
  workerP.catch(() => { workerP = null; });
  return workerP;
}

// Grayscale + contrast stretch; invert light-on-dark title bars.
function prep(src, sx, sy, sw, sh) {
  const scale = Math.max(1, 900 / sw);
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height); const p = d.data;
  let mn = 255; let mx = 0; let sum = 0;
  for (let i = 0; i < p.length; i += 4) { const l = 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]; p[i] = l; sum += l; if (l < mn) mn = l; if (l > mx) mx = l; }
  const mean = sum / (p.length / 4);
  const inv = mean < 110;
  const range = Math.max(1, mx - mn);
  for (let i = 0; i < p.length; i += 4) { let v = ((p[i] - mn) / range) * 255; if (inv) v = 255 - v; p[i] = p[i + 1] = p[i + 2] = v; }
  x.putImageData(d, 0, 0);
  return c;
}

function cleanText(t) {
  const line = t.split('\n').map((s) => s.trim()).sort((a, b) => b.length - a.length)[0] || '';
  return line.replace(/[^A-Za-z ,'\-áéíóúâû]/g, '').replace(/\s+/g, ' ').replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').trim();
}

export class Scanner {
  constructor(root, { onSaveDeck, onBack }) {
    this.root = root; this.onSaveDeck = onSaveDeck; this.onBack = onBack;
    this.list = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } })();
    this.auto = false; this.busy = false; this.last = { name: '', t: 0 }; this.stream = null;
    this.hideH = () => this.pauseCam();
    this.visH = () => { if (document.hidden) this.pauseCam(); };
    window.addEventListener('pagehide', this.hideH);
    document.addEventListener('visibilitychange', this.visH);
    this.render();
  }
  persist() { try { localStorage.setItem(KEY, JSON.stringify(this.list)); } catch { /* ignore */ } }

  render() {
    const total = this.list.reduce((s, e) => s + e.qty, 0);
    const q = this.q || '';
    this.root.innerHTML = `
      <div class="screen scan">
        <header class="bar"><button class="icon" data-k="back">‹</button><h2>Search cards</h2><span class="count" title="Cards in your list">${total}</span></header>
        <form class="searchbar" autocomplete="off">
          <input name="q" type="search" value="${h(q)}" placeholder="Search for a card by name" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
          <button type="button" class="cambtn${this.camOpen ? ' on' : ''}" data-k="cam" aria-label="${this.camOpen ? 'Close the camera' : 'Scan cards with the camera'}" title="${this.camOpen ? 'Close the camera' : 'Scan cards with the camera'}">📷</button>
        </form>
        <div class="suggest cardsug srch" data-hold-group ${q.trim().length > 1 ? '' : 'hidden'}>${this.resultsHtml()}</div>
        ${this.camOpen ? `<div class="cam">
          <video playsinline muted autoplay></video>
          <div class="frame"><div class="title-strip"></div><span>Line the card's name up with the bright strip</span></div>
          <div class="camstate">${this.stream ? '' : '<button class="btn go" data-k="start">Start camera</button><label class="btn ghost">Take a photo<input type="file" accept="image/*" capture="environment" hidden></label>'}</div>
        </div>
        <div class="camctl">
          <button class="btn go big" data-k="snap" ${this.stream ? '' : 'disabled'}>Scan</button>
          <label class="tog"><input type="checkbox" data-k="auto" ${this.auto ? 'checked' : ''}> Auto-scan</label>
          <span class="status" aria-live="polite"></span>
        </div>` : `<span class="status" aria-live="polite"></span>`}
        ${!total && !this.camOpen ? `<p class="hint searchhint" ${q.trim().length > 1 ? 'hidden' : ''}>Search for any card to see it — tap a result for the full card. Tap <b>📷</b> to scan a stack of cards with the camera. Cards you add go into a list you can save as a deck or download.</p>` : ''}
        <div class="listwrap"${total ? '' : ' style="display:none"'}>
        <h3 class="sub listhead">Your list</h3>
        ${this.listHtml()}
        <div class="scanactions">
          <button class="btn go" data-k="save" ${total ? '' : 'disabled'}>Save as deck</button>
          <button class="btn ghost" data-k="txt" ${total ? '' : 'disabled'}>Download .txt</button>
          <button class="btn ghost" data-k="clear" ${total ? '' : 'disabled'}>Clear</button>
        </div>
        </div>
      </div>`;
    const v = $('video', this.root); if (v && this.stream) v.srcObject = this.stream;
    this.bind();
  }

  // Search results: tap → see the card (with "Add to list"); the + button adds straight away.
  resultsHtml() {
    if (this.searchMsg) return `<p class="hint">${h(this.searchMsg)}</p>`;
    if (!this.res) return '';
    if (!this.res.length) return `<p class="hint">No cards found for "${h(this.q)}".</p>`;
    return `<p class="hint sughead">Tap a card to see it · + adds it to your list</p>` + this.res.map((c, i) => {
      const n = this.list.find((e) => e.name === c.name)?.qty || 0;
      return `<div class="sugrow" role="button" tabindex="0" data-res="${i}" data-hold data-hold-name="${h(c.name)}"${c.big ? ` data-hold-img="${h(c.big)}"` : ''} data-hold-act="${n ? 'Add another to list' : 'Add to list'}" data-hold-act-cls="go">${c.img ? `<img src="${h(c.img)}" alt="" loading="lazy">` : '<span class="noimg"></span>'}<span><b>${h(c.name)}</b><small>${h(c.type)}</small></span>${n ? `<em class="have">✓${n > 1 ? ' ' + n : ''}</em>` : ''}<button type="button" class="addres" data-k="addres" data-i="${i}" aria-label="Add ${h(c.name)} to your list">+</button></div>`;
    }).join('');
  }
  showResults() {
    const box = $('.srch', this.root); if (!box) return;
    box.innerHTML = this.resultsHtml(); box.hidden = (this.q || '').trim().length < 2;
    const sh = $('.searchhint', this.root); if (sh) sh.hidden = !box.hidden;
    box.querySelectorAll('[data-res]').forEach((row) => row.addEventListener('holdaction', () => this.addByName(row.dataset.holdName)));
  }
  search() {
    clearTimeout(this.st);
    const my = (this.seq = (this.seq || 0) + 1);
    const q = (this.q || '').trim();
    if (q.length < 2) { this.res = null; this.searchMsg = ''; return this.showResults(); }
    this.st = setTimeout(async () => {
      this.searchMsg = 'Searching…'; this.res = null; this.showResults();
      const words = q.toLowerCase().split(/\s+/);
      const mine = myCustomCards().filter((c) => words.every((w) => c.name.toLowerCase().includes(w))).map((c) => ({ name: c.name, type: c.type_line, img: customImg(c).art_crop, big: customImg(c).normal }));
      try { const list = await cardSuggest(q, null); if (my !== this.seq) return; this.res = [...mine, ...list]; this.searchMsg = ''; }
      catch { if (my !== this.seq) return; this.res = mine.length ? mine : null; this.searchMsg = mine.length ? '' : 'Couldn\'t search right now — check your connection.'; }
      this.showResults();
    }, 300);
  }
  async addByName(name) {
    const c = await fuzzy(name).catch(() => null);
    if (c) { this.add(c); this.showResults(); } else toast('No card found with that name.');
  }
  async toggleCam() {
    if (this.camOpen) { this.auto = false; this.loopId = (this.loopId || 0) + 1; this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.camOpen = false; return this.render(); }
    this.camOpen = true; this.render(); this.startCam();
  }

  listHtml() {
    return `<ul class="scanlist">${this.list.map((e, i) => `<li><img src="${h(e.img || '')}" alt="" loading="lazy"><span class="nm">${h(e.name)}${e.cmdr ? ' <b class="tag">Commander</b>' : ''}</span>
          <span class="qty"><button data-i="${i}" data-k="minus">−</button><b>${e.qty}</b><button data-i="${i}" data-k="plus">+</button></span><button class="icon" data-i="${i}" data-k="cmdr" title="Set as commander">★</button></li>`).join('') || '<li class="empty">Scanned cards appear here.</li>'}</ul>`;
  }

  // Update only the scanned list, counts and buttons; leaves the camera and the text box alone.
  renderList() {
    const tmp = document.createElement('div');
    this.renderHtml ||= null;
    const total = this.list.reduce((s2, e) => s2 + e.qty, 0);
    const ul = $('.scanlist', this.root); if (!ul) return this.render();
    tmp.innerHTML = this.listHtml();
    ul.innerHTML = tmp.querySelector('.scanlist').innerHTML;
    $('.count', this.root).textContent = total;
    this.root.querySelectorAll('.scanactions .btn').forEach((b) => { b.disabled = !total; });
    const lw = $('.listwrap', this.root); if (lw) lw.style.display = total ? '' : 'none';
    const sh = $('.searchhint', this.root); if (sh && total) sh.remove();
  }

  status(t) { const s = $('.status', this.root); if (s) s.textContent = t; }

  bind() {
    this.root.onclick = this.clickH = async (e) => {
      const b = e.target.closest('[data-k]');
      if (!b) { const row = e.target.closest('[data-res]'); if (row) openHold(row); return; }
      const k = b.dataset.k; const i = +b.dataset.i;
      if (k === 'cam') return this.toggleCam();
      if (k === 'addres') { const c = this.res?.[i]; if (c) this.addByName(c.name); return; }
      if (k === 'back') { this.stop(); this.onBack(); }
      if (k === 'start') this.startCam();
      if (k === 'snap') this.snap();
      if (k === 'auto') { this.auto = b.checked; if (this.auto) this.loop(); }
      if (k === 'plus') { this.list[i].qty++; this.persist(); this.renderList(); }
      if (k === 'minus') { if (--this.list[i].qty <= 0) this.list.splice(i, 1); this.persist(); this.renderList(); }
      if (k === 'cmdr') { this.list[i].cmdr = !this.list[i].cmdr; this.persist(); this.renderList(); }
      if (k === 'txt') download('scanned-deck.txt', deckToText(this.toDeck()));
      if (k === 'save') { const d = this.toDeck(); d.title = `Scanned deck ${new Date().toLocaleDateString()}`; this.stop(); this.onSaveDeck(d); }
      if (k === 'clear') { this.list = []; this.persist(); this.renderList(); }
    };
    const file = $('input[type=file]', this.root);
    if (file) file.onchange = () => this.fromPhoto(file.files[0]);
    const form = $('.searchbar', this.root);
    const inp = form.querySelector('input');
    inp.oninput = () => { this.q = inp.value; this.search(); };
    form.onsubmit = (e) => { e.preventDefault(); inp.blur(); this.q = inp.value; this.search(); };
    this.showResults();
  }

  toDeck() {
    return { title: 'Scanned deck', commanders: this.list.filter((e) => e.cmdr).map((e) => ({ name: e.name, qty: 1 })), cards: this.list.filter((e) => !e.cmdr).map((e) => ({ name: e.name, qty: e.qty })), sideboard: [], warnings: [] };
  }

  add(card) {
    const ex = this.list.find((e) => e.name === card.name);
    if (ex) ex.qty++; else this.list.unshift({ name: card.name, qty: 1, img: card.image?.small || card.card_faces?.[0]?.image?.small });
    this.persist(); this.renderList();
    this.status(`Added ${card.name}`);
    if (navigator.vibrate) navigator.vibrate(30);
  }

  async startCam() {
    if (this.starting || this.stream) return;
    this.starting = true;
    try {
      const s2 = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (this.dead) { s2.getTracks().forEach((t) => t.stop()); return; }
      this.stream = s2;
      this.render();
      loadTesseract().catch((e) => toast(e.message, 5000));
    } catch (e) { toast('Camera unavailable: ' + e.message + '. Use "Take a photo" instead.', 5000); } finally { this.starting = false; }
  }
  stop() {
    this.dead = true; this.auto = false; this.loopId = (this.loopId || 0) + 1;
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null;
    if (this.root.onclick === this.clickH) this.root.onclick = null;
    window.removeEventListener('pagehide', this.hideH);
    document.removeEventListener('visibilitychange', this.visH);
  }

  pauseCam() {
    if (!this.stream) return;
    this.auto = false; this.stream.getTracks().forEach((t) => t.stop()); this.stream = null;
    this.render();
  }

  async loop() {
    const id = this.loopId = (this.loopId || 0) + 1; // only the newest loop keeps running
    while (this.auto && this.stream && id === this.loopId) { await this.snap(true); await new Promise((r) => setTimeout(r, 1300)); }
  }

  // Map the on-screen title strip to video pixel coordinates (video uses object-fit: cover).
  stripRect(video) {
    const strip = $('.title-strip', this.root).getBoundingClientRect();
    const vr = video.getBoundingClientRect();
    const vw = video.videoWidth; const vh = video.videoHeight;
    const scale = Math.max(vr.width / vw, vr.height / vh);
    const ox = (vw * scale - vr.width) / 2; const oy = (vh * scale - vr.height) / 2;
    return { x: (strip.left - vr.left + ox) / scale, y: (strip.top - vr.top + oy) / scale, w: strip.width / scale, h: strip.height / scale };
  }

  async snap(silent = false) {
    if (this.busy) return;
    const v = $('video', this.root);
    if (!v || !v.videoWidth) return;
    this.busy = true; this.status('Reading…');
    try {
      const r = this.stripRect(v);
      await this.recognize(prep(v, r.x, r.y, r.w, r.h), silent);
    } catch (e) { this.status(e.message); } finally { this.busy = false; }
  }

  async fromPhoto(file) {
    if (!file) return;
    this.status('Reading photo…');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url;
      await img.decode();
      // Assume the card fills most of the photo: the name sits in the top ~10%.
      const w = img.naturalWidth; const hgt = img.naturalHeight;
      await this.recognize(prep(img, w * 0.06, hgt * 0.035, w * 0.72, hgt * 0.075), false);
    } catch (e) { this.status("Couldn't read that photo: " + e.message); }
    finally { URL.revokeObjectURL(url); }
  }

  async recognize(canvas, silent) {
    const w = await loadTesseract();
    const { data } = await w.recognize(canvas);
    const text = cleanText(data.text);
    if (text.length < 3) { if (!silent) this.status('No name found — try more light or hold steadier.'); else this.status(''); return; }
    let card = await fuzzy(text).catch(() => null);
    if (!card) { const ac = await autocomplete(text.split(' ').slice(0, 2).join(' ')).catch(() => []); if (ac[0]) card = await fuzzy(ac[0]).catch(() => null); }
    if (!card) { this.status(`Couldn't match "${text}"`); return; }
    if (silent && card.name === this.last.name && Date.now() - this.last.t < 4000) { this.status(`${card.name} (already added — show the next card)`); return; }
    this.last = { name: card.name, t: Date.now() };
    this.add(card);
  }
}
