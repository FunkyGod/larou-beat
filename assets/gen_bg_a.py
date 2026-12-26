# -*- coding: utf-8 -*-
"""Generate assets/bg.png for 《腊味一刀》 — 270x480 opaque pixel scene (1x logical px).

Zones (per GDD / Lead spec):
  y 0-64   : dark roof/eave timbers, very low contrast (HUD sits on top)
  y 60-72  : full-width green bamboo pole (hanging origin for cured meats)
  y 72-440 : warm-dark smokehouse wall (planks upper / brick lower), low detail,
             center x 60-210 kept clean; only edge decor: 福字, chili strings,
             thin teal smoke wisps, far stove ember glow at bottom
  y 438-480: warm counter rim + woven bamboo tray edge, small firelight,
             bottom 12 px (468-480) darker safe strip
No HUD, no buttons/text, no food sprites. Uses only the 16-color palette from art_a.md.
"""
import math, os
from PIL import Image, ImageDraw, ImageFont

W, H = 270, 480
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "bg.png")

# ---------------- 16-color palette (art_a.md) ----------------
INK     = (20, 12, 10)      # #140C0A
NIGHT   = (38, 19, 14)      # #26130E
WOOD_D  = (64, 35, 26)      # #40231A
WOOD_M  = (106, 59, 34)     # #6A3B22
WOOD_L  = (162, 96, 47)     # #A2602F
PAPER   = (242, 214, 162)   # #F2D6A2
CREAM   = (255, 243, 216)   # #FFF3D8
GOLD    = (255, 211, 78)    # #FFD34E
ORANGE  = (255, 148, 38)    # #FF9426
RED     = (224, 83, 43)     # #E0532B
RED_D   = (168, 41, 32)     # #A82920
MEAT    = (201, 100, 63)    # #C9643F
FAT     = (233, 166, 118)   # #E9A676
BAMBOO  = (123, 160, 90)    # #7BA05A
SMOKE_D = (93, 143, 142)    # #5D8F8E
SMOKE_L = (167, 208, 196)   # #A7D0C4

PAL = {INK, NIGHT, WOOD_D, WOOD_M, WOOD_L, PAPER, CREAM, GOLD, ORANGE, RED,
       RED_D, MEAT, FAT, BAMBOO, SMOKE_D, SMOKE_L}

img = Image.new("RGB", (W, H), NIGHT)
pix = img.load()

def px(x, y, c):
    if 0 <= x < W and 0 <= y < H:
        pix[x, y] = c

def rect(x0, y0, x1, y1, c):
    if x0 > x1: x0, x1 = x1, x0
    if y0 > y1: y0, y1 = y1, y0
    for yy in range(max(0, y0), min(H - 1, y1) + 1):
        for xx in range(max(0, x0), min(W - 1, x1) + 1):
            pix[xx, yy] = c

def frame(x0, y0, x1, y1, c):
    rect(x0, y0, x1, y0, c); rect(x0, y1, x1, y1, c)
    rect(x0, y0, x0, y1, c); rect(x1, y0, x1, y1, c)

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
def bay(x, y):
    return (BAYER[y & 3][x & 3] + 0.5) / 16.0

def dither(x, y, x0, y0, x1, y1, c, density):
    if x0 <= x <= x1 and y0 <= y <= y1 and bay(x, y) < density:
        px(x, y, c)

# =========================================================
# 1) TOP ROOF / EAVE  y 0..59  (quiet, low contrast)
# =========================================================
for y in range(0, 60):
    for x in range(W):
        c = NIGHT
        if y <= 4:
            c = INK
        elif 5 <= y <= 9:
            c = INK if bay(x + 1, y) < 0.35 else NIGHT
        elif y == 10:
            c = INK
        elif 11 <= y <= 22:
            c = NIGHT
            if y == 22: c = INK
        elif 23 <= y <= 34:
            c = NIGHT
            if bay(x * 3, y) < 0.18: c = WOOD_D
            if y == 34: c = INK
        elif 35 <= y <= 47:
            c = NIGHT
            # quiet rafter blocks every 38 px
            rx = 8 + ((x - 8) // 38) * 38
            if 0 <= x - rx <= 7:
                c = WOOD_D if y >= 36 else NIGHT
                if y == 36 and x - rx in (1, 2): c = WOOD_M
            if y == 47: c = INK
        elif 48 <= y <= 58:
            c = NIGHT
            if 51 <= y <= 56:
                c = WOOD_D
                if y == 51 and bay(x, y) < 0.25: c = WOOD_M
                if y == 56: c = NIGHT
            if y == 58: c = INK
        elif y == 59:
            c = INK
        px(x, y, c)

# =========================================================
# 2) WALL  y 72..437  (planks upper, bricks lower)
# =========================================================
WALL_TOP, WALL_BOT = 72, 437
PLANK_END = 225

def wood_hash(a, b):
    h = (a * 374761393 + b * 668265263) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return (h ^ (h >> 16)) & 0xFF

# upper planks
board_h = 26
for y in range(WALL_TOP, PLANK_END + 1):
    row = (y - WALL_TOP) // board_h
    y_in = (y - WALL_TOP) % board_h
    for x in range(W):
        c = WOOD_D
        edge = (x < 60 or x > 210)
        if y_in == 0:
            c = INK
        elif y_in == 1:
            c = NIGHT
        elif y_in == board_h - 1:
            c = NIGHT if bay(x, y) < 0.5 else WOOD_D
        else:
            # subtle tone variation per board, never brighter in center
            if (row % 2 == 0) and y_in in (4, 5) and edge and bay(x * 2, y) < 0.15:
                c = WOOD_M
            if edge and y_in > 2:
                # grain dashes near edges only
                if (x * 7 + row * 13 + y_in * 3) % 23 == 0:
                    c = NIGHT
                if (x * 5 + row * 11 + y_in) % 67 == 0:
                    c = WOOD_M
            elif (not edge) and y_in > 3:
                # center: extremely sparse 1px grain for non-flatness
                if (x * 13 + row * 7 + y_in * 5) % 191 == 0:
                    c = NIGHT
        # vertical board joints at edges
        if y_in not in (0,) and edge:
            jx = 23 if row % 2 == 0 else 247
            if x in (jx, jx + 1):
                c = INK if x == jx else NIGHT
        px(x, y, c)

# horizontal wooden trim between planks and bricks  y 226..232
for x in range(W):
    px(x, 226, INK)
    px(x, 227, WOOD_M if bay(x, 227) > 0.12 else WOOD_D)
    px(x, 228, WOOD_M)
    px(x, 229, WOOD_L if bay(x + 2, 229) < 0.22 else WOOD_M)
    px(x, 230, WOOD_M)
    px(x, 231, WOOD_D)
    px(x, 232, INK)

# lower bricks
BRICK_TOP = 233
BRICK_H = 14
for y in range(BRICK_TOP, WALL_BOT + 1):
    row = (y - BRICK_TOP) // BRICK_H
    y_in = (y - BRICK_TOP) % BRICK_H
    offset = 0 if row % 2 == 0 else 19
    for x in range(W):
        bx = (x + offset) // 38
        x_in = (x + offset) % 38
        edge = (x < 60 or x > 210)
        c = WOOD_D
        if y_in == 0:
            c = INK
        elif y_in == 1:
            c = NIGHT
        elif x_in == 0:
            c = INK
        elif x_in == 1:
            c = NIGHT
        else:
            v = wood_hash(bx, row)
            if v % 5 == 0:
                c = NIGHT          # dark brick
            elif v % 11 == 0:
                c = WOOD_D         # keep base
                if edge and y_in in (4, 5) and bay(x, y) < 0.3:
                    c = WOOD_M
            else:
                c = WOOD_D
            if edge:
                # faint top highlight / bottom shade on some edge bricks
                if y_in == 2 and v % 3 == 0 and bay(x * 2, y) < 0.22:
                    c = WOOD_M
                if y_in == BRICK_H - 1 and (x + y) % 3 == 0:
                    c = NIGHT
                if (x * 3 + y * 5 + v) % 59 == 0:
                    c = WOOD_M
            else:
                # center clean: only a rare dark fleck
                if y_in == BRICK_H - 1 and bay(x + 3, y) < 0.25:
                    c = NIGHT if v % 6 == 0 else c
        px(x, y, c)

# side posts framing the wall (subtle)
for y in range(WALL_TOP, WALL_BOT + 1):
    for x in (0, 1, 2, 3):
        px(x, y, INK if x in (0, 3) else WOOD_D)
    for x in (266, 267, 268, 269):
        px(x, y, INK if x in (266, 269) else WOOD_D)

# =========================================================
# 3) WARM GLOW from far stove (dithered) y 300..437
# =========================================================
for y in range(300, 438):
    for x in range(W):
        c = pix[x, y]
        fx = max(0.0, 1.0 - abs(x - 135) / 150.0)
        fy = max(0.0, (y - 300) / 137.0)
        g = fx * fy
        b = bay(x, y)
        if c == NIGHT and b < g * 0.62:
            pix[x, y] = WOOD_D
        elif c == WOOD_D and b < g * 0.42:
            pix[x, y] = WOOD_M
        elif c == WOOD_M and b < g * 0.15 and y > 390 and abs(x - 135) < 85:
            pix[x, y] = WOOD_L

# dark vignette dither at top corners of wall (depth)
for y in range(WALL_TOP, 190):
    for x in range(W):
        if (x < 50 or x > 220):
            v = ((190 - y) / 118.0) * (1.0 if (x < 30 or x > 240) else 0.55)
            if bay(x + 1, y) < v * 0.55 and pix[x, y] != INK:
                cur = pix[x, y]
                if cur == WOOD_D:
                    pix[x, y] = NIGHT
                elif cur == WOOD_M:
                    pix[x, y] = WOOD_D

# =========================================================
# 4) EDGE SMOKE WISPS (thin, low-density teal, x<60 / x>210)
# =========================================================
def smoke_edge(path, r0, r1, seed, density=0.30):
    segs, total = [], 0.0
    for i in range(len(path) - 1):
        l = math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1])
        segs.append((path[i], path[i + 1], l)); total += l
    steps = int(total * 1.2)
    for s in range(steps + 1):
        t = s / max(1, steps)
        # wispy break-up: fade in/out, leave airy gaps near the top
        env = math.sin(math.pi * min(1.0, max(0.0, t))) ** 0.45
        fade_top = 1.0 - 0.55 * t
        if t > 0.55 and ((t * 11 + seed) % 1.0) < 0.30:
            env *= 0.35
        dist = t * total
        acc = 0.0
        for a, b, l in segs:
            if dist <= acc + l:
                u = (dist - acc) / max(1e-6, l)
                cx = a[0] + (b[0] - a[0]) * u
                cy = a[1] + (b[1] - a[1]) * u
                break
            acc += l
        else:
            cx, cy = segs[-1][1]
        r = (r0 + (r1 - r0) * t) * (0.30 + 0.70 * env) * 0.72
        r *= 0.85 + 0.18 * math.sin(t * 8.0 + seed)
        ir = int(math.ceil(r))
        ox, oy = int(round(cx)), int(round(cy))
        for yy in range(-ir, ir + 1):
            for xx in range(-ir, ir + 1):
                d = math.hypot(xx, yy)
                if d > r: continue
                X, Y = ox + xx, oy + yy
                if not (WALL_TOP + 2 <= Y <= WALL_BOT - 2): continue
                if 60 <= X <= 210: continue
                p = density * fade_top * env * (1.0 - (d / r) * 0.55)
                if d <= r * 0.34:
                    if bay(X + 1, Y + 2) < p * 0.30:
                        px(X, Y, SMOKE_L)
                    elif bay(X + 2, Y) < p * 0.75:
                        px(X, Y, SMOKE_D)
                elif bay(X, Y) < p:
                    px(X, Y, SMOKE_D)

smoke_edge([(30, 436), (24, 408), (31, 380), (23, 350), (29, 320), (22, 290),
            (27, 262), (20, 236), (25, 210)], 3.6, 4.4, 1.2)
smoke_edge([(240, 436), (246, 406), (238, 376), (246, 344), (239, 314), (246, 284),
            (240, 256), (246, 226), (241, 200)], 3.6, 4.4, 3.4)

# =========================================================
# 5) FAR STOVE EMBER GLOW above counter (y 414..437, center)
# =========================================================
for y in range(412, 438):
    for x in range(76, 195):
        # soft dome centered at (135, 438)
        dist = math.hypot((x - 135) / 58.0, (y - 438) / 26.0)
        if dist > 1.0: continue
        f = (1.0 - dist)
        b = bay(x, y)
        cur = pix[x, y]
        if b < f * 0.55:
            px(x, y, WOOD_M if cur != WOOD_L else cur)
            cur = pix[x, y]
        if b < f * 0.22 and y > 424:
            px(x, y, ORANGE if b < f * 0.12 else RED_D)
        if y >= 432 and abs(x - 135) < 26 and bay(x + 2, y) < 0.10:
            px(x, y, GOLD)
# little embers peeking right above rim
for (ex, ey) in [(108, 435), (116, 436), (123, 434), (131, 436), (139, 435),
                 (146, 436), (153, 434), (161, 436)]:
    px(ex, ey, ORANGE if (ex + ey) % 3 else GOLD)

# =========================================================
# 6) 福字 paper on left edge  x 13..37, y 103..127
# =========================================================
FONT_PATH = "C:/Windows/Fonts/simsun.ttc"
def glyph_points(ch, size=12):
    f = ImageFont.truetype(FONT_PATH, size)
    w, h = int(f.getlength(ch)) + 8, size + 10
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).text((3, 3), ch, font=f, fill=255)
    p = im.load()
    pts = [(x, y) for y in range(h) for x in range(w) if p[x, y] >= 110]
    minx = min(q[0] for q in pts); miny = min(q[1] for q in pts)
    return [(x - minx, y - miny) for x, y in pts]

fx0, fy0, fw, fh = 12, 102, 26, 26
# tassel string from pole/roof
for yy in range(72, fy0):
    px(fx0 + 13, yy, PAPER if yy % 3 else WOOD_M)
rect(fx0, fy0, fx0 + fw - 1, fy0 + fh - 1, RED_D)
frame(fx0 - 1, fy0 - 1, fx0 + fw, fy0 + fh, INK)
frame(fx0 + 2, fy0 + 2, fx0 + fw - 3, fy0 + fh - 3, WOOD_M)
# corner studs
for (cx, cy) in [(fx0 + 4, fy0 + 4), (fx0 + fw - 5, fy0 + 4), (fx0 + 4, fy0 + fh - 5), (fx0 + fw - 5, fy0 + fh - 5)]:
    px(cx, cy, FAT)
pts = glyph_points("福", 12)
gw = max(q[0] for q in pts) + 1
gh = max(q[1] for q in pts) + 1
ox = fx0 + (fw - gw) // 2
oy = fy0 + (fh - gh) // 2
for (a, b) in pts:           # ink shadow
    px(ox + a + 1, oy + b + 1, INK)
for (a, b) in pts:
    px(ox + a, oy + b, FAT)
# small paper tassel below
for i, c in enumerate((GOLD, ORANGE, RED_D)):
    px(fx0 + 11 + i, fy0 + fh + 1, c)
    px(fx0 + 13 - i, fy0 + fh + 1, c)

# =========================================================
# 7) CHILI STRINGS on right edge (x ~ 238..254, y 72..142)
# =========================================================
# twine from pole
for yy in range(72, 84):
    px(244, yy, PAPER if yy % 3 else WOOD_M)
    px(245, yy, WOOD_M)

def chili_pod(x, y, dx=1, length=7):
    # vertical-ish red pod with ink outline, muted highlight
    for i in range(length):
        yy = y + i
        w = 2
        rect(x - w, yy, x + w, yy, INK)
    for i in range(1, length - 1):
        yy = y + i
        px(x - 1, yy, RED_D)
        px(x, yy, RED_D if i < 4 else RED)
        px(x + 1, yy, RED_D)
        if i == 2:
            px(x, yy, RED)   # single highlight
    # taper tip
    px(x, y + length - 1, RED_D)
    px(x, y + length, RED_D)
    px(x, y - 1, WOOD_M)    # stem cap
    px(x, y - 2, BAMBOO if False else WOOD_M)

# central stem (dried stalk) with alternating pods
stem_x = 244
for yy in range(84, 142):
    px(stem_x, yy, WOOD_M if yy % 4 else WOOD_D)
    px(stem_x + 1, yy, INK if yy % 4 else WOOD_D)
# pods branching left and right
pods = [(236, 88), (249, 95), (234, 105), (249, 112), (235, 121), (248, 127), (237, 134)]
for i, (pdx, py) in enumerate(pods):
    # little branch to pod
    px(pdx + (3 if pdx > stem_x else 4), py - 2, WOOD_M)
    chili_pod(pdx, py, dx=1, length=6 if i in (0, 6) else 7)
# second small string near pole
for yy in range(72, 80):
    px(254, yy, PAPER if yy % 3 else WOOD_M)
for (pdx, py) in [(252, 82), (258, 90)]:
    chili_pod(pdx, py, dx=1, length=6)
# tie knot at pole
rect(242, 70, 247, 74, PAPER)
px(242, 70, INK); px(247, 74, INK); px(242, 74, WOOD_M)

# =========================================================
# 8) 竹竿 bamboo pole  y 60..71 (full width)
# =========================================================
for x in range(W):
    # outline & top shadow (quiet where HUD overlaps y 60-63)
    px(x, 60, INK)
    for yy in range(61, 70):
        c = BAMBOO
        if yy == 68 and (x + yy) & 1 == 0:
            c = NIGHT       # dither underside shadow (palette-safe)
        if yy == 69 and ((x + yy) & 3) < 2:
            c = NIGHT
        px(x, yy, c)
    px(x, 70, INK)
    px(x, 71, INK)
    # node rings every 38 px
    for nx in (20, 58, 96, 134, 172, 210, 248):
        if x == nx or x == nx + 1:
            for yy in range(61, 70):
                if yy <= 62:
                    px(x, yy, WOOD_M)
                elif yy <= 68:
                    px(x, yy, WOOD_D if x == nx else WOOD_M)
                    if (yy + x) % 3 == 0 and x == nx:
                        px(x, yy, INK)
                else:
                    px(x, yy, WOOD_D)
    # a couple of tiny bamboo speckles (not a pattern)
    if (x * 7 + 3) % 53 == 0 and 62 <= x <= 268:
        px(x, 64, WOOD_M)

# rope bindings: pole tied to eave at sides
for rx in (16, 250):
    for yy in range(52, 71):
        c = PAPER if yy % 4 in (0, 1) else WOOD_M
        px(rx, yy, c); px(rx + 1, yy, WOOD_M)
        px(rx + 2, yy, WOOD_M)
        if yy % 4 == 3:
            px(rx, yy, INK); px(rx + 1, yy, INK); px(rx + 2, yy, INK)
    rect(rx - 1, 63, rx + 3, 68, PAPER)
    frame(rx - 2, 62, rx + 4, 69, INK)
    px(rx + 1, 64, CREAM)
# hang twine hook marks on pole (subtle, x in edge/center, short)
for hx in (46, 88, 132, 178, 222):
    rect(hx, 69, hx + 1, 76, PAPER)
    px(hx + 1, 70, INK); px(hx + 1, 76, INK)
    px(hx, 75, WOOD_M)

# =========================================================
# 9) BOTTOM COUNTER / BASKET EDGE  y 438..479
# =========================================================
# top rim (y 438..443)
for x in range(W):
    # top rim catches a little firelight near center
    v438 = bay(x + 1, 438)
    if abs(x - 135) < 50:
        px(x, 438, WOOD_L if v438 > 0.35 else WOOD_M)
        px(x, 439, WOOD_L if bay(x, 439) > 0.12 else WOOD_M)
    else:
        px(x, 438, WOOD_L if bay(x + 1, 438) > 0.25 else WOOD_M)
        px(x, 439, WOOD_L if bay(x, 439) > 0.35 else WOOD_M)
    px(x, 440, WOOD_M)
    px(x, 441, WOOD_M)
    px(x, 442, WOOD_M if bay(x, 442) > 0.3 else WOOD_D)
    px(x, 443, WOOD_D)
    px(x, 444, INK)
    px(x, 445, NIGHT)

# firelight gap under rim (y 446..451): warm embers, small area, center-weighted
for y in range(446, 452):
    for x in range(W):
        c = NIGHT
        b = bay(x, y)
        fx = max(0.0, 1.0 - abs(x - 135) / 82.0)
        fy = 1.0 - (y - 446) / 7.5
        f = fx * fy
        if f > 0.05:
            if b < f * 0.62:
                c = RED_D
            if b < f * 0.34:
                c = ORANGE
            if b < f * 0.12 and abs(x - 135) < 32:
                c = GOLD
        else:
            if b < 0.20:
                c = WOOD_D
        px(x, y, c)

# woven bamboo tray front (y 452..467)
for y in range(452, 468):
    for x in range(W):
        if y == 452:
            c = INK
        elif y == 453:
            c = WOOD_D if bay(x, y) < 0.5 else NIGHT
        elif y == 467:
            c = WOOD_D
        else:
            # weave pattern: alternating 4x3 blocks + bamboo staves
            bx = x // 4
            by = (y - 454) // 3
            c = WOOD_M if (bx + by) % 2 == 0 else WOOD_D
            if (bx + by) % 2 == 0 and y in (456, 462) and bay(x, y) < 0.22:
                c = WOOD_L
            # vertical staves every 18 px (bind the weave)
            if x % 18 in (0, 1):
                c = WOOD_L if (x % 18 == 0 and bay(x, y) > 0.3) else WOOD_D
                if x % 18 == 0 and y % 5 == 0:
                    c = INK
            if x % 18 == 2:
                c = WOOD_D
            # subtle center warmth from fire (dither)
            if c == WOOD_M and abs(x - 135) < 70 and 455 <= y <= 462 and bay(x + 2, y) < 0.18:
                c = WOOD_L
        px(x, y, c)

# bottom 12px darker safe strip (y 468..479)
for y in range(468, 480):
    for x in range(W):
        c = INK
        if y == 468 and bay(x, 468) < 0.35:
            c = WOOD_D
        elif y == 469 and bay(x + 1, 469) < 0.18:
            c = WOOD_D
        px(x, y, c)

# =========================================================
# 10) SANITY + EXPORT (opaque RGB, 270x480)
# =========================================================
used = set()
for y in range(H):
    for x in range(W):
        c = pix[x, y]
        used.add(c)
        if c not in PAL:
            raise RuntimeError(f"off-palette pixel at {x},{y}: {c}")

img.save(OUT, optimize=True)
chk = Image.open(OUT)
print("saved:", OUT)
print("size:", chk.size, "mode:", chk.mode)
print("colors used:", len(used))
assert chk.size == (270, 480)
assert chk.mode == "RGB"
assert len(used) <= 16
