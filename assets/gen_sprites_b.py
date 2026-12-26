# -*- coding: utf-8 -*-
"""assets/gen_sprites_b.py — 《腊味一刀》美术B：游戏直接用精灵导出脚本

产出（全部 1x 逻辑像素、透明底 RGBA、单对象居中、无标签/边框/水印）：
  leg.png 36x32  ribs.png 40x26  tail.png 32x30  head.png 40x36
  fish.png 44x22  chicken.png 34x32  duck.png 38x30  goose.png 46x38
  sausage.png 24x60（5 节，每节 12px，上下占满 60px）
  chef.png 48x56（阿椒正面站立持刀）
  logo.png 180x44（像素字「腊味一刀」）
另生成 assets/_preview_b.png（仅内部核对用，不参与打包）与终端校验报告。

运行： python assets/gen_sprites_b.py
"""
import os
import math
from PIL import Image, ImageDraw, ImageFilter, ImageChops, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = "C:/Windows/Fonts/"

# ---------------- 色板 ----------------
OUT = (42, 24, 16, 255)
LEAN = (156, 62, 38, 255)
LEAN_D = (120, 44, 28, 255)
LEAN_L = (188, 88, 54, 255)
LEAN_DD = (92, 34, 20, 255)
FAT = (240, 213, 166, 255)
FAT_L = (252, 236, 206, 255)
RIND = (74, 42, 26, 255)
RIND_L = (110, 68, 42, 255)
RIND_D = (55, 31, 20, 255)
BONE = (242, 226, 192, 255)
BONE_L = (255, 246, 222, 255)
BONE_D = (203, 178, 138, 255)
TW = (232, 208, 162, 255)
TW_D = (194, 166, 120, 255)
TW_L = (244, 226, 188, 255)
GOLD = (255, 211, 78, 255)
GOLD_L = (255, 242, 178, 255)

# 主角色
SKIN = (246, 201, 161, 255)
SKIN_SH = (222, 162, 124, 255)
CHEEK = (232, 132, 106, 255)
HAT = (255, 247, 232, 255)
HAT_SH = (220, 202, 170, 255)
REDC = (196, 58, 42, 255)
REDC_D = (152, 40, 30, 255)
CREAMC = (243, 227, 196, 255)
CREAMC_SH = (212, 190, 152, 255)
PANTS = (74, 60, 50, 255)
BOOT = (52, 34, 24, 255)
HAIR = (58, 36, 24, 255)
STEEL = (210, 218, 220, 255)
STEEL_L = (244, 248, 248, 255)
STEEL_D = (146, 158, 164, 255)
HANDLE = (138, 90, 48, 255)

# 香肠色
S_RED = (192, 58, 40, 255)
S_RED_L = (232, 98, 66, 255)
S_RED_D = (140, 36, 26, 255)
S_GOLD = (255, 178, 96, 255)
S_SPECK = (248, 222, 178, 255)


# ---------------- 像素绘制基础 ----------------
def new(w, h):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def R(d, x, y, w, h, c):
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=c)


def E(d, x, y, w, h, c):
    d.ellipse([x, y, x + w - 1, y + h - 1], fill=c)


def P(d, x, y, c):
    d.point((x, y), fill=c)


def L(d, pts, c, w=1):
    d.line(pts, fill=c, width=w)


def poly(d, pts, c):
    d.polygon(pts, fill=c)


def clear(img, pts):
    for (x, y) in pts:
        img.putpixel((x, y), (0, 0, 0, 0))


def add_outline(img, col=OUT, r=1):
    """在已有像素外扩 r px 深棕描边（r=1 用 3x3，r=2 用 5x5）。"""
    a = img.getchannel("A")
    mask = a.point(lambda v: 255 if v > 40 else 0)
    dil = a.filter(ImageFilter.MaxFilter(2 * r + 1)).point(lambda v: 255 if v > 40 else 0)
    edge = ImageChops.subtract(dil, mask)
    base = Image.new("RGBA", img.size, (0, 0, 0, 0))
    base.paste(Image.new("RGBA", img.size, col), (0, 0), edge)
    base.alpha_composite(img)
    return base


def add_gold_border(img, col=GOLD):
    """金边硬菜：在深棕描边外再加 1px 金边。"""
    a = img.getchannel("A")
    mask = a.point(lambda v: 255 if v > 40 else 0)
    dil = a.filter(ImageFilter.MaxFilter(3)).point(lambda v: 255 if v > 40 else 0)
    edge = ImageChops.subtract(dil, mask)
    base = Image.new("RGBA", img.size, (0, 0, 0, 0))
    base.paste(Image.new("RGBA", img.size, col), (0, 0), edge)
    base.alpha_composite(img)
    return base


def center_sprite(img):
    """裁到 alpha 包围盒后，在等尺寸画布中居中放置。"""
    W, H = img.size
    bb = img.getchannel("A").getbbox()
    if bb is None:
        return img
    crop = img.crop(bb)
    canvas = new(W, H)
    x = (W - crop.width) // 2
    y = (H - crop.height) // 2
    canvas.alpha_composite(crop, (x, y))
    return canvas


def finish(img, gold=False):
    out = add_outline(img)
    if gold:
        out = add_gold_border(out)
    return center_sprite(out)


# ============================================================
# 1) leg.png 36x32 腊后腿（带骨大块，分层 + 十字麻绳）
# ============================================================
def draw_leg():
    img = new(36, 32)
    d = ImageDraw.Draw(img)
    # 后腿大块（x5..30, y5..27）
    bx, by, bw, bh = 5, 5, 26, 23
    R(d, bx, by, bw, bh, LEAN)
    # 皮
    R(d, bx, 5, bw, 5, RIND)
    R(d, bx + 2, 6, bw - 6, 1, RIND_L)
    P(d, bx + 1, 7, RIND_L)
    # 肥膘 1
    R(d, bx, 10, bw, 3, FAT)
    R(d, bx + 1, 10, bw - 5, 1, FAT_L)
    # 瘦 1
    R(d, bx, 13, bw, 5, LEAN)
    R(d, bx + 2, 15, bw - 8, 1, LEAN_L)
    P(d, bx + 6, 16, FAT)
    P(d, bx + 17, 14, LEAN_L)
    # 肥膘 2
    R(d, bx, 18, bw, 2, FAT)
    R(d, bx + 1, 18, bw - 6, 1, FAT_L)
    # 瘦 2 + 底暗
    R(d, bx, 20, bw, 5, LEAN)
    R(d, bx + 2, 21, bw - 8, 1, LEAN_L)
    R(d, bx, 25, bw, 3, LEAN_D)
    R(d, bx, 26, bw, 2, LEAN_DD) if False else None
    R(d, bx + 1, 25, bw - 2, 1, LEAN_D)
    # 切角让大块更圆润
    clear(img, [(bx, 5), (bx + 1, 5), (bx + bw - 1, 5), (bx + bw - 2, 5),
                (bx, 6), (bx + bw - 1, 6),
                (bx, 27), (bx + 1, 27), (bx + bw - 1, 27), (bx + bw - 2, 27),
                (bx, 26), (bx + bw - 1, 26)])
    # 十字麻绳
    L(d, [(23, 5), (23, 27)], TW, 1)
    L(d, [(bx, 16), (bx + bw - 1, 16)], TW, 1)
    R(d, 22, 15, 3, 3, TW)
    P(d, 23, 16, TW_D)
    P(d, 22, 17, TW_L)
    # 绳头在顶部打结 + 小环
    R(d, 22, 5, 4, 2, TW)
    P(d, 24, 5, TW_D)
    P(d, 25, 6, TW_D)
    # 骨头（左端露出，hock）
    E(d, 1, 8, 9, 8, BONE)
    E(d, 2, 9, 5, 2, BONE_L)
    R(d, 4, 14, 6, 2, BONE_D)
    P(d, 6, 12, BONE_D)
    P(d, 7, 11, BONE_D)
    # 油润高光
    P(d, 7, 11, LEAN_L)
    return finish(img)


# ============================================================
# 2) ribs.png 40x26 腊排骨（横向长条，4 根骨头露出）
# ============================================================
def draw_ribs():
    img = new(40, 26)
    d = ImageDraw.Draw(img)
    MEAT = (158, 62, 38, 255)
    MEAT_D = (114, 42, 26, 255)
    MEAT_L = (194, 94, 58, 255)
    # 4 根肋骨：先画骨头（下端会被肉排盖住）
    bone_x = [5, 14, 23, 32]  # 每根骨头宽 4
    for x in bone_x:
        # 骨帽 5 宽
        R(d, x - 1, 3, 6, 2, BONE)
        R(d, x, 3, 4, 1, BONE_L)
        # 骨身
        R(d, x, 5, 4, 8, BONE_D)
        R(d, x, 5, 2, 7, BONE)
        P(d, x, 6, BONE_L)
    # 肉排（盖住骨头下半段）
    mx, my, mw, mh = 3, 10, 33, 13
    R(d, mx, my, mw, mh, MEAT)
    R(d, mx + 1, my, mw - 2, 2, MEAT_L)
    R(d, mx + 1, 15, mw - 6, 1, MEAT_L)  # 油花高光
    R(d, mx, my + mh - 3, mw, 3, MEAT_D)
    R(d, mx + 1, 20, mw - 4, 1, MEAT_D)
    clear(img, [(mx, my), (mx + mw - 1, my), (mx, my + mh - 1), (mx + mw - 1, my + mh - 1),
                (mx, my + 1), (mx + mw - 1, my + 1), (mx, my + mh - 2), (mx + mw - 1, my + mh - 2)])
    # 肋骨分隔线
    for x in (10, 19, 28):
        L(d, [(x, 11), (x, 22)], MEAT_D, 1)
        P(d, x + 1, 12, MEAT_L)
    # 白脂点 & 麻绳
    P(d, 7, 14, FAT_L)
    P(d, 16, 16, FAT_L)
    P(d, 25, 14, FAT_L)
    P(d, 33, 17, FAT_L)
    R(d, 18, 20, 4, 1, TW)
    P(d, 22, 20, TW_D)
    return finish(img)


# ============================================================
# 3) tail.png 32x30 腊猪尾（金边硬菜）
# ============================================================
def draw_tail():
    img = new(32, 30)
    d = ImageDraw.Draw(img)
    T = (172, 74, 46, 255)
    T_D = (122, 46, 28, 255)
    T_L = (208, 116, 72, 255)
    pts = [(4, 25), (11, 25), (18, 24), (24, 21), (26, 15), (24, 9), (18, 5), (10, 6),
           (5, 10), (5, 16), (9, 20), (14, 20), (17, 17), (16, 13), (12, 12), (9, 14)]
    L(d, pts, T_D, 5)
    L(d, pts, T, 3)
    # 受光面
    L(d, [(23, 8), (18, 5), (10, 6), (6, 9)], T_L, 1)
    L(d, [(9, 19), (14, 19), (16, 17)], T_L, 1)
    L(d, [(25, 13), (24, 17)], T_L, 1)
    # 尾根麻绳圈（腊味标志）
    R(d, 6, 22, 2, 5, TW)
    R(d, 7, 23, 1, 3, TW_D)
    P(d, 6, 22, TW_L)
    # 小油光点
    P(d, 20, 9, (255, 178, 110, 255))
    P(d, 11, 23, T_L)
    return finish(img, gold=True)


# ============================================================
# 4) head.png 40x36 腊猪头（金边硬菜）
# ============================================================
def draw_head():
    img = new(40, 36)
    d = ImageDraw.Draw(img)
    HD = (146, 60, 36, 255)
    HD_D = (110, 42, 26, 255)
    HD_L = (184, 88, 56, 255)
    EAR_IN = (90, 34, 22, 255)
    SN = (205, 140, 104, 255)
    SN_L = (230, 176, 140, 255)
    SN_D = (150, 90, 66, 255)
    # 猪耳（圆钝、略外张）
    E(d, 4, 4, 11, 10, HD_D)
    E(d, 6, 6, 7, 5, EAR_IN)
    E(d, 25, 4, 11, 10, HD_D)
    E(d, 27, 6, 7, 5, EAR_IN)
    # 头
    E(d, 5, 7, 30, 23, HD)
    R(d, 8, 26, 24, 4, HD)
    R(d, 10, 29, 20, 1, HD_D)
    # 顶部/脸颊高光
    E(d, 11, 9, 11, 4, HD_L)
    P(d, 7, 13, HD_L)
    P(d, 9, 17, HD_L)
    P(d, 31, 14, HD_L)
    # 闭眼（1px 弧线）
    R(d, 11, 16, 5, 1, OUT)
    P(d, 10, 15, OUT)
    P(d, 16, 15, OUT)
    R(d, 24, 16, 5, 1, OUT)
    P(d, 23, 15, OUT)
    P(d, 29, 15, OUT)
    # 大鼻盘
    E(d, 12, 19, 16, 10, SN)
    R(d, 14, 20, 11, 2, SN_L)
    R(d, 15, 22, 4, 3, OUT)
    R(d, 22, 22, 4, 3, OUT)
    P(d, 15, 22, SN_D)
    P(d, 19, 24, SN_D)
    R(d, 17, 27, 6, 1, SN_D)
    # 鼻盘边缘暗部
    P(d, 13, 21, SN_D)
    P(d, 26, 26, SN_D)
    # 下巴麻绳
    L(d, [(17, 29), (16, 32)], TW, 1)
    L(d, [(23, 29), (24, 32)], TW, 1)
    P(d, 16, 32, TW_L)
    P(d, 24, 32, TW_L)
    return finish(img, gold=True)


# ============================================================
# 5) fish.png 44x22 腊鱼（水平长条，朝左）
# ============================================================
def draw_fish():
    img = new(44, 22)
    d = ImageDraw.Draw(img)
    BODY = (204, 146, 76, 255)
    BACK = (143, 84, 42, 255)
    BELLY = (238, 208, 154, 255)
    FIN = (166, 102, 52, 255)
    FIN_D = (112, 62, 30, 255)
    # 尾鳍（扇形，右端）
    poly(d, [(29, 11), (40, 3), (40, 19)], FIN)
    L(d, [(30, 11), (39, 6)], FIN_D, 1)
    L(d, [(30, 11), (39, 11)], FIN_D, 1)
    L(d, [(30, 11), (39, 16)], FIN_D, 1)
    P(d, 39, 4, (206, 140, 82, 255))
    # 背鳍 / 臀鳍
    poly(d, [(15, 5), (21, 2), (26, 6)], FIN)
    poly(d, [(16, 16), (21, 19), (26, 15)], FIN)
    # 鱼身
    E(d, 3, 5, 28, 13, BODY)
    E(d, 6, 5, 21, 6, BACK)
    E(d, 6, 12, 20, 5, BELLY)
    # 鳃线
    L(d, [(12, 8), (11, 11), (12, 14)], BACK, 1)
    # 鳞纹（点阵）
    for (x, y) in [(15, 10), (18, 10), (21, 10), (24, 10), (27, 10),
                   (16, 13), (19, 13), (22, 13), (25, 13), (28, 13)]:
        P(d, x, y, BACK)
        P(d, x + 1, y + 1, BELLY)
    # 鱼眼
    R(d, 8, 9, 3, 3, (250, 240, 220, 255))
    R(d, 9, 10, 2, 2, OUT)
    # 嘴
    L(d, [(3, 12), (5, 13)], OUT, 1)
    R(d, 4, 12, 2, 1, FIN_D)
    # 油润高光
    R(d, 9, 7, 11, 1, (236, 194, 126, 255))
    P(d, 7, 8, (250, 218, 164, 255))
    return finish(img)


# ============================================================
# 6) chicken.png 34x32 腊鸡
# ============================================================
def draw_chicken():
    img = new(34, 32)
    d = ImageDraw.Draw(img)
    G = (192, 122, 54, 255)
    GL = (230, 166, 84, 255)
    GD = (140, 80, 34, 255)
    GD_D = (108, 58, 26, 255)
    # 两根腿骨
    for (x0, knx) in [(9, 7), (22, 20)]:
        R(d, x0, 21, 4, 7, BONE_D)
        R(d, x0, 21, 2, 6, BONE)
        R(d, knx, 28, 7, 2, BONE)
        R(d, knx, 28, 7, 1, BONE_L)
        P(d, x0 + 1, 23, BONE_L)
    # 鸡身
    E(d, 4, 6, 26, 20, G)
    # 胸肉亮面
    E(d, 7, 8, 15, 11, GL)
    # 收起的小头（左上）
    E(d, 5, 6, 9, 7, GL)
    R(d, 7, 9, 3, 1, GD)  # 头颈褶
    # 底部压暗
    E(d, 7, 20, 19, 5, GD)
    # 翅膀弧线
    d.arc([8, 10, 28, 25], start=255, end=70, fill=GD, width=2)
    L(d, [(13, 19), (21, 22)], GD, 1)
    # 十字捆绳
    L(d, [(9, 11), (26, 24)], TW, 1)
    L(d, [(26, 11), (9, 24)], TW, 1)
    R(d, 16, 17, 3, 2, TW)
    P(d, 18, 18, TW_D)
    # 高光
    P(d, 11, 9, (252, 228, 172, 255))
    P(d, 12, 10, (252, 228, 172, 255))
    P(d, 9, 13, (252, 228, 172, 255))
    # 肉褶
    P(d, 14, 16, GD)
    P(d, 23, 16, GD)
    return finish(img)


# ============================================================
# 7) duck.png 38x30 腊鸭（朝左扁长嘴）
# ============================================================
def draw_duck():
    img = new(38, 30)
    d = ImageDraw.Draw(img)
    BODY = (122, 56, 32, 255)
    BL = (158, 80, 44, 255)
    BD = (86, 38, 24, 255)
    BILL = (226, 170, 84, 255)
    BILL_D = (168, 112, 50, 255)
    BILL_L = (246, 200, 126, 255)
    # 扁长嘴（朝左）
    R(d, 2, 13, 10, 5, BILL)
    R(d, 3, 13, 8, 1, BILL_L)
    R(d, 2, 17, 10, 1, BILL_D)
    P(d, 2, 13, (0, 0, 0, 0))
    P(d, 2, 17, (0, 0, 0, 0))
    P(d, 6, 15, BILL_D)  # 鼻孔
    L(d, [(11, 17), (13, 17)], BILL_D, 1)
    # 头颈
    E(d, 8, 6, 13, 11, BODY)
    R(d, 10, 13, 10, 7, BODY)
    # 眼
    R(d, 11, 9, 3, 3, (250, 240, 220, 255))
    R(d, 12, 10, 2, 2, OUT)
    # 宽扁身
    E(d, 9, 10, 26, 15, BODY)
    E(d, 13, 13, 11, 7, BL)
    E(d, 12, 20, 18, 4, BD)
    # 翅扇弧线
    d.arc([11, 10, 33, 24], start=10, end=150, fill=BD, width=2)
    d.arc([15, 12, 31, 23], start=20, end=140, fill=BL, width=1)
    L(d, [(17, 15), (24, 20)], BD, 1)
    L(d, [(21, 13), (29, 19)], BD, 1)
    # 上翘尾
    poly(d, [(32, 18), (36, 11), (36, 22), (32, 21)], BD)
    L(d, [(33, 17), (36, 12)], BL, 1)
    # 捆绳
    L(d, [(10, 17), (32, 22)], TW, 1)
    R(d, 19, 18, 3, 2, TW)
    P(d, 21, 19, TW_D)
    # 高光
    P(d, 15, 12, (240, 200, 150, 255))
    P(d, 16, 12, (240, 200, 150, 255))
    P(d, 13, 16, BL)
    return finish(img)


# ============================================================
# 8) goose.png 46x38 腊鹅（长颈 + 额头肉瘤，金边硬菜）
# ============================================================
def draw_goose():
    img = new(46, 38)
    d = ImageDraw.Draw(img)
    BODY = (136, 62, 34, 255)
    BL = (176, 92, 52, 255)
    BD = (94, 40, 24, 255)
    BILL = (228, 152, 64, 255)
    BILL_D = (170, 104, 40, 255)
    KNOB = (246, 202, 110, 255)
    KNOB_L = (255, 234, 170, 255)
    # 长颈（直立）
    R(d, 10, 7, 8, 17, BODY)
    R(d, 10, 7, 3, 16, BL)
    R(d, 16, 9, 2, 15, BD)
    # 头
    E(d, 6, 4, 12, 10, BODY)
    E(d, 8, 5, 5, 3, BL)
    # 额头肉瘤
    E(d, 4, 3, 5, 4, KNOB)
    E(d, 5, 3, 3, 2, KNOB_L)
    # 扁嘴（朝左）
    R(d, 2, 9, 7, 4, BILL)
    R(d, 2, 9, 7, 1, (250, 212, 130, 255))
    R(d, 2, 12, 6, 1, BILL_D)
    P(d, 3, 9, (0, 0, 0, 0)) if False else None
    # 眼
    R(d, 11, 7, 3, 3, (250, 240, 220, 255))
    R(d, 12, 8, 2, 2, OUT)
    # 大身
    E(d, 8, 17, 29, 18, BODY)
    # 胸肉亮面
    E(d, 12, 20, 13, 8, BL)
    # 底部压暗
    E(d, 13, 30, 21, 4, BD)
    # 大翅扇（双弧 + 羽纹）
    d.arc([10, 16, 37, 33], start=15, end=155, fill=BD, width=2)
    d.arc([13, 19, 34, 31], start=20, end=150, fill=(205, 126, 72, 255), width=1)
    L(d, [(16, 22), (27, 29)], BD, 1)
    L(d, [(22, 20), (32, 26)], BD, 1)
    L(d, [(16, 25), (24, 30)], (205, 126, 72, 255), 1)
    # 上翘尾（右）
    poly(d, [(35, 21), (42, 12), (42, 26), (36, 25)], BD)
    L(d, [(36, 20), (41, 14)], (208, 128, 72, 255), 1)
    # 捆绳
    L(d, [(11, 23), (35, 28)], TW, 1)
    R(d, 17, 24, 3, 2, TW)
    P(d, 19, 25, TW_D)
    # 高光
    P(d, 15, 21, (250, 204, 140, 255))
    P(d, 16, 22, (250, 204, 140, 255))
    P(d, 25, 19, (250, 204, 140, 255))
    return finish(img, gold=True)


# ============================================================
# 9) sausage.png 24x60 香肠串（5 节 × 12px，占满 60px）
# ============================================================
def draw_sausage():
    img = new(24, 60)
    d = ImageDraw.Draw(img)
    for k in range(5):
        top = k * 12
        if k % 2 == 0:
            bx, bw = 3, 18     # x3..20
            knot_left = False
        else:
            bx, bw = 4, 16     # x4..19
            knot_left = True
        # 肠身占 band 第 1..10 行（10 行，两端收窄成圆润香肠）；描边后正好占满 band 第 0..11 行
        R(d, bx + 2, top + 1, bw - 4, 1, S_RED)       # 顶行收窄
        R(d, bx, top + 2, bw, 6, S_RED)               # 中段满宽 6 行
        R(d, bx + 1, top + 8, bw - 2, 1, S_RED)       # 次底行
        R(d, bx + 2, top + 9, bw - 4, 2, S_RED)       # 底两行收窄
        # 顶部亮面 + 金橙油光
        R(d, bx + 2, top + 2, bw - 4, 1, S_RED_L)
        R(d, bx + 4, top + 2, max(4, bw - 11), 1, S_GOLD)
        R(d, bx + 3, top + 3, bw - 9, 1, S_RED_L)
        # 底部暗面
        R(d, bx + 3, top + 8, bw - 6, 1, S_RED_D)
        R(d, bx + 4, top + 9, bw - 8, 1, S_RED_D)
        # 侧面暗部
        R(d, bx + bw - 2, top + 4, 1, 3, S_RED_D)
        # 绞纹
        L(d, [(bx + 4, top + 5), (bx + 6, top + 6)], S_RED_D, 1)
        L(d, [(bx + 11, top + 4), (bx + 13, top + 5)], S_RED_D, 1)
        # 白脂点
        P(d, bx + 7, top + 4, S_SPECK)
        P(d, bx + 12, top + 6, S_SPECK)
        P(d, bx + 9, top + 7, S_SPECK)
        # 麻绳结：左右交替，紧贴肠身（描边后与主体连成一体）
        if knot_left:
            R(d, bx - 3, top + 8, 2, 3, TW)      # x1..2 → 描边后 x0..3
            P(d, bx - 2, top + 10, TW_D)
            R(d, bx - 3, top + 7, 2, 1, TW_L)
        else:
            R(d, bx + bw, top + 8, 2, 3, TW)     # x21..22 → 描边后 x20..23
            P(d, bx + bw + 1, top + 10, TW_D)
            R(d, bx + bw, top + 7, 2, 1, TW_L)
    # 顶部/底部各加 1px 麻绳结（不额外留白，在 band 内）
    R(d, 10, 1, 4, 2, TW)
    P(d, 12, 2, TW_D)
    R(d, 10, 58, 4, 1, TW) if False else None
    out = add_outline(img)
    # 不重新居中：包围盒已固定为 24x60
    return out


# ============================================================
# 10) chef.png 48x56 阿椒（正面站立持刀）
# ============================================================
def draw_chef():
    img = new(48, 56)
    d = ImageDraw.Draw(img)
    # 腿 & 靴
    R(d, 15, 43, 7, 5, PANTS)
    R(d, 26, 43, 7, 5, PANTS)
    R(d, 13, 48, 9, 4, BOOT)
    R(d, 25, 48, 10, 4, BOOT)
    P(d, 14, 51, (92, 64, 46, 255))
    # 左臂
    R(d, 9, 32, 6, 9, CREAMC_SH)
    E(d, 8, 40, 6, 5, SKIN)
    # 身体（厨师上衣）
    R(d, 14, 31, 21, 13, CREAMC)
    R(d, 14, 41, 21, 3, CREAMC_SH)
    # 红围裙
    R(d, 16, 35, 17, 11, REDC)
    R(d, 16, 44, 17, 2, REDC_D)
    R(d, 18, 32, 2, 4, REDC_D)
    R(d, 29, 32, 2, 4, REDC_D)
    # 围裙徽章：小香肠
    R(d, 20, 39, 9, 2, HAT)
    R(d, 21, 41, 7, 1, HAT)
    P(d, 23, 39, (240, 180, 140, 255))
    # 红领巾
    R(d, 18, 29, 12, 3, REDC_D)
    R(d, 22, 29, 4, 2, REDC)
    R(d, 23, 32, 3, 2, REDC_D)
    # 头
    E(d, 12, 13, 24, 18, SKIN)
    R(d, 14, 27, 20, 2, SKIN)
    R(d, 10, 19, 3, 5, SKIN_SH)
    R(d, 35, 19, 3, 5, SKIN_SH)
    R(d, 11, 16, 3, 6, HAIR)
    R(d, 34, 16, 3, 6, HAIR)
    E(d, 14, 23, 4, 2, CHEEK)
    E(d, 30, 23, 4, 2, CHEEK)
    # 豆豆眼
    R(d, 18, 19, 2, 3, OUT)
    R(d, 27, 19, 2, 3, OUT)
    P(d, 18, 19, (255, 255, 255, 255))
    P(d, 27, 19, (255, 255, 255, 255))
    # 笑
    R(d, 22, 25, 4, 1, OUT)
    P(d, 21, 24, OUT)
    P(d, 26, 24, OUT)
    # 厨师帽（三瓣云朵）
    E(d, 15, 4, 11, 9, HAT)
    E(d, 21, 2, 12, 10, HAT)
    E(d, 28, 4, 9, 8, HAT)
    R(d, 13, 11, 22, 4, HAT)
    R(d, 13, 13, 22, 2, REDC)
    R(d, 14, 9, 19, 1, HAT_SH)
    # 右臂 + 宽刀（垂在身侧）
    R(d, 33, 31, 6, 8, CREAMC_SH)
    R(d, 36, 43, 10, 7, STEEL)
    R(d, 36, 43, 10, 2, STEEL_L)
    R(d, 36, 48, 10, 2, STEEL_D)
    P(d, 38, 46, STEEL_D)
    R(d, 39, 38, 3, 6, HANDLE)
    E(d, 36, 38, 6, 5, SKIN)
    return finish(img)


# ============================================================
# 11) logo.png 180x44 像素字「腊味一刀」
# ============================================================
def glyph_line_mask(text_s="腊味一刀", size=18, gap=2, thr=120):
    """用微软雅黑粗体在 1x 小尺寸栅格化并阈值化为像素字掩码。"""
    f = ImageFont.truetype(FONT_DIR + "msyhbd.ttc", size)
    W = size * (len(text_s) + 2)
    H = size * 3
    strip = Image.new("L", (W, H), 0)
    sd = ImageDraw.Draw(strip)
    x = size
    for ch in text_s:
        sd.text((x, size), ch, font=f, fill=255)
        x += int(round(f.getlength(ch))) + gap
    bb = strip.getbbox()
    strip = strip.crop(bb)
    return strip.point(lambda v: 255 if v > thr else 0)


def build_logo():
    W, H = 180, 44
    # 1x 像素字 → 2x 最近邻
    m1 = glyph_line_mask(size=18, gap=2, thr=120)
    m = m1.resize((m1.width * 2, m1.height * 2), Image.NEAREST)
    gw, gh = m.size
    # 若太高/太宽，做 ±1px 级别微调（不缩放字形，只调位置/间距）
    canvas = new(W, H)
    # 深棕 2px 描边
    out_mask = m.filter(ImageFilter.MaxFilter(5)).point(lambda v: 255 if v > 40 else 0)
    ob = out_mask.getbbox()
    ow, oh = ob[2] - ob[0], ob[3] - ob[1]
    # 目标：整体（描边+投影）落在 180x44 内并居中
    # 投影 = 描边向下/右各偏 2px
    total_w = ow + 2
    total_h = oh + 2
    ox = (W - total_w) // 2
    oy = (H - total_h) // 2
    # 把字体掩码放到 canvas 坐标：outline 左上在 (ox,oy) → 字形在 (ox+2, oy+2)
    gx, gy = ox + 2, oy + 2

    # 1) 红色投影（把描边掩码右/下各移 2px）
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh.paste((181, 42, 30, 255), (ox + 2, oy + 2), out_mask)
    canvas.alpha_composite(sh)

    # 2) 深棕描边
    ol = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ol.paste(OUT, (ox, oy), out_mask)
    canvas.alpha_composite(ol)

    # 3) 金色渐变字面（按每个字形像素的行位置映射）
    fw, fh = m.size
    grad_rows = [
        (0.00, (255, 246, 222)),  # 奶白高光
        (0.16, (255, 236, 170)),
        (0.30, (255, 214, 86)),
        (0.55, (255, 203, 62)),   # 暖金
        (0.78, (246, 166, 58)),
        (0.92, (226, 128, 42)),   # 橙金底
    ]
    fill_img = new(fw, fh)
    fd = ImageDraw.Draw(fill_img)
    for yy in range(fh):
        t = yy / max(1, fh - 1)
        col = grad_rows[-1][1]
        for i in range(len(grad_rows) - 1):
            t0, c0 = grad_rows[i]
            t1, c1 = grad_rows[i + 1]
            if t0 <= t <= t1:
                u = (t - t0) / max(1e-6, t1 - t0)
                col = tuple(int(c0[j] + (c1[j] - c0[j]) * u) for j in range(3))
                break
        fd.rectangle([0, yy, fw - 1, yy], fill=col + (255,))
    # 字面高光细线：最上两行再提亮（仅对露出的像素生效）
    face = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    face.paste(fill_img, (gx, gy), m)
    canvas.alpha_composite(face)

    # 4) 额外像素高光点 & 小金色星光（附着在字上，保持单图干净）
    d = ImageDraw.Draw(canvas)
    # 在若干笔画顶部点 1px 奶白高光
    for (px, py) in [(gx + 2, gy + 2)]:
        pass
    # 顶部/右下小金色火星（与主体相连，避免孤立杂点）
    return canvas


# ============================================================
# 导出与校验
# ============================================================
SPRITES = [
    ("leg.png", (36, 32), draw_leg, False),
    ("ribs.png", (40, 26), draw_ribs, False),
    ("tail.png", (32, 30), draw_tail, True),
    ("head.png", (40, 36), draw_head, True),
    ("fish.png", (44, 22), draw_fish, False),
    ("chicken.png", (34, 32), draw_chicken, False),
    ("duck.png", (38, 30), draw_duck, False),
    ("goose.png", (46, 38), draw_goose, True),
    ("sausage.png", (24, 60), draw_sausage, True),
    ("chef.png", (48, 56), draw_chef, True),
    ("logo.png", (180, 44), build_logo, True),
]


def count_components(alpha_img, thr=40):
    W, H = alpha_img.size
    pix = alpha_img.load()
    seen = [[False] * W for _ in range(H)]
    comps = []
    for y in range(H):
        for x in range(W):
            if seen[y][x] or pix[x, y] <= thr:
                continue
            stack = [(x, y)]
            seen[y][x] = True
            cells = []
            while stack:
                cx, cy = stack.pop()
                cells.append((cx, cy))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < W and 0 <= ny < H and not seen[ny][nx] and pix[nx, ny] > thr:
                            seen[ny][nx] = True
                            stack.append((nx, ny))
            comps.append(cells)
    return comps


def export_all():
    os.makedirs(HERE, exist_ok=True)
    report = []
    images = {}
    for name, size, fn, is_plain in SPRITES:
        im = fn()
        if im.size != size:
            raise RuntimeError(f"{name}: drawn size {im.size} != target {size}")
        if name != "sausage.png":
            # 香肠串已保证满画布；其余统一居中
            pass
        path = os.path.join(HERE, name)
        im.save(path, "PNG")
        images[name] = im
    return images


def verify_all(images):
    print("\n===== 校验报告（逐个 PIL 检查）=====")
    ok = True
    for name, size, _fn, _ in SPRITES:
        path = os.path.join(HERE, name)
        im = Image.open(path)
        problems = []
        if im.mode != "RGBA":
            problems.append(f"mode={im.mode}")
        if im.size != size:
            problems.append(f"size={im.size}, expected={size}")
        a = im.getchannel("A")
        lo, hi = a.getextrema()
        if not (lo == 0 and hi > 0):
            problems.append(f"alpha extrema={lo}..{hi}")
        data = list(a.getdata())
        opaque = sum(1 for v in data if v > 0)
        clear_px = sum(1 for v in data if v == 0)
        full_px = sum(1 for v in data if v == 255)
        if opaque < 30 or clear_px == 0 or full_px == 0:
            problems.append(f"opaque={opaque}, clear={clear_px}, full={full_px}")
        bb = a.getbbox()
        bb_w, bb_h = bb[2] - bb[0], bb[3] - bb[1]
        cx = (bb[0] + bb[2] - 1) / 2.0
        cy = (bb[1] + bb[3] - 1) / 2.0
        tcx = (size[0] - 1) / 2.0
        tcy = (size[1] - 1) / 2.0
        if abs(cx - tcx) > 1.01 or abs(cy - tcy) > 1.01:
            problems.append(f"not centered: bbox={bb}")
        comps = count_components(a)
        comp_sizes = sorted([len(c) for c in comps], reverse=True)
        if name != "logo.png" and len(comps) != 1:
            problems.append(f"components={len(comps)} {comp_sizes[:5]}")
        if name == "sausage.png":
            if bb != (0, 0, 24, 60):
                problems.append(f"sausage bbox={bb}, expected full 24x60")
            # 每节 12px 验证：逐 12px 带内都有不透明像素且带边界存在描边行
            for k in range(5):
                band = a.crop((0, k * 12, 24, (k + 1) * 12))
                b = band.getbbox()
                if b is None or b[3] - b[1] != 12:
                    problems.append(f"sausage band {k} not full 12px ({b})")
        status = "OK" if not problems else "FAIL: " + "; ".join(problems)
        if problems:
            ok = False
        print(f"{name:12s} {im.size[0]:>3d}x{im.size[1]:<3d} {im.mode:4s} "
              f"bbox={bb} (content {bb_w}x{bb_h}) opaque={opaque:5d} full={full_px:5d} "
              f"comps={len(comps):2d} | {status}")
    if not ok:
        raise SystemExit("校验失败")
    print("===== 全部 11 个文件通过校验 =====\n")


# ============================================================
# 预览图（仅供核对，不属于游戏资源）
# ============================================================
def build_preview(images):
    W, H = 1180, 910
    BG = (38, 22, 15, 255)
    BG2 = (50, 30, 20, 255)
    im = Image.new("RGBA", (W, H), BG)
    d = ImageDraw.Draw(im)
    F = lambda s, sz=15, bold=False: ImageFont.truetype(
        FONT_DIR + ("msyhbd.ttc" if bold else "simhei.ttf"), sz)

    def txt(x, y, s, sz=15, col=(246, 225, 179, 255), bold=False, anchor="la"):
        d.text((x, y), s, font=F(s, sz, bold), fill=col, anchor=anchor)

    def paste(sp, x, y, sc):
        im.alpha_composite(sp.resize((sp.width * sc, sp.height * sc), Image.NEAREST), (x, y))

    # header
    txt(28, 16, "《腊味一刀》美术B · 游戏精灵核对图（_preview_b.png，非游戏资源）", 22, (255, 232, 170, 255), True)
    txt(28, 48, "全部 1x 逻辑像素、透明底 RGBA；放大仅为核对像素细节。深底=熏房色(#26130E)。", 13, (200, 170, 130, 255))

    # ---- chef + logo ----
    txt(24, 78, "chef.png 48x56（4×）", 14, (255, 210, 120, 255), True)
    paste(images["chef.png"], 30, 100, 4)
    txt(30, 330, "1×", 12, (180, 160, 130, 255))
    paste(images["chef.png"], 236, 300, 1)

    txt(320, 78, "logo.png 180x44", 14, (255, 210, 120, 255), True)
    # logo on dark bg 2x + 1x; and on light bg 1x
    paste(images["logo.png"], 324, 102, 2)
    paste(images["logo.png"], 324, 204, 1)
    d.rounded_rectangle([540, 196, 760, 256], radius=8, fill=(242, 227, 200, 255))
    im.alpha_composite(images["logo.png"], (560, 204))
    txt(324, 256, "2× 放大 / 1× 实际大小；右侧浅底为 1× 对比度检查", 11, (180, 160, 130, 255))

    # gold badge note
    txt(800, 100, "金边硬菜（1px 金色外描边）", 13, (255, 210, 120, 255), True)
    for i, n in enumerate(["head.png", "tail.png", "goose.png"]):
        paste(images[n], 806 + i * 112, 124, 2)

    # ---- ingredients row ----
    order = [("leg.png", "腊后腿"), ("ribs.png", "腊排骨"), ("head.png", "腊猪头"),
             ("tail.png", "腊猪尾"), ("fish.png", "腊鱼"), ("chicken.png", "腊鸡"),
             ("duck.png", "腊鸭"), ("goose.png", "腊鹅")]
    txt(24, 372, "食材图标（3× 放大 + 1× 实际大小）", 14, (255, 210, 120, 255), True)
    x = 28
    for i, (n, cn) in enumerate(order):
        sp = images[n]
        # scale 2x or 3x? use 3x for clarity; 8 icons widths at 3x: sum widths=296*3=888 + gaps 7*26=182 + start 28 → 1098 fits 1180
        sc = 3
        paste(sp, x, 402, sc)
        paste(sp, x + sp.width * sc // 2 - sp.width // 2, 570, 1)
        txt(x + sp.width * sc // 2, 604, f"{cn}", 13, (246, 225, 179, 255), True, "ma")
        txt(x + sp.width * sc // 2, 624, f"{n} {sp.width}×{sp.height}", 10, (170, 145, 115, 255), False, "ma")
        x += sp.width * sc + 26
    # ---- sausage ----
    txt(24, 664, "sausage.png 24×60（5 节 × 12px，占满 60px；3× + 节线仅预览标注）", 14, (255, 210, 120, 255), True)
    sp = images["sausage.png"]
    sx, sy = 34, 692
    # band guides on preview background
    for k in range(1, 5):
        d.line([(sx - 10, sy + k * 12 * 3), (sx + 24 * 3 + 10, sy + k * 12 * 3)], fill=(255, 211, 78, 110), width=1)
    paste(sp, sx, sy, 3)
    for k in range(5):
        txt(sx + 24 * 3 + 18, sy + k * 36 + 12, f"第 {k+1} 节  y {k*12}-{k*12+11}", 11, (210, 180, 140, 255), False, "lm")
    paste(sp, 470, 700, 2)
    txt(470, 826, "2×", 11, (170, 145, 115, 255))
    paste(sp, 560, 700, 1)
    txt(560, 768, "1×", 11, (170, 145, 115, 255))
    txt(640, 700, "校验点：", 13, (255, 210, 120, 255), True)
    for j, line in enumerate(["· alpha 包围盒 = (0,0,24,60)", "· 每个 12px 带满高，无额外留白",
                              "· 奇数节左打结 / 偶数节右打结", "· 左右交替收窄，读作 5 节"]):
        txt(640, 724 + j * 20, line, 12, (220, 195, 160, 255))
    # ---- footer ----
    txt(28, 882, "生成脚本：assets/gen_sprites_b.py  ·  运行后自动逐个校验 RGBA / 尺寸 / alpha / 居中 / 连通分量", 11, (160, 135, 108, 255))
    im.convert("RGB").save(os.path.join(HERE, "_preview_b.png"), "PNG")


if __name__ == "__main__":
    images = export_all()
    verify_all(images)
    build_preview(images)
    print("已导出到:", HERE)
