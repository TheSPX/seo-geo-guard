#!/usr/bin/env python3
"""
scripts/build-readme-assets.py -- regenerates every SVG in assets/.

The README art is generated, not hand-drawn, so the numbers shown in it (scores,
rule counts, terminal output) can be kept in sync with the tool. Pure stdlib.

    python scripts/build-readme-assets.py

Pixel sprites are small ASCII grids (one char per pixel, mapped through a
palette). Animation is CSS @keyframes inside each SVG, which GitHub renders when
the file is used through <img>. No JS, no external fonts, no external images.
"""
import os
import random
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets')
os.makedirs(OUT, exist_ok=True)

MONO = "ui-monospace,'Cascadia Mono',SFMono-Regular,Menlo,Consolas,monospace"

# palette ---------------------------------------------------------------
BG0, BG1 = '#070a1a', '#1a1040'
INK = '#0d1021'
CYAN, PURPLE, GREEN, RED, YELLOW, ORANGE = '#4cc9f0', '#7b5cff', '#3ddc84', '#ff4d5e', '#ffd23f', '#ff9f43'
MUTED, DIM = '#aab3d6', '#4a5380'
STONE, STONE_D, STONE_L = '#5b6384', '#3d4466', '#8791b8'


def shade(hexc, f):
    h = hexc.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    return '#%02x%02x%02x' % tuple(max(0, min(255, int(c * f))) for c in (r, g, b))


# pixel font (5x7) -------------------------------------------------------
FONT = {
    'A': '01110 10001 10001 11111 10001 10001 10001', 'B': '11110 10001 10001 11110 10001 10001 11110',
    'C': '01110 10001 10000 10000 10000 10001 01110', 'D': '11110 10001 10001 10001 10001 10001 11110',
    'E': '11111 10000 10000 11110 10000 10000 11111', 'F': '11111 10000 10000 11110 10000 10000 10000',
    'G': '01110 10001 10000 10111 10001 10001 01111', 'H': '10001 10001 10001 11111 10001 10001 10001',
    'I': '01110 00100 00100 00100 00100 00100 01110', 'J': '00111 00010 00010 00010 00010 10010 01100',
    'K': '10001 10010 10100 11000 10100 10010 10001', 'L': '10000 10000 10000 10000 10000 10000 11111',
    'M': '10001 11011 10101 10101 10001 10001 10001', 'N': '10001 11001 10101 10011 10001 10001 10001',
    'O': '01110 10001 10001 10001 10001 10001 01110', 'P': '11110 10001 10001 11110 10000 10000 10000',
    'Q': '01110 10001 10001 10001 10101 10010 01101', 'R': '11110 10001 10001 11110 10100 10010 10001',
    'S': '01111 10000 10000 01110 00001 00001 11110', 'T': '11111 00100 00100 00100 00100 00100 00100',
    'U': '10001 10001 10001 10001 10001 10001 01110', 'V': '10001 10001 10001 10001 10001 01010 00100',
    'W': '10001 10001 10001 10101 10101 11011 10001', 'X': '10001 10001 01010 00100 01010 10001 10001',
    'Y': '10001 10001 01010 00100 00100 00100 00100', 'Z': '11111 00001 00010 00100 01000 10000 11111',
    '0': '01110 10001 10011 10101 11001 10001 01110', '1': '00100 01100 00100 00100 00100 00100 01110',
    '2': '01110 10001 00001 00010 00100 01000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
    '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
    '6': '00110 01000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
    '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00010 01100',
    '-': '00000 00000 00000 11111 00000 00000 00000', '/': '00001 00001 00010 00100 01000 10000 10000',
    '.': '00000 00000 00000 00000 00000 00000 00100', ':': '00000 00100 00000 00000 00000 00100 00000',
    '!': '00100 00100 00100 00100 00100 00000 00100', '%': '11001 11010 00010 00100 01000 01011 10011',
    '+': '00000 00100 00100 11111 00100 00100 00000', ',': '00000 00000 00000 00000 00110 00100 01000',
    ' ': '00000 00000 00000 00000 00000 00000 00000',
}


def glyph_path(ch, x, y, s):
    rows = FONT[ch].split()
    d = []
    for ry, row in enumerate(rows):
        cx = 0
        while cx < 5:
            if row[cx] == '1':
                run = cx
                while run < 5 and row[run] == '1':
                    run += 1
                d.append('M%g %gh%gv%gh-%gz' % (x + cx * s, y + ry * s, (run - cx) * s, s, (run - cx) * s))
                cx = run
            else:
                cx += 1
    return ''.join(d)


def text_width(t, s, gap=1):
    return len(t) * (5 + gap) * s - gap * s


def px_text(t, x, y, s, fill, cls='', gap=1, anchor='start'):
    """Pixel-font text as one <path>. anchor: start | middle | end."""
    w = text_width(t, s, gap)
    if anchor == 'middle':
        x -= w / 2
    elif anchor == 'end':
        x -= w
    d = ''.join(glyph_path(c, x + i * (5 + gap) * s, y, s) for i, c in enumerate(t))
    return '<path d="%s" fill="%s"%s/>' % (d, fill, ' class="%s"' % cls if cls else '')


# sprites ----------------------------------------------------------------
def sprite(grid, pal, px, x=0, y=0, attrs=''):
    out = []
    for ry, row in enumerate(grid):
        cx = 0
        while cx < len(row):
            c = row[cx]
            if c == '.' or c not in pal:
                cx += 1
                continue
            run = cx
            while run < len(row) and row[run] == c:
                run += 1
            out.append('<rect x="%g" y="%g" width="%g" height="%g" fill="%s"/>' % (
                x + cx * px, y + ry * px, (run - cx) * px, px, pal[c]))
            cx = run
    return '<g%s>%s</g>' % (' ' + attrs if attrs else '', ''.join(out))


GUARD = [
    "....aaaaaa....", "...abbbbbba...", "..abbbbbbbba..", "..abddddddba..", "..abdgddgdba..",
    "..abddddddba..", "...abbbbbba...", "..ccaaaaaacc..", ".ccbbbbbbbbcc.", ".cc.bbbbbb.cc.",
    "....bbbbbb....", "....bb..bb....", "....bb..bb....", "...aaa..aaa...",
]
GUARD_PAL = {'a': '#1b2a5a', 'b': CYAN, 'c': PURPLE, 'd': INK, 'g': GREEN}

SHIELD = [
    "aaaaaaaaa", "abbbbbbba", "abbbbbgba", "abbbbggba", "abgbggbba", "abbgggbba",
    "abbbgbbba", ".abbbbba.", "..abbba..", "...aba...", "....a....",
]
SHIELD_PAL = {'a': '#1d3b78', 'b': '#2f6df0', 'g': GREEN}

BOT = [
    "....aa....", "....ss....", ".bbbbbbbb.", "bbbbbbbbbb", "bwwbbbbwwb", "bwkbbbbwkb",
    "bskbbbbksb", "bbskkkksbb", ".bbbbbbbb.", "..ss..ss..", "..ss..ss..",
]
BOT_SAD = BOT[:6] + ["bbskkkksbb", "bskbbbbksb"] + BOT[8:]


def bot_pal(c):
    return {'a': shade(c, 1.35), 'b': c, 's': shade(c, 0.6), 'w': '#ffffff', 'k': '#111111'}


BOOK = [
    "aaaaaaaaaaaa", "abbbbaabbbba", "abwwbaabwwba", "abbbbaabbbba", "abwwbaabwwba",
    "abbbbaabbbba", "abwwbaabwwba", "abbbbaabbbba", "aaaaaaaaaaaa",
]
BOOK_PAL = {'a': '#3a2a6a', 'b': PURPLE, 'w': '#d9d2ff'}
STOP = [
    "...aaaaa...", "..arrrrra..", ".arrrwrrra.", "arrrrwrrrra", "arrrrwrrrra", "arrrrwrrrra",
    "arrrrrrrrra", "arrrrwrrrra", ".arrrrrrra.", "..arrrrra..", "...aaaaa...",
]
STOP_PAL = {'a': '#7a1f2b', 'r': RED, 'w': '#ffffff'}
FLAG = [
    "aggggggggg.", "agggwwgggg.", "agggwwgggg.", "aggggggggg.", "agggggg....",
    "a..........", "a..........", "a..........", "a..........", "a..........", "a..........",
]
FLAG_PAL = {'a': '#cfd6f5', 'g': GREEN, 'w': '#ffffff'}
CHECK = ["........g", ".......gg", "g.....gg.", "gg...gg..", ".gg.gg...", "..ggg....", "...g....."]
QMARK = ["..ggg..", ".g...g.", "....g..", "...g...", "...g...", ".......", "...g..."]


def svg(w, h, label, css, body, defs=''):
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" '
        'role="img" aria-label="%s" shape-rendering="crispEdges">\n<title>%s</title>\n'
        '<defs>%s</defs>\n<style>\n%s\n</style>\n%s\n</svg>\n' % (w, h, w, h, label, label, defs, css, body))


def write(name, content):
    with open(os.path.join(OUT, name), 'w', encoding='utf-8', newline='\n') as f:
        f.write(content)
    print('wrote assets/%s (%d bytes)' % (name, len(content.encode('utf-8'))))


COMMON_CSS = """
text{font-family:%s}
.bob{animation:bob .5s steps(1,end) infinite}
@keyframes bob{0%%{transform:translateY(0)}50%%{transform:translateY(-3px)}100%%{transform:translateY(0)}}
.tw1{animation:tw 2.4s steps(1,end) infinite}
.tw2{animation:tw 3.1s steps(1,end) infinite}
.tw3{animation:tw 1.7s steps(1,end) infinite}
@keyframes tw{0%%{opacity:.95}50%%{opacity:.2}100%%{opacity:.95}}
.blink{animation:blink 1s steps(1,end) infinite}
@keyframes blink{0%%{opacity:1}50%%{opacity:0}100%%{opacity:1}}
""" % MONO


def backdrop(w, h, stars=60, seed=7, sky_h=None):
    rnd = random.Random(seed)
    sky_h = sky_h or h
    out = ['<rect width="%d" height="%d" fill="url(#sky)"/>' % (w, h)]
    for i in range(stars):
        x, y = rnd.randrange(0, w, 4), rnd.randrange(0, sky_h, 4)
        s = rnd.choice((3, 3, 3, 6))
        c = rnd.choice(('#ffffff', '#9fb4ff', '#c9b8ff'))
        out.append('<rect x="%d" y="%d" width="%d" height="%d" fill="%s" opacity=".7" class="tw%d" style="animation-delay:-%.1fs"/>' % (
            x, y, s, s, c, rnd.randint(1, 3), rnd.random() * 3))
    return ''.join(out)


SKY_DEF = '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient>' % (BG0, BG1)


def ground(y, w, depth):
    rnd = random.Random(3)
    out = ['<rect x="0" y="%d" width="%d" height="8" fill="#2f9e5b"/>' % (y, w),
           '<rect x="0" y="%d" width="%d" height="8" fill="#247a46"/>' % (y + 8, w),
           '<rect x="0" y="%d" width="%d" height="%d" fill="#2a2145"/>' % (y + 16, w, depth - 16)]
    for x in range(0, w, 16):
        if rnd.random() < .5:
            out.append('<rect x="%d" y="%d" width="4" height="4" fill="#52c27f"/>' % (x + rnd.randrange(0, 12, 4), y))
        if rnd.random() < .6:
            out.append('<rect x="%d" y="%d" width="8" height="8" fill="#352a58"/>' % (x, y + 16 + rnd.randrange(0, max(8, depth - 24), 8)))
    return ''.join(out)


def castle(cid, x, y, px, door_x_extra='', door_color='#8a5a2b', door_cls='', blocked=False, flag=True):
    """22x16 cell castle. Returns svg fragment. Door region: cols 9..12, rows 9..15."""
    cells = []

    def cell(c, r, w=1, h=1, fill=STONE):
        cells.append('<rect x="%g" y="%g" width="%g" height="%g" fill="%s"/>' % (x + c * px, y + r * px, w * px, h * px, fill))

    def in_door(c, r):
        return 9 <= c <= 12 and (r >= 10 or (r == 9 and c in (10, 11)))

    for r in range(16):
        for c in range(22):
            tower = c <= 5 or c >= 16
            if tower:
                if r == 0 and c not in (0, 1, 4, 5, 16, 17, 20, 21):
                    continue
                fill = STONE if (r + c) % 5 else STONE_L
            else:
                if r < 4:
                    continue
                if r == 4 and (c - 6) % 3 == 2:
                    continue
                fill = STONE if (r * 3 + c) % 6 else STONE_D
            if in_door(c, r):
                continue
            cell(c, r, fill=fill)
    for (c, r) in ((2, 4), (2, 5), (18, 4), (18, 5), (7, 7), (14, 7)):
        cell(c, r, 1, 2 if c in (2, 18) else 2, STONE_D if c not in (7, 14) else INK)
    door_rects = []
    interior = []
    for r in range(9, 16):
        cols = (10, 11) if r == 9 else (9, 10, 11, 12)
        for c in cols:
            interior.append('<rect x="%g" y="%g" width="%g" height="%g" fill="#05060f"/>' % (x + c * px, y + r * px, px, px))
            plank = door_color if (c + r) % 4 else shade(door_color, .78)
            door_rects.append('<rect x="%g" y="%g" width="%g" height="%g" fill="%s"/>' % (x + c * px, y + r * px, px, px, plank))
    if blocked:
        for i in range(4):
            for c in (9 + i, 12 - i):
                door_rects.append('<rect x="%g" y="%g" width="%g" height="%g" fill="%s"/>' % (x + c * px, y + (11 + i) * px, px, px, RED))
    clip = '<clipPath id="%s"><rect x="%g" y="%g" width="%g" height="%g"/></clipPath>' % (cid, x + 9 * px, y + 9 * px, 4 * px, 7 * px)
    door = '<g clip-path="url(#%s)"><g class="%s">%s</g></g>' % (cid, door_cls, ''.join(door_rects))
    fl = ''
    if flag:
        fx, fy = x + 19 * px - px // 2, y - 5 * px
        fl = ('<rect x="%g" y="%g" width="%g" height="%g" fill="#cfd6f5"/>' % (fx, fy, px / 2, 5 * px) +
              '<g class="flagwave"><rect x="%g" y="%g" width="%g" height="%g" fill="%s"/></g>' % (fx + px / 2, fy, 3 * px, 2 * px, RED))
    return ''.join(interior) + ''.join(cells) + door + fl, clip


# ================================================================== banner
def banner():
    W, H = 960, 330
    title = 'SEO-GEO-GUARD'
    s, tx, ty = 7, 60, 46
    letters_shadow, letters = [], []
    for i, ch in enumerate(title):
        gx = tx + i * 6 * s
        letters_shadow.append('<path d="%s" fill="#3b2a8f"/>' % glyph_path(ch, gx + s, ty + s, s))
        letters.append('<path d="%s" class="wv" style="animation-delay:%.2fs"/>' % (glyph_path(ch, gx, ty, s), i * 0.11))
    sub = px_text('SEO + GEO ELIGIBILITY, ENFORCED AT BUILD TIME', tx, 128, 3, MUTED)
    gy = 270
    crawlers = [('GPTBot', '#10a37f', 0), ('ClaudeBot', '#d97757', -3.4), ('PerplexityBot', '#20b8cd', -6.8)]
    bots = []
    for name, col, delay in crawlers:
        bots.append(
            '<g transform="translate(0,%d)"><g class="walk" style="animation-delay:%gs">'
            '<g class="bob">%s</g>'
            '<text x="20" y="-8" font-size="12" fill="%s" text-anchor="middle" font-weight="700">%s</text></g></g>' % (
                gy - 44, delay, sprite(BOT, bot_pal(col), 4), col, name))
    cast, clip = castle('bannerDoor', 770, gy - 96, 6, door_cls='ban-door')
    guard = sprite(GUARD, GUARD_PAL, 5, 690, gy - 70, 'class="bob" style="animation-delay:-.2s"')
    shield = sprite(SHIELD, SHIELD_PAL, 4, 652, gy - 52, 'class="shield"')
    css = COMMON_CSS + """
.wv{fill:#4cc9f0;animation:wv 3.2s steps(1,end) infinite}
@keyframes wv{0%{fill:#4cc9f0}6%{fill:#ffffff}12%{fill:#4cc9f0}100%{fill:#4cc9f0}}
.walk{animation:walk 10.2s linear infinite}
@keyframes walk{0%{transform:translateX(-150px);opacity:0}4%{opacity:1}86%{transform:translateX(520px);opacity:1}92%{transform:translateX(580px);opacity:0}100%{transform:translateX(580px);opacity:0}}
.shield{transform-box:fill-box;transform-origin:center;animation:shield 3.4s steps(1,end) infinite}
@keyframes shield{0%{transform:scale(1)}40%{transform:scale(1.12)}55%{transform:scale(1)}100%{transform:scale(1)}}
.flagwave{animation:fw .8s steps(1,end) infinite}
@keyframes fw{0%{transform:translateY(0)}50%{transform:translateY(4px)}100%{transform:translateY(0)}}
.ban-door{animation:bd 10.2s steps(7,end) infinite}
@keyframes bd{0%,30%{transform:translateY(0)}38%,88%{transform:translateY(-42px)}96%,100%{transform:translateY(0)}}
"""
    body = (backdrop(W, H, 70, sky_h=250) + ground(gy, W, H - gy) +
            ''.join(letters_shadow) + '<g fill="#4cc9f0">' + ''.join(letters) + '</g>' + sub +
            px_text('ACCESS', 60, 176, 3, GREEN) + px_text('EXTRACT', 190, 176, 3, YELLOW) + px_text('TRUST', 340, 176, 3, CYAN) +
            cast + ''.join(bots) + guard + shield)
    write('banner.svg', svg(W, H, 'seo-geo-guard: a pixel knight guards a castle gate while AI crawler robots walk in',
                            css, body, SKY_DEF + clip))


# ================================================================== divider
def divider():
    W, H = 960, 56
    rnd = random.Random(11)
    coins = ''.join(
        '<g class="coin" style="animation-delay:-%.1fs"><rect x="%d" y="26" width="8" height="8" fill="%s"/>'
        '<rect x="%d" y="28" width="4" height="4" fill="#fff3b0"/></g>' % (rnd.random() * 2, 90 + i * 110, YELLOW, 92 + i * 110)
        for i in range(8))
    css = COMMON_CSS + """
.run{animation:run 9s linear infinite}
@keyframes run{0%{transform:translateX(-40px)}100%{transform:translateX(1000px)}}
.coin{animation:coin 1.2s steps(1,end) infinite}
@keyframes coin{0%{transform:translateY(0)}50%{transform:translateY(-4px)}100%{transform:translateY(0)}}
"""
    body = (ground(44, W, 12) + coins +
            '<g class="run"><g class="bob">%s</g></g>' % sprite(BOT, bot_pal(CYAN), 3, 0, 8))
    write('divider.svg', svg(W, H, 'pixel divider: a small robot runs along the ground collecting coins', css, body))


# ================================================================== gate (before / after)
def lane(idx, top, bad):
    """One 960x170 panel. bad=True is the broken site."""
    col = RED if bad else GREEN
    gy = top + 150
    x0 = 790
    cast, clip = castle('door%d' % idx, x0, gy - 96, 6, door_cls='' if bad else 'door-open', door_color='#7a3a3a' if bad else '#8a5a2b', blocked=bad)
    bot = ('<g transform="translate(340,%d)"><g class="%s"><g class="bob">%s</g></g></g>' % (
        gy - 44, 'bump' if bad else 'enter', sprite(BOT, bot_pal('#10a37f'), 4)))
    term_lines = (
        [('User-agent: GPTBot', MUTED), ('Disallow: /', RED), ('# no sitemap, no JSON-LD', DIM), ('# score 24/100', RED)] if bad else
        [('User-agent: GPTBot', MUTED), ('Allow: /', GREEN), ('Sitemap: /sitemap.xml', MUTED), ('# score 99/100', GREEN)])
    t = ''.join('<text x="46" y="%d" font-size="14" fill="%s" xml:space="preserve">%s</text>' % (top + 82 + i * 18, c, l) for i, (l, c) in enumerate(term_lines))
    panel = (
        '<rect x="20" y="%d" width="920" height="170" fill="#0b0f26" stroke="%s" stroke-width="4"/>' % (top, shade(col, .5)) +
        '<rect x="30" y="%d" width="270" height="98" fill="#05060f" stroke="%s" stroke-width="2"/>' % (top + 44, DIM) +
        '<rect x="30" y="%d" width="270" height="18" fill="#161b3d"/>' % (top + 44) +
        '<text x="40" y="%d" font-size="11" fill="%s">robots.txt</text>' % (top + 57, MUTED) + t +
        px_text('BEFORE' if bad else 'AFTER', 32, top + 14, 3, col) +
        px_text('403 BLOCKED' if bad else '200 WELCOME', 700, top + 14, 3, col, anchor='end')
    )
    # ground strip clipped to the panel
    g = '<svg x="20" y="%d" width="920" height="%d">%s</svg>' % (gy, top + 170 - gy, ground(0, 920, top + 170 - gy))
    bubble = ''
    if bad:
        bubble = ('<g class="bubble"><rect x="716" y="%d" width="52" height="24" fill="#ffffff"/>'
                  '<rect x="724" y="%d" width="8" height="8" fill="#ffffff"/>'
                  '<text x="742" y="%d" font-size="14" font-weight="700" fill="%s" text-anchor="middle">403</text></g>' % (gy - 84, gy - 62, gy - 67, RED))
    spark = ''
    if not bad:
        spark = ''.join('<rect class="sp" style="animation-delay:%.1fs" x="%d" y="%d" width="6" height="6" fill="%s"/>' % (d, x, y, c)
                        for d, x, y, c in ((0, 838, gy - 70, YELLOW), (.1, 870, gy - 78, GREEN), (.2, 852, gy - 90, '#ffffff'), (.3, 880, gy - 62, CYAN)))
    return panel + g + cast + bot + bubble + spark, clip


def gate():
    W, H = 960, 400
    a, ca = lane(1, 10, True)
    b, cb = lane(2, 210, False)
    css = COMMON_CSS + """
.bump{transform-box:fill-box;transform-origin:center;animation:bump 8s linear infinite}
@keyframes bump{0%{transform:translateX(0) scaleX(1)}44%{transform:translateX(400px) scaleX(1)}47%{transform:translateX(392px) scaleX(1)}50%{transform:translateX(400px) scaleX(1)}53%{transform:translateX(392px) scaleX(1)}55%{transform:translateX(396px) scaleX(1)}56%{transform:translateX(396px) scaleX(-1)}100%{transform:translateX(0) scaleX(-1)}}
.bubble{animation:bub 8s steps(1,end) infinite}
@keyframes bub{0%,44%{opacity:0}45%,70%{opacity:1}71%,100%{opacity:0}}
.enter{animation:enter 8s linear infinite}
@keyframes enter{0%{transform:translateX(0);opacity:0}3%{opacity:1}88%{transform:translateX(480px);opacity:1}93%{transform:translateX(500px);opacity:0}100%{transform:translateX(0);opacity:0}}
.door-open{animation:dopen 8s steps(7,end) infinite}
@keyframes dopen{0%,30%{transform:translateY(0)}38%,92%{transform:translateY(-42px)}99%,100%{transform:translateY(0)}}
.sp{animation:sp 8s steps(1,end) infinite;opacity:0}
@keyframes sp{0%,86%{opacity:0}88%,96%{opacity:1}97%,100%{opacity:0}}
.flagwave{animation:fw .8s steps(1,end) infinite}
@keyframes fw{0%{transform:translateY(0)}50%{transform:translateY(4px)}100%{transform:translateY(0)}}
"""
    body = '<rect width="%d" height="%d" fill="%s"/>' % (W, H, INK) + a + b
    write('gate.svg', svg(W, H, 'before and after: a crawler robot is blocked at a closed gate on the broken site, and walks in through an open gate on the fixed site',
                          css, body, ca + cb))


# ================================================================== pipeline
def pipeline():
    W, H = 960, 330
    gy = 210
    stations = [
        (130, BOOK, BOOK_PAL, 5, '1 SCAFFOLD', 'SKILL.md is read', 'before the first page', 'lamp1'),
        (480, STOP, STOP_PAL, 5, '2 TURN END', 'Stop hook exits 2', 'on a fatal finding', 'lamp2'),
        (830, FLAG, FLAG_PAL, 5, '3 MERGE', '--min-score=85 in CI', 'blocks the pull request', 'lamp3'),
    ]
    parts = []
    for cx, grid, pal, px, label, l1, l2, lamp in stations:
        gw, gh = len(grid[0]) * px, len(grid) * px
        parts.append('<rect x="%d" y="%d" width="120" height="14" fill="%s"/>' % (cx - 60, gy - 14, STONE))
        parts.append('<rect x="%d" y="%d" width="120" height="4" fill="%s"/>' % (cx - 60, gy - 14, STONE_L))
        parts.append('<rect x="%d" y="%d" width="16" height="%d" fill="%s"/>' % (cx - 8, gy - 72, 58, STONE_D))
        parts.append(sprite(grid, pal, px, cx - gw / 2, gy - 72 - gh - 4, 'class="bob" style="animation-delay:%.1fs"' % (-cx / 1000)))
        parts.append(px_text(label, cx, 40, 4, DIM, anchor='middle'))
        parts.append(px_text(label, cx, 40, 4, GREEN, cls=lamp, anchor='middle'))
        parts.append('<text x="%d" y="%d" font-size="14" fill="%s" text-anchor="middle">%s</text>' % (cx, gy + 52, '#e7ecff', l1))
        parts.append('<text x="%d" y="%d" font-size="14" fill="%s" text-anchor="middle">%s</text>' % (cx, gy + 74, MUTED, l2))
    # path markers
    for x in range(40, 920, 40):
        parts.append('<rect x="%d" y="%d" width="16" height="4" fill="%s"/>' % (x, gy + 20, DIM))
    css = COMMON_CSS + """
.guard{animation:gw 14s linear infinite}
@keyframes gw{0%{transform:translateX(-80px);opacity:0}3%{opacity:1}12%{transform:translateX(102px)}28%{transform:translateX(102px)}44%{transform:translateX(452px)}58%{transform:translateX(452px)}74%{transform:translateX(802px)}93%{transform:translateX(802px);opacity:1}98%{transform:translateX(802px);opacity:0}100%{transform:translateX(-80px);opacity:0}}
.lamp1,.lamp2,.lamp3{opacity:0;animation-duration:14s;animation-iteration-count:infinite;animation-timing-function:steps(1,end)}
.lamp1{animation-name:l1}.lamp2{animation-name:l2}.lamp3{animation-name:l3}
@keyframes l1{0%,12%{opacity:0}13%,96%{opacity:1}97%,100%{opacity:0}}
@keyframes l2{0%,44%{opacity:0}45%,96%{opacity:1}97%,100%{opacity:0}}
@keyframes l3{0%,74%{opacity:0}75%,96%{opacity:1}97%,100%{opacity:0}}
"""
    body = (backdrop(W, H, 45, seed=21, sky_h=120) + ground(gy, W, H - gy) + ''.join(parts) +
            '<g transform="translate(0,%d)"><g class="guard"><g class="bob">%s</g></g></g>' % (
                gy - 56, sprite(GUARD, GUARD_PAL, 4) + sprite(SHIELD, SHIELD_PAL, 3, -26, 22)))
    write('pipeline.svg', svg(W, H, 'three enforcement points: the guard walks from scaffold time through the turn-end hook to merge time in CI',
                              css, body, SKY_DEF))


# ================================================================== score
def score():
    W, H = 960, 350
    BX, BW = 150, 640
    rows = [
        (70, 'BROKEN SITE', BOT_SAD, '#ff4d5e', 24, 12, '2 fatal . 13 major . 24/100 INELIGIBLE', 'examples/broken'),
        (205, 'FIXED SITE', BOT, GREEN, 99, 50, '0 fatal . 0 major . 99/100 Strong eligibility', 'examples/fixed'),
    ]
    parts = []
    for i, (y, label, sp, col, sc, steps, verdict, path) in enumerate(rows):
        fw = BW * sc / 100
        parts.append(sprite(sp, bot_pal(col), 5, 50, y - 4, 'class="bob"' ))
        parts.append(px_text(label, BX, y - 34, 3, col))
        parts.append('<rect x="%d" y="%d" width="%d" height="40" fill="#05060f" stroke="%s" stroke-width="4"/>' % (BX - 4, y - 4, BW + 8, DIM))
        parts.append('<g class="fill f%d"><rect x="%d" y="%d" width="%g" height="32" fill="%s"/><rect x="%d" y="%d" width="%g" height="6" fill="%s"/></g>' % (
            i, BX, y, fw, col, BX, y, fw, shade(col, 1.35)))
        for k in range(1, 50):
            parts.append('<rect x="%g" y="%d" width="3" height="32" fill="#05060f"/>' % (BX + k * BW / 50 - 1.5, y))
        parts.append('<g class="num n%d">%s%s</g>' % (i, px_text(str(sc), 810, y - 6, 5, col), px_text('/100', 810 + text_width(str(sc), 5) + 8, y + 14, 2, MUTED)))
        parts.append('<text x="%d" y="%d" font-size="15" fill="%s" class="num n%d" font-weight="700">%s</text>' % (
            BX, y + 66, col, i, verdict.replace(' . ', '  /  ')))
        parts.append('<text x="%d" y="%d" font-size="12" fill="%s">skills/seo-geo-guard/%s</text>' % (BX, y + 86, DIM, path))
    css = COMMON_CSS + """
.fill{transform-box:fill-box;transform-origin:left center;animation-duration:9s;animation-iteration-count:infinite;animation-timing-function:steps(12,end)}
.f0{animation-name:fa;animation-timing-function:steps(12,end)}
.f1{animation-name:fb;animation-timing-function:steps(50,end)}
@keyframes fa{0%,8%{transform:scaleX(0)}30%,94%{transform:scaleX(1)}100%{transform:scaleX(0)}}
@keyframes fb{0%,8%{transform:scaleX(0)}55%,94%{transform:scaleX(1)}100%{transform:scaleX(0)}}
.num{animation-duration:9s;animation-iteration-count:infinite;animation-timing-function:steps(1,end)}
.n0{animation-name:na}.n1{animation-name:nb}
@keyframes na{0%,30%{opacity:0}31%,94%{opacity:1}95%,100%{opacity:0}}
@keyframes nb{0%,55%{opacity:0}56%,94%{opacity:1}95%,100%{opacity:0}}
"""
    foot = '<text x="480" y="338" font-size="13" fill="%s" text-anchor="middle">same content, same structure. the delta is crawlability, extractability and entity clarity.</text>' % MUTED
    body = ('<rect width="%d" height="%d" fill="%s"/>' % (W, H, INK) + ''.join(parts) + foot)
    write('score.svg', svg(W, H, 'health bars: the broken example site scores 24 out of 100, the fixed example scores 99 out of 100', css, body))


# ================================================================== terminal
def terminal():
    W = 960
    lines = [
        ('$ seo-geo-guard skills/seo-geo-guard/examples/broken --quiet', '#e7ecff', None),
        (' FATAL  AI crawlers allowed  \u2014 Blocked: GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, ...', None, ('FATAL', RED)),
        ('  FAIL  Sitemap declared in robots.txt  \u2014 No Sitemap: line.', None, ('FAIL', ORANGE)),
        ('  FAIL  sitemap.xml exists  \u2014 No sitemap.xml found.', None, ('FAIL', ORANGE)),
        ('  FAIL  Title tag length  \u2014 /index.html: 4 chars \u2014 "Home"', None, ('FAIL', ORANGE)),
        ('  FAIL  Exactly one H1  \u2014 /index.html has 2 H1s.', None, ('FAIL', ORANGE)),
        ('  FAIL  Answer-first opening  \u2014 /index.html: first paragraph is 100 words.', None, ('FAIL', ORANGE)),
        (' FATAL  Indexable  \u2014 /pricing.html is marked noindex.', None, ('FATAL', RED)),
        ('score 24/100 \u00b7 6/35 checks passed \u00b7 2 fatal, 13 major, 11 minor, 3 info', YELLOW, None),
        ('verdict: INELIGIBLE \u2014 fatal issues mean AI engines cannot reach or parse you.', RED, None),
    ]
    lh, top = 24, 74
    H = top + len(lines) * lh + 36
    items, kf = [], []
    n = len(lines)
    total = 12.0
    for i, (txt, col, tag) in enumerate(lines):
        p0 = 4 + i * 6.5
        kf.append('@keyframes ln%d{0%%,%.1f%%{opacity:0}%.1f%%,95%%{opacity:1}100%%{opacity:0}}' % (i, p0, p0 + .5))
        y = top + i * lh
        esc = txt.replace('&', '&amp;').replace('<', '&lt;')
        if tag:
            key, c = tag
            pre, post = esc.split(key, 1)
            inner = '<tspan>%s</tspan><tspan fill="%s" font-weight="700">%s</tspan><tspan fill="#c9d1f5">%s</tspan>' % (pre, c, key, post)
        else:
            inner = '<tspan fill="%s">%s</tspan>' % (col, esc)
        items.append('<text x="30" y="%d" font-size="15" xml:space="preserve" style="animation:ln%d %gs steps(1,end) infinite" opacity="0">%s</text>' % (y, i, total, inner))
    css = COMMON_CSS + '\n'.join(kf)
    body = (
        '<rect width="%d" height="%d" fill="%s"/>' % (W, H, INK) +
        '<rect x="10" y="10" width="940" height="%d" fill="#05060f" stroke="%s" stroke-width="4"/>' % (H - 20, DIM) +
        '<rect x="14" y="14" width="932" height="28" fill="#161b3d"/>' +
        '<rect x="26" y="22" width="12" height="12" fill="%s"/><rect x="46" y="22" width="12" height="12" fill="%s"/><rect x="66" y="22" width="12" height="12" fill="%s"/>' % (RED, YELLOW, GREEN) +
        '<text x="480" y="33" font-size="13" fill="%s" text-anchor="middle">seo-geo-guard \u2014 real output, examples/broken</text>' % MUTED +
        ''.join(items) +
        '<rect x="30" y="%d" width="9" height="16" fill="%s" class="blink"/>' % (top + n * lh - 12, GREEN))
    write('terminal.svg', svg(W, H, 'terminal output of seo-geo-guard run on the broken example site: two fatal findings, score 24 of 100', css, body))


# ================================================================== limits
def limits():
    W, H = 960, 330
    left = ['Crawler access (robots.txt, WAF, render path)', 'Metadata, canonicals, headings, lang', 'JSON-LD validity, entity consistency',
            'Answer-first structure, chunk size, evidence', 'Sitemap freshness, llms.txt']
    right = ['Whether a model chooses to cite you', 'Your entity strength in training data', 'Third-party mentions and reviews',
             'How you compare in the same answer', 'Share of voice across engines over time']
    parts = []
    for col, x, title, items, icon, ipal, tcol in (
            (GREEN, 20, 'THE BUILD CAN ENFORCE', left, CHECK, {'g': GREEN}, '#e7ecff'),
            (DIM, 490, 'NO TOOL CAN ENFORCE', right, QMARK, {'g': '#8791b8'}, MUTED)):
        parts.append('<rect x="%d" y="14" width="450" height="302" fill="#0b0f26" stroke="%s" stroke-width="4"/>' % (x, col))
        parts.append(px_text(title, x + 22, 34, 3, col if col != DIM else '#8791b8'))
        for i, t in enumerate(items):
            y = 92 + i * 44
            parts.append(sprite(icon, ipal, 4, x + 24, y - 20, 'class="bob" style="animation-delay:-%.1fs"' % (i * .1 if col == GREEN else i * .1 + .25)))
            parts.append('<text x="%d" y="%d" font-size="14" fill="%s">%s</text>' % (x + 64, y, tcol, t))
    css = COMMON_CSS
    body = '<rect width="%d" height="%d" fill="%s"/>' % (W, H, INK) + ''.join(parts)
    write('limits.svg', svg(W, H, 'two columns: what a build check can enforce, and what no tooling can enforce', css, body))


def rule_counts():
    """Read the real rule catalogue from audit.mjs so the art never drifts from the tool."""
    src = open(os.path.join(ROOT, 'skills', 'seo-geo-guard', 'scripts', 'audit.mjs'), encoding='utf-8').read()
    block = re.search(r'const RULES = \[(.*?)\];', src, re.S).group(1)
    ids = re.findall(r"'((?:access|page|site)\.[A-Za-z0-9-]+)'", block)
    return {k: sum(1 for i in ids if i.startswith(k + '.')) for k in ('access', 'page', 'site')}


# ================================================================== layers
def layers():
    W, H = 960, 260
    cnt = rule_counts()
    cards = [
        (20, 'ACCESS', str(cnt['access']), GREEN, 'robots.txt  AI crawlers', 'sitemap  llms.txt'),
        (340, 'PAGE', str(cnt['page']), CYAN, 'title  canonical  H1', 'answer-first  JSON-LD  SSR'),
        (660, 'SITE', str(cnt['site']), PURPLE, 'duplicate titles', 'entity name  sameAs'),
    ]
    parts = []
    for i, (x, name, n, col, l1, l2) in enumerate(cards):
        parts.append('<g class="card" style="animation-delay:-%.1fs">' % (i * .35))
        parts.append('<rect x="%d" y="20" width="280" height="200" fill="#0b0f26" stroke="%s" stroke-width="4"/>' % (x, col))
        parts.append('<rect x="%d" y="20" width="280" height="14" fill="%s"/>' % (x, col))
        parts.append(px_text(name, x + 20, 52, 4, col))
        parts.append(px_text(n, x + 260, 56, 7, '#e7ecff', anchor='end'))
        parts.append('<text x="%d" y="150" font-size="14" fill="#e7ecff">%s</text>' % (x + 20, l1))
        parts.append('<text x="%d" y="174" font-size="14" fill="%s">%s</text>' % (x + 20, MUTED, l2))
        parts.append(sprite(CHECK, {'g': col}, 3, x + 20, 188))
        parts.append('<text x="%d" y="203" font-size="12" fill="%s">rules</text>' % (x + 48, DIM))
        parts.append('</g>')
    css = COMMON_CSS + """
.card{animation:card 2.4s steps(1,end) infinite}
@keyframes card{0%{transform:translateY(0)}50%{transform:translateY(-4px)}100%{transform:translateY(0)}}
"""
    body = '<rect width="%d" height="%d" fill="%s"/>' % (W, H, INK) + ''.join(parts) + \
        '<text x="480" y="248" font-size="13" fill="%s" text-anchor="middle">%d rules in 3 layers</text>' % (MUTED, sum(cnt.values()))
    write('layers.svg', svg(W, H, 'three rule layers: 6 access rules, 17 page rules, 4 site rules', css, body))


# ================================================================== footer
def footer():
    W, H = 960, 230
    gy = 190
    css = COMMON_CSS + """
.walk2{animation:w2 12s linear infinite}
@keyframes w2{0%{transform:translateX(-120px)}100%{transform:translateX(1080px)}}
.wave{transform-box:fill-box;transform-origin:50% 100%;animation:wave 1s steps(1,end) infinite}
@keyframes wave{0%{transform:rotate(0)}50%{transform:rotate(-8deg)}100%{transform:rotate(0)}}
"""
    body = (backdrop(W, H, 40, seed=5, sky_h=150) + ground(gy, W, H - gy) +
            px_text('ELIGIBILITY CAN BE ENFORCED.', 60, 34, 4, GREEN) +
            px_text('CITATIONS CANNOT BE GUARANTEED.', 60, 84, 4, '#ff9f43') +
            '<text x="60" y="140" font-size="14" fill="%s">The build can stop you being disqualified. Nothing can make a model choose you.</text>' % MUTED +
            sprite(GUARD, GUARD_PAL, 5, 800, gy - 70, 'class="bob"') + sprite(SHIELD, SHIELD_PAL, 4, 762, gy - 52) +
            '<g transform="translate(0,%d)"><g class="walk2"><g class="bob">%s</g></g></g>' % (gy - 33, sprite(BOT, bot_pal('#d97757'), 3)))
    write('footer.svg', svg(W, H, 'footer: the guard stands watch while a crawler robot walks by', css, body, SKY_DEF))


if __name__ == '__main__':
    banner()
    divider()
    layers()
    limits()
    gate()
    pipeline()
    terminal()
    score()
    footer()
