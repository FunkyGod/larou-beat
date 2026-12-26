#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《腊味节拍》v2 · 谱面分析器（构建期校验 + 理论满分/阈值）

输入：build.py 解析后的 beatmap.json dict（canonical ms 制；宽松兼容秒制/别名）。
输出：analyze_report(bm) -> {notes, hold, flip, cells, refMax, thresholds, warnings, errors, stats}
"""
import math

ITEM_INFO = {
    "ribs": ("chop", 0), "head": ("chop", 1), "fish": ("chop", 2),
    "leg": ("hold", 0), "tail": ("hold", 1), "sausage": ("hold", 2),
    "chicken": ("flip", 0), "duck": ("flip", 1), "goose": ("flip", 2),
}
ALIAS_TYPE = {
    "tap": "chop", "cut": "chop", "slice": "chop", "click": "chop",
    "string": "hold", "press": "hold", "long": "hold", "drag": "hold",
    "swipe": "flip", "slide": "flip", "flick": "flip",
}
ALIAS_ACTION = {"cut": "chop", "skewer": "hold", "hold": "hold", "string": "hold", "flip": "flip", "swipe": "flip"}


def mult(combo):
    if combo >= 150:
        return 1.30
    if combo >= 100:
        return 1.20
    if combo >= 50:
        return 1.15
    if combo >= 25:
        return 1.10
    if combo >= 10:
        return 1.05
    return 1.00


def normalize(raw):
    bpm = float(raw.get("bpm") or 128)
    spb = 60000.0 / bpm
    if raw.get("offsetMs") is not None:
        offset_ms = float(raw["offsetMs"])
    elif raw.get("offset") is not None:
        ov = float(raw["offset"])
        offset_ms = ov if abs(ov) > 10 else ov * 1000.0
    else:
        offset_ms = 0.0
    rnotes = raw.get("notes") or []
    max_t = 0.0
    for n in rnotes:
        if n.get("t") is not None:
            max_t = max(max_t, float(n["t"]))
    if raw.get("timeUnit") == "ms":
        ms_mode = True
    elif raw.get("timeUnit") in ("s", "sec"):
        ms_mode = False
    elif raw.get("offsetMs") is not None or raw.get("durationMs") is not None or raw.get("approachMs") is not None:
        ms_mode = True
    elif max_t > 500:
        ms_mode = True
    else:
        ms_mode = False
    notes = []
    for i, rn in enumerate(rnotes):
        beat = rn.get("beat")
        if rn.get("t") is not None:
            t_ms = float(rn["t"]) if ms_mode else float(rn["t"]) * 1000.0
        elif beat is not None:
            t_ms = offset_ms + float(beat) * spb
        else:
            continue
        if beat is not None:
            tbeat = offset_ms + float(beat) * spb
            if abs(tbeat - t_ms) > 15:
                t_ms = tbeat
        ty = str(rn.get("type") or "").lower()
        ty = ALIAS_TYPE.get(ty, ty)
        if ty not in ("chop", "hold", "flip"):
            ty = ALIAS_ACTION.get(str(rn.get("action") or "").lower(), "")
        item = str(rn.get("item") or "").lower()
        if item.startswith("item_"):
            item = item[5:]
        if item in ITEM_INFO:
            ty, lane = ITEM_INFO[item]
        else:
            lane_r = rn.get("lane")
            lane = int(lane_r) if lane_r is not None and 0 <= int(lane_r) <= 2 else 0
            if ty not in ("chop", "hold", "flip"):
                ty = "chop"
            item = {("chop", 0): "ribs", ("chop", 1): "head", ("chop", 2): "fish",
                    ("hold", 0): "leg", ("hold", 1): "tail", ("hold", 2): "sausage",
                    ("flip", 0): "chicken", ("flip", 1): "duck", ("flip", 2): "goose"}[(ty, lane)]
        dur_ms = 0.0
        cells = 0
        if ty == "hold":
            d = rn.get("dur")
            if d is None and isinstance(rn.get("hold"), dict):
                d = rn["hold"].get("beats")
            if d is None:
                d = 2
            d = float(d)
            if d >= 10:
                dur_ms = d
            elif d >= 1.4:
                dur_ms = d * spb
            else:
                dur_ms = d * 1000.0
            if isinstance(rn.get("hold"), dict) and rn["hold"].get("beats") and d >= 10:
                dur_ms = float(rn["hold"]["beats"]) * spb
            cells = max(0, int(math.ceil(dur_ms / spb - 1e-6)) - 1)
        notes.append({"t": t_ms, "beat": beat, "type": ty, "item": item, "lane": lane,
                      "dur_ms": dur_ms, "cells": cells, "id": rn.get("id") or ("n%03d" % (i + 1))})
    notes.sort(key=lambda n: n["t"])
    return bpm, spb, offset_ms, notes


def analyze_report(raw):
    bpm, spb, offset_ms, notes = normalize(raw)
    warnings, errors = [], []
    # 结构硬校验
    for n in notes:
        if n["type"] == "hold" and n["dur_ms"] <= 0:
            errors.append("hold 音符时长非法: %s" % n["id"])
    for a, b in zip(notes, notes[1:]):
        if b["t"] - a["t"] <= 0.01:
            errors.append("存在同时/重叠音符: %s & %s" % (a["id"], b["id"]))
    if not (124 <= bpm <= 132):
        warnings.append("bpm=%s 超出 124–132" % bpm)
    # 理论满分
    events = []
    hold = flip = chop = cells_total = 0
    items = {}
    for n in notes:
        items[n["item"]] = items.get(n["item"], 0) + 1
        if n["type"] == "hold":
            hold += 1
        elif n["type"] == "flip":
            flip += 1
        else:
            chop += 1
        events.append((n["t"], 0, 1000, True))
        if n["type"] == "hold":
            for k in range(1, n["cells"] + 1):
                events.append((n["t"] + k * spb, 1, 150, False))
                cells_total += 1
            events.append((n["t"] + n["dur_ms"], 2, 600, True))
    events.sort(key=lambda e: (e[0], e[1]))
    combo = 0
    total = 0.0
    for _, _, base, inc in events:
        total += base * mult(combo)
        if inc:
            combo += 1
    ref_max = int(round(total))
    thresholds = {
        "S": int(round(ref_max * 0.90 / 10.0) * 10),
        "A": int(round(ref_max * 0.78 / 10.0) * 10),
        "Bp": int(round(ref_max * 0.66 / 10.0) * 10),
        "B": int(round(ref_max * 0.50 / 10.0) * 10),
    }
    # 参考谱面/预算警告（不阻断构建）
    if len(notes) < 100:
        warnings.append("音符总数偏少: %d" % len(notes))
    if hold < 8:
        warnings.append("hold 数量偏少: %d" % hold)
    if flip < 10:
        warnings.append("flip 数量偏少: %d" % flip)
    early_items = set(n["item"] for n in notes if (n["beat"] is not None and n["beat"] <= 48) or n["t"] <= 22500)
    miss_items = [it for it in ITEM_INFO if it not in early_items]
    if miss_items:
        warnings.append("22.5s 前未出现的腊味: " + ",".join(miss_items))
    for it, c in items.items():
        if c < 4:
            warnings.append("腊味 %s 出现 %d 次 (<4)" % (it, c))
    first4 = notes[:4]
    if len(first4) >= 4:
        exp = [("chop", "ribs", 8), ("chop", "ribs", 10), ("chop", "head", 12), ("chop", "fish", 14)]
        for n, e in zip(first4, exp):
            if n["type"] != e[0] or n["item"] != e[1]:
                warnings.append("前 4 音符与参考(ribs/ribs/head/fish)不一致: %s" % n["id"])
                break
    return {
        "bpm": bpm, "spb": spb, "offsetMs": offset_ms,
        "notes": len(notes), "chop": chop, "hold": hold, "flip": flip, "cells": cells_total,
        "events": len(events), "refMax": ref_max, "exact": total, "thresholds": thresholds,
        "items": items, "warnings": warnings, "errors": errors,
    }


if __name__ == "__main__":
    import json, os, sys
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "assets", "v2", "beatmap.json")
    raw = json.load(open(path, "r", encoding="utf-8"))
    rep = analyze_report(raw)
    print(json.dumps(rep, ensure_ascii=False, indent=2))
