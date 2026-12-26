#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《腊味节拍》v2 · 内置后备谱面（beatmap_spec §6 参考谱面，157 音符）

正式谱面由音乐家交付到 assets/v2/beatmap.json（ms 制 canonical）。
本脚本生成的 v2/fallback/beatmap_ref.json 仅在正式谱面缺失时由 build.py 采用。
canonical: {version, bpm, offsetMs, durationMs, approachMs, beats, sections, notes}
notes: {id, t(ms), beat, type, item, lane, dur(ms), dir, accent}
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "v2", "fallback", "beatmap_ref.json")

BPM = 128.0
SPB = 60.0 / BPM
OFFSET_MS = 0.0
DURATION_MS = 84375.0
BEATS = 180

ITEM_INFO = {
    "ribs": ("chop", 0), "head": ("chop", 1), "fish": ("chop", 2),
    "leg": ("hold", 0), "tail": ("hold", 1), "sausage": ("hold", 2),
    "chicken": ("flip", 0), "duck": ("flip", 1), "goose": ("flip", 2),
}

SECTIONS = [
    ("intro", "开灶", 0, 16),
    ("verse", "上桌", 16, 32),
    ("build", "熏火", 48, 32),
    ("drop_a", "九大碗·开席", 80, 32),
    ("drop_b", "九大碗·上菜", 112, 32),
    ("breathe", "回气", 144, 8),
    ("climax", "终爆", 152, 8),
    ("outro", "收尾", 160, 20),
]

# 参考谱面骨架（拍位, 操作, 腊味, 持续拍数, accent）
ITEMS = [
    # intro
    (8, "chop", "ribs"), (10, "chop", "ribs"), (12, "chop", "head"), (14, "chop", "fish"),
    # verse
    (16, "chop", "head"), (17, "chop", "fish"), (18, "chop", "ribs"), (19, "chop", "head"),
    (20, "chop", "fish"), (21, "chop", "ribs"), (22, "chop", "head"), (23, "chop", "fish"),
    (24, "chop", "ribs"), (25, "chop", "head"), (26, "chop", "fish"), (27, "chop", "ribs"),
    (28, "hold", "sausage", 2), (31, "chop", "ribs"),
    (32, "chop", "ribs"), (33, "flip", "chicken"), (34, "chop", "head"), (35, "flip", "duck"),
    (36, "chop", "fish"), (37, "chop", "ribs"), (38, "flip", "goose"), (39, "chop", "head"),
    (40, "chop", "ribs"), (41, "chop", "fish"), (42, "hold", "tail", 2),
    (44.5, "chop", "ribs"), (45, "hold", "leg", 2), (47.5, "chop", "head"),
    # build
    (48, "chop", "ribs"), (49, "chop", "head"), (50, "chop", "fish"), (51, "flip", "chicken"),
    (52, "chop", "ribs"), (53, "hold", "leg", 3),
    (56.5, "chop", "head"), (57.5, "chop", "ribs"), (58.5, "flip", "duck"), (59.5, "chop", "fish"),
    (60, "chop", "ribs"), (61, "chop", "head"), (62, "hold", "sausage", 2),
    (64.5, "chop", "fish"), (65.5, "chop", "ribs"), (66.5, "chop", "head"), (67.5, "flip", "goose"),
    (68.5, "chop", "ribs"), (69.5, "chop", "head"), (70, "chop", "fish"), (70.5, "chop", "ribs"), (71.5, "flip", "chicken"),
    (72.5, "chop", "head"), (73, "hold", "tail", 2), (75.5, "chop", "fish"),
    (76.5, "chop", "ribs"), (77.5, "chop", "head"), (78, "chop", "ribs"), (79, "chop", "head"), (79.5, "chop", "fish"),
    # drop_a
    (80, "chop", "ribs", 0, 1), (81, "chop", "head"), (82, "chop", "fish"), (82.5, "chop", "ribs"), (83.5, "flip", "chicken"),
    (84.5, "chop", "head"), (85.5, "chop", "ribs"), (86.5, "chop", "fish"), (87, "chop", "head"), (87.5, "chop", "ribs"),
    (88.5, "chop", "fish"), (89.5, "chop", "ribs"), (90, "hold", "sausage", 2),
    (92.5, "chop", "head"), (93.5, "chop", "fish"), (94.5, "chop", "ribs"), (95.5, "flip", "duck"),
    (96.5, "chop", "head"), (97.5, "chop", "ribs"), (98.5, "chop", "fish"), (99.5, "flip", "goose"),
    (100.5, "chop", "ribs"), (101.5, "chop", "fish"), (102, "hold", "leg", 2),
    (104.5, "chop", "head"), (105.5, "chop", "ribs"), (106.5, "chop", "fish"), (107, "chop", "head"), (107.5, "chop", "ribs"),
    (108.5, "chop", "fish"), (109.5, "chop", "head"), (110, "hold", "tail", 2),
    # drop_b
    (112.5, "chop", "ribs"), (113.5, "chop", "head"), (114.5, "flip", "chicken"), (115.5, "chop", "fish"),
    (116.5, "chop", "ribs"), (117.5, "chop", "head"), (118, "chop", "fish"), (118.5, "chop", "ribs"), (119.5, "chop", "head"),
    (120, "chop", "fish"), (121, "chop", "ribs"), (122, "flip", "goose"), (123, "chop", "head"), (123.5, "chop", "ribs"),
    (124, "chop", "fish"), (125, "chop", "head"), (126, "chop", "ribs"), (126.5, "chop", "fish"), (127.5, "chop", "head"),
    (128, "chop", "ribs", 0, 1), (129, "chop", "fish"), (130, "chop", "head"), (130.5, "chop", "ribs"), (131.5, "flip", "duck"),
    (132.5, "chop", "fish"), (133.5, "chop", "head"), (134, "hold", "sausage", 2),
    (136.5, "chop", "ribs"), (137.5, "chop", "fish"), (138.5, "flip", "chicken"), (139.5, "chop", "head"),
    (140, "chop", "ribs"), (140.5, "chop", "fish"), (141.5, "chop", "head"), (142.5, "flip", "duck"), (143.5, "chop", "ribs"),
    # breathe
    (144, "hold", "leg", 4),
    (148.5, "chop", "head"), (149.5, "chop", "ribs"), (150.5, "flip", "goose"), (151.5, "chop", "fish"),
    # climax
    (152, "chop", "ribs", 0, 1), (153, "chop", "head"), (153.5, "chop", "fish"), (154.5, "chop", "ribs"), (155.5, "flip", "chicken"),
    (156.5, "chop", "head"), (157.5, "chop", "ribs"), (158.5, "chop", "fish"), (159, "chop", "head"), (159.5, "chop", "ribs"),
    # outro
    (160, "chop", "ribs", 0, 1), (161, "chop", "head"), (162, "chop", "fish"), (163, "flip", "goose"),
    (164, "chop", "ribs"), (165, "chop", "head"), (166, "hold", "tail", 2),
    (168.5, "chop", "fish"), (169.5, "chop", "ribs"), (170.5, "chop", "head"), (171.5, "chop", "fish"),
    (172, "chop", "ribs", 0, 1),
]


def main():
    notes = []
    for i, row in enumerate(ITEMS):
        beat = row[0]
        ntype = row[1]
        item = row[2]
        dur_beats = row[3] if len(row) > 3 else 0
        accent = row[4] if len(row) > 4 else 0
        exp_type, lane = ITEM_INFO[item]
        assert exp_type == ntype, (beat, item, ntype)
        t_ms = round(beat * SPB * 1000, 3)
        n = {"id": "n%03d" % (i + 1), "t": t_ms, "beat": beat, "type": ntype, "item": item,
             "lane": lane, "dur": (round(dur_beats * SPB * 1000, 3) if ntype == "hold" else 0)}
        if ntype == "hold":
            n["hold"] = {"beats": dur_beats, "cells": int(-(-dur_beats // 1)) - 1}
        if ntype == "flip":
            n["dir"] = "any"
        if accent:
            n["accent"] = 1
        notes.append(n)
    sections = []
    for sid, label, sb, sb_beats in SECTIONS:
        sections.append({
            "id": sid, "name": label,
            "startMs": round(sb * SPB * 1000, 3), "endMs": round((sb + sb_beats) * SPB * 1000, 3),
            "startBeat": sb, "endBeat": sb + sb_beats,
        })
    bm = {
        "version": "2.0", "song": "腊味节拍", "subtitle": "阿椒的灶房交响",
        "bpm": BPM, "timeSignature": "4/4", "offsetMs": OFFSET_MS, "durationMs": DURATION_MS,
        "approachMs": round(2 * SPB * 1000, 3), "beats": BEATS,
        "sections": sections, "notes": notes,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(bm, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote %s: %d notes, %d sections" % (OUT, len(notes), len(sections)))

    # 分析器：理论满分
    spb_ms = 60000.0 / BPM
    combo = 0
    total = 0.0
    def mult(c):
        if c >= 150: return 1.30
        if c >= 100: return 1.20
        if c >= 50: return 1.15
        if c >= 25: return 1.10
        if c >= 10: return 1.05
        return 1.00
    for n in notes:
        total += 1000 * mult(combo)
        combo += 1
        if n["type"] == "hold":
            db = n["dur"] / spb_ms
            cells = int(-(-(db) // 1)) - 1
            for _ in range(cells):
                total += 150 * mult(combo)
            total += 600 * mult(combo)
            combo += 1
    refmax = round(total)
    print("notes=%d refMax=%s thresholds: S=%d A=%d B+=%d B=%d" % (
        len(notes), format(refmax, ","), round(refmax * .9 / 10) * 10, round(refmax * .78 / 10) * 10,
        round(refmax * .66 / 10) * 10, round(refmax * .50 / 10) * 10))


if __name__ == "__main__":
    main()
