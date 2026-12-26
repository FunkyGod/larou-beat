# -*- coding: utf-8 -*-
"""《腊味节拍》原创曲目 + 节拍网格 + 谱面草案 + SFX 生成器（可复现）

用法（在项目根目录 D:/Code/game_larouxiangchou 下）:
  python assets/v2/music/gen_music.py            # 全部：主题曲 + beatmap.json + SFX + 自检
  python assets/v2/music/gen_music.py music      # 只生成主题曲 + beatmap.json
  python assets/v2/music/gen_music.py sfx        # 只生成 SFX
  python assets/v2/music/gen_music.py verify     # 只做自检（需已有产物）

依赖: Python 3.13 + numpy + imageio_ffmpeg（内置 ffmpeg，含 libmp3lame）。无 scipy。
"""
import os
import sys
import json
import wave
import math
import time
import subprocess
import tempfile

import numpy as np
import imageio_ffmpeg

HERE = os.path.dirname(os.path.abspath(__file__))
SFX_DIR = os.path.join(HERE, "sfx")

SR = 44100
BPM = 128.0
BEAT = 60.0 / BPM          # 0.46875 s
BAR = 4.0 * BEAT           # 1.875 s
STEP = BAR / 16.0          # 0.1171875 s (16 分音符)
BARS = 45
MUSIC_BEATS = BARS * 4     # 180
MUSIC_END = BARS * BAR     # 84.375 s
DURATION = 84.375          # 音频文件总长（45 小节 = 180 拍；末小节余韵收束到静音）
N = int(round(DURATION * SR))

# 段落: (key, 中文名, 起始小节, 结束小节)  小节从 0 开始（与 GDD §6.1 / beatmap 完全一致）
SECTIONS = [
    ("intro", "开灶", 0, 4),
    ("verse", "上桌", 4, 12),
    ("build", "熏火", 12, 20),
    ("drop_a", "九大碗·开席", 20, 28),
    ("drop_b", "九大碗·上菜", 28, 36),
    ("breathe", "回气", 36, 38),
    ("climax", "终爆", 38, 40),
    ("outro", "收尾", 40, 45),
]

# 每小节和弦 (44 小节)
CHORDS_BY_BAR = (
    ["Dm", "Dm", "Bb", "Bb", "F", "F", "C", "C"] +                 # intro 0-7
    ["Dm", "Bb", "F", "C", "Dm", "Bb", "G", "Am"] +                # verse 8-15
    ["G", "G", "Am", "Am", "Bb", "Bb", "C", "C"] +                 # build 16-23
    ["Dm", "Bb", "F", "C", "Dm", "Bb", "F", "C",                  # drop A 24-31
     "Dm", "Bb", "F", "C", "Bb", "C", "Dm", "C"] +                # drop B 32-39
    ["Dm", "Dm", "Bb", "Dm"]                                      # outro 40-43
)

# 和弦配置: (bass_root_midi, pad voicing, arp notes)
CHORD = {
    "Dm": (38, [50, 53, 57, 62], [62, 65, 69, 74, 77, 81]),
    "Bb": (34, [46, 53, 58, 62], [58, 65, 70, 74, 77, 82]),
    "F":  (41, [53, 57, 60, 65], [65, 69, 72, 77, 81, 84]),
    "C":  (36, [48, 52, 55, 60], [60, 64, 67, 72, 76, 79]),
    "G":  (43, [43, 50, 55, 59], [55, 59, 62, 67, 71, 74]),
    "Am": (45, [45, 52, 57, 60], [57, 60, 64, 69, 72, 76]),
}

# 9 种腊味（谱面 item 字段）
ITEMS = ["腊猪腿", "腊排骨", "腊猪尾", "腊猪头", "腊鱼", "腊鸡", "腊鸭", "腊鹅", "香肠"]


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------
def midi_hz(m):
    return 440.0 * 2.0 ** ((m - 69.0) / 12.0)


def T(bar, step=0.0):
    """(小节, 16分步) -> 秒"""
    return bar * BAR + step * STEP


def db(x):
    return 20.0 * np.log10(max(float(x), 1e-12))


def rms(x):
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64))))


def fade_edges(x, fin=0.001, fout=0.01):
    n = len(x)
    a = min(n, max(1, int(fin * SR)))
    b = min(n, max(1, int(fout * SR)))
    if a > 1:
        x[:a] *= np.linspace(0.0, 1.0, a, dtype=x.dtype)
    if b > 1:
        x[-b:] *= np.linspace(1.0, 0.0, b, dtype=x.dtype)
    return x


def fftfilt(x, gain_fn):
    """零相位 FFT 滤波（仅幅度响应）。x: 1D float array。"""
    n = len(x)
    if n == 0:
        return x
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    return np.fft.irfft(X * gain_fn(f), n)


def bq_mag(f, kind, fc, q=0.7071, gain_db=0.0):
    """RBJ 双二阶滤波器幅度响应（向量化）。"""
    fc = float(np.clip(fc, 15.0, SR * 0.48))
    w0 = 2.0 * np.pi * fc / SR
    cw, sw = np.cos(w0), np.sin(w0)
    alpha = sw / (2.0 * q)
    z = np.exp(-1j * 2.0 * np.pi * f / SR)
    z2 = z * z
    if kind == "lp":
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
    elif kind == "hp":
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
    elif kind == "bp":
        b0 = alpha; b1 = 0.0; b2 = -alpha
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
    elif kind == "peak":
        A = 10.0 ** (gain_db / 40.0)
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A
        a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A
    elif kind == "hs":
        A = 10.0 ** (gain_db / 40.0)
        b0 = A * ((A + 1) + (A - 1) * cw + 2 * np.sqrt(A) * alpha)
        b1 = -2 * A * ((A - 1) + (A + 1) * cw)
        b2 = A * ((A + 1) + (A - 1) * cw - 2 * np.sqrt(A) * alpha)
        a0 = (A + 1) - (A - 1) * cw + 2 * np.sqrt(A) * alpha
        a1 = 2 * ((A - 1) - (A + 1) * cw)
        a2 = (A + 1) - (A - 1) * cw - 2 * np.sqrt(A) * alpha
    elif kind == "ls":
        A = 10.0 ** (gain_db / 40.0)
        b0 = A * ((A + 1) - (A - 1) * cw + 2 * np.sqrt(A) * alpha)
        b1 = 2 * A * ((A - 1) - (A + 1) * cw)
        b2 = A * ((A + 1) - (A - 1) * cw - 2 * np.sqrt(A) * alpha)
        a0 = (A + 1) + (A - 1) * cw + 2 * np.sqrt(A) * alpha
        a1 = -2 * ((A - 1) + (A + 1) * cw)
        a2 = (A + 1) + (A - 1) * cw - 2 * np.sqrt(A) * alpha
    else:
        raise ValueError(kind)
    H = (b0 + b1 * z + b2 * z2) / (a0 + a1 * z + a2 * z2)
    return np.abs(H)


def norm_rms(x, target=0.2, region=None, max_peak=0.98):
    if region is None:
        r = rms(x)
    else:
        a = int(region[0] * len(x)); b = int(region[1] * len(x))
        r = rms(x[a:b])
    if r < 1e-9:
        return x
    y = x * (target / r)
    pk = float(np.max(np.abs(y)))
    if pk > max_peak:
        y *= max_peak / pk
    return y


class Bus:
    """立体声累计总线（float32，节省内存）。"""

    def __init__(self, n=N):
        self.n = n
        self.L = np.zeros(n, np.float32)
        self.R = np.zeros(n, np.float32)

    def add(self, t, sig, gain=1.0, pan=0.0):
        i = int(round(t * SR))
        if i >= self.n:
            return
        if i < 0:
            sig = sig[-i:]
            i = 0
        m = len(sig)
        j = min(self.n, i + m)
        if j <= i:
            return
        seg = np.asarray(sig[: j - i], dtype=np.float64) * gain
        if pan == 0.0:
            a = 0.70710678
            self.L[i:j] += (seg * a).astype(np.float32)
            self.R[i:j] += (seg * a).astype(np.float32)
        else:
            ang = (pan + 1.0) * 0.25 * np.pi
            self.L[i:j] += (seg * np.cos(ang)).astype(np.float32)
            self.R[i:j] += (seg * np.sin(ang)).astype(np.float32)

    def add_st(self, t, l, r, gain=1.0):
        i = int(round(t * SR))
        if i >= self.n:
            return
        if i < 0:
            l = l[-i:]; r = r[-i:]
            i = 0
        m = min(len(l), len(r))
        j = min(self.n, i + m)
        if j <= i:
            return
        self.L[i:j] += (np.asarray(l[: j - i], dtype=np.float64) * gain).astype(np.float32)
        self.R[i:j] += (np.asarray(r[: j - i], dtype=np.float64) * gain).astype(np.float32)

    def get(self, ch):
        return self.L if ch == 0 else self.R


# ---------------------------------------------------------------------------
# 鼓组 / 打击乐
# ---------------------------------------------------------------------------
def make_kick(dur=0.46, f0=195.0, f1=55.0, ptau=0.026, atau=0.128, click=0.34, drive=2.3, seed=11):
    n = int(dur * SR)
    t = np.arange(n) / SR
    fi = f1 + (f0 - f1) * np.exp(-t / ptau) + 48.0 * np.exp(-t / 0.006)
    ph = 2.0 * np.pi * np.cumsum(fi) / SR
    body = np.sin(ph) * np.exp(-t / atau)
    body += 0.40 * np.sin(2.0 * ph + 0.3) * np.exp(-t / (atau * 0.38))
    body *= (1.0 - np.exp(-t / 0.0012))
    body = np.tanh(body * drive) / np.tanh(drive)
    nz = np.random.default_rng(seed).standard_normal(n)
    ck = fftfilt(nz, lambda f: bq_mag(f, "hp", 1800, 0.7) * bq_mag(f, "lp", 7500, 0.7))
    ck *= np.exp(-t / 0.0032)
    y = body + click * ck
    fade_edges(y, 0.0, 0.02)
    return y / np.max(np.abs(y))


def make_snare(dur=0.34, seed=3, clap=False, tone=186.0, bright=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    nz = rng.standard_normal(n)
    noise = fftfilt(
        nz,
        lambda f: bq_mag(f, "hp", 850, 0.7)
        * bq_mag(f, "lp", 5200 + 2300 * bright, 0.7)
        * bq_mag(f, "peak", 2400, 1.0, 4.0),
    )
    env = (1.0 - np.exp(-t / 0.0008)) * np.exp(-t / (0.075 if not clap else 0.105))
    if clap:
        # 拍手层: 3 次微延迟爆发 + 尾巴
        env = np.zeros(n)
        for d, a in ((0.0, 1.0), (0.011, 0.8), (0.022, 0.9)):
            tt = t - d
            m = tt >= 0
            env[m] += a * (1 - np.exp(-tt[m] / 0.0004)) * np.exp(-tt[m] / 0.016)
        env += 0.35 * (t > 0.03) * np.exp(-np.maximum(t - 0.03, 0) / 0.075)
    body = (
        np.sin(2 * np.pi * tone * t) * np.exp(-t / 0.055)
        + 0.45 * np.sin(2 * np.pi * tone * 1.78 * t + 0.4) * np.exp(-t / 0.030)
    ) * (1 - np.exp(-t / 0.0008))
    y = 0.9 * noise * env + 0.55 * body
    y = np.tanh(y * 1.3) / 1.3
    fade_edges(y, 0.0, 0.02)
    return y / np.max(np.abs(y))


def make_hat(dur=0.09, tau=0.028, hp=7200.0, seed=5, open_=False, metallic=0.25):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    nz = rng.standard_normal(n)
    y = fftfilt(
        nz,
        lambda f: bq_mag(f, "hp", hp, 0.8) * bq_mag(f, "peak", 10500, 0.9, 3.5) * bq_mag(f, "lp", 15500, 0.7),
    )
    if open_:
        tau = tau * 5.5
    env = (1.0 - np.exp(-t / 0.0006)) * np.exp(-t / tau)
    y = y * env
    if metallic > 0:
        fset = (5900.0, 7250.0, 8800.0, 10300.0, 12100.0)
        met = np.zeros(n)
        for k, fk in enumerate(fset):
            met += np.sin(2 * np.pi * fk * t * (1 + 0.002 * k) + k) * np.exp(-t / (tau * (0.8 + 0.15 * k)))
        y = y / max(np.max(np.abs(y)), 1e-9) + metallic * met / 5.0
    fade_edges(y, 0.0, 0.01)
    return y / np.max(np.abs(y))


def make_tanggu(f=112.0, dur=0.46, tau=0.19, hard=1.0, seed=7):
    """堂鼓: 低沉有弹性的膜振动，音高快速下滑。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    fi = f * (1.0 + 0.95 * np.exp(-t / 0.024) + 0.35 * np.exp(-t / 0.006))
    ph = 2.0 * np.pi * np.cumsum(fi) / SR
    y = np.sin(ph) * np.exp(-t / tau)
    y += 0.42 * np.sin(2.03 * ph + 0.2) * np.exp(-t / (tau * 0.36))
    y += 0.22 * np.sin(2.92 * ph + 1.1) * np.exp(-t / (tau * 0.22))
    y *= (1.0 - np.exp(-t / 0.0016))
    rng = np.random.default_rng(seed)
    nz = fftfilt(rng.standard_normal(n), lambda fr: bq_mag(fr, "bp", 520, 0.8) * bq_mag(fr, "lp", 2200, 0.7))
    y += 0.42 * hard * nz * (1 - np.exp(-t / 0.0006)) * np.exp(-t / 0.018)
    y = np.tanh(y * 1.4) / 1.4
    fade_edges(y, 0.0, 0.03)
    return y / np.max(np.abs(y))


def make_gong(f0=155.0, dur=3.2, seed=17, bright=1.0, bend_up=0.0, decay_scale=1.0):
    """锣: 非谐分音叠加 + 高频延迟绽放 + 拍频金属感。bend_up>0 为小锣上滑。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    # 音高滑动: 大锣起音略高、稳定后微降；小锣上滑
    if bend_up > 0:
        glide = 1.0 + bend_up * (1.0 - np.exp(-t / 0.10))
    else:
        glide = 1.0 + 0.016 * np.exp(-t / 0.20)
    ph = 2.0 * np.pi * f0 * np.cumsum(glide) / SR
    ratios = [
        1.0, 1.48, 2.02, 2.47, 3.05, 3.72, 4.41, 5.13, 6.02, 7.10,
        8.35, 9.80, 11.6, 13.7, 16.2, 19.3, 23.0, 27.5, 32.5, 38.0,
    ]
    y = np.zeros(n)
    for i, r in enumerate(ratios):
        # 高频分音: 音量更低、衰减更快、起音绽放更慢
        amp = (1.0 / (r ** 0.78)) * (0.6 + 0.8 * rng.random()) * (bright if r > 4 else 1.0)
        t60 = (2.5 * decay_scale) / (r ** 0.52)
        tau = max(t60 / 6.9, 0.02)
        atk = 0.0012 + 0.075 * (r / 38.0) ** 1.5
        env = (1.0 - np.exp(-t / atk)) * np.exp(-t / tau)
        dets = (-0.005, 0.005) if r < 7.0 else (0.0,)
        for det in dets:
            w = 1.0 if len(dets) == 1 else 0.55
            y += w * amp * env * np.sin(r * ph * (1.0 + det) + rng.random() * 6.283)
    # 擦音微光
    nz = rng.standard_normal(n)
    shim = fftfilt(
        nz,
        lambda f: bq_mag(f, "hp", 2600, 0.8) * bq_mag(f, "lp", 9500, 0.7) * bq_mag(f, "peak", 5200, 0.8, 3.0),
    )
    shim *= (1.0 - np.exp(-t / 0.018)) * np.exp(-t / (0.42 * decay_scale))
    y = y / max(np.max(np.abs(y)), 1e-9)
    y += 0.14 * bright * shim / max(np.max(np.abs(shim)), 1e-9)
    # 低沉的锣膛
    y += 0.22 * np.sin(2 * np.pi * f0 * 0.36 * t) * np.exp(-t / (0.20 * decay_scale))
    y = fftfilt(y, lambda f: bq_mag(f, "hp", 42, 0.7) * bq_mag(f, "lp", 11000, 0.7))
    fade_edges(y, 0.0, min(0.25, dur * 0.25))
    return y / np.max(np.abs(y))


def make_cymbal(dur=1.15, tau=0.30, seed=23, bright=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    nz = rng.standard_normal(n)
    hi = fftfilt(
        nz,
        lambda f: bq_mag(f, "hp", 3400, 0.8) * bq_mag(f, "peak", 7600, 0.9, 4.0) * bq_mag(f, "lp", 14500, 0.7),
    )
    env = (1.0 - np.exp(-t / 0.001)) * np.exp(-t / tau)
    y = hi / max(np.max(np.abs(hi)), 1e-9) * env
    # 金属分音簇
    met = np.zeros(n)
    base = [2210.0, 2770.0, 3290.0, 3870.0, 4530.0, 5270.0, 6150.0, 7180.0, 8300.0]
    for k, fk in enumerate(base):
        fk *= 1.0 + 0.012 * rng.standard_normal()
        fk = abs(fk)
        met += np.sin(2 * np.pi * fk * t + rng.random() * 6.28) * np.exp(-t / (tau * (1.6 - 0.12 * k))) / (1 + 0.25 * k)
    met *= (1.0 - np.exp(-t / 0.0008))
    y = 0.72 * y + 0.4 * bright * met / max(np.max(np.abs(met)), 1e-9)
    fade_edges(y, 0.0, 0.06)
    return y / np.max(np.abs(y))


def make_xiaoluo(f0=560.0, dur=1.1, seed=31):
    """小锣（上滑“台”），用于点缀。"""
    return make_gong(f0=f0, dur=dur, seed=seed, bright=0.8, bend_up=0.09, decay_scale=0.42)


# ---------------------------------------------------------------------------
# 低音 / 拨弦 / 主奏 / Pad
# ---------------------------------------------------------------------------
def make_bass(freq, dur, vel=1.0, cutoff=520.0, drive=1.3, bright_env=0.55):
    """电子贝斯: 锯齿+方波+正弦 sub，带滤波包络（亮→暗）与轻饱和。"""
    n = int((dur + 0.04) * SR)
    t = np.arange(n) / SR
    K = int(min(30, max(3, 2400.0 / freq)))
    saw = np.zeros(n)
    sq = np.zeros(n)
    for k in range(1, K + 1):
        ph = 0.17 * (k * k)
        saw += (1.0 / k) * np.sin(2 * np.pi * k * freq * t + ph)
        if k % 2 == 1:
            sq += (1.0 / k) * np.sin(2 * np.pi * k * freq * t + ph * 0.5)
    sub = np.sin(2 * np.pi * freq * t)
    raw = 0.62 * saw + 0.30 * sq + 0.42 * sub
    bright = fftfilt(raw, lambda f: bq_mag(f, "lp", min(cutoff * 2.2, 2400.0), 1.1) * bq_mag(f, "lp", cutoff * 3.0, 0.7))
    dark = fftfilt(raw, lambda f: bq_mag(f, "lp", cutoff * 0.55, 0.9) * bq_mag(f, "lp", cutoff * 0.9, 0.7))
    w_b = bright_env * np.exp(-t / 0.09)
    y = bright * w_b + dark * (1.0 - w_b)
    # 包络: 快起、保持、快收
    env = (1.0 - np.exp(-t / 0.004)) * (0.78 + 0.22 * np.exp(-t / 0.18))
    if dur > 0.25:
        env *= 0.86 + 0.14 * np.exp(-t / 0.5)
    gate = np.clip((dur + 0.015 - t) / 0.018, 0.0, 1.0)
    env *= gate * gate * (3 - 2 * gate)
    y = np.tanh(y * env * drive) / np.tanh(drive)
    y = fftfilt(y, lambda f: bq_mag(f, "hp", 30, 0.7) * bq_mag(f, "lp", 2600, 0.7))
    fade_edges(y, 0.0, 0.01)
    return norm_rms(y, 0.20 * vel, region=(0.15, 0.65), max_peak=0.92)


def make_pluck(freq, dur, t60=1.7, bright=0.38, pick=0.22, seed=0,
               bend=0.0, bend_t=0.13, bend_sigma=0.14, body=True):
    """Karplus-Strong 拨弦（古筝/琵琶质感）。
    bend: 起音后的按音/滑音幅度（频率乘性偏移，如 +0.04 为升 4%）。
    """
    f_des = float(np.clip(freq, 60.0, 3800.0))
    P = max(8, int(round(SR / f_des - 0.5)))
    rng = np.random.default_rng(1000 + seed)
    exc = rng.uniform(-1.0, 1.0, P)
    # 激励亮度: 平滑次数越多越暗
    smooth_n = int(round(4.0 * (1.0 - bright) ** 1.4))
    for _ in range(smooth_n):
        exc = 0.5 * (exc + np.roll(exc, 1))
    sh = max(1, int(P * pick))
    exc = exc - 0.92 * np.roll(exc, sh)
    exc -= exc.mean()
    exc /= max(np.max(np.abs(exc)), 1e-9)
    s = 0.50 - 0.20 * bright          # 环路平均系数: 越小越亮
    g = 10.0 ** (-3.0 / (f_des * t60))  # 每周期衰减
    n_out = int(dur * SR)
    blocks = n_out // P + 3
    y = np.zeros((blocks + 1) * P + 2)
    y[:P] = exc
    for k in range(1, blocks + 1):
        a = y[(k - 1) * P: k * P]
        idx = (k - 1) * P - 1
        b = np.empty(P)
        b[0] = y[idx] if idx >= 0 else 0.0
        b[1:] = a[:-1]
        y[k * P: (k + 1) * P] = g * ((1.0 - s) * a + s * b)
    # 精确调音: 求环路实际周期 L (含平均滤波相位延迟), 重采样步长 = L / 目标周期
    L_eff = P + s
    for _ in range(6):
        w = 2.0 * np.pi / L_eff
        phi = math.atan2(s * math.sin(w), (1.0 - s) + s * math.cos(w))
        L_eff = P + phi / w
    step = L_eff / (SR / f_des)
    tt = np.arange(n_out) / SR
    rate = np.ones(n_out)
    if bend != 0.0:
        rate += bend * np.exp(-0.5 * ((tt - bend_t) / bend_sigma) ** 2)
    idx = np.cumsum(rate) * step - step
    out = np.interp(idx, np.arange(len(y)), y, left=0.0, right=0.0)
    # 短促起音 + 尾部淡出
    out *= 1.0 - np.exp(-tt / 0.0007)
    rel = max(0.02, min(0.12, dur * 0.25))
    out *= np.clip((dur - tt) / rel, 0.0, 1.0)
    if body:
        out = fftfilt(
            out,
            lambda f: bq_mag(f, "hp", 95, 0.7)
            * bq_mag(f, "peak", 420, 0.9, 2.5)
            * bq_mag(f, "peak", 1350, 1.2, 2.0)
            * bq_mag(f, "lp", 6800, 0.7),
        )
    pk = float(np.max(np.abs(out)))
    if pk > 1e-9:
        out = out / pk * 0.86
    return out


def make_lead(freq, dur, style="suona", vel=1.0, prev_freq=None, seed=0,
              vibrato=True, scoop=90.0, vib_depth=None, vib_rate=5.7):
    """唢呐/笛主奏: 带限加法合成 + 共振峰 + 颤音 + 滑音/抢音。"""
    n = int((dur + 0.09) * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(2000 + seed)
    cents = np.zeros(n)
    if prev_freq is not None and prev_freq > 20:
        cents += 1200.0 * np.log2(prev_freq / freq) * np.exp(-t / 0.026)
    elif scoop:
        cents += -scoop * np.exp(-t / 0.028)
    if vibrato:
        if vib_depth is None:
            vib_depth = 24.0 if style == "suona" else 15.0
        ramp = np.clip((t - 0.09) / 0.15, 0.0, 1.0)
        cents += vib_depth * ramp * np.sin(2 * np.pi * vib_rate * t + 0.5)
    f_t = freq * 2.0 ** (cents / 1200.0)
    ph = 2.0 * np.pi * np.cumsum(f_t) / SR
    y = np.zeros(n)
    if style == "suona":
        K = int(min(36, max(1, 9000.0 / freq)))
        roll = 0.72
        f1, f2, f3 = 1480.0, 2950.0, 4400.0
        form = lambda fk: 1.0 + 1.45 * np.exp(-((fk - f1) / 500.0) ** 2) + 1.05 * np.exp(-((fk - f2) / 680.0) ** 2) + 0.45 * np.exp(-((fk - f3) / 900.0) ** 2)
        breath = 0.025
    else:
        K = int(min(18, max(1, 7500.0 / freq)))
        roll = 1.15
        f1 = 1150.0
        form = lambda fk: 1.0 + 0.55 * np.exp(-((fk - f1) / 520.0) ** 2)
        breath = 0.05
    for k in range(1, K + 1):
        fk = k * freq
        a = (1.0 / (k ** roll)) * form(fk)
        if fk > 7800:
            a *= max(0.0, (9200 - fk) / 1400.0)
        if style == "suona" and k % 2 == 0:
            a *= 0.86
        y += a * np.sin(k * ph + rng.random() * 6.283)
    if style == "suona":
        # 双簧哨片亮度/轻微调幅颤音
        amp_vib = 1.0 + 0.055 * np.clip((t - 0.09) / 0.15, 0, 1) * np.sin(2 * np.pi * vib_rate * t + 0.5 + 0.9)
        y *= amp_vib
    # 气息噪声
    nz = fftfilt(rng.standard_normal(n), lambda f: bq_mag(f, "bp", 2600 if style == "suona" else 2100, 0.8) * bq_mag(f, "lp", 6500, 0.7))
    y += breath * (np.max(np.abs(y)) + 1e-9) * nz / max(np.max(np.abs(nz)), 1e-9) * 1.2
    # 包络
    atk = 0.010 if style == "suona" else 0.028
    env = 1.0 - np.exp(-t / atk)
    env *= 0.86 + 0.14 * np.exp(-t / 0.12)
    rel = 0.045 if style == "suona" else 0.055
    g = np.clip((dur + 0.05 - t) / rel, 0.0, 1.0)
    env *= g * g * (3 - 2 * g)
    y *= env
    if style == "suona":
        y = np.tanh(y * 0.9) / 0.9
    y = fftfilt(y, lambda f: bq_mag(f, "hp", 130, 0.7) * bq_mag(f, "lp", 8600, 0.7))
    fade_edges(y, 0.0, 0.02)
    target = 0.165 * vel
    return norm_rms(y, target, region=(0.12, min(0.7, 0.12 + dur * 0.6 / (dur + 0.09))), max_peak=0.97)


def make_pad_chord(freqs, dur, cutoff=1400.0, attack=0.22, release=0.55, seed=0, detune=0.0065):
    """Pad: 每个和弦音 3 个微失谐锯齿波（左/中/右）+ 滤泼，立体声。"""
    n = int((dur + release) * SR)
    t = np.arange(n) / SR
    L = np.zeros(n)
    R = np.zeros(n)
    rng = np.random.default_rng(3000 + seed)
    for f in freqs:
        for vi, (det, pan) in enumerate(((-detune, -0.88), (0.0, 0.0), (detune, 0.88))):
            fd = f * (1.0 + det)
            ph0 = rng.random()
            saw = 2.0 * ((fd * t + ph0) % 1.0) - 1.0
            v = fftfilt(
                saw,
                lambda fr: bq_mag(fr, "lp", cutoff * (1.0 + 0.12 * vi), 0.9) ** 2
                * bq_mag(fr, "hp", 130, 0.7),
            )
            ang = (pan + 1.0) * 0.25 * np.pi
            L += v * np.cos(ang)
            R += v * np.sin(ang)
    env = np.clip(t / attack, 0, 1) ** 1.3
    env *= np.clip((dur + release - t) / release, 0, 1) ** 1.6
    L *= env; R *= env
    r = max(rms(L), rms(R), 1e-9)
    g = 0.105 / r
    return L * g, R * g


def make_stab(freqs, dur=0.16, cutoff=2600.0, seed=0):
    """电子和弦短促切音（drop B 反拍用）。"""
    n = int((dur + 0.08) * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(4000 + seed)
    y = np.zeros(n)
    for f in freqs:
        for det in (-0.008, 0.008):
            fd = f * (1 + det)
            saw = 2.0 * ((fd * t + rng.random()) % 1.0) - 1.0
            y += saw
    y = fftfilt(y, lambda fr: bq_mag(fr, "lp", cutoff, 1.2) ** 2 * bq_mag(fr, "hp", 180, 0.7))
    env = (1.0 - np.exp(-t / 0.003)) * np.exp(-t / (dur * 0.55))
    gate = np.clip((dur + 0.06 - t) / 0.05, 0, 1)
    y *= env * gate
    pk = np.max(np.abs(y))
    return y / pk * 0.8 if pk > 1e-9 else y


def make_riser(dur, seed=0, lo=350.0, tone=180.0, intensity=1.0, rev=False):
    """噪声扫频上升 + 音调上滑（riser），或反向（downlifter）。立体声。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = np.clip(t / dur, 0.0, 1.0)
    rng = np.random.default_rng(5000 + seed)
    if rev:
        u = 1.0 - u
    outL = np.zeros(n)
    outR = np.zeros(n)
    centers = [500.0 * (2.0 ** (i * 0.85)) for i in range(6)]
    for ch in range(2):
        nz = rng.standard_normal(n)
        acc = np.zeros(n)
        for i, fc in enumerate(centers):
            band = fftfilt(nz, lambda f: bq_mag(f, "bp", min(fc, 12000.0), 1.3))
            pos = u * 5.0
            w = np.exp(-0.5 * ((pos - i) / 0.75) ** 2)
            acc += band * w
        acc /= max(np.max(np.abs(acc)), 1e-9)
        if ch == 0:
            outL = acc
        else:
            outR = acc
    # 音调扫频
    if tone > 0:
        f_lo = tone
        f_hi = tone * (10.0 if not rev else 0.2)
        tt = t / dur
        sweep_f = f_lo * (f_hi / f_lo) ** np.clip(tt, 0, 1)
        ph = 2.0 * np.pi * np.cumsum(sweep_f) / SR
        tone_sig = np.sin(ph) + 0.4 * np.sin(2.0 * ph + 0.3)
        scale = 0.28 if not rev else 0.2
        outL += scale * tone_sig
        outR += scale * tone_sig
    if not rev:
        amp = (u ** 2.3) * (0.9 + 0.1 * np.sin(2 * np.pi * (4 + 10 * u) * t))
    else:
        amp = (u ** 1.6) * np.exp(-t / (dur * 0.45))
    amp *= intensity
    outL *= amp
    outR *= amp
    return outL, outR


def make_firecracker(dur=0.62, count=16, seed=0):
    """爆竹: 一串短促爆裂声 + 碎屑噪声。"""
    rng = np.random.default_rng(6000 + seed)
    n = int(dur * SR)
    y = np.zeros(n)
    for _ in range(count):
        tt = (rng.random() ** 1.5) * dur * 0.78
        i = int(tt * SR)
        L = int(0.035 * SR)
        tp = np.arange(L) / SR
        f = rng.uniform(1900, 5600)
        pop = rng.standard_normal(L) * np.exp(-tp / rng.uniform(0.0018, 0.0065))
        pop = fftfilt(pop, lambda fr: bq_mag(fr, "hp", f * 0.55, 0.8) * bq_mag(fr, "lp", 9500, 0.7))
        pop += 0.35 * np.sin(2 * np.pi * f * 0.5 * tp) * np.exp(-tp / 0.004)
        pop *= rng.uniform(0.4, 1.0)
        j = min(n, i + L)
        if j > i:
            y[i:j] += pop[: j - i]
    # 整体底噪
    crk = rng.standard_normal(n) * (rng.random(n) > 0.995) * 0.6
    crk = fftfilt(crk, lambda fr: bq_mag(fr, "hp", 2500, 0.7) * bq_mag(fr, "lp", 8000, 0.7))
    y += crk
    y *= 1.0 - np.exp(-np.arange(n) / SR / 0.002)
    fade_edges(y, 0.0, 0.02)
    pk = np.max(np.abs(y))
    return y / pk * 0.9 if pk > 1e-9 else y


def make_reverb_ir(decay=1.9, seed=77, pre_delay=0.018, damp=0.42, hp=220.0, lp=6200.0):
    """合成卷积混响脉冲响应（立体声去相关噪声 + 指数衰减 + 高频阻尼）。"""
    rng = np.random.default_rng(seed)
    n = int(decay * SR)
    t = np.arange(n) / SR
    irL = np.zeros(n)
    irR = np.zeros(n)
    for ch, buf in ((0, irL), (1, irR)):
        nz = rng.standard_normal(n)
        # 高频随时间的阻尼: 两个低通版本交叉淡化
        b1 = fftfilt(nz, lambda f: bq_mag(f, "lp", lp, 0.7) * bq_mag(f, "hp", hp, 0.7))
        b2 = fftfilt(nz, lambda f: bq_mag(f, "lp", lp * damp, 0.7) * bq_mag(f, "hp", hp, 0.7))
        mix = np.exp(-t / (decay * 0.16))
        buf[:] = b1 * mix + b2 * (1 - mix)
        # 早期反射
        for k in range(7):
            d = int((0.004 + rng.random() * 0.045) * SR)
            if d < n:
                buf[d] += rng.uniform(0.3, 0.8) * (1 if rng.random() > 0.5 else -1) * 6.0
        buf *= np.exp(-t / (decay * 0.30))
        buf *= np.clip(t / 0.004, 0, 1)
    # 预延迟
    pd = int(pre_delay * SR)
    outL = np.zeros(n + pd); outR = np.zeros(n + pd)
    outL[pd:] = irL; outR[pd:] = irR
    energy = math.sqrt(0.5 * (np.sum(outL ** 2) + np.sum(outR ** 2)))
    outL /= energy; outR /= energy
    return outL, outR


def make_mubang(f=1060.0, dur=0.16, seed=91):
    """木梆（高音短促“梆”声，用于 3-2-1 倒数）。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    y = (np.sin(2 * np.pi * f * t) * np.exp(-t / 0.022)
         + 0.5 * np.sin(2 * np.pi * f * 1.74 * t + 0.3) * np.exp(-t / 0.012)
         + 0.35 * np.sin(2 * np.pi * f * 0.56 * t) * np.exp(-t / 0.030))
    nz = np.random.default_rng(seed).standard_normal(n)
    ck = fftfilt(nz, lambda fr: bq_mag(fr, "bp", f * 2.1, 2.0)) * np.exp(-t / 0.0035)
    y = y * (1 - np.exp(-t / 0.0005)) + 0.5 * ck
    y = np.tanh(y * 1.5) / 1.5
    fade_edges(y, 0.0, 0.02)
    return y / np.max(np.abs(y))


def make_steam(dur, seed=0):
    """蒸汽嘶声（“回气”段用）。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    nz = rng.standard_normal(n)
    y = fftfilt(nz, lambda f: bq_mag(f, "hp", 2000, 0.7) * bq_mag(f, "bp", 5200, 0.8) * bq_mag(f, "lp", 9500, 0.7))
    env = np.clip(t / 0.15, 0, 1) * np.clip((dur - t) / 0.5, 0, 1) ** 1.3
    y *= env * (0.82 + 0.18 * np.sin(2 * np.pi * 0.8 * t + 0.5))
    return y / max(np.max(np.abs(y)), 1e-9)


def make_whoosh(dur=0.16, seed=0, f_lo=1800.0, f_hi=7500.0):
    """短促上扫“刷/扬”声（翻面提示音色）。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = t / dur
    rng = np.random.default_rng(seed)
    nz = rng.standard_normal(n)
    y = np.zeros(n)
    centers = [2200.0, 4200.0, 7200.0, 10500.0]
    pos = u * (len(centers) - 1)
    for i, fc in enumerate(centers):
        band = fftfilt(nz, lambda f: bq_mag(f, "bp", fc, 1.6))
        y += band * np.exp(-0.5 * ((pos - i) / 0.8) ** 2)
    env = (u ** 0.7) * (1 - u) ** 0.5 * 2.2 + 0.12 * np.exp(-u * 8)
    y *= env
    fade_edges(y, 0.002, 0.01)
    pk = np.max(np.abs(y))
    return y / pk if pk > 1e-9 else y


# ---------------------------------------------------------------------------
# 编曲数据（45 小节 = 180 拍；beat = 小节×4 + 步/4）
# ---------------------------------------------------------------------------
# 每小节和弦 (45 小节)
CHORDS_BY_BAR = (
    ["Dm", "Dm", "Bb", "C"] +                                         # intro 0-3
    ["Dm", "Bb", "C", "F", "Dm", "Bb", "G", "F"] +                    # verse 4-11
    ["Dm", "Dm", "Bb", "Bb", "F", "F", "C", "C"] +                    # build 12-19
    ["Dm", "Bb", "F", "C", "Dm", "Bb", "F", "C"] +                    # drop_a 20-27
    ["Dm", "Bb", "F", "C", "Bb", "C", "Dm", "C"] +                    # drop_b 28-35
    ["Dm", "C"] +                                                     # breathe 36-37
    ["Dm", "C"] +                                                     # climax 38-39
    ["Dm", "Dm", "Bb", "Dm", "Dm"]                                    # outro 40-44
)

# 旋律: 每小节 (16分步起点, 16分步时值, MIDI 音高)
VERSE_MELODY = [
    [(0, 2, 74), (2, 2, 72), (4, 3, 69), (7, 1, 72), (8, 2, 74), (10, 2, 77), (12, 4, 74)],          # bar4 Dm
    [(0, 2, 77), (2, 2, 74), (4, 3, 72), (7, 1, 74), (8, 2, 77), (10, 2, 79), (12, 4, 74)],          # bar5 Bb
    [(0, 2, 81), (2, 2, 79), (4, 3, 77), (7, 1, 79), (8, 2, 81), (10, 2, 79), (12, 4, 74)],          # bar6 C
    [(0, 8, 81), (8, 2, 79), (10, 2, 77), (12, 2, 72), (14, 2, 74)],                                  # bar7 F (beat28 长音)
    [(0, 2, 74), (2, 2, 77), (4, 2, 81), (6, 2, 77), (8, 2, 74), (10, 2, 72), (12, 2, 81), (14, 2, 79)],  # bar8 Dm (beat33/35)
    [(0, 2, 77), (2, 2, 74), (4, 2, 72), (6, 2, 74), (8, 3, 81), (11, 1, 79), (12, 4, 77)],          # bar9 Bb (beat38)
    [(0, 2, 79), (2, 2, 74), (4, 2, 77), (8, 8, 74)],                                                  # bar10 G (beat42 长音)
    [(0, 2, 74), (2, 2, 77), (4, 8, 72), (14, 2, 69)],                                                 # bar11 F (beat45 长音)
]

BUILD_MELODY = [
    [(0, 2, 74), (2, 2, 74), (4, 2, 77), (6, 2, 74), (8, 1, 74), (9, 1, 74), (10, 2, 77), (12, 2, 81), (14, 2, 79)],
    [(0, 2, 74), (2, 2, 77), (4, 12, 81)],                                                            # bar13: beat53-56 长音
    [(2, 2, 77), (4, 2, 74), (6, 2, 77), (8, 2, 72), (10, 2, 74), (12, 2, 77), (14, 2, 79)],
    [(0, 2, 77), (2, 2, 74), (4, 2, 77), (8, 8, 74)],                                                 # bar15: beat62-64 长音
    [(2, 2, 81), (4, 2, 79), (6, 2, 77), (8, 2, 72), (10, 2, 77), (12, 2, 84), (14, 2, 81)],
    [(2, 2, 77), (4, 2, 79), (6, 2, 81), (8, 2, 84), (10, 2, 81), (12, 2, 77), (14, 2, 74)],
    [(0, 2, 72), (2, 2, 74), (4, 8, 79), (14, 2, 84)],                                                # bar18: beat73-75 长音
    [(2, 2, 84), (4, 2, 79), (6, 2, 81), (8, 2, 84), (10, 2, 79), (12, 2, 84)],                       # bar19: 79.5 后留半拍
]

DROP_A_MELODY = [
    [(0, 2, 74), (2, 2, 77), (4, 3, 81), (7, 1, 79), (8, 2, 77), (10, 2, 74), (12, 2, 77), (14, 2, 81)],
    [(0, 1, 81), (1, 1, 81), (2, 2, 79), (4, 2, 77), (6, 2, 74), (8, 1, 77), (9, 1, 77), (10, 2, 81), (12, 4, 79)],
    [(0, 2, 81), (2, 2, 84), (4, 2, 81), (6, 2, 77), (8, 8, 81)],                                     # bar22: beat90-92 长音
    [(0, 2, 79), (2, 1, 79), (3, 1, 81), (4, 2, 84), (6, 2, 81), (8, 2, 79), (10, 2, 74), (12, 2, 79), (14, 2, 81)],
    [(0, 1, 81), (1, 1, 81), (2, 2, 84), (4, 2, 81), (6, 2, 77), (8, 1, 77), (9, 1, 77), (10, 2, 81), (12, 4, 81)],
    [(2, 2, 77), (4, 2, 74), (6, 2, 77), (8, 8, 77)],                                                 # bar25: beat102-104 长音
    [(2, 2, 81), (4, 2, 79), (6, 2, 77), (8, 2, 84), (10, 2, 81), (12, 2, 77), (14, 2, 81)],
    [(2, 2, 79), (4, 2, 81), (6, 2, 79), (8, 8, 84)],                                                 # bar27: beat110-112 长音
]

DROP_B_MELODY = [
    [(0, 2, 81), (2, 2, 84), (4, 2, 81), (6, 1, 79), (7, 1, 81), (8, 2, 81), (10, 2, 79), (12, 2, 77), (14, 2, 74)],
    [(0, 1, 77), (1, 1, 77), (2, 2, 81), (4, 2, 84), (6, 2, 81), (8, 2, 79), (10, 2, 77), (12, 2, 81), (14, 2, 84)],
    [(0, 2, 81), (2, 2, 84), (4, 2, 81), (6, 2, 77), (8, 2, 79), (10, 2, 81), (12, 2, 84), (14, 2, 81)],
    [(0, 2, 79), (2, 2, 81), (4, 2, 84), (6, 1, 81), (7, 1, 79), (8, 2, 81), (10, 2, 79), (12, 2, 74), (14, 2, 79)],
    [(0, 4, 81), (4, 2, 84), (6, 2, 81), (8, 2, 79), (10, 2, 81), (12, 2, 84), (14, 2, 81)],
    [(2, 2, 79), (4, 2, 81), (6, 2, 79), (8, 8, 79)],                                                 # bar33: beat134-136 长音
    [(2, 2, 81), (4, 2, 77), (6, 2, 74), (8, 2, 77), (10, 2, 81), (12, 2, 84), (14, 2, 81)],
    [(0, 2, 79), (2, 1, 77), (3, 1, 79), (4, 2, 81), (6, 2, 84), (8, 2, 81), (10, 2, 79), (12, 2, 84), (14, 2, 81)],
]

CLIMAX_MELODY = [
    [(0, 2, 81), (2, 1, 79), (3, 1, 81), (4, 2, 84), (6, 2, 81), (8, 2, 79), (10, 2, 81), (12, 2, 84), (14, 2, 81)],
    [(0, 2, 79), (2, 2, 81), (4, 2, 84), (6, 1, 81), (7, 1, 84), (8, 2, 84), (10, 2, 81), (12, 1, 79), (13, 1, 81), (14, 2, 84)],
]

OUTRO_MELODY = {
    40: [(0, 2, 74), (2, 2, 77), (4, 2, 81), (6, 2, 79), (8, 2, 77), (10, 2, 81), (12, 2, 84), (14, 2, 81)],
    41: [(0, 2, 79), (2, 2, 77), (4, 2, 74), (6, 2, 77), (8, 8, 74)],                                 # beat166-168 长音
    42: [(2, 2, 74), (4, 2, 77), (6, 2, 81), (8, 2, 79), (10, 2, 77), (12, 2, 74), (14, 2, 72)],
    43: [(0, 7, 74)],                                                                                 # beat172 最后一记主题音
}


def melody_events():
    """返回全部主奏事件列表（按时间排序），含跨界连奏所需信息。"""
    ev = []
    # intro bars 2-3: 主题动机 (beat 8/10/12/14)
    intro = {
        2: [(0, 6, 74), (8, 6, 77)],
        3: [(0, 6, 79), (8, 4, 81), (12, 4, 84)],
    }
    for bar, notes in intro.items():
        for st, ln, m in notes:
            ev.append((T(bar, st), ln * STEP, m, "suona", "intro", bar, st))
    for i, bar in enumerate(range(4, 12)):
        for st, ln, m in VERSE_MELODY[i]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "verse", bar, st))
    for i, bar in enumerate(range(12, 20)):
        for st, ln, m in BUILD_MELODY[i]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "build", bar, st))
    for i, bar in enumerate(range(20, 28)):
        for st, ln, m in DROP_A_MELODY[i]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "drop_a", bar, st))
    for i, bar in enumerate(range(28, 36)):
        for st, ln, m in DROP_B_MELODY[i]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "drop_b", bar, st))
    # breathe: bar36 4 拍长音 (gate 3.75 拍), bar37 上行短句
    ev.append((T(36, 0), 15 * STEP, 74, "suona", "breathe", 36, 0))
    for st, ln, m in [(2, 2, 79), (4, 2, 81), (6, 2, 79), (8, 2, 81), (10, 2, 84), (12, 2, 81), (14, 2, 84)]:
        ev.append((T(37, st), ln * STEP, m, "suona", "breathe", 37, st))
    for i, bar in enumerate(range(38, 40)):
        for st, ln, m in CLIMAX_MELODY[i]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "climax", bar, st))
    for bar in range(40, 44):
        for st, ln, m in OUTRO_MELODY[bar]:
            ev.append((T(bar, st), ln * STEP, m, "suona", "outro", bar, st))
    ev.sort(key=lambda e: (e[0], e[6]))
    return ev


KICK_MAIN = [0, 4, 8, 12]

# 贝斯型: (步, 时值步, 半音偏移, 力度)
BASS_PATTERNS = {
    "verse": [(0, 3, 0, 1.0), (3, 1, 0, 0.8), (4, 2, 0, 0.95), (6, 2, 12, 0.85),
              (8, 3, 0, 1.0), (11, 1, 0, 0.8), (12, 2, 0, 0.95), (14, 2, 7, 0.85)],
    "verse_b": [(0, 3, 0, 1.0), (3, 1, 0, 0.8), (4, 2, 0, 0.95), (6, 2, 12, 0.85),
                (8, 3, 0, 1.0), (11, 1, 0, 0.8), (12, 1, 0, 0.9), (13, 1, 0, 0.8), (14, 1, 0, 0.9), (15, 1, 12, 0.9)],
    "build": [(0, 2, 0, 1.0), (2, 2, 0, 0.85), (4, 2, 0, 0.95), (6, 2, 0, 0.85),
              (8, 2, 0, 1.0), (10, 2, 0, 0.85), (12, 2, 0, 0.95), (14, 2, 12, 0.9)],
    "build_fill": [(0, 2, 0, 1.0), (2, 2, 0, 0.85), (4, 2, 0, 0.95), (6, 2, 0, 0.85),
                   (8, 1, 0, 1.0), (9, 1, 0, 0.85), (10, 1, 0, 0.95), (11, 1, 12, 0.85),
                   (12, 1, 0, 0.95), (13, 1, 0, 0.9), (14, 1, 12, 0.95), (15, 1, 7, 0.9)],
    "drop": [(0, 2, 0, 1.0), (2, 1, 0, 0.8), (3, 1, 0, 0.85), (4, 2, 0, 0.95), (6, 1, 0, 0.8), (7, 1, 12, 0.9),
             (8, 2, 0, 1.0), (10, 1, 0, 0.85), (11, 1, 7, 0.85), (12, 2, 0, 0.95), (14, 1, 12, 0.9), (15, 1, 7, 0.85)],
    "drop_b": [(0, 2, 0, 1.0), (2, 1, 0, 0.8), (3, 1, 12, 0.9), (4, 2, 0, 0.95), (6, 1, 0, 0.8), (7, 1, 0, 0.85),
               (8, 2, 0, 1.0), (10, 1, 0, 0.85), (11, 1, 12, 0.9), (12, 2, 0, 0.95), (14, 1, 7, 0.85), (15, 1, 12, 0.9)],
    "climax": [(0, 2, 0, 1.0), (2, 2, 0, 0.86), (4, 2, 0, 0.95), (6, 2, 12, 0.9),
               (8, 2, 0, 1.0), (10, 2, 0, 0.86), (12, 2, 0, 0.95), (14, 2, 12, 0.92)],
    "outro": [(0, 4, 0, 1.0), (4, 4, 0, 0.85), (8, 4, 0, 0.9), (12, 2, 7, 0.8), (14, 2, 0, 0.8)],
}

# 古筝/琵琶琶音型（索引指向 chord arp 的 6 个音）
ARP_PATTERNS = {
    "sparse": [0, 2, 4, 2, 3, 5, 3, 1],
    "verse":  [0, 2, 3, 2, 4, 2, 3, 1, 0, 2, 3, 2, 5, 4, 3, 2],
    "build":  [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 5, 4, 3, 2],
    "dropA":  [0, 2, 3, 4, 2, 4, 5, 3, 0, 2, 3, 4, 5, 4, 3, 2],
    "dropB":  [0, 3, 2, 4, 3, 5, 4, 2, 0, 3, 2, 4, 5, 4, 3, 5],
    "outro":  [0, 2, 4, 2, 3, 5, 3, 1],
}


# ---------------------------------------------------------------------------
# 渲染：编排
# ---------------------------------------------------------------------------
def make_duck(kick_events, depth, tau=0.105):
    env = np.ones(N, dtype=np.float64)
    L = int(0.36 * SR)
    for t0, strength in kick_events:
        i = int(round(t0 * SR))
        if i >= N:
            continue
        j = min(N, i + L)
        tt = np.arange(j - i) / SR
        shape = 1.0 - depth * strength * np.exp(-tt / tau)
        env[i:j] = np.minimum(env[i:j], shape)
    k = int(0.0016 * SR)
    ker = np.hanning(k)
    ker /= ker.sum()
    env = np.convolve(env, ker, mode="same")
    return env.astype(np.float32)


def render_music(verbose=True):
    t_start = time.time()
    buses = {k: Bus() for k in ("kick", "snare", "hats", "perc", "bass", "pad", "pluck", "lead", "stab", "fx")}
    kick_events = []
    cues = []

    # --- 预生成常用采样 ---
    kick_s = make_kick()
    snare_s = make_snare(clap=False)
    snare_c = make_snare(clap=True, seed=13, tone=176.0)
    hat_c = [make_hat(seed=41 + i, tau=0.026 + 0.002 * (i % 3)) for i in range(3)]
    hat_o = make_hat(open_=True, seed=47, tau=0.055, metallic=0.2)
    shaker_s = make_hat(seed=53, tau=0.016, hp=5200.0, metallic=0.0)
    tanggu_s = [make_tanggu(f=98.0, seed=61, tau=0.21), make_tanggu(f=118.0, seed=62, tau=0.16), make_tanggu(f=134.0, seed=63, tau=0.14)]
    gong_big = make_gong(f0=152.0, dur=3.2, seed=17, bright=1.0)
    gong_mid = make_gong(f0=178.0, dur=2.4, seed=19, bright=0.9)
    xiaoluo_s = make_xiaoluo(f0=575.0, seed=31)
    cym_s = make_cymbal(seed=23)
    mubang_s = make_mubang(1060.0, 0.16)
    fx_fire = [make_firecracker(seed=71 + i) for i in range(3)]
    whoosh_s = [make_whoosh(0.17, seed=81 + i) for i in range(3)]
    irL, irR = make_reverb_ir(decay=2.0, seed=77)

    pluck_seed = [0]

    def add_kick(t, gain=1.0, rec=True):
        buses["kick"].add(t, kick_s, gain)
        if rec:
            kick_events.append((t, min(1.0, gain / 0.95)))

    def add_snare(t, gain=1.0, clap=False, pan=0.0):
        s = snare_c if clap else snare_s
        buses["snare"].add(t, s, gain, pan)

    def add_hat(t, vel=1.0, open_=False, pan=0.0):
        if open_:
            buses["hats"].add(t, hat_o, vel, pan)
        else:
            s = hat_c[int(round(t / STEP)) % 3]
            buses["hats"].add(t, s, vel, pan)

    def add_tanggu(t, vel=1.0, idx=0, pan=0.0):
        buses["perc"].add(t, tanggu_s[idx % 3], vel, pan)

    def add_gong(t, big=True, gain=0.8, label="gong"):
        buses["perc"].add(t, gong_big if big else gong_mid, gain, 0.0)
        cues.append({"t": round(t, 4), "sfx": "drop_gong", "note": label})

    def add_cym(t, gain=0.5, pan=0.15):
        buses["perc"].add(t, cym_s, gain, pan)

    def add_fire(t, gain=0.45, pan=0.3, idx=0):
        buses["fx"].add(t, fx_fire[idx % 3], gain, pan)

    def add_riser(t, dur, gain=0.5, seed=0, intensity=1.0, rev=False, tone=180.0):
        l, r = make_riser(dur, seed=seed, intensity=intensity, rev=rev, tone=tone)
        e = math.sqrt(0.5 * (rms(l) ** 2 + rms(r) ** 2))
        if e > 1e-9:
            buses["fx"].add_st(t, l, r, gain * 0.085 / e)

    def add_pluck(t, midi, vel=0.35, dur=0.34, pan=0.0, t60=1.15, bright=0.40, bend=0.0):
        pluck_seed[0] += 1
        s = make_pluck(midi_hz(midi), dur, t60=t60, bright=bright, pick=0.21,
                       seed=pluck_seed[0], bend=bend, body=True)
        buses["pluck"].add(t, s, vel, pan)

    def add_pad(bar, cutoff, gain, attack=0.2):
        ch = CHORDS_BY_BAR[bar]
        voicing = CHORD[ch][1]
        freqs = [midi_hz(m) for m in voicing]
        L, R = make_pad_chord(freqs, BAR, cutoff=cutoff, attack=attack, release=0.42, seed=bar)
        buses["pad"].add_st(T(bar), L, R, gain)

    def add_bass(t, midi, dur_steps, vel=1.0, cutoff=520.0, gain=1.0):
        s = make_bass(midi_hz(midi), dur_steps * STEP - 0.012, vel=vel, cutoff=cutoff)
        buses["bass"].add(t, s, gain)

    def add_flip_accent(beat, gain=0.42, idx=0):
        """翻面提示点（beat 33/35/38 等）：上扫“刷”声 + 高音拨弦扬音。"""
        t = beat * BEAT
        buses["fx"].add(t - 0.02, whoosh_s[idx % 3], gain * 0.9, pan=-0.3 if idx % 2 else 0.3)
        add_pluck(t, 81, vel=0.52, dur=0.30, pan=0.25 if idx % 2 else -0.25, t60=0.55, bright=0.62, bend=0.035)
        add_pluck(t, 86, vel=0.30, dur=0.26, pan=-0.25 if idx % 2 else 0.25, t60=0.45, bright=0.66, bend=0.02)

    def add_stab_chord(bar, t, gain=0.24):
        voicing = CHORD[CHORDS_BY_BAR[bar]][1]
        s = make_stab([midi_hz(m + 12) for m in voicing], dur=0.13, cutoff=2600, seed=bar * 7 + int(t * 1000) % 997)
        buses["stab"].add(t, s, gain, pan=0.0)

    # ================= 开灶 intro (bars 0-3, beats 0-16, 0-7.5s) =================
    # bar0-1: 点火亮相 4 下重鼓 (beat 0/1/2/3) + 3-2-1 木梆 (beat 4/5/6) + beat 7 吸气
    add_pad(0, cutoff=680, gain=0.46, attack=0.12)
    add_pad(1, cutoff=760, gain=0.56, attack=0.12)
    add_gong(T(0, 0), big=True, gain=0.48, label="开灶点火")
    add_cym(T(0, 0), 0.24, pan=-0.12)
    for i in range(4):
        t = T(0, i * 4)
        add_kick(t, 0.82, rec=True)
        add_tanggu(t, 0.50, 0, -0.1)
    # 低音 drone
    add_bass(T(0, 0), CHORD["Dm"][0], 31.0, vel=0.8, cutoff=300, gain=0.60)
    # 3-2-1 木梆
    for i in range(3):
        t = T(1, i * 4)
        buses["perc"].add(t, mubang_s, 0.78, pan=-0.15 + 0.15 * i)
        cues.append({"t": round(t, 4), "sfx": "count", "note": "3-2-1"})
    # beat 7: 吸气（轻噪声渐强）
    add_riser(T(1, 12), BEAT, gain=0.34, seed=3, intensity=0.6, tone=0.0)
    # bar2-3: 主题动机 (beat 8/10/12/14)
    add_pad(2, cutoff=1100, gain=0.60)
    add_pad(3, cutoff=1260, gain=0.64)
    add_cym(T(2, 0), 0.30, pan=0.12)
    for b in (2, 3):
        ch = CHORDS_BY_BAR[b]
        root, voicing, arp = CHORD[ch]
        # 轻古筝琶音 (8分)
        for i, st in enumerate(range(0, 16, 2)):
            add_pluck(T(b, st), arp[ARP_PATTERNS["sparse"][i % 8]], vel=0.30 if b == 2 else 0.32,
                      dur=0.5, pan=(-0.35 if i % 2 else 0.35), t60=1.4, bright=0.44)
        # 低音与轻鼓
        for st in (0, 8):
            add_bass(T(b, st), root, 7.6, vel=0.82, cutoff=380, gain=0.60)
        for st in (0, 8):
            add_tanggu(T(b, st), 0.52, 0, -0.12 if st == 0 else 0.12)
    # 动机主拍的鼓/古筝强调 + 每 2 拍一句
    for k, beat in enumerate((8, 10, 12, 14)):
        st = (beat - 8) * 4
        bar = 2 + st // 16
        s_loc = st % 16
        add_tanggu(T(bar, s_loc), 0.60 + 0.04 * k, k % 3, 0.16 * (-1) ** k)
        add_pluck(T(bar, s_loc), [74, 77, 79, 81][k], vel=0.46, dur=0.7, pan=0.2 * (-1) ** k, t60=1.8, bright=0.5)
        if k == 2:
            buses["perc"].add(T(bar, s_loc), xiaoluo_s, 0.26, 0.22)
    # 渐入: bar3 轻底鼓 4 分 + 8 分 hat + riser
    for st in (0, 4, 8, 12):
        add_kick(T(3, st), 0.44, rec=(st == 8))
    for st in range(0, 16, 2):
        add_hat(T(3, st), 0.20 + 0.02 * (st // 2), pan=0.28 if (st // 2) % 2 else -0.28)
    for i, st in enumerate((12, 14)):
        add_snare(T(3, st), 0.20 + 0.06 * i, pan=0.0)
    add_riser(T(2, 0), 2 * BAR, gain=0.62, seed=1, tone=160.0)
    add_fire(T(3, 12), 0.26, pan=0.35, idx=0)

    # ================= 上桌 verse (bars 4-11, beats 16-48, 7.5-22.5s) =================
    add_cym(T(4, 0), 0.40, pan=-0.12)
    add_fire(T(4, 0), 0.32, pan=-0.3, idx=1)
    buses["perc"].add(T(4, 0), xiaoluo_s, 0.22, 0.2)
    for bar in range(4, 12):
        ch = CHORDS_BY_BAR[bar]
        root, voicing, arp = CHORD[ch]
        add_pad(bar, cutoff=1320, gain=0.64)
        fill_bar = bar in (7, 11)
        # kick 4 分（第 1 拍重音清楚）
        for st in KICK_MAIN:
            add_kick(T(bar, st), 0.80 if st == 0 else 0.72)
        # snare 2/4
        if bar == 11:
            add_snare(T(bar, 4), 0.58)
            for i, st in enumerate(range(12, 16)):
                add_snare(T(bar, st), 0.24 + 0.06 * i, pan=0.04 * (-1) ** i)
        else:
            add_snare(T(bar, 4), 0.56)
            add_snare(T(bar, 12), 0.60)
            if fill_bar:
                for i, st in enumerate((14, 15)):
                    add_snare(T(bar, st), 0.22 + 0.05 * i, pan=0.05 * (-1) ** i)
        # hats
        for st in range(16):
            v = 0.40 if st % 4 == 0 else (0.29 if st % 4 == 2 else 0.16)
            add_hat(T(bar, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
            if st in (2, 6, 10, 14):
                add_hat(T(bar, st), 0.15, open_=True, pan=-0.2 if st in (2, 10) else 0.2)
        # tanggu 轻律动
        for st, v in ((3, 0.19), (11, 0.21)):
            add_tanggu(T(bar, st), v, 0 if st == 3 else 2, -0.2 if st == 3 else 0.2)
        # bass
        pat = BASS_PATTERNS["verse_b"] if bar == 11 else BASS_PATTERNS["verse"]
        for st, ln, off, v in pat:
            add_bass(T(bar, st), root + off, ln, vel=v, cutoff=520, gain=0.78)
        # pluck 16 分琶音
        pp = ARP_PATTERNS["verse"]
        for st in range(16):
            idx = pp[st]
            acc = st % 4 == 0
            vel = (0.40 if acc else 0.27) * (1.0 if st % 2 == 0 else 0.86)
            add_pluck(T(bar, st), arp[idx], vel=vel, dur=0.30, pan=(-0.5 if st % 2 else 0.5), t60=0.95, bright=0.42)
    # 翻面/扬感提示: beat 33 / 35 / 38
    for k, beat in enumerate((33.0, 35.0, 38.0)):
        add_flip_accent(beat, gain=0.44, idx=k)
    # 上桌→熏火 小上扬
    add_riser(T(11, 8), BEAT * 2, gain=0.38, seed=2, tone=170.0)

    # ================= 熏火 build (bars 12-19, beats 48-80, 22.5-37.5s) =================
    add_gong(T(12, 0), big=False, gain=0.42, label="熏火")
    add_cym(T(12, 0), 0.30, pan=0.12)
    for bar in range(12, 20):
        i = bar - 12
        prog = i / 7.0
        ch = CHORDS_BY_BAR[bar]
        root, voicing, arp = CHORD[ch]
        k4 = i // 2  # 0..3 每两小节升一格
        add_pad(bar, cutoff=1000 + (prog ** 1.6) * 2400, gain=0.64 + 0.26 * prog)
        last = bar == 19
        cut = 14 if last else 16  # beat 79.5 后留半拍吸气
        # kick
        for st in (0, 4, 8, 12):
            add_kick(T(bar, st), 0.80 + 0.03 * k4)
        # snare
        if bar <= 13:
            add_snare(T(bar, 4), 0.60); add_snare(T(bar, 12), 0.64)
        elif bar <= 15:
            add_snare(T(bar, 4), 0.66, clap=True); add_snare(T(bar, 12), 0.70, clap=True)
            if bar == 15:
                for j, st in enumerate((12, 13, 14, 15)):
                    add_snare(T(bar, st), 0.22 + 0.06 * j, pan=0.04 * (-1) ** j)
        elif bar <= 17:
            add_snare(T(bar, 4), 0.72, clap=True); add_snare(T(bar, 12), 0.76, clap=True)
            for j, st in enumerate((12, 13, 14, 15)):
                add_snare(T(bar, st), 0.26 + 0.05 * j, pan=0.04 * (-1) ** j)
        elif bar == 18:
            add_snare(T(bar, 4), 0.78, clap=True); add_snare(T(bar, 12), 0.80, clap=True)
            for st in range(0, 16):
                add_snare(T(bar, st), 0.20 + 0.022 * st + (0.06 if st % 4 == 0 else 0.0), pan=0.04 * (-1) ** st)
        else:  # bar19: 16分滚奏到 beat 79.5, 留 0.5 拍吸气
            for st in range(0, 14):
                v = 0.22 + 0.030 * st + (0.07 if st % 4 == 0 else 0.0)
                add_snare(T(bar, st), min(v, 0.70), clap=(st % 4 == 0 and st >= 4), pan=0.03 * (-1) ** st)
        # hats
        for st in range(0, cut):
            v = (0.42 if st % 4 == 0 else (0.30 if st % 4 == 2 else 0.19)) * (0.92 + 0.1 * prog)
            add_hat(T(bar, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
            if k4 >= 1 and st in (2, 6, 10, 14) and st < cut:
                add_hat(T(bar, st), 0.15 + 0.04 * prog, open_=True, pan=-0.22 if st in (2, 10) else 0.22)
            if k4 >= 2 and st % 2 == 1 and st < cut:
                buses["hats"].add(T(bar, st), shaker_s, 0.15 + 0.04 * prog, pan=0.35 if st % 4 == 1 else -0.35)
        # tanggu
        tg = [0, 6, 10, 14] if k4 == 0 else ([0, 2, 4, 6, 8, 10, 12, 14] if k4 < 3 else [0, 3, 6, 8, 11, 12, 13, 14])
        for j, st in enumerate(tg):
            if st >= cut:
                continue
            add_tanggu(T(bar, st), 0.24 + 0.035 * k4 + (0.05 if st % 4 == 0 else 0.0), j % 3, 0.22 * (-1) ** j)
        # bass
        if last:
            pat = [(0, 2, 0, 1.0), (2, 2, 0, 0.86), (4, 2, 0, 0.96), (6, 2, 0, 0.86),
                   (8, 1, 0, 1.0), (9, 1, 0, 0.86), (10, 1, 0, 0.95), (11, 1, 12, 0.9), (12, 1, 0, 0.92), (13, 1, 0, 0.86)]
        else:
            pat = BASS_PATTERNS["build_fill"] if bar in (17, 18) else BASS_PATTERNS["build"]
        for st, ln, off, v in pat:
            if st >= cut:
                continue
            add_bass(T(bar, st), root + off, ln, vel=v, cutoff=620 + 300 * prog, gain=0.80 + 0.16 * prog)
        # pluck 16 分
        pp = ARP_PATTERNS["build"]
        for st in range(0, cut):
            idx = pp[st]
            acc = st % 4 == 0
            vel = (0.30 + 0.14 * prog) * (1.0 if acc else 0.75)
            add_pluck(T(bar, st), arp[idx], vel=vel, dur=0.27, pan=(-0.55 if st % 2 else 0.55),
                      t60=0.85, bright=0.46 + 0.06 * prog)
        if bar == 14:
            buses["perc"].add(T(bar, 0), xiaoluo_s, 0.24, 0.25)
        if bar == 16:
            add_cym(T(bar, 0), 0.34, pan=-0.16)
    # risers / 反向镲
    add_riser(T(16, 0), 4 * BAR, gain=0.42, seed=11, tone=150.0)
    add_riser(T(18, 0), 2 * BAR, gain=0.62, seed=12, tone=220.0)
    add_riser(T(19, 0), BAR, gain=0.38, seed=13, rev=True, tone=0.0)
    add_fire(T(19, 10), 0.26, pan=-0.3, idx=0)

    # ================= 九大碗·开席 drop_a (bars 20-27, beats 80-112, 37.5-52.5s) =================
    add_fire(T(20, 0), 0.56, pan=0.28, idx=2)
    add_gong(T(20, 0), big=True, gain=0.66, label="九大碗开碗")
    add_cym(T(20, 0), 0.56, pan=-0.18)
    add_riser(T(20, 0), BAR * 1.1, gain=0.50, seed=21, rev=True, tone=0.0)
    for bar in range(20, 28):
        rel = bar - 20
        ch = CHORDS_BY_BAR[bar]
        root, voicing, arp = CHORD[ch]
        add_pad(bar, cutoff=2500, gain=0.98)
        fill_bar = bar in (23, 27)
        for st in KICK_MAIN:
            add_kick(T(bar, st), 1.0)
        if bar in (24, 27):
            add_kick(T(bar, 14), 0.62, rec=False)
        if not fill_bar:
            add_snare(T(bar, 4), 0.94, clap=True)
            add_snare(T(bar, 12), 1.0, clap=True)
            if bar % 2 == 1:
                add_snare(T(bar, 15), 0.18, pan=0.1)
        else:
            add_snare(T(bar, 4), 0.94, clap=True)
            add_snare(T(bar, 12), 1.0, clap=True)
            start = 11 if bar == 27 else 13
            for j, st in enumerate(range(start, 16)):
                v = 0.32 + 0.09 * j
                add_snare(T(bar, st), min(v, 0.84), clap=(j >= 2), pan=0.06 * (-1) ** j)
                add_tanggu(T(bar, st), min(0.32 + 0.09 * j, 0.72), (j + 1) % 3, 0.18 * (-1) ** j)
        for st in range(16):
            v = 0.48 if st % 4 == 0 else (0.35 if st % 4 == 2 else 0.22)
            add_hat(T(bar, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
            if st in (2, 6, 10, 14):
                add_hat(T(bar, st), 0.26, open_=True, pan=-0.25 if st in (2, 10) else 0.25)
            if st % 2 == 1:
                buses["hats"].add(T(bar, st), shaker_s, 0.15, pan=-0.35 if st % 4 == 1 else 0.35)
        for j, (st, v) in enumerate(((0, 0.34), (6, 0.28), (10, 0.26), (11, 0.19))):
            if fill_bar and st >= 10:
                continue
            add_tanggu(T(bar, st), v, j % 3, 0.24 if j % 2 else -0.24)
        for st, ln, off, v in BASS_PATTERNS["drop"]:
            add_bass(T(bar, st), root + off, ln, vel=v, cutoff=860, gain=1.0)
        pp = ARP_PATTERNS["dropA"]
        for st in range(16):
            idx = pp[st]
            acc = st % 4 == 0
            vel = (0.48 if acc else 0.33) * (1.0 if st % 2 == 0 else 0.88)
            bend = 0.024 if (st in (6, 14) and rel % 2 == 1) else 0.0
            add_pluck(T(bar, st), arp[idx], vel=vel, dur=0.27, pan=(-0.58 if st % 2 else 0.58),
                      t60=0.9, bright=0.48, bend=bend)
        if rel >= 4:
            for st in (2, 6, 10, 14):
                add_stab_chord(bar, T(bar, st), 0.19)
        if bar == 24:
            add_cym(T(bar, 0), 0.40, pan=0.18)
            buses["perc"].add(T(bar, 0), xiaoluo_s, 0.22, -0.24)
        if bar == 27:
            add_riser(T(27, 8), BEAT * 2, gain=0.45, seed=31, tone=240.0)

    # ================= 九大碗·上菜 drop_b (bars 28-35, beats 112-144, 52.5-67.5s) =================
    add_fire(T(28, 0), 0.46, pan=-0.28, idx=0)
    add_gong(T(28, 0), big=False, gain=0.48, label="九大碗上菜")
    add_cym(T(28, 0), 0.46, pan=0.2)
    add_riser(T(28, 0), BAR, gain=0.26, seed=22, rev=True, tone=0.0)
    for bar in range(28, 36):
        rel = bar - 28
        ch = CHORDS_BY_BAR[bar]
        root, voicing, arp = CHORD[ch]
        add_pad(bar, cutoff=2750, gain=1.04)
        fill_bar = bar in (31, 35)
        for st in KICK_MAIN:
            add_kick(T(bar, st), 1.0)
        if bar in (31, 35):
            add_kick(T(bar, 14), 0.62, rec=False)
        if not fill_bar:
            add_snare(T(bar, 4), 1.0, clap=True)
            add_snare(T(bar, 12), 1.04, clap=True)
            if bar % 2 == 1:
                add_snare(T(bar, 15), 0.20, pan=0.1)
        else:
            add_snare(T(bar, 4), 1.0, clap=True)
            add_snare(T(bar, 12), 1.04, clap=True)
            start = 12 if bar == 35 else 13
            for j, st in enumerate(range(start, 16)):
                v = 0.34 + 0.09 * j
                add_snare(T(bar, st), min(v, 0.86), clap=(j >= 1), pan=0.06 * (-1) ** j)
                add_tanggu(T(bar, st), min(0.34 + 0.09 * j, 0.74), (j + 2) % 3, 0.18 * (-1) ** j)
        for st in range(16):
            v = 0.50 if st % 4 == 0 else (0.37 if st % 4 == 2 else 0.24)
            add_hat(T(bar, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
            if st in (2, 6, 10, 14):
                add_hat(T(bar, st), 0.29, open_=True, pan=-0.25 if st in (2, 10) else 0.25)
            if st % 2 == 1:
                buses["hats"].add(T(bar, st), shaker_s, 0.17, pan=-0.36 if st % 4 == 1 else 0.36)
        for j, (st, v) in enumerate(((0, 0.36), (3, 0.22), (6, 0.30), (10, 0.28), (11, 0.20))):
            if fill_bar and st >= 10:
                continue
            add_tanggu(T(bar, st), v, j % 3, 0.24 if j % 2 else -0.24)
        for st, ln, off, v in BASS_PATTERNS["drop_b"]:
            add_bass(T(bar, st), root + off, ln, vel=v, cutoff=900, gain=1.0)
        pp = ARP_PATTERNS["dropB"]
        for st in range(16):
            idx = pp[st]
            acc = st % 4 == 0
            vel = (0.52 if acc else 0.36) * (1.0 if st % 2 == 0 else 0.88)
            bend = 0.03 if st in (4, 12) and rel % 2 == 1 else 0.0
            add_pluck(T(bar, st), arp[idx], vel=vel, dur=0.27, pan=(-0.6 if st % 2 else 0.6),
                      t60=0.9, bright=0.50, bend=bend)
        for st in (2, 6, 10, 14):
            add_stab_chord(bar, T(bar, st), 0.24)
        if bar == 32:
            add_fire(T(32, 0), 0.38, pan=-0.26, idx=1)
            add_cym(T(32, 0), 0.42, pan=0.2)
            buses["perc"].add(T(32, 0), xiaoluo_s, 0.22, -0.24)
        if bar == 35:
            add_riser(T(35, 8), BEAT * 2, gain=0.42, seed=32, rev=True, tone=0.0)

    # ================= 回气 breathe (bars 36-37, beats 144-152, 67.5-71.25s) =================
    # 骤停: 低鼓 + 唢呐长音 + 蒸汽声 (beat 144-148)
    add_kick(T(36, 0), 0.62)
    add_tanggu(T(36, 0), 0.55, 0, 0.0)
    add_pad(36, cutoff=1150, gain=0.72, attack=0.06)
    add_bass(T(36, 0), CHORD["Dm"][0], 15.5, vel=0.9, cutoff=320, gain=0.56)
    stL = make_steam(3.6, seed=101); stR = make_steam(3.6, seed=102)
    buses["fx"].add_st(T(36, 0), stL, stR, 0.115)
    # 古筝稀疏
    for k, (st, m) in enumerate(((4, 62), (8, 69), (12, 65))):
        add_pluck(T(36, st), m, vel=0.30, dur=0.8, pan=-0.35 + 0.35 * k, t60=1.7, bright=0.44)
    # bar37 (148-152): 渐强 riser + 4 分恢复 + 8 分推进
    add_pad(37, cutoff=1250, gain=0.78, attack=0.1)
    add_riser(T(37, 0), BAR, gain=0.86, seed=41, tone=190.0)
    for i, st in enumerate((0, 4, 8, 12)):
        add_kick(T(37, st), 0.52 + 0.05 * i)
        add_tanggu(T(37, st), 0.28 + 0.05 * i, i % 3, 0.15 * (-1) ** i)
    root = CHORD[CHORDS_BY_BAR[37]][0]
    for i, st in enumerate(range(0, 16, 2)):
        add_bass(T(37, st), root, 1.8, vel=0.82 + 0.02 * i, cutoff=600 + 20 * i, gain=0.76 + 0.03 * i)
    for i, st in enumerate((2, 6, 10, 14)):
        add_pluck(T(37, st), [84, 81, 84, 79][i] if i < 3 else 84, vel=0.42 + 0.06 * i, dur=0.30,
                  pan=0.3 * (-1) ** i, t60=0.7, bright=0.55, bend=0.02)
        add_snare(T(37, st), 0.32 + 0.07 * i, pan=0.05 * (-1) ** i)
    for i, st in enumerate(range(0, 16)):
        add_hat(T(37, st), 0.16 + 0.022 * i + (0.08 if st % 4 == 0 else 0.0), pan=0.3 if (st // 2) % 2 else -0.3)
    for i, st in enumerate(range(8, 16)):
        add_snare(T(37, st), 0.26 + 0.055 * i, pan=0.04 * (-1) ** i)
        add_tanggu(T(37, st), 0.22 + 0.05 * i, i % 3, 0.18 * (-1) ** i)

    # ================= 终爆 climax (bars 38-39, beats 152-160, 71.25-75.0s) =================
    add_gong(T(38, 0), big=True, gain=0.62, label="终爆")
    add_cym(T(38, 0), 0.52, pan=-0.16)
    add_fire(T(38, 0), 0.42, pan=0.26, idx=2)
    for bar in (38, 39):
        ch = CHORDS_BY_BAR[bar]
        root, voicing, arp = CHORD[ch]
        add_pad(bar, cutoff=2950, gain=1.06)
        # double-time kick: 8 分
        for st in range(0, 16, 2):
            add_kick(T(bar, st), 0.96 if st % 4 == 0 else 0.74)
        # snare/clap: 2/4 拍重 + 反拍 8 分 + 16 分滚奏
        add_snare(T(bar, 4), 1.02, clap=True)
        add_snare(T(bar, 12), 1.06, clap=True)
        for st in (2, 6, 10, 14):
            add_snare(T(bar, st), 0.50, pan=0.06 * (-1) ** (st // 2))
        for st in range(16):
            if st % 2 == 1:
                add_snare(T(bar, st), 0.22 + 0.015 * st + (0.05 if bar == 39 else 0.0), pan=0.04 * (-1) ** st)
            v = 0.50 if st % 4 == 0 else (0.38 if st % 4 == 2 else 0.24)
            add_hat(T(bar, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
            if st in (2, 6, 10, 14):
                add_hat(T(bar, st), 0.30, open_=True, pan=-0.25 if st in (2, 10) else 0.25)
            if st % 2 == 1:
                buses["hats"].add(T(bar, st), shaker_s, 0.18, pan=-0.36 if st % 4 == 1 else 0.36)
            add_tanggu(T(bar, st), (0.30 if st % 4 == 0 else 0.20) + (0.05 if bar == 39 else 0.0), st % 3, 0.22 * (-1) ** st)
        for st, ln, off, v in BASS_PATTERNS["climax"]:
            add_bass(T(bar, st), root + off, ln, vel=v, cutoff=950, gain=1.04)
        pp = ARP_PATTERNS["dropA"]
        for st in range(16):
            idx = pp[st]
            acc = st % 4 == 0
            vel = (0.52 if acc else 0.38) * (1.0 if st % 2 == 0 else 0.88)
            add_pluck(T(bar, st), arp[idx], vel=vel, dur=0.25, pan=(-0.58 if st % 2 else 0.58),
                      t60=0.85, bright=0.52)
        for st in (2, 6, 10, 14):
            add_stab_chord(bar, T(bar, st), 0.26)
    add_cym(T(39, 0), 0.36, pan=0.16)

    # ================= 收尾 outro (bars 40-44, beats 160-180, 75.0-84.375s) =================
    # bar40 (160-164): 收尾强拍 + 主题再现（4 分渐疏）
    add_gong(T(40, 0), big=True, gain=0.68, label="收尾")
    add_cym(T(40, 0), 0.50, pan=-0.15)
    add_fire(T(40, 0), 0.36, pan=0.24, idx=1)
    add_kick(T(40, 0), 0.90)
    add_snare(T(40, 0), 0.60, clap=True)
    add_pad(40, cutoff=1500, gain=0.72)
    root, voicing, arp = CHORD["Dm"]
    for st in (4, 8, 12):
        add_kick(T(40, st), 0.68)
    add_snare(T(40, 4), 0.52, clap=True)
    add_snare(T(40, 12), 0.52, clap=True)
    for st in range(0, 16):
        v = 0.32 if st % 4 == 0 else (0.22 if st % 4 == 2 else 0.12)
        add_hat(T(40, st), v, pan=0.3 if (st // 2) % 2 else -0.3)
    for st, ln, off, v in BASS_PATTERNS["outro"]:
        add_bass(T(40, st), root + off, ln, vel=v, cutoff=520, gain=0.78)
    for i, st in enumerate(range(0, 16, 2)):
        add_pluck(T(40, st), arp[ARP_PATTERNS["outro"][i % 8]], vel=0.34 if st % 4 == 0 else 0.25,
                  dur=0.45, pan=(-0.32 if i % 2 else 0.32), t60=1.2, bright=0.44)
    for k, st in enumerate((0, 8)):
        add_tanggu(T(40, st), 0.42, k, -0.15 if k == 0 else 0.15)

    # bar41 (164-168): 2 拍脉动（164, 166 长音到 168）
    add_pad(41, cutoff=1380, gain=0.68)
    for st in (0, 8):
        add_kick(T(41, st), 0.56)
        add_tanggu(T(41, st), 0.36, 0, -0.14 if st == 0 else 0.14)
    add_snare(T(41, 4), 0.32, pan=0.0)
    for st in range(0, 16, 2):
        add_hat(T(41, st), 0.18 if st % 4 == 0 else 0.12, pan=0.28 if (st // 2) % 2 else -0.28)
    for st, ln, off, v in ((0, 8, 0, 0.95), (8, 8, 0, 0.85)):
        add_bass(T(41, st), root + off, ln, vel=v, cutoff=460, gain=0.70)
    for i, st in enumerate(range(0, 16, 2)):
        add_pluck(T(41, st), arp[ARP_PATTERNS["outro"][i % 8]], vel=0.28 if st % 4 == 0 else 0.22,
                  dur=0.55, pan=(-0.3 if i % 2 else 0.3), t60=1.4, bright=0.43)

    # bar42 (168-172): 更疏（Bb 和弦，1 拍/8 分点状）
    add_pad(42, cutoff=1240, gain=0.64)
    root42, voicing42, arp42 = CHORD["Bb"]
    add_kick(T(42, 0), 0.42)
    add_tanggu(T(42, 0), 0.30, 0, -0.1)
    for st in range(0, 16, 4):
        add_hat(T(42, st), 0.12, pan=0.25 if (st // 4) % 2 else -0.25)
    add_bass(T(42, 0), root42, 15.5, vel=0.85, cutoff=420, gain=0.62)
    for i, st in enumerate((2, 4, 6, 8, 10, 12, 14)):
        add_pluck(T(42, st), arp42[min(i, 5)], vel=0.30 if st in (2, 8, 14) else 0.24,
                  dur=0.55, pan=(-0.3 if i % 2 else 0.3), t60=1.5, bright=0.44, bend=0.018 if st in (8,) else 0.0)
    buses["perc"].add(T(42, 8), xiaoluo_s, 0.18, 0.3)

    # bar43 (172-176): beat 172 最后一记大锣 + 全奏终止
    add_gong(T(43, 0), big=True, gain=0.86, label="最后一击")
    add_cym(T(43, 0), 0.52, pan=0.12)
    add_fire(T(43, 0), 0.36, pan=-0.25, idx=2)
    add_kick(T(43, 0), 0.90)
    add_snare(T(43, 0), 0.58, clap=True)
    add_tanggu(T(43, 0), 0.56, 0, 0.0)
    add_pad(43, cutoff=1500, gain=0.72, attack=0.04)
    root43, voicing43, arp43 = CHORD["Dm"]
    add_bass(T(43, 0), root43, 13, vel=1.0, cutoff=480, gain=0.86)
    # 终止和弦刮奏 (古筝)
    for i, m in enumerate([62, 69, 74, 77, 81, 86]):
        add_pluck(T(43, 0) + i * 0.03, m, vel=0.38 - 0.03 * i, dur=1.7, pan=-0.3 + 0.12 * i, t60=2.4, bright=0.48)
    # 余韵: 古筝在 bar43 后半与 bar44 慢慢散去
    add_pad(44, cutoff=1050, gain=0.56, attack=0.1)
    for i, (st, m) in enumerate(((5, 81), (7, 77), (9, 74), (11, 72), (13, 69))):
        add_pluck(T(43, st), m, vel=0.24 - 0.02 * i, dur=0.9, pan=0.25 * (-1) ** i, t60=2.0, bright=0.42, bend=-0.02 if st in (9,) else 0.0)
    # bar44 (176-180, 82.5-84.375): 下滑刮奏 + 远处鞭炮 + 尾音
    gl = [86, 84, 81, 79, 77, 74, 72, 69, 67, 65, 62]
    for i, m in enumerate(gl):
        st = 0.3 + i * 0.55
        add_pluck(T(44, st), m, vel=0.22 - 0.012 * i, dur=0.8, pan=0.45 - 0.9 * i / len(gl), t60=1.8, bright=0.42)
    add_fire(T(44, 4), 0.18, pan=0.35, idx=1)
    add_fire(T(44, 10), 0.12, pan=-0.3, idx=2)
    add_riser(T(44, 0), BAR, gain=0.18, seed=51, rev=True, tone=0.0)

    # -------- 主奏(唢呐/笛)渲染 --------
    events = melody_events()
    for i, (t0, dur_s, midi, style, sec, bar, st) in enumerate(events):
        prev_freq = None
        prev_gate_end = None
        if i > 0:
            pt0, pdur, pmidi, pstyle, psec, pbar, pst = events[i - 1]
            if abs((pt0 + pdur) - t0) < 1e-6 and psec == sec:
                prev_freq = midi_hz(pmidi)
        contiguous_next = (i + 1 < len(events) and abs((t0 + dur_s) - events[i + 1][0]) < 1e-6 and events[i + 1][4] == sec)
        gate = dur_s - (0.0 if contiguous_next else 0.028)
        gate = max(gate, 0.07)
        if sec == "intro":
            gain = 0.56
        elif sec == "verse":
            gain = 0.60
        elif sec == "build":
            gain = 0.60 + 0.028 * (bar - 12) + (0.05 if bar >= 16 else 0.0)
            gain = min(gain, 0.84)
        elif sec == "drop_a":
            gain = 0.90
        elif sec == "drop_b":
            gain = 0.94
        elif sec == "breathe":
            gain = 0.64 if bar == 36 else (0.56 + 0.04 * (st / 4.0))
        elif sec == "climax":
            gain = 0.96
        else:  # outro
            gain = {40: 0.80, 41: 0.70, 42: 0.58, 43: 0.76}.get(bar, 0.6)
        seed = bar * 16 + i
        s = make_lead(midi_hz(midi), gate, style="suona", vel=1.0, prev_freq=prev_freq, seed=seed,
                      vibrato=(dur_s >= 1.5 * STEP), scoop=(85.0 if dur_s < 1.2 else 55.0), vib_depth=22.0)
        buses["lead"].add(t0, s, gain, 0.0)
        # 笛子叠加: 主歌/回气/收尾加温暖同度；副歌/终爆加亮
        if sec in ("verse", "breathe", "outro", "intro"):
            s2 = make_lead(midi_hz(midi), gate, style="dizi", vel=1.0, prev_freq=prev_freq, seed=seed + 500,
                           vibrato=(dur_s >= 1.5 * STEP), scoop=50.0, vib_depth=12.0)
            buses["lead"].add(t0, s2, gain * 0.42, pan=-0.10 if i % 2 else 0.10)
        elif sec in ("drop_a", "drop_b", "climax"):
            s2 = make_lead(midi_hz(midi) * 1.0025, gate, style="dizi", vel=1.0, prev_freq=prev_freq, seed=seed + 500,
                           vibrato=(dur_s >= 1.5 * STEP), scoop=60.0, vib_depth=12.0, vib_rate=5.4)
            buses["lead"].add(t0, s2, gain * 0.36, pan=0.26 if (i % 2) else -0.26)
        elif sec == "build" and bar >= 14:
            s2 = make_lead(midi_hz(midi) * 0.5, gate, style="dizi", vel=1.0, prev_freq=None, seed=seed + 700,
                           vibrato=False, scoop=40.0)
            buses["lead"].add(t0, s2, gain * 0.30, pan=0.0)
    # 最后一击的第二层和声/古筝感主奏
    s_end = make_lead(midi_hz(69), 0.9, style="dizi", vel=1.0, seed=9998, vibrato=True, scoop=30.0, vib_depth=14.0)
    buses["lead"].add(T(43, 0), s_end, 0.42, pan=-0.12)

    if verbose:
        print("[render] buses rendered in %.1fs, duck events=%d" % (time.time() - t_start, len(kick_events)))

    # -------- 侧链 --------
    duck_bass = make_duck(kick_events, 0.62, tau=0.095)
    duck_pad = make_duck(kick_events, 0.72, tau=0.115)
    duck_pluck = make_duck(kick_events, 0.44, tau=0.10)
    duck_lead = make_duck(kick_events, 0.12, tau=0.09)
    duck_stab = make_duck(kick_events, 0.55, tau=0.10)
    for ch in (0, 1):
        buses["bass"].get(ch)[:] *= duck_bass
        buses["pad"].get(ch)[:] *= duck_pad
        buses["pluck"].get(ch)[:] *= duck_pluck
        buses["lead"].get(ch)[:] *= duck_lead
        buses["stab"].get(ch)[:] *= duck_stab

    # -------- 平衡 --------
    gains = {
        "kick": 0.84, "snare": 0.98, "hats": 1.15, "perc": 0.70,
        "bass": 1.46, "pad": 1.60, "pluck": 1.42, "lead": 1.55, "stab": 2.10, "fx": 1.15,
    }
    if verbose:
        print("[stems] RMS dBFS by section (pre-gain):")
        for name in gains:
            b = buses[name]
            m = 0.5 * (b.L.astype(np.float64) + b.R.astype(np.float64))
            vals = []
            for key, cn, b0, b1 in SECTIONS:
                a = int(T(b0) * SR); z = min(N, int(T(b1) * SR))
                vals.append("%s %.1f" % (key, db(rms(m[a:z]))))
            print("  %-6s %s | peak %.3f" % (name, " ".join(vals), float(np.max(np.abs(b.L))) if len(b.L) else 0))

    # 乒乓延迟（附点八分）
    def pingpong(srcL, srcR, delay_s, wet=0.30, fb=0.36, taps=4, damp_fc=4200.0):
        d = int(round(delay_s * SR))
        oL = np.zeros(N, np.float64)
        oR = np.zeros(N, np.float64)
        sL = srcL.astype(np.float64)
        sR = srcR.astype(np.float64)
        for k in range(1, taps + 1):
            sh = d * k
            if sh >= N:
                break
            att = wet * (fb ** (k - 1))
            if k % 2 == 1:
                oL[sh:] += sR[: N - sh] * att
                oR[sh:] += sL[: N - sh] * att * 0.35
            else:
                oR[sh:] += sL[: N - sh] * att
                oL[sh:] += sR[: N - sh] * att * 0.35
        lp = lambda f: bq_mag(f, "lp", damp_fc, 0.7) * bq_mag(f, "hp", 160, 0.7)
        return fftfilt(oL, lp), fftfilt(oR, lp)

    delL, delR = pingpong(buses["pluck"].L * (gains["pluck"] * 0.72), buses["pluck"].R * (gains["pluck"] * 0.72),
                          3.0 * STEP, wet=0.34, fb=0.34, taps=4)

    # 混响发送
    wet_amt = {"snare": 0.12, "hats": 0.04, "perc": 0.15, "pad": 0.34, "pluck": 0.30,
               "lead": 0.34, "stab": 0.24, "fx": 0.10, "bass": 0.0, "kick": 0.0}
    sendL = np.zeros(N, np.float64)
    sendR = np.zeros(N, np.float64)
    for name, w in wet_amt.items():
        if w > 0:
            b = buses[name]
            g = gains[name] * w
            sendL += b.L.astype(np.float64) * g
            sendR += b.R.astype(np.float64) * g
    mixL = np.zeros(N, np.float64)
    mixR = np.zeros(N, np.float64)
    for name, g in gains.items():
        b = buses[name]
        mixL += b.L.astype(np.float64) * g
        mixR += b.R.astype(np.float64) * g
    mixL += delL
    mixR += delR
    sendL += delL * 0.45
    sendR += delR * 0.45

    t_rev = time.time()
    ir_len = len(irL)
    nfft = 1 << int(math.ceil(math.log2(N + ir_len - 1)))
    wetL = np.zeros(N, np.float64)
    wetR = np.zeros(N, np.float64)
    for send, wet, ir in ((sendL, wetL, irL), (sendR, wetR, irR)):
        S = np.fft.rfft(send, nfft)
        I = np.fft.rfft(ir, nfft)
        wet[:] = np.fft.irfft(S * I, nfft)[:N]
    WET_GAIN = 0.46
    mixL += wetL * WET_GAIN
    mixR += wetR * WET_GAIN
    if verbose:
        print("[reverb] convolved in %.1fs" % (time.time() - t_rev))
    return (mixL, mixR, buses, gains, cues)


# ---------------------------------------------------------------------------
# 母带处理 / 导出
# ---------------------------------------------------------------------------
def moving_rms(power, win):
    w = max(2, int(win))
    cs = np.concatenate([[0.0], np.cumsum(power, dtype=np.float64)])
    r = np.sqrt(np.maximum((cs[w:] - cs[:-w]) / w, 1e-20))
    # 居中
    half = w // 2
    left = np.full(half, r[0])
    right = np.full(len(power) - len(r) - half, r[-1])
    return np.concatenate([left, r, right])[: len(power)]


def bus_compress(L, R, thresh_db, ratio=2.0, win_ms=55.0, smooth_ms=45.0):
    p = 0.5 * (L * L + R * R)
    r = moving_rms(p, win_ms * 0.001 * SR)
    rdb = 20.0 * np.log10(np.maximum(r, 1e-10))
    over = np.maximum(rdb - thresh_db, 0.0)
    gr = -over * (1.0 - 1.0 / ratio)
    k = max(3, int(smooth_ms * 0.001 * SR))
    ker = np.hanning(k)
    ker /= ker.sum()
    gr = np.convolve(gr, ker, mode="same")
    g = 10.0 ** (gr / 20.0)
    return L * g, R * g, float(gr.min()), float(np.mean(gr))


def limiter(L, R, ceiling=0.885, block=32, look=96, release_ms=80.0):
    n = len(L)
    nb = (n + block - 1) // block
    pad = nb * block - n
    aL = np.concatenate([np.abs(L), np.zeros(pad)])
    aR = np.concatenate([np.abs(R), np.zeros(pad)])
    mx = np.maximum(aL, aR).reshape(nb, block).max(axis=1)
    req = np.minimum(1.0, ceiling / np.maximum(mx, 1e-9))
    padded = np.concatenate([req, np.ones(look)])
    gmin = req.copy()
    for k in range(1, look + 1):
        gmin = np.minimum(gmin, padded[k: k + nb])
    coef = math.exp(-block / (release_ms * 0.001 * SR))
    out = np.empty(nb)
    cur = 1.0
    for i in range(nb):
        tgt = gmin[i]
        if tgt < cur:
            cur = tgt
        else:
            cur = tgt + (cur - tgt) * coef
        out[i] = cur
    centers = np.arange(nb) * block + block * 0.5
    gain = np.interp(np.arange(n), centers, out, left=out[0], right=out[-1])
    return L * gain, R * gain, float(out.min()), int(np.sum(gmin < 0.999))


def master_mix(mixL, mixR, target_rms_db=-13.2, ceiling=0.885, verbose=True):
    N_ = len(mixL)
    # 0) 立体声宽度 (M/S, 单声道兼容)
    mid0 = 0.5 * (mixL + mixR)
    side0 = 0.5 * (mixL - mixR) * 1.18
    mixL = mid0 + side0
    mixR = mid0 - side0
    # 1) 低频清理 + 中低频补厚度 + 轻微空气感
    def eq_master(f):
        return (bq_mag(f, "hp", 34, 0.7)
                * bq_mag(f, "ls", 90, 0.7, -1.6)
                * bq_mag(f, "peak", 340, 0.8, 1.6)
                * bq_mag(f, "peak", 2500, 0.9, -0.8)
                * bq_mag(f, "hs", 9500, 0.7, 1.8))
    eqL = fftfilt(mixL, eq_master)
    eqR = fftfilt(mixR, eq_master)
    # 2) 预归一化到目标 RMS
    raw_rms = math.sqrt(0.5 * (np.mean(eqL ** 2) + np.mean(eqR ** 2)))
    pre = 10.0 ** (target_rms_db / 20.0) / max(raw_rms, 1e-9)
    L1 = eqL * pre
    R1 = eqR * pre
    # 3) 总线压缩（glue）
    thresh = target_rms_db + 1.8
    L2, R2, gr_min, gr_mean = bus_compress(L1, R1, thresh, ratio=2.0)
    # 4) 压缩后恢复目标响度
    post_rms = math.sqrt(0.5 * (np.mean(L2 ** 2) + np.mean(R2 ** 2)))
    g2 = 10.0 ** (target_rms_db / 20.0) / max(post_rms, 1e-9)
    L3 = L2 * g2
    R3 = R2 * g2
    # 4.5) 软削波（膝点 ceiling*0.84），把最高瞬态柔和压进天花板内
    knee = ceiling * 0.84
    def softclip(x):
        ax = np.abs(x)
        m = ax > knee
        y = x.copy()
        if np.any(m):
            y[m] = np.sign(x[m]) * (knee + (ceiling - knee) * np.tanh((ax[m] - knee) / (ceiling - knee)))
        return y
    L3 = softclip(L3)
    R3 = softclip(R3)
    # 5) 峰值限幅（兜底）
    L4, R4, lim_min, lim_blocks = limiter(L3, R3, ceiling=ceiling)
    # 精确封顶
    pk = max(float(np.max(np.abs(L4))), float(np.max(np.abs(R4))))
    if pk > ceiling:
        L4 *= ceiling / pk
        R4 *= ceiling / pk
    # 6) 首尾淡入淡出（尾部 0.9s 收到 0）
    fin = int(0.004 * SR)
    L4[:fin] *= np.linspace(0, 1, fin)
    R4[:fin] *= np.linspace(0, 1, fin)
    i_end = int(round(MUSIC_END * SR))
    fo = int(0.95 * SR)
    ramp = np.linspace(1, 0, fo) ** 1.6
    L4[i_end - fo:i_end] *= ramp
    R4[i_end - fo:i_end] *= ramp
    L4[i_end:] = 0.0
    R4[i_end:] = 0.0
    if verbose:
        pre_pk = max(float(np.max(np.abs(L3))), float(np.max(np.abs(R3))))
        print("[master] pre_gain %.3f dB | comp GR min %.2f dB mean %.2f dB | pre-limit peak %.2f dBFS | limiter min %.3f, %d blocks"
              % (db(pre), gr_min, gr_mean, db(pre_pk), lim_min, lim_blocks))
        print("[master] final peak %.2f dBFS | RMS %.2f dBFS" % (db(max(np.max(np.abs(L4)), np.max(np.abs(R4)))), db(rms(np.concatenate([L4, R4])))))
    return L4, R4


def write_wav(path, L, R, bits=16, dither=True):
    x = np.stack([L, R], axis=1)
    if dither:
        rng = np.random.default_rng(20260101)
        d = (rng.random(x.shape) - rng.random(x.shape)) / 32768.0
        x = x + d
    y = np.clip(np.round(x * 32767.0), -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(y.tobytes())
    return os.path.getsize(path)


def write_wav_mono(path, x, peak_db=-2.0):
    pk = float(np.max(np.abs(x)))
    if pk > 1e-9:
        x = x / pk * (10.0 ** (peak_db / 20.0))
    y = np.clip(np.round(x * 32767.0), -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(y.tobytes())
    return os.path.getsize(path)


def encode_mp3(L, R, path, mode="cbr", bitrate="128k", q=3):
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    raw = np.stack([L, R], axis=1).astype("<f4").tobytes()
    tmp = tempfile.NamedTemporaryFile(suffix=".f32", delete=False)
    tmp.write(raw)
    tmp.close()
    cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", tmp.name,
           "-codec:a", "libmp3lame", "-ar", str(SR), "-ac", "2"]
    if mode == "cbr":
        cmd += ["-b:a", bitrate]
    else:
        cmd += ["-q:a", str(q)]
    cmd += ["-map_metadata", "-1", "-id3v2_version", "0", path]
    subprocess.run(cmd, check=True)
    os.unlink(tmp.name)
    return os.path.getsize(path)


def decode_audio_to_float(path, sr=SR):
    """ffmpeg 解码任意音频为 float32 立体声 numpy (2, n)。"""
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [ff, "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(sr), "-"]
    out = subprocess.run(cmd, check=True, stdout=subprocess.PIPE).stdout
    a = np.frombuffer(out, dtype="<f4").reshape(-1, 2)
    return a[:, 0].astype(np.float64), a[:, 1].astype(np.float64)


def run_music_export(verbose=True):
    mixL, mixR, buses, gains, cues = render_music(verbose=verbose)
    L, R = master_mix(mixL, mixR, target_rms_db=-16.2, ceiling=0.82, verbose=verbose)
    wav_path = os.path.join(HERE, "theme.wav")
    size_wav = write_wav(wav_path, L, R)
    # 先试 CBR 128k；若明显小于 1.55MB 可升级 160k（由 self_check 决定最终保留）
    mp3_path = os.path.join(HERE, "theme.mp3")
    size_mp3 = encode_mp3(L, R, mp3_path, mode="cbr", bitrate="128k")
    if verbose:
        print("[export] theme.wav %.2f MB | theme.mp3(128k CBR) %.2f MB" % (size_wav / 1e6, size_mp3 / 1e6))
    return L, R, cues, size_wav, size_mp3



# ---------------------------------------------------------------------------
# 谱面（GDD §6.1 段落 + beatmap_spec §6 参考谱面 157 音符；ms 制）
# ---------------------------------------------------------------------------
ITEM_TYPE = {"ribs": "chop", "head": "chop", "fish": "chop",
             "leg": "hold", "tail": "hold", "sausage": "hold",
             "chicken": "flip", "duck": "flip", "goose": "flip"}
ITEM_LANE = {"ribs": 0, "leg": 0, "chicken": 0,
             "head": 1, "tail": 1, "duck": 1,
             "fish": 2, "sausage": 2, "goose": 2}

# (beat, type, item, dur_beats) —— 157 音符，逐条对应 docs/v2/beatmap_spec.md §6
REF_CHART = [
    (8, "chop", "ribs", 0), (10, "chop", "ribs", 0), (12, "chop", "head", 0), (14, "chop", "fish", 0),
    (16, "chop", "head", 0), (17, "chop", "fish", 0), (18, "chop", "ribs", 0), (19, "chop", "head", 0),
    (20, "chop", "fish", 0), (21, "chop", "ribs", 0), (22, "chop", "head", 0), (23, "chop", "fish", 0),
    (24, "chop", "ribs", 0), (25, "chop", "head", 0), (26, "chop", "fish", 0), (27, "chop", "ribs", 0),
    (28, "hold", "sausage", 2), (31, "chop", "ribs", 0),
    (32, "chop", "ribs", 0), (33, "flip", "chicken", 0), (34, "chop", "head", 0), (35, "flip", "duck", 0),
    (36, "chop", "fish", 0), (37, "chop", "ribs", 0), (38, "flip", "goose", 0), (39, "chop", "head", 0),
    (40, "chop", "ribs", 0), (41, "chop", "fish", 0), (42, "hold", "tail", 2),
    (44.5, "chop", "ribs", 0), (45, "hold", "leg", 2), (47.5, "chop", "head", 0),
    (48, "chop", "ribs", 0), (49, "chop", "head", 0), (50, "chop", "fish", 0), (51, "flip", "chicken", 0),
    (52, "chop", "ribs", 0), (53, "hold", "leg", 3),
    (56.5, "chop", "head", 0), (57.5, "chop", "ribs", 0), (58.5, "flip", "duck", 0), (59.5, "chop", "fish", 0),
    (60, "chop", "ribs", 0), (61, "chop", "head", 0), (62, "hold", "sausage", 2),
    (64.5, "chop", "fish", 0), (65.5, "chop", "ribs", 0), (66.5, "chop", "head", 0), (67.5, "flip", "goose", 0),
    (68.5, "chop", "ribs", 0), (69.5, "chop", "head", 0), (70, "chop", "fish", 0), (70.5, "chop", "ribs", 0), (71.5, "flip", "chicken", 0),
    (72.5, "chop", "head", 0), (73, "hold", "tail", 2), (75.5, "chop", "fish", 0),
    (76.5, "chop", "ribs", 0), (77.5, "chop", "head", 0), (78, "chop", "ribs", 0), (79, "chop", "head", 0), (79.5, "chop", "fish", 0),
    (80, "chop", "ribs", 0), (81, "chop", "head", 0), (82, "chop", "fish", 0), (82.5, "chop", "ribs", 0), (83.5, "flip", "chicken", 0),
    (84.5, "chop", "head", 0), (85.5, "chop", "ribs", 0), (86.5, "chop", "fish", 0), (87, "chop", "head", 0), (87.5, "chop", "ribs", 0),
    (88.5, "chop", "fish", 0), (89.5, "chop", "ribs", 0), (90, "hold", "sausage", 2),
    (92.5, "chop", "head", 0), (93.5, "chop", "fish", 0), (94.5, "chop", "ribs", 0), (95.5, "flip", "duck", 0),
    (96.5, "chop", "head", 0), (97.5, "chop", "ribs", 0), (98.5, "chop", "fish", 0), (99.5, "flip", "goose", 0),
    (100.5, "chop", "ribs", 0), (101.5, "chop", "fish", 0), (102, "hold", "leg", 2),
    (104.5, "chop", "head", 0), (105.5, "chop", "ribs", 0), (106.5, "chop", "fish", 0), (107, "chop", "head", 0), (107.5, "chop", "ribs", 0),
    (108.5, "chop", "fish", 0), (109.5, "chop", "head", 0), (110, "hold", "tail", 2),
    (112.5, "chop", "ribs", 0), (113.5, "chop", "head", 0), (114.5, "flip", "chicken", 0), (115.5, "chop", "fish", 0),
    (116.5, "chop", "ribs", 0), (117.5, "chop", "head", 0), (118, "chop", "fish", 0), (118.5, "chop", "ribs", 0), (119.5, "chop", "head", 0),
    (120, "chop", "fish", 0), (121, "chop", "ribs", 0), (122, "flip", "goose", 0), (123, "chop", "head", 0), (123.5, "chop", "ribs", 0),
    (124, "chop", "fish", 0), (125, "chop", "head", 0), (126, "chop", "ribs", 0), (126.5, "chop", "fish", 0), (127.5, "chop", "head", 0),
    (128, "chop", "ribs", 0), (129, "chop", "fish", 0), (130, "chop", "head", 0), (130.5, "chop", "ribs", 0), (131.5, "flip", "duck", 0),
    (132.5, "chop", "fish", 0), (133.5, "chop", "head", 0), (134, "hold", "sausage", 2),
    (136.5, "chop", "ribs", 0), (137.5, "chop", "fish", 0), (138.5, "flip", "chicken", 0), (139.5, "chop", "head", 0),
    (140, "chop", "ribs", 0), (140.5, "chop", "fish", 0), (141.5, "chop", "head", 0), (142.5, "flip", "duck", 0), (143.5, "chop", "ribs", 0),
    (144, "hold", "leg", 4),
    (148.5, "chop", "head", 0), (149.5, "chop", "ribs", 0), (150.5, "flip", "goose", 0), (151.5, "chop", "fish", 0),
    (152, "chop", "ribs", 0), (153, "chop", "head", 0), (153.5, "chop", "fish", 0), (154.5, "chop", "ribs", 0), (155.5, "flip", "chicken", 0),
    (156.5, "chop", "head", 0), (157.5, "chop", "ribs", 0), (158.5, "chop", "fish", 0), (159, "chop", "head", 0), (159.5, "chop", "ribs", 0),
    (160, "chop", "ribs", 0), (161, "chop", "head", 0), (162, "chop", "fish", 0), (163, "flip", "goose", 0),
    (164, "chop", "ribs", 0), (165, "chop", "head", 0), (166, "hold", "tail", 2),
    (168.5, "chop", "fish", 0), (169.5, "chop", "ribs", 0), (170.5, "chop", "head", 0), (171.5, "chop", "fish", 0),
    (172, "chop", "ribs", 0),
]
ACCENT_BEATS = {80, 128, 152, 160, 172}
BEAT_MS = BEAT * 1000.0  # 468.75
SECTION_DEFS = [
    ("intro", "开灶", 0, 16), ("verse", "上桌", 16, 48), ("build", "熏火", 48, 80),
    ("drop_a", "九大碗·开席", 80, 112), ("drop_b", "九大碗·上菜", 112, 144),
    ("breathe", "回气", 144, 152), ("climax", "终爆", 152, 160), ("outro", "收尾", 160, 180),
]


def build_beatmap():
    notes = []
    for i, (beat, typ, item, durb) in enumerate(REF_CHART):
        assert ITEM_TYPE[item] == typ, (beat, item, typ)
        t_ms = round(beat * BEAT_MS)
        dur_ms = round(durb * BEAT_MS, 2) if durb else 0
        n = {"id": "n%03d" % (i + 1), "t": t_ms, "beat": beat, "type": typ, "item": item,
             "lane": ITEM_LANE[item], "dur": dur_ms}
        if typ == "flip":
            n["dir"] = "any"
        if typ == "hold":
            n["hold"] = {"beats": durb, "endMs": round(t_ms + dur_ms, 2), "cells": int(math.ceil(durb) - 1)}
        if beat in ACCENT_BEATS:
            n["accent"] = 1
        notes.append(n)
    sections = [{"id": sid, "name": name, "startMs": round(b0 * BEAT_MS, 2), "endMs": round(b1 * BEAT_MS, 2),
                 "startBeat": b0, "endBeat": b1} for sid, name, b0, b1 in SECTION_DEFS]
    return {"version": "2.0", "title": "腊味节拍", "bpm": 128, "timeSignature": "4/4", "offsetMs": 0,
            "durationMs": int(round(N / SR * 1000)), "approachMs": 937.5, "beats": 180,
            "sections": sections, "notes": notes}


def write_beatmap(verbose=True):
    bm = build_beatmap()
    txt = json.dumps(bm, ensure_ascii=False, indent=2)
    root = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
    paths = [os.path.join(root, "assets", "v2", "beatmap.json"), os.path.join(HERE, "beatmap_v2.json")]
    for path in paths:
        with open(path, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    if verbose:
        print("[beatmap] %d notes, %d sections -> %s" % (len(bm["notes"]), len(bm["sections"]), ", ".join(paths)))
    return bm


def validate_beatmap(bm):
    err = []
    notes = bm["notes"]
    if bm.get("version") != "2.0" or bm["bpm"] != 128 or bm["timeSignature"] != "4/4":
        err.append("V1 header")
    secs = bm["sections"]
    if [s["id"] for s in secs] != ["intro", "verse", "build", "drop_a", "drop_b", "breathe", "climax", "outro"]:
        err.append("V12 section ids")
    prev_end = 0
    for s in secs:
        if s["startBeat"] != prev_end: err.append("V12 gap " + s["id"])
        if abs(s["startMs"] - s["startBeat"] * BEAT_MS) > 0.01 or abs(s["endMs"] - s["endBeat"] * BEAT_MS) > 0.01:
            err.append("V12 time " + s["id"])
        prev_end = s["endBeat"]
    if prev_end != bm["beats"]: err.append("V12 end")
    def sec_of(b):
        for s in secs:
            if s["startBeat"] <= b < s["endBeat"]: return s["id"]
        return None
    prev_t = -1
    for i, n in enumerate(notes):
        b, typ, item, lane = n["beat"], n["type"], n["item"], n["lane"]
        if abs(b * 2 - round(b * 2)) > 1e-9: err.append("V2 16th %s" % b)
        if abs(n["t"] - b * BEAT_MS) > 1.0: err.append("t mismatch %s" % b)
        if n["t"] <= prev_t: err.append("V3 order %s" % b)
        prev_t = n["t"]
        if i > 0 and b - notes[i - 1]["beat"] < 0.5 - 1e-9: err.append("V4 gap %s" % b)
        if ITEM_TYPE.get(item) != typ: err.append("V10 type/item %s" % b)
        if ITEM_LANE.get(item) != lane: err.append("V10 lane %s" % b)
        if typ != "hold" and n["dur"] != 0: err.append("V10 dur %s" % b)
        if typ == "hold" and not (1.5 <= n["dur"] / BEAT_MS <= 4.0 + 1e-6): err.append("V6 hold %s" % b)
        if sec_of(b) is None: err.append("V11 section %s" % b)
        if typ == "hold":
            t_end = b + n["dur"] / BEAT_MS
            nxt = notes[i + 1]["beat"] if i + 1 < len(notes) else 1e9
            if nxt < t_end + 0.5 - 1e-6: err.append("V7 hold overlap %s" % b)
        if typ == "flip":
            if i > 0 and b - notes[i - 1]["beat"] < 0.75 - 1e-9: err.append("V5 flip prev %s" % b)
            if i + 1 < len(notes) and notes[i + 1]["beat"] - b < 0.75 - 1e-9: err.append("V5 flip next %s" % b)
    run = 1
    for i in range(1, len(notes)):
        if abs(notes[i]["beat"] - notes[i - 1]["beat"] - 0.5) < 1e-9:
            run += 1
            if run > 4: err.append("V8 run>4 %s" % notes[i]["beat"])
        else:
            run = 1
    i = 0
    while i < len(notes):
        j = i
        while j + 1 < len(notes) and abs(notes[j + 1]["beat"] - notes[j]["beat"] - 0.5) < 1e-9: j += 1
        if j > i and j + 1 < len(notes) and notes[j + 1]["beat"] - notes[j]["beat"] < 1.0 - 1e-9:
            err.append("V8 breath %s" % notes[j]["beat"])
        i = j + 1
    for n in notes:
        c4 = sum(1 for m in notes if n["beat"] <= m["beat"] < n["beat"] + 4)
        c8 = sum(1 for m in notes if n["beat"] <= m["beat"] < n["beat"] + 8)
        if c4 > 8: err.append("V9 4beat %s" % n["beat"])
        if c8 > 14: err.append("V9 8beat %s" % n["beat"])
    if notes[0]["beat"] < 8: err.append("V11 first<8")
    if notes[-1]["beat"] > 172: err.append("V11 last>172")
    if [(n["beat"], n["type"], n["item"]) for n in notes[:4]] != [(8, "chop", "ribs"), (10, "chop", "ribs"), (12, "chop", "head"), (14, "chop", "fish")]:
        err.append("V13 first4")
    cnt, early = {}, set()
    types = [n["type"] for n in notes]
    for n in notes:
        cnt[n["item"]] = cnt.get(n["item"], 0) + 1
        if n["beat"] <= 48: early.add(n["item"])
    if len(cnt) != 9 or min(cnt.values()) < 4: err.append("V14 item counts")
    if len(early) != 9: err.append("V14 early items %s" % (set(ITEM_TYPE) - early))
    if bm["notes"][-1]["beat"] != 172: err.append("V11 last!=172")
    if bm["notes"][-1]["t"] != 80625: err.append("last t")
    stats = {"notes": len(notes), "chop": types.count("chop"), "hold": types.count("hold"), "flip": types.count("flip"),
             "items": cnt, "first_t": notes[0]["t"], "last_t": notes[-1]["t"],
             "hold_cells": sum(n["hold"]["cells"] for n in notes if n["type"] == "hold"),
             "per_section": {}, "max_run_8th": 0}
    for s in secs:
        ns = [n for n in notes if s["startBeat"] <= n["beat"] < s["endBeat"]]
        stats["per_section"][s["id"]] = {
            "notes": len(ns), "chop": sum(1 for n in ns if n["type"] == "chop"),
            "hold": sum(1 for n in ns if n["type"] == "hold"), "flip": sum(1 for n in ns if n["type"] == "flip"),
            "density": round(len(ns) / ((s["endMs"] - s["startMs"]) / 1000.0), 2),
        }
    run = 1; best = 1
    for i in range(1, len(notes)):
        if abs(notes[i]["beat"] - notes[i - 1]["beat"] - 0.5) < 1e-9:
            run += 1; best = max(best, run)
        else:
            run = 1
    stats["max_run_8th"] = best
    return err, stats


# ---------------------------------------------------------------------------
# SFX（GDD §10.4 命名；mono 22.05k mp3 48–64kbps，每个 ≤24KB）
# ---------------------------------------------------------------------------
SFX_SR = 22050


def _ff(x, gain_fn):
    n = len(x)
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SFX_SR)
    return np.fft.irfft(X * gain_fn(f), n)


def _bell(freqs, dur, decay=0.04, seed=0):
    n = int(dur * SFX_SR)
    t = np.arange(n) / SFX_SR
    rng = np.random.default_rng(7000 + seed)
    y = np.zeros(n)
    for k, f in enumerate(freqs):
        y += (1.0 / (1.0 + 0.6 * k)) * np.sin(2 * np.pi * f * t + rng.random() * 6.28) * np.exp(-t / (decay * (1 - 0.15 * k)))
    return y * (1 - np.exp(-t / 0.0012))


def _sweep(f0, f1, dur, decay, attack=0.004):
    n = int(dur * SFX_SR)
    t = np.arange(n) / SFX_SR
    f = f1 + (f0 - f1) * np.exp(-t / (dur * 0.35))
    return np.sin(2 * np.pi * np.cumsum(f) / SFX_SR) * (1 - np.exp(-t / attack)) * np.exp(-t / decay)


def _noise(dur, seed=0):
    return np.random.default_rng(8000 + seed).standard_normal(int(dur * SFX_SR))


def _gong22(f0=160.0, dur=0.6, seed=17, bright=1.0):
    n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    rng = np.random.default_rng(seed)
    ph = 2 * np.pi * f0 * np.cumsum(1.0 + 0.015 * np.exp(-t / 0.12)) / SFX_SR
    ratios = [1.0, 1.48, 2.02, 2.47, 3.05, 3.72, 4.41, 5.13, 6.02, 7.10, 8.35, 9.80, 11.6, 13.7, 16.2, 19.3]
    y = np.zeros(n)
    for i, r in enumerate(ratios):
        amp = (1.0 / (r ** 0.78)) * (0.6 + 0.8 * rng.random()) * (bright if r > 4 else 1.0)
        tau = max(0.55 / (r ** 0.5), 0.02)
        atk = 0.001 + 0.05 * (r / 19.3) ** 1.5
        env = (1 - np.exp(-t / atk)) * np.exp(-t / tau)
        y += amp * env * np.sin(r * ph * (1 + (0.005 if r < 7 else 0.0) * (1 if i % 2 else -1)) + rng.random() * 6.28)
    shim = _ff(rng.standard_normal(n), lambda f: bq_mag(f, "hp", 2600, 0.8) * bq_mag(f, "lp", 9000, 0.7))
    shim *= (1 - np.exp(-t / 0.015)) * np.exp(-t / 0.22)
    y = y / max(np.max(np.abs(y)), 1e-9) + 0.15 * shim / max(np.max(np.abs(shim)), 1e-9)
    y += 0.22 * np.sin(2 * np.pi * f0 * 0.36 * t) * np.exp(-t / 0.16)
    y = _ff(y, lambda f: bq_mag(f, "hp", 45, 0.7) * bq_mag(f, "lp", 10000, 0.7))
    fade_edges(y, 0.0, min(0.12, dur * 0.25))
    return y / np.max(np.abs(y))


def _downsample(y, target_sr):
    idx = np.linspace(0, len(y) - 1, int(round(len(y) / SR * target_sr)))
    return np.interp(idx, np.arange(len(y)), y)


def build_sfx():
    out = []
    def norm(x, peak_db):
        pk = float(np.max(np.abs(x)))
        return x / pk * (10.0 ** (peak_db / 20.0)) if pk > 1e-9 else x

    # 1 hit_tianyi 130ms：清脆刀风 + 五声高频点缀 (D6/A6/D7/A7)
    dur = 0.13; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _bell([1174.66, 1760.0, 2349.32, 3520.0], dur, 0.035, 1); y /= np.max(np.abs(y))
    wh = _noise(dur, 1) * np.exp(-t / 0.012) * (1 - np.exp(-t / 0.0008))
    wh = _ff(wh, lambda f: bq_mag(f, "hp", 2600, 0.8) * bq_mag(f, "lp", 10000, 0.7))
    y = 0.72 * y + 0.42 * wh / max(np.max(np.abs(wh)), 1e-9) + 0.16 * _sweep(4200, 1400, dur, 0.022, 0.002)
    fade_edges(y, 0.0, 0.02)
    out.append(("hit_tianyi", norm(y, -5.5), -5.5, "64k"))

    # 2 hit_bashi 120ms
    dur = 0.12; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _bell([880.0, 1174.66, 1760.0], dur, 0.035, 2); y /= np.max(np.abs(y))
    wh = _ff(_noise(dur, 2) * np.exp(-t / 0.010), lambda f: bq_mag(f, "hp", 1800, 0.8) * bq_mag(f, "lp", 7500, 0.7))
    y = 0.72 * y + 0.35 * wh / max(np.max(np.abs(wh)), 1e-9) + 0.10 * _sweep(3000, 1100, dur, 0.02, 0.002)
    fade_edges(y, 0.0, 0.02)
    out.append(("hit_bashi", norm(y, -6.5), -6.5, "64k"))

    # 3 hit_yaode 110ms
    dur = 0.11; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _bell([880.0, 1318.51], dur, 0.028, 3); y /= np.max(np.abs(y))
    wh = _ff(_noise(dur, 3) * np.exp(-t / 0.008), lambda f: bq_mag(f, "hp", 1200, 0.8) * bq_mag(f, "lp", 5000, 0.7))
    y = 0.75 * y + 0.25 * wh / max(np.max(np.abs(wh)), 1e-9)
    fade_edges(y, 0.0, 0.02)
    out.append(("hit_yaode", norm(y, -7.5), -7.5, "64k"))

    # 4 hold_start 170ms：入油“咕噜”+ 起音
    dur = 0.17; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _sweep(320, 640, dur, 0.075, 0.006) + 0.5 * _sweep(470, 900, dur, 0.05, 0.004)
    y *= 1.0 + 0.4 * np.sin(2 * np.pi * 36 * t)
    siz = _ff(_noise(dur, 4), lambda f: bq_mag(f, "hp", 3200, 0.8) * bq_mag(f, "lp", 9000, 0.7))
    siz *= (1 - np.exp(-t / 0.02)) * np.exp(-t / 0.09)
    y = 0.72 * y / max(np.max(np.abs(y)), 1e-9) + 0.28 * siz / max(np.max(np.abs(siz)), 1e-9)
    fade_edges(y, 0.0, 0.03)
    out.append(("hold_start", norm(y, -7.5), -7.5, "64k"))

    # 5 hold_cell 70ms：每拍“滋”小点（低音量）
    dur = 0.07; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _ff(_noise(dur, 5), lambda f: bq_mag(f, "hp", 4200, 0.9) * bq_mag(f, "peak", 6800, 1.0, 4.0) * bq_mag(f, "lp", 10500, 0.7))
    y *= (1 - np.exp(-t / 0.001)) * np.exp(-t / 0.016)
    y += 0.25 * np.sin(2 * np.pi * 1567.98 * t) * np.exp(-t / 0.012)
    fade_edges(y, 0.0, 0.01)
    out.append(("hold_cell", norm(y, -13.0), -13.0, "48k"))

    # 6 hold_end 170ms：尾判“叮/收刀”
    dur = 0.17; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _bell([1567.98, 2349.32, 3520.0], dur, 0.045, 6); y /= np.max(np.abs(y))
    wh = _ff(_noise(dur, 6), lambda f: bq_mag(f, "hp", 3000, 0.8) * bq_mag(f, "lp", 9000, 0.7)) * np.exp(-t / 0.02)
    y = 0.76 * y + 0.24 * wh / max(np.max(np.abs(wh)), 1e-9)
    fade_edges(y, 0.0, 0.03)
    out.append(("hold_end", norm(y, -6.5), -6.5, "64k"))

    # 7 flip 170ms：“刷——”
    dur = 0.17; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    wh = _downsample(make_whoosh(0.17, seed=9, f_lo=1600, f_hi=8000), SFX_SR)[:n]
    wh = np.pad(wh, (0, max(0, n - len(wh))))
    y = 0.82 * wh / max(np.max(np.abs(wh)), 1e-9) + 0.28 * _sweep(1900, 900, dur, 0.055, 0.006) * np.exp(-t / 0.08)
    fade_edges(y, 0.0, 0.02)
    out.append(("flip", norm(y, -6.5), -6.5, "64k"))

    # 8 miss 190ms：低沉“噗”/泄气
    dur = 0.19; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = _sweep(175, 82, dur, 0.06, 0.005)
    puff = _ff(_noise(dur, 8), lambda f: bq_mag(f, "lp", 650, 0.8) * bq_mag(f, "hp", 90, 0.7)) * np.exp(-t / 0.055) * (1 - np.exp(-t / 0.004))
    y = 0.62 * y / max(np.max(np.abs(y)), 1e-9) + 0.6 * puff / max(np.max(np.abs(puff)), 1e-9)
    y = _ff(y, lambda f: bq_mag(f, "lp", 2200, 0.7))
    fade_edges(y, 0.0, 0.03)
    out.append(("miss", norm(y, -7.5), -7.5, "64k"))

    # 9 stove_out 800ms：蒸汽焖灭 + 闷锣
    dur = 0.80; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    steam = _ff(_noise(dur, 9), lambda f: bq_mag(f, "hp", 1800, 0.7) * bq_mag(f, "lp", 7000, 0.7))
    steam *= np.clip(t / 0.08, 0, 1) * np.exp(-t / 0.20) * (0.85 + 0.15 * np.sin(2 * np.pi * 3 * t))
    y = 0.52 * _gong22(108.0, dur, 19, 0.45) + 0.55 * steam / max(np.max(np.abs(steam)), 1e-9)
    y = _ff(y, lambda f: bq_mag(f, "lp", 3800, 0.7))
    fade_edges(y, 0.0, 0.08)
    out.append(("stove_out", norm(y, -5.5), -5.5, "64k"))

    # 10 combo 150ms：“叮铃”
    dur = 0.15; n = int(dur * SFX_SR)
    y = np.zeros(n)
    for k, (d, fs) in enumerate(((0.0, [2093.0, 3135.96, 4186.0]), (0.035, [2349.32, 3520.0]), (0.07, [2637.02, 3951.0]))):
        seg = _bell(fs, dur, 0.035, 10 + k)
        i = int(d * SFX_SR); j = min(n, i + len(seg)); y[i:j] += seg[: j - i] * (0.85 - 0.18 * k)
    fade_edges(y, 0.0, 0.02)
    out.append(("combo", norm(y, -7.5), -7.5, "64k"))

    # 11 drop_gong 600ms：开碗大锣/炮响
    y = _gong22(158.0, 0.60, 170, 1.15)
    c22 = _downsample(make_firecracker(0.30, count=10, seed=31), SFX_SR)
    n = int(0.60 * SFX_SR)
    y[: min(n, len(c22))] += 0.30 * c22[: min(n, len(c22))]
    fade_edges(y, 0.0, 0.06)
    out.append(("drop_gong", norm(y, -3.0), -3.0, "64k"))

    # 12 count 110ms：3-2-1 木梆
    y = _downsample(make_mubang(f=1180.0, dur=0.125, seed=91), SFX_SR)[: int(0.11 * SFX_SR)]
    fade_edges(y, 0.0, 0.02)
    out.append(("count", norm(y, -6.0), -6.0, "64k"))

    # 13 ui_tap 70ms
    dur = 0.07; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = np.sin(2 * np.pi * 720 * t) * np.exp(-t / 0.012) + 0.4 * np.sin(2 * np.pi * 1440 * t) * np.exp(-t / 0.008)
    nz = _ff(_noise(dur, 13) * np.exp(-t / 0.003), lambda f: bq_mag(f, "hp", 2000, 0.8))
    y = 0.8 * y + 0.25 * nz / max(np.max(np.abs(nz)), 1e-9)
    fade_edges(y, 0.0, 0.015)
    out.append(("ui_tap", norm(y, -9.0), -9.0, "48k"))

    # 14 firework 780ms：结算烟花
    dur = 0.78; n = int(dur * SFX_SR); t = np.arange(n) / SFX_SR
    y = np.zeros(n)
    wh = _sweep(700, 2600, 0.28, 0.4, 0.02) * np.linspace(0.2, 1.0, int(0.28 * SFX_SR))
    y[: len(wh)] += 0.18 * wh
    boom = _sweep(140, 48, 0.45, 0.12, 0.004)
    i0 = int(0.26 * SFX_SR); j0 = min(n, i0 + len(boom)); y[i0:j0] += 0.75 * boom[: j0 - i0]
    rng = np.random.default_rng(1414)
    for k in range(22):
        tt = 0.27 + (rng.random() ** 1.2) * 0.42
        i = int(tt * SFX_SR); L = int(0.03 * SFX_SR); tp = np.arange(L) / SFX_SR
        pop = _ff(rng.standard_normal(L) * np.exp(-tp / rng.uniform(0.002, 0.006)),
                  lambda f: bq_mag(f, "hp", 1800, 0.8) * bq_mag(f, "lp", 8500, 0.7))
        j = min(n, i + L)
        if j > i: y[i:j] += pop[: j - i] * rng.uniform(0.15, 0.42)
    spark = _bell([2093.0, 3135.96, 4186.0, 2793.83], 0.42, 0.11, 14) * 0.20
    i0 = int(0.32 * SFX_SR); j0 = min(n, i0 + len(spark)); y[i0:j0] += spark[: j0 - i0]
    fade_edges(y, 0.0, 0.12)
    out.append(("firework", norm(y, -4.0), -4.0, "64k"))

    # 15 record 480ms：新纪录小锣 + 上行五声铃
    dur = 0.48; n = int(dur * SFX_SR)
    g22 = _downsample(make_xiaoluo(f0=620.0, dur=0.5, seed=33), SFX_SR)[:n]
    g22 = np.pad(g22, (0, max(0, n - len(g22))))
    y = 0.55 * g22 / max(np.max(np.abs(g22)), 1e-9)
    for k, (d, fs) in enumerate(((0.0, [739.99, 1108.73]), (0.06, [880.0, 1318.51]), (0.12, [987.77, 1479.98]), (0.18, [1174.66, 1760.0]))):
        seg = _bell(fs, 0.30, 0.09, 20 + k)
        i = int(d * SFX_SR); j = min(n, i + len(seg)); y[i:j] += 0.34 * seg[: j - i]
    fade_edges(y, 0.0, 0.08)
    out.append(("record", norm(y, -5.5), -5.5, "64k"))
    return out


def run_sfx(verbose=True):
    os.makedirs(SFX_DIR, exist_ok=True)
    sfx_list = build_sfx()
    keep = {name + ".mp3" for name, *_ in sfx_list}
    for fn in os.listdir(SFX_DIR):
        if fn.lower().endswith((".mp3", ".wav")) and fn not in keep:
            try:
                os.remove(os.path.join(SFX_DIR, fn))
            except OSError:
                pass
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    total = 0
    report = []
    tmpdir = tempfile.mkdtemp(prefix="sfx_")
    for name, y, peak_db, br in sfx_list:
        wav_tmp = os.path.join(tmpdir, name + ".wav")
        x = np.clip(np.round(y * 32767.0), -32768, 32767).astype("<i2")
        with wave.open(wav_tmp, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SFX_SR); w.writeframes(x.tobytes())
        mp3_path = os.path.join(SFX_DIR, name + ".mp3")
        cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", wav_tmp, "-codec:a", "libmp3lame",
               "-ar", str(SFX_SR), "-ac", "1", "-b:a", br, "-map_metadata", "-1", "-id3v2_version", "0", mp3_path]
        subprocess.run(cmd, check=True)
        size = os.path.getsize(mp3_path)
        total += size
        report.append({"name": name, "file": "sfx/" + name + ".mp3", "bytes": size, "kbps": int(br[:-1]),
                       "srcMs": round(len(y) / SFX_SR * 1000.0, 1), "peakDb": peak_db})
        if verbose:
            print("[sfx] %-11s %5d B  %5.1f ms  %s kbps  peak %.1f dBFS" % (name, size, len(y) / SFX_SR * 1000.0, br, peak_db))
    import shutil
    shutil.rmtree(tmpdir, ignore_errors=True)
    if verbose:
        print("[sfx] total %d files, %.1f KB" % (len(sfx_list), total / 1024.0))
    return report


# ---------------------------------------------------------------------------
# 自检 / 分析报告
# ---------------------------------------------------------------------------
def _band_rms(x, lo, hi):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    X[(f < lo) | (f > hi)] = 0
    y = np.fft.irfft(X, len(x))
    return float(np.sqrt(np.mean(y ** 2)))


def approx_lufs(L, R):
    """近似 ITU-R BS.1770 积分响度（K 计权用幅频响应近似 + 400ms 块 + -70/-10 门限）。"""
    def kw(f):
        return bq_mag(f, "hp", 38.135, 0.5003) * bq_mag(f, "hs", 1681.97, 0.7072, 4.0)
    yl = fftfilt(L, kw)
    yr = fftfilt(R, kw)
    p = yl * yl + yr * yr
    blk = int(0.4 * SR); hop = int(0.1 * SR)
    cs = np.concatenate([[0.0], np.cumsum(p)])
    idx = np.arange(0, len(p) - blk, hop)
    e = (cs[idx + blk] - cs[idx]) / blk
    lj = -0.691 + 10.0 * np.log10(np.maximum(e, 1e-12))
    m = lj > -70.0
    if not np.any(m): return -99.0
    rel = -0.691 + 10.0 * np.log10(np.mean(e[m])) - 10.0
    m2 = m & (lj > rel)
    return float(-0.691 + 10.0 * np.log10(np.mean(e[m2])))


def detect_low_onsets(mono, fmax=160.0, thr_ratio=0.22, min_dist=0.14):
    low = fftfilt(mono, lambda f: bq_mag(f, "lp", fmax, 0.7) * bq_mag(f, "hp", 30, 0.7))
    env = moving_rms(low * low, int(0.008 * SR))
    # 平滑
    k = int(0.012 * SR)
    env = np.convolve(env, np.hanning(k) / np.hanning(k).sum(), mode="same")
    thr = thr_ratio * float(np.percentile(env, 99.9))
    d = np.diff(env, prepend=env[0])
    onsets = []
    n = len(env)
    i = int(0.05 * SR)
    md = int(min_dist * SR)
    while i < n - 1:
        if env[i] > thr and env[i] >= env[i - 1] and env[i] > env[i + 1]:
            # 取该峰前 25ms 内上升最陡点作为起音
            a = max(0, i - int(0.03 * SR)); b = min(n, i + int(0.012 * SR))
            k2 = a + int(np.argmax(d[a:b]))
            onsets.append(k2 / SR)
            i += md
        else:
            i += 1
    return np.array(onsets)


def verify_all(verbose=True):
    report = {"generatedBy": "assets/v2/music/gen_music.py", "bpm": BPM, "durationSec": DURATION}
    wav = os.path.join(HERE, "theme.wav")
    mp3 = os.path.join(HERE, "theme.mp3")
    L, R = decode_audio_to_float(wav)
    n = len(L)
    x = np.stack([L, R], axis=1)
    peak = max(float(np.max(np.abs(L))), float(np.max(np.abs(R))))
    rms_v = float(np.sqrt(np.mean(x ** 2)))
    clip = int(np.sum(np.abs(x) >= 0.9999))
    lufs = approx_lufs(L, R)
    report["file"] = {
        "wavBytes": os.path.getsize(wav), "mp3Bytes": os.path.getsize(mp3),
        "mp3Bitrate": "128kbps CBR", "sampleRate": SR, "channels": 2,
        "samples": n, "durationSec": round(n / SR, 4),
        "peakDbFS": round(db(peak), 2), "rmsDbFS": round(db(rms_v), 2),
        "approxLufs": round(lufs, 2), "crestDb": round(db(peak) - db(rms_v), 2),
        "clippedSamples": clip,
    }
    # 段落能量
    sec_tbl = []
    for key, cn, b0, b1 in SECTIONS:
        a = int(round(T(b0) * SR)); z = min(n, int(round(T(b1) * SR)))
        seg = x[a:z]
        r = float(np.sqrt(np.mean(seg ** 2))); p = float(np.max(np.abs(seg)))
        sec_tbl.append({"id": key, "name": cn, "startSec": round(T(b0), 4), "endSec": round(T(b1), 4),
                        "rmsDbFS": round(db(r), 2), "peakDbFS": round(db(p), 2),
                        "crestDb": round(db(p) - db(r), 1)})
    report["sections"] = sec_tbl
    # 每小节能量
    bar_rms = []
    for b in range(BARS):
        a = int(round(T(b) * SR)); z = min(n, int(round(T(b + 1) * SR)))
        seg = x[a:z]
        bar_rms.append(round(db(float(np.sqrt(np.mean(seg ** 2)))), 2))
    report["barRmsDbFS"] = bar_rms
    # 能量递增检查
    keys = [s["id"] for s in sec_tbl]
    rms_by = {s["id"]: s["rmsDbFS"] for s in sec_tbl}
    mono = 0.5 * (L + R)
    # 关键拍点能量/起音验证
    def local_db(t, pre=0.09, post=0.09, lo=None, hi=None):
        a = int((t - pre) * SR); b = int((t + post) * SR)
        a = max(0, a); b = min(n, b)
        seg = mono[a:b]
        if lo is not None:
            return db(_band_rms(seg, lo, hi))
        return db(float(np.sqrt(np.mean(seg ** 2))))
    anchors = {}
    for beat in (8, 10, 12, 14):
        t = beat * BEAT
        anchors["motif_beat_%d" % beat] = {
            "t": round(t, 4),
            "midBandJumpDb": round(local_db(t + 0.04, 0.08, 0.08, 250, 5000) - local_db(t - 0.05, 0.08, 0.04, 250, 5000), 2),
        }
    for beat, label in ((4, "count_1"), (5, "count_2"), (6, "count_3")):
        t = beat * BEAT
        anchors[label] = {"t": round(t, 4),
                          "highBandJumpDb": round(local_db(t + 0.03, 0.06, 0.05, 2000, 7000) - local_db(t - 0.04, 0.06, 0.03, 2000, 7000), 2)}
    for beat, label in ((80, "drop_open"), (144, "breathe_stop"), (152, "climax"), (160, "outro"), (172, "last_hit")):
        t = beat * BEAT
        anchors[label] = {
            "t": round(t, 4),
            "rmsBeforeDb": round(local_db(t - 0.06, 0.16, 0.02), 2),
            "rmsAfterDb": round(local_db(t + 0.06, 0.02, 0.18), 2),
            "jumpDb": round(local_db(t + 0.06, 0.02, 0.18) - local_db(t - 0.06, 0.16, 0.02), 2),
        }
    report["anchors"] = anchors
    # 起音对齐（低频鼓点 50% 上升沿 vs 拍点网格；4 分底鼓段）
    low = fftfilt(mono, lambda f: bq_mag(f, "lp", 140, 0.7) * bq_mag(f, "hp", 32, 0.7))
    env_l = moving_rms(low * low, int(0.008 * SR))
    align_secs = {}
    all_dev = []
    for name, beats in (("verse", range(17, 48)), ("build", range(49, 80)), ("drop_a", range(81, 112)), ("drop_b", range(113, 144))):
        devs = []
        for b in beats:
            t = b * BEAT
            i0 = int((t - 0.045) * SR); i1 = int((t + 0.06) * SR)
            seg = env_l[i0:i1]
            base = float(np.min(seg[:int(0.012 * SR)]))
            pk = float(np.max(seg))
            thr = base + 0.5 * (pk - base)
            idx = np.where(seg >= thr)[0]
            if len(idx):
                devs.append(((i0 + int(idx[0])) / SR - t) * 1000.0)
        d = np.abs(np.array(devs))
        all_dev.extend(devs)
        align_secs[name] = {"beats": len(devs), "medianSignedMs": round(float(np.median(devs)), 2),
                            "medianAbsMs": round(float(np.median(d)), 2), "p90AbsMs": round(float(np.percentile(d, 90)), 2),
                            "within15msPct": round(float(np.mean(d <= 15.0) * 100.0), 1)}
    ad = np.abs(np.array(all_dev))
    report["beatAlignment"] = {
        "method": "低频带(32-140Hz) 8ms 能量包络 50% 上升沿 vs 拍点网格（verse/build/drop_a/drop_b 的 4 分底鼓拍，每段跳过首拍避免前段余音）；包络窗本身带来约 +4~5ms 系统读数偏置",
        "perSection": align_secs,
        "beatsMeasured": int(len(all_dev)),
        "medianSignedMs": round(float(np.median(all_dev)), 2),
        "medianAbsMs": round(float(np.median(ad)), 2),
        "meanAbsMs": round(float(np.mean(ad)), 2),
        "p90AbsMs": round(float(np.percentile(ad, 90)), 2),
        "within10msPct": round(float(np.mean(ad <= 10.0) * 100.0), 1),
        "within15msPct": round(float(np.mean(ad <= 15.0) * 100.0), 1),
        "gridQuantization": "全部鼓点/音符落在 1/16 步长整数倍采样位置（误差 < 0.03 ms）",
    }
    # 频谱平衡
    def bands(seg):
        m = seg.mean(axis=1)
        X = np.abs(np.fft.rfft(m)) ** 2
        f = np.fft.rfftfreq(len(m), 1.0 / SR)
        edges = [0, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000, 22050]
        tot = X.sum()
        return {"%d-%dHz" % (edges[i], edges[i + 1]): round(float(10 * np.log10(max(X[(f >= edges[i]) & (f < edges[i + 1])].sum() / tot, 1e-12))), 2)
                for i in range(len(edges) - 1)}
    report["spectralBalanceDbRel"] = {"whole": bands(x),
                                      "verse": bands(x[int(T(4) * SR):int(T(12) * SR)]),
                                      "drop_b": bands(x[int(T(28) * SR):int(T(36) * SR)])}
    # 立体声
    mid = 0.5 * (L + R); side = 0.5 * (L - R)
    report["stereo"] = {
        "midRmsDbFS": round(db(float(np.sqrt(np.mean(mid ** 2)))), 2),
        "sideRmsDbFS": round(db(float(np.sqrt(np.mean(side ** 2)))), 2),
        "sideMinusMidDb": round(db(float(np.sqrt(np.mean(side ** 2)))) - db(float(np.sqrt(np.mean(mid ** 2)))), 2),
        "lrCorrelation": round(float(np.corrcoef(L, R)[0, 1]), 3),
        "monoFoldLossDb": round(db(float(np.sqrt(np.mean(mid ** 2)))) - db(rms_v), 2),
    }
    # MP3 对齐
    ml, mr = decode_audio_to_float(mp3)
    mlen = len(ml)
    # 互相关测前 8 秒偏移
    seg_l = 8 * SR
    a = mono[: min(seg_l, len(mono))]
    b = 0.5 * (ml + mr)
    am = a - a.mean(); bm = b - b.mean()
    nfft = 1 << int(math.ceil(math.log2(len(am) + len(bm))))
    cc = np.fft.irfft(np.fft.rfft(bm, nfft) * np.conj(np.fft.rfft(am, nfft)), nfft)
    max_lag = 4000
    lags = np.concatenate([np.arange(0, max_lag), np.arange(-max_lag, 0)])
    vals = np.concatenate([cc[:max_lag], cc[-max_lag:]])
    lag = int(lags[int(np.argmax(vals))])
    mp3_peak = max(float(np.max(np.abs(ml))), float(np.max(np.abs(mr))))
    mp3_rms = float(np.sqrt(np.mean(np.stack([ml, mr], 1) ** 2)))
    report["mp3"] = {
        "bytes": os.path.getsize(mp3), "decodedSamples": int(mlen), "decodedDurationSec": round(mlen / SR, 4),
        "durationDiffMs": round((mlen - n) / SR * 1000.0, 2),
        "lagVsWavSamples": lag, "lagVsWavMs": round(lag / SR * 1000.0, 2),
        "peakDbFS": round(db(mp3_peak), 2), "rmsDbFS": round(db(mp3_rms), 2),
    }
    # 谱面
    bm_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), "assets", "v2", "beatmap.json")
    with open(bm_path, "r", encoding="utf-8") as f:
        bm = json.load(f)
    errs, stats = validate_beatmap(bm)
    report["beatmap"] = {"path": "assets/v2/beatmap.json", "validationErrors": errs, "stats": stats,
                         "copy": "assets/v2/music/beatmap_v2.json"}
    # SFX
    sfx_files = sorted(fn for fn in os.listdir(SFX_DIR) if fn.endswith(".mp3"))
    lim_ms = {"hit_tianyi": 140, "hit_bashi": 140, "hit_yaode": 140, "hold_start": 180, "hold_cell": 80,
              "hold_end": 180, "flip": 180, "miss": 200, "combo": 160, "count": 120, "ui_tap": 80,
              "stove_out": 850, "drop_gong": 650, "firework": 850, "record": 550}
    sfx_rep = []
    total_b = 0
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    for fn in sfx_files:
        path = os.path.join(SFX_DIR, fn)
        size = os.path.getsize(path); total_b += size
        cmd = [ff, "-v", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", str(SFX_SR), "-"]
        raw = subprocess.run(cmd, check=True, stdout=subprocess.PIPE).stdout
        y = np.frombuffer(raw, dtype="<f4").astype(np.float64)
        above = np.where(np.abs(y) > 5e-4)[0]
        lead_ms = round(float(above[0]) / SFX_SR * 1000.0, 1) if len(above) else -1
        name = fn[:-4]
        sfx_rep.append({
            "name": name, "bytes": size, "maxAllowedBytes": 24576, "okSize": size <= 24576,
            "decodedMs": round(len(y) / SFX_SR * 1000.0, 1), "srcLimitMs": lim_ms.get(name),
            "okDuration": (len(y) / SFX_SR * 1000.0) <= lim_ms.get(name, 500) + 5,
            "decodedPeakDbFS": round(db(float(np.max(np.abs(y)))), 2),
            "decodedRmsDbFS": round(db(float(np.sqrt(np.mean(y ** 2)))), 2),
            "leadSilenceMs": lead_ms,
        })
    report["sfx"] = {"count": len(sfx_files), "totalBytes": total_b, "totalKB": round(total_b / 1024.0, 1),
                     "budgetKB": 200, "okTotal": total_b <= 200 * 1024, "files": sfx_rep}
    # 自检结论
    checks = {
        "peak<=-1dBFS": db(peak) <= -1.0 + 0.02,
        "noClip": clip == 0,
        "duration84.375": abs(n / SR - 84.375) < 0.005,
        "sectionsEnergyIncreasing_intro<verse<build<drop_a<drop_b": (rms_by["intro"] < rms_by["verse"] < rms_by["build"] < rms_by["drop_a"] < rms_by["drop_b"]),
        "climaxStrong": (rms_by["climax"] > rms_by["verse"] + 1.0),
        "breatheDrop": rms_by["breathe"] < rms_by["drop_b"] - 2.0,
        "mp3Lag<=5ms": abs(lag / SR * 1000.0) <= 5.0,
        "mp3Size<=1.6MB": os.path.getsize(mp3) <= 1_600_000,
        "beatmapValid": len(errs) == 0,
        "beatmap157": stats["notes"] == 157,
        "sfxCount15": len(sfx_files) == 15,
        "sfxAll<=24KB": all(s["okSize"] for s in sfx_rep),
        "sfxTotal<=200KB": total_b <= 200 * 1024,
        "sfxDurationsOk": all(s["okDuration"] for s in sfx_rep),
    }
    checks = {k: bool(v) for k, v in checks.items()}
    report["checks"] = checks
    report["allPass"] = bool(all(checks.values()))
    with open(os.path.join(HERE, "analysis_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2, default=lambda o: bool(o) if isinstance(o, np.bool_) else (float(o) if isinstance(o, np.floating) else (int(o) if isinstance(o, np.integer) else str(o))))
    if verbose:
        print("[verify] duration %.4fs | peak %.2f dBFS | RMS %.2f dBFS | ~LUFS %.2f | clipped %d" % (
            n / SR, db(peak), db(rms_v), lufs, clip))
        for s in sec_tbl:
            print("  %-8s %-8s %7.3f-%7.3fs  RMS %6.2f dBFS  peak %6.2f dBFS" % (s["id"], s["name"], s["startSec"], s["endSec"], s["rmsDbFS"], s["peakDbFS"]))
        print("[verify] beat alignment:", report["beatAlignment"])
        print("[verify] anchors:", {k: round(float(v.get("jumpDb", v.get("midBandJumpDb", v.get("highBandJumpDb")))), 2) for k, v in anchors.items()})
        print("[verify] stereo:", report["stereo"])
        print("[verify] mp3:", report["mp3"])
        print("[verify] beatmap errors:", errs)
        print("[verify] sfx: %d files, %.1f KB, max %d B" % (len(sfx_files), total_b / 1024.0, max(s["bytes"] for s in sfx_rep)))
        bad = [k for k, v in checks.items() if not v]
        print("[verify] checks:", "ALL PASS" if not bad else "FAIL: %s" % bad)
    return report


if __name__ == "__main__":
    t0 = time.time()
    args = sys.argv[1:]
    mode = args[0] if args else "all"
    if mode in ("all", "music"):
        run_music_export(verbose=True)
    if mode in ("all", "beatmap", "music"):
        bm = write_beatmap(verbose=True)
        errs, stats = validate_beatmap(bm)
        print("[beatmap] validate: %s | notes=%d chop=%d hold=%d flip=%d cells=%d maxRun8=%d" % (
            "OK" if not errs else ("FAIL " + "; ".join(errs[:8])), stats["notes"], stats["chop"], stats["hold"], stats["flip"],
            stats["hold_cells"], stats["max_run_8th"]))
    if mode in ("all", "sfx"):
        run_sfx(verbose=True)
    if mode in ("all", "verify"):
        verify_all(verbose=True)
    print("[done] %.1fs" % (time.time() - t0))


