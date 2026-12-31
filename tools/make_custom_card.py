# Draw a custom card (v1.67) in a Magic-style frame: gold multicolour frame, title + mana cost, art, type line,
# rules text with mana symbols, P/T box. Original frame drawing (no Wizards logos or trade marks).
#   python3 tools/make_custom_card.py ART.jpg img/custom/aetheris
# writes <out>.png (the card, 745×1040) and <out>-art.jpg (the art crop). Card details are below (CARD).
# v1.138: many cards at once from a JSON list, each {art, out, name, cost, type, text: [lines], pt?, colors: [W,U,…], land?}:
#   python3 tools/make_custom_card.py --spec cards.json
# Frame colour follows the card's colours (one colour, gold for several, silver for colourless, brown for lands);
# lands and other non-creatures have no P/T box. Cards are saved as JPEG-in-PNG-size: <out>.jpg (≈150 KB, not 750).
import sys, re, json
from PIL import Image, ImageDraw, ImageFont, ImageFilter

CARD = {
    'name': 'Aetheris, the Weaver of Fates',
    'cost': '{W}{U}{B}{R}{G}',
    'type': 'Legendary Creature — Shapeshifter',
    'text': [
        'Indestructible',
        'Changeling (This card is every creature type.)',
        'Landfall — Whenever a land you control enters, put a +1/+1 counter on target creature you control.',
        'Whenever a creature you control dies, create a 1/1 colorless Shapeshifter creature token.',
        '{2}, {T}: Choose one —',
        '• Target creature gains double strike and trample until end of turn.',
        '• Proliferate.',
        '• Draw a card, then discard a card.',
    ],
    'pt': '4/4',
    'footer': 'Custom card · Commander Realms · art supplied by TheBandAide',
}
F = '/usr/share/fonts/truetype/google-fonts/ofl/'
font = lambda f, s: ImageFont.truetype(F + f, s)
TITLE = font('cardo/Cardo-Bold.ttf', 40)
TYPE = font('cardo/Cardo-Bold.ttf', 33)
PIP = font('crimsontext/CrimsonText-Bold.ttf', 26)
SMALL = font('crimsontext/CrimsonText-Regular.ttf', 17)
PT = font('cardo/Cardo-Bold.ttf', 44)
COL = {'W': ((248, 243, 214), (40, 30, 10)), 'U': ((52, 128, 200), (255, 255, 255)), 'B': ((92, 62, 128), (255, 255, 255)),
       'R': ((214, 72, 52), (255, 255, 255)), 'G': ((46, 140, 82), (255, 255, 255)), 'N': ((200, 194, 182), (30, 26, 20))}

W, H = 745, 1040
FRAMES = {'W': ((236, 230, 206), (184, 172, 140)), 'U': ((92, 150, 210), (36, 84, 150)), 'B': ((96, 86, 100), (38, 32, 42)),
          'R': ((222, 108, 76), (150, 44, 30)), 'G': ((92, 158, 96), (34, 94, 52)), 'M': ((226, 192, 104), (156, 118, 44)),
          'C': ((206, 210, 214), (128, 134, 142)), 'L': ((176, 150, 116), (104, 82, 58))}
def frame_key(card):
    if card.get('land'): return 'L'
    cs = card.get('colors')
    if cs is None: return 'M'
    return 'C' if not cs else cs[0] if len(cs) == 1 else 'M'

def grad(w, h, top, bot):
    g = Image.new('RGB', (w, h)); d = ImageDraw.Draw(g)
    for y in range(h):
        t = y / max(1, h - 1); d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)))
    return g

def pip(d, x, y, r, sym):
    if '/' in sym:  # v1.209: hybrid pip ({C/W}, {W/U}): circle split on the diagonal, one half per symbol
        a, b = sym.split('/')[:2]; ca, cb = COL[a if a in 'WUBRG' else 'N'], COL[b if b in 'WUBRG' else 'N']
        d.ellipse([x - r + 1, y - r + 2, x + r + 1, y + r + 2], fill=(0, 0, 0))
        d.pieslice([x - r, y - r, x + r, y + r], 135, 315, fill=ca[0]); d.pieslice([x - r, y - r, x + r, y + r], 315, 135, fill=cb[0])
        d.ellipse([x - r, y - r, x + r, y + r], outline=(30, 24, 16), width=2)
        f = font('crimsontext/CrimsonText-Bold.ttf', int(r * 0.95))
        d.text((x - r * 0.62 - d.textlength(a, font=f) / 2, y - r * 0.98), a, font=f, fill=ca[1])
        d.text((x + r * 0.42 - d.textlength(b, font=f) / 2, y - r * 0.28), b, font=f, fill=cb[1])
        return
    key = sym if sym in 'WUBRG' else 'N'
    bg, fg = COL[key]
    d.ellipse([x - r + 1, y - r + 2, x + r + 1, y + r + 2], fill=(0, 0, 0))  # shadow
    d.ellipse([x - r, y - r, x + r, y + r], fill=bg, outline=(30, 24, 16), width=2)
    label = '↷' if sym == 'T' else sym
    f = font('crimsontext/CrimsonText-Bold.ttf', int(r * 1.35))
    if sym == 'T':  # tap symbol: a curved arrow drawn by hand
        d.arc([x - r * 0.55, y - r * 0.55, x + r * 0.55, y + r * 0.55], 200, 470, fill=fg, width=max(2, r // 5))
        d.polygon([(x + r * 0.15, y - r * 0.75), (x + r * 0.62, y - r * 0.5), (x + r * 0.15, y - r * 0.2)], fill=fg)
        return
    tw = d.textlength(label, font=f)
    d.text((x - tw / 2, y - r * 0.92), label, font=f, fill=fg)

def rules(d, box, lines):
    """Lay out rules text with inline {X} symbols, shrinking the size until it fits the box."""
    x0, y0, x1, y1 = box
    for size in range(31, 15, -1):
        reg = font('crimsontext/CrimsonText-Regular.ttf', size); ita = font('crimsontext/CrimsonText-Italic.ttf', size)
        lh = int(size * 1.2); gap = int(size * 0.42); r = int(size * 0.5)
        ops = []; y = y0
        for li, line in enumerate(lines):
            # tokens: words (italic inside parentheses), symbols {X}
            toks = []; italic = False
            for part in re.findall(r'\{[^}]+\}|[^\s{]+\s*', line):
                if part.startswith('('): italic = True
                toks.append((part, italic))
                if part.rstrip().endswith(')'): italic = False
            x = x0 + (22 if line.startswith('•') else 0)
            if line.startswith('•'): ops.append(('t', x0 + 4, y, '•', reg)); toks = toks[1:]
            for part, it in toks:
                if part.startswith('{'):
                    sym = part[1:-1]; w = 2 * r + 4
                    if x + w > x1: x = x0 + (22 if line.startswith('•') else 0); y += lh
                    ops.append(('p', x + r, y + lh * 0.55, r, sym)); x += 2 * r + 3
                else:
                    f = ita if it else reg; w = d.textlength(part, font=f)
                    if x + d.textlength(part.rstrip(), font=f) > x1: x = x0 + (22 if line.startswith('•') else 0); y += lh
                    ops.append(('t', x, y, part, f)); x += w
            y += lh + (gap if not (li + 1 < len(lines) and lines[li + 1].startswith('•')) else 2)
        if y - gap <= y1: break
    off = max(0, ((y1 - (y - gap)) // 2))  # centre vertically like printed cards
    for op in ops:
        if op[0] == 't': d.text((op[1], op[2] + off), op[3], font=op[4], fill=(20, 16, 12))
        else: pip(d, op[1], op[2] + off, op[3], op[4])

def make(art_path, out, CARD=CARD, ext='png'):
    art = Image.open(art_path).convert('RGB')
    # Art window 641×470; crop a band from the square art (keeps the top, drops the bottom-right watermark).
    aw, ah = 641, 410
    s = art.width / aw; ch = int(ah * s); top = int(art.height * 0.03)
    crop = art.crop((0, top, art.width, top + ch)).resize((aw, ah), Image.LANCZOS)
    crop.save(out + '-art.jpg', quality=88)

    card = Image.new('RGB', (W, H), (12, 10, 8))
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, W - 1, H - 1], 34, fill=255)
    d = ImageDraw.Draw(card)
    # Gold multicolour frame.
    frame = grad(W - 40, H - 78, *FRAMES[frame_key(CARD)])
    card.paste(frame, (20, 20)); d = ImageDraw.Draw(card)
    d.rounded_rectangle([20, 20, W - 21, H - 59], 18, outline=(90, 66, 24), width=3)
    # Title bar.
    tb = [40, 40, W - 41, 100]
    d.rounded_rectangle(tb, 26, fill=(244, 232, 196), outline=(70, 52, 20), width=3)
    syms = re.findall(r'\{([^}]+)\}', CARD['cost']); r = 17; x = W - 58 - (len(syms) - 1) * (2 * r + 5)
    room = x - r - 16 - 62
    for size in range(40, 22, -1):
        tf = font('cardo/Cardo-Bold.ttf', size)
        if d.textlength(CARD['name'], font=tf) <= room: break
    d.text((62, 70 - size * 0.62), CARD['name'], font=tf, fill=(18, 14, 10))
    for sy in syms: pip(d, x, 70, r, sy); x += 2 * r + 5
    # Art.
    ax, ay = 52, 110
    d.rectangle([ax - 4, ay - 4, ax + aw + 3, ay + ah + 3], fill=(40, 30, 14))
    card.paste(crop, (ax, ay))
    # Type bar.
    ty = ay + ah + 10
    d.rounded_rectangle([40, ty, W - 41, ty + 58], 26, fill=(244, 232, 196), outline=(70, 52, 20), width=3)
    for size in range(33, 18, -1):  # long type lines ("Legendary Creature — Human Ranger Warrior") shrink to fit
        tyf = font('cardo/Cardo-Bold.ttf', size)
        if d.textlength(CARD['type'], font=tyf) <= W - 41 - 62 - 20: break
    d.text((62, ty + 29 - size * 0.62), CARD['type'], font=tyf, fill=(18, 14, 10))
    # Text box (parchment).
    bx = [56, ty + 70, W - 57, H - 100]
    tex = grad(bx[2] - bx[0], bx[3] - bx[1], (247, 238, 212), (232, 220, 186))
    card.paste(tex, (bx[0], bx[1])); d = ImageDraw.Draw(card)
    d.rectangle(bx, outline=(90, 66, 24), width=3)
    rules(d, (bx[0] + 18, bx[1] + 12, bx[2] - 18, bx[3] - 40), CARD['text'])
    # P/T box.
    if CARD.get('pt'):
        pb = [W - 186, H - 118, W - 44, H - 62]
        d.rounded_rectangle(pb, 20, fill=(244, 232, 196), outline=(70, 52, 20), width=3)
        tw = d.textlength(CARD['pt'], font=PT); d.text(((pb[0] + pb[2]) / 2 - tw / 2, pb[1] + 2), CARD['pt'], font=PT, fill=(18, 14, 10))
    # Footer.
    d.text((44, H - 48), CARD.get('footer', 'Custom card · Commander Realms · art supplied by TheBandAide'), font=SMALL, fill=(214, 200, 170))
    if ext == 'jpg':  # corners filled with the page colour; the app rounds card corners itself
        bg = Image.new('RGB', (W, H), (12, 10, 8)); bg.paste(card, (0, 0), m); bg.save(out + '.jpg', quality=86); return
    card.putalpha(m)
    card.save(out + '.png', optimize=True)

if __name__ == '__main__':
    if sys.argv[1] == '--spec':
        for c in json.load(open(sys.argv[2])): make(c['art'], c['out'], c, 'jpg'); print('made', c['out'])
    else:
        make(sys.argv[1], sys.argv[2])
