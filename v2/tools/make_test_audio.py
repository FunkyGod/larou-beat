#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《腊味节拍》v2 · 阶段1 占位测试曲生成器（128 BPM · 8 小节 · 川味电子鼓点）

仅用于技术验证（WebAudio 解码 / 时钟 / 节拍对齐）。正式曲目由音乐家交付到
assets/v2/music/theme.mp3，构建脚本优先使用正式曲目，本文件产物只作 fallback。

输出: v2/fallback/test_128bpm.mp3
用法: python v2/tools/make_test_audio.py
"""
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "v2", "fallback")
OUT_MP3 = os.path.join(OUT_DIR, "test_128bpm.mp3")

SR = 44100
BPM = 128.0
BEAT = 60.0 / BPM
BARS = 8
BEATS = BARS * 4
DUR = BEATS * BEAT + 1.2  # 15.0s + 1.2s 尾音
N = int(round(DUR * SR))


def add(buf, start_s, sig, gain=1.0):
    i = int(round(start_s * SR))
    if i >= N:
        return
    j = min(N, i + len(sig))
    buf[i:j] += sig[: j - i] * gain


def env_exp(n, tau):
    t = np.arange(n) / SR
    return np.exp(-t / tau)


def kick():
    n = int(0.30 * SR)
    t = np.arange(n) / SR
    f = 48 + 90 * np.exp(-t / 0.035)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / 0.11)
    click = np.random.default_rng(1).standard_normal(n) * np.exp(-t / 0.003) * 0.35
    return body + click


def snare():
    rng = np.random.default_rng(2)
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    # 简单一阶高通
    hp = np.diff(noise, prepend=0.0)
    tone = np.sin(2 * np.pi * 185 * t) * 0.5
    return (hp * 0.55 + tone) * np.exp(-t / 0.06)


def hat(open_=False):
    rng = np.random.default_rng(3)
    n = int((0.16 if open_ else 0.05) * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    hp = np.diff(np.diff(noise, prepend=0.0), prepend=0.0)
    return hp * 0.32 * np.exp(-t / (0.045 if open_ else 0.012))


def gong(f0=196.0, dur=1.4):
    rng = np.random.default_rng(4)
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for k, (mult, amp, tau) in enumerate([(1.0, 0.55, 0.55), (1.51, 0.32, 0.4), (2.76, 0.22, 0.28), (4.07, 0.12, 0.18)]):
        sig += amp * np.sin(2 * np.pi * f0 * mult * t + rng.uniform(0, 6.28)) * np.exp(-t / tau)
    sig += rng.standard_normal(n) * np.exp(-t / 0.05) * 0.25
    return sig


def bass(freq, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    saw = 2 * ((t * freq) % 1.0) - 1
    sub = np.sin(2 * np.pi * freq * t)
    a = np.minimum(1.0, t / 0.008) * np.exp(-t / (dur * 0.9))
    return (0.55 * saw + 0.75 * sub) * a * 0.5


def suona(freq, dur, rng):
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.012 * np.sin(2 * np.pi * 6.2 * t)
    ph = 2 * np.pi * np.cumsum(freq * vib) / SR
    sig = 0.6 * np.sin(ph) + 0.25 * np.sin(2 * ph) + 0.16 * np.sin(3 * ph) + 0.08 * np.sin(4 * ph)
    a = np.minimum(1.0, t / 0.015) * np.minimum(1.0, (dur - t) / 0.03)
    return sig * a * 0.28


def main():
    rng = np.random.default_rng(7)
    mix = np.zeros(N)
    k, s, h, ho = kick(), snare(), hat(False), hat(True)

    # 五声音阶（A 小调/宫调感）：A1=55 C2=65.4 D2=73.4 E2=82.4 G2=98
    roots = [55.0, 55.0, 65.41, 73.42, 55.0, 82.41, 65.41, 73.42]
    for b in range(BEATS):
        t = b * BEAT
        bar = b // 4
        inbar = b % 4
        # 鼓：每拍底鼓；2/4 拍军鼓；八分踩镲
        add(mix, t, k, 0.95 if inbar in (0, 2) else 0.62)
        if inbar in (1, 3):
            add(mix, t, s, 0.55)
        add(mix, t, h, 0.5)
        add(mix, t + BEAT * 0.5, ho if (b % 8 == 7) else h, 0.42)
        # Bass 八分音符
        root = roots[bar % len(roots)]
        for off, mul in ((0.0, 1.0), (0.5, 1.5)):
            add(mix, t + off * BEAT, bass(root * mul, BEAT * 0.46), 0.62)
        # 小节头锣
        if inbar == 0:
            add(mix, t, gong(196.0 if bar % 2 == 0 else 246.9), 0.45)

    # 唢呐感主旋律（第 5–8 小节），五声音阶 A C D E G
    pent = [440.0, 523.25, 587.33, 659.25, 783.99, 880.0]
    phrase = [(0, 0, 1.0), (1, 2, 0.5), (1.5, 3, 0.5), (2, 2, 1.0), (3, 4, 0.5), (3.5, 3, 0.5),
              (4, 1, 1.0), (5, 0, 0.5), (5.5, 1, 0.5), (6, 2, 1.0), (7, 0, 0.75)]
    for bar in range(4, 8):
        base_b = bar * 4
        for (bo, pi, bd) in phrase:
            if (bar % 2 == 1) and bo >= 4:
                continue
            t = (base_b + bo) * BEAT
            add(mix, t, suona(pent[(pi + (bar % 2)) % len(pent)], bd * BEAT * 0.92, rng), 0.7)

    # 轻软限幅 + 归一化
    mix = np.tanh(mix * 1.1)
    peak = np.max(np.abs(mix)) or 1.0
    mix = mix / peak * 0.88
    # 立体声微展宽
    delay = int(0.0007 * SR)
    right = np.concatenate([np.zeros(delay), mix[:-delay]]) * 0.22 + mix * 0.78
    stereo = np.stack([mix, right], axis=1)
    pcm = np.clip(stereo * 32767.0, -32768, 32767).astype(np.int16)

    os.makedirs(OUT_DIR, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        wav = os.path.join(td, "test.wav")
        with wave.open(wav, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm.tobytes())
        import imageio_ffmpeg
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", wav,
               "-codec:a", "libmp3lame", "-b:a", "96k", "-ar", str(SR), "-ac", "2", OUT_MP3]
        subprocess.run(cmd, check=True)
    size = os.path.getsize(OUT_MP3)
    print("生成测试曲: %s  (%.2fs, %d BPM, %d 小节, %.1f KiB)" % (
        OUT_MP3, DUR, int(BPM), BARS, size / 1024.0))


if __name__ == "__main__":
    main()
