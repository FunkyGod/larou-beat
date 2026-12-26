#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《腊味节拍》v2 谱面校验器 + 分析器（对齐已交付 assets/v2/beatmap.json 与 theme.mp3）
用法:
  python docs/v2/validate_chart.py                     # 自动找谱面；不存在则用内置参考骨架自测
  python docs/v2/validate_chart.py <beatmap.json>      # 校验指定谱面
  python docs/v2/validate_chart.py --selftest          # 内置参考骨架自测（同时比对 spec §9 期望值）
  python docs/v2/validate_chart.py --write-ref <out>   # 按 canonical 格式写出参考谱面（不改 assets）
  python docs/v2/validate_chart.py --verbose           # 追加逐小节明细
  python docs/v2/validate_chart.py --json              # 额外输出一行机器可读 JSON 摘要（给构建/CI 用）
退出码: 0 通过（可有 WARN）；1 有 ERROR；2 文件/解析失败。
依据: docs/v2/beatmap_spec.md v2.0 · docs/v2/GDD_v2.md §5–§6、§17（Lead 定稿：8 段 id、version "2.0"、ms 制 canonical、音符 48×48 精灵、素材命名以 art_v2.md 为准）
曲目事实: 128 BPM · 4/4 · 45 小节 = 180 拍 = 84.375 s · 音频 84.4 s · 8 段
"""
import json, math, os, sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# ---------------- 定稿常量 ----------------
EXPECTED_BPM = 128
BPM_RANGE = (124, 132)
EXPECTED_BEATS = 180
EXPECTED_DURATION_MS = 84375.0     # theme.mp3 实测 84.4 s（= 曲式 84.375 s 收束到静音）
DUR_TOL_MS = 100.0
EXPECTED_APPROACH_MS = 937.5       # 2 拍
EXPECTED_OFFSET_RANGE = (0.0, 50.0)
EXPECTED_VERSION = ("2.0", 2)

# id, name, startBeat, endBeat, startMs, endMs
EXPECTED_SECTIONS = [
    ("intro",   "开灶",         0,   16,  0.0,     7500.0),
    ("verse",   "上桌",         16,  48,  7500.0,  22500.0),
    ("build",   "熏火",         48,  80,  22500.0, 37500.0),
    ("drop_a",  "九大碗·开席", 80,  112, 37500.0, 52500.0),
    ("drop_b",  "九大碗·上菜", 112, 144, 52500.0, 67500.0),
    ("breathe", "回气",         144, 152, 67500.0, 71250.0),
    ("climax",  "终爆",         152, 160, 71250.0, 75000.0),
    ("outro",   "收尾",         160, 180, 75000.0, 84375.0),
]
ITEM_INFO = {
    # item: (type, lane, 中文)
    "ribs":    ("chop", 0, "排骨"),
    "head":    ("chop", 1, "猪头"),
    "fish":    ("chop", 2, "腊鱼"),
    "leg":     ("hold", 0, "腊后腿"),
    "tail":    ("hold", 1, "猪尾"),
    "sausage": ("hold", 2, "香肠串"),
    "chicken": ("flip", 0, "鸡"),
    "duck":    ("flip", 1, "鸭"),
    "goose":   ("flip", 2, "鹅"),
}
TYPE_ALIAS = {"chop": "chop", "tap": "chop", "cut": "chop",
              "hold": "hold", "string": "hold", "press": "hold", "skewer": "hold",
              "flip": "flip", "swipe": "flip", "slide": "flip", "flick": "flip"}
DIR_OK = ("any", "left", "right", "up", "down")

BASE = {"P": 1000, "G": 700, "O": 400, "M": 0}
TAIL = {"P": 600, "G": 420, "O": 240, "M": 0}
CELL_SCORE = 150
GRADE_THRESHOLDS = [("S", 0.90), ("A", 0.78), ("B+", 0.66), ("B", 0.50)]

# 参考谱面期望（spec §9）
REF_EXPECT = dict(notes=157, chop=127, hold=12, flip=18, cells=15, events=184,
                  combo_events=169, ref_max=192525, S=173270, A=150170, Bplus=127070, B=96260)

# 段落结构预算（spec §5.2；仅当 8 段与定稿一致时严格检查）
BUDGET = {"intro": (4, 4), "verse": (26, 32), "build": (27, 34), "drop_a": (30, 38),
          "drop_b": (32, 40), "breathe": (4, 6), "climax": (8, 12), "outro": (10, 14)}


def mult(combo):
    if combo >= 150: return 1.30
    if combo >= 100: return 1.20
    if combo >= 50:  return 1.15
    if combo >= 25:  return 1.10
    if combo >= 10:  return 1.05
    return 1.00


def round10(x):
    return int(math.floor(x / 10.0 + 0.5)) * 10


def ceil10(x):
    return int(math.ceil(x / 10.0 - 1e-9)) * 10


# ---------------- 参考谱面骨架（157 音符，与已交付 assets/v2/beatmap.json 一致） ----------------
def reference_skeleton():
    """返回 [(beat, type, item, dur_beats)]，按拍排序。"""
    N = []
    def a(beat, item, dur=0):
        N.append((float(beat), ITEM_INFO[item][0], item, float(dur)))
    # intro (0–16)
    a(8, "ribs"); a(10, "ribs"); a(12, "head"); a(14, "fish")
    # verse (16–48)
    for b, it in [(16,"head"),(17,"fish"),(18,"ribs"),(19,"head"),
                  (20,"fish"),(21,"ribs"),(22,"head"),(23,"fish"),
                  (24,"ribs"),(25,"head"),(26,"fish"),(27,"ribs")]: a(b, it)
    a(28, "sausage", 2); a(31, "ribs")
    a(32, "ribs"); a(33, "chicken"); a(34, "head"); a(35, "duck")
    a(36, "fish"); a(37, "ribs"); a(38, "goose"); a(39, "head")
    a(40, "ribs"); a(41, "fish"); a(42, "tail", 2)
    a(44.5, "ribs"); a(45, "leg", 2); a(47.5, "head")
    # build (48–80)
    a(48, "ribs"); a(49, "head"); a(50, "fish"); a(51, "chicken")
    a(52, "ribs"); a(53, "leg", 3)
    a(56.5, "head"); a(57.5, "ribs"); a(58.5, "duck"); a(59.5, "fish")
    a(60, "ribs"); a(61, "head"); a(62, "sausage", 2)
    a(64.5, "fish"); a(65.5, "ribs"); a(66.5, "head"); a(67.5, "goose")
    a(68.5, "ribs"); a(69.5, "head"); a(70, "fish"); a(70.5, "ribs"); a(71.5, "chicken")
    a(72.5, "head"); a(73, "tail", 2); a(75.5, "fish"); a(76.5, "ribs"); a(77.5, "head")
    a(78, "ribs"); a(79, "head"); a(79.5, "fish")
    # drop_a (80–112)
    a(80, "ribs"); a(81, "head"); a(82, "fish"); a(82.5, "ribs"); a(83.5, "chicken")
    a(84.5, "head"); a(85.5, "ribs"); a(86.5, "fish"); a(87, "head"); a(87.5, "ribs")
    a(88.5, "fish"); a(89.5, "ribs"); a(90, "sausage", 2)
    a(92.5, "head"); a(93.5, "fish"); a(94.5, "ribs"); a(95.5, "duck")
    a(96.5, "head"); a(97.5, "ribs"); a(98.5, "fish"); a(99.5, "goose")
    a(100.5, "ribs"); a(101.5, "fish"); a(102, "leg", 2)
    a(104.5, "head"); a(105.5, "ribs"); a(106.5, "fish"); a(107, "head"); a(107.5, "ribs")
    a(108.5, "fish"); a(109.5, "head"); a(110, "tail", 2)
    # drop_b (112–144)
    a(112.5, "ribs"); a(113.5, "head"); a(114.5, "chicken"); a(115.5, "fish")
    a(116.5, "ribs"); a(117.5, "head"); a(118, "fish"); a(118.5, "ribs"); a(119.5, "head")
    a(120, "fish"); a(121, "ribs"); a(122, "goose"); a(123, "head"); a(123.5, "ribs")
    a(124, "fish"); a(125, "head"); a(126, "ribs"); a(126.5, "fish"); a(127.5, "head")
    a(128, "ribs"); a(129, "fish"); a(130, "head"); a(130.5, "ribs"); a(131.5, "duck")
    a(132.5, "fish"); a(133.5, "head"); a(134, "sausage", 2)
    a(136.5, "ribs"); a(137.5, "fish"); a(138.5, "chicken"); a(139.5, "head")
    a(140, "ribs"); a(140.5, "fish"); a(141.5, "head"); a(142.5, "duck"); a(143.5, "ribs")
    # breathe (144–152)
    a(144, "leg", 4)
    a(148.5, "head"); a(149.5, "ribs"); a(150.5, "goose"); a(151.5, "fish")
    # climax (152–160)
    a(152, "ribs"); a(153, "head"); a(153.5, "fish"); a(154.5, "ribs"); a(155.5, "chicken")
    a(156.5, "head"); a(157.5, "ribs"); a(158.5, "fish"); a(159, "head"); a(159.5, "ribs")
    # outro (160–180)
    a(160, "ribs"); a(161, "head"); a(162, "fish"); a(163, "goose")
    a(164, "ribs"); a(165, "head"); a(166, "tail", 2)
    a(168.5, "fish"); a(169.5, "ribs"); a(170.5, "head"); a(171.5, "fish")
    a(172, "ribs")
    N.sort(key=lambda x: x[0])
    return N


ACCENT_BEATS = {80, 128, 152, 160, 172}


def reference_beatmap():
    """参考谱面 → canonical 毫秒制 dict（与已交付 assets/v2/beatmap.json 同构、数值等价）。"""
    spb = 60000.0 / EXPECTED_BPM
    notes = []
    for i, (beat, typ, item, db) in enumerate(reference_skeleton()):
        n = {"id": "n%03d" % (i + 1), "t": int(round(beat * spb + 1e-9)), "beat": beat,
             "type": typ, "item": item, "lane": ITEM_INFO[item][1], "dur": 0}
        if typ == "hold":
            dur = round(db * spb, 2)
            n["dur"] = dur
            n["hold"] = {"beats": db, "endMs": round(beat * spb + dur, 2), "cells": int(math.ceil(db - 1e-9)) - 1}
        if typ == "flip":
            n["dir"] = "any"
        if beat in ACCENT_BEATS:
            n["accent"] = 1
        notes.append(n)
    return {
        "version": "2.0", "title": "腊味节拍", "bpm": EXPECTED_BPM, "timeSignature": "4/4",
        "offsetMs": 0, "durationMs": EXPECTED_DURATION_MS, "approachMs": EXPECTED_APPROACH_MS,
        "beats": EXPECTED_BEATS,
        "sections": [{"id": sid, "name": nm, "startMs": sm, "endMs": em, "startBeat": sb, "endBeat": eb}
                     for sid, nm, sb, eb, sm, em in EXPECTED_SECTIONS],
        "notes": notes,
    }


# ---------------- 规范化（别名 / 单位兼容） ----------------
def normalize(bm, warn):
    bpm = float(bm.get("bpm", EXPECTED_BPM))
    spb = 60000.0 / bpm if bpm else 468.75
    off = bm.get("offsetMs", bm.get("offset", 0))
    off = float(off)
    if "offsetMs" not in bm and "offset" in bm and abs(off) < 50:
        off *= 1000.0
        warn.append("offset 按秒制换算为毫秒：offsetMs=%.1f" % off)
    dur = bm.get("durationMs", bm.get("duration", EXPECTED_DURATION_MS))
    dur = float(dur)
    if "durationMs" not in bm and "duration" in bm and dur < 1000:
        dur *= 1000.0
    approach = float(bm.get("approachMs", bm.get("approach", EXPECTED_APPROACH_MS)))
    if "approachMs" not in bm and "approach" in bm and approach < 20:
        approach *= 1000.0
    beats = bm.get("beats")
    raw_secs = bm.get("sections") or []
    sections = []
    for s in raw_secs:
        sb, eb = s.get("startBeat"), s.get("endBeat")
        sm, em = s.get("startMs"), s.get("endMs")
        if sm is None and "start" in s:
            v = float(s["start"]); sm = v * 1000.0 if v < 200 else v
        if em is None and "end" in s:
            v = float(s["end"]); em = v * 1000.0 if v < 200 else v
        if sb is None and sm is not None: sb = (sm - off) / spb
        if eb is None and em is not None: eb = (em - off) / spb
        sections.append({"id": s.get("id"), "name": s.get("name"),
                         "startBeat": None if sb is None else float(sb), "endBeat": None if eb is None else float(eb),
                         "startMs": None if sm is None else float(sm), "endMs": None if em is None else float(em),
                         "intensity": s.get("intensity")})
    sections.sort(key=lambda s: (s["startBeat"] if s["startBeat"] is not None else 1e9))
    notes = []
    raw_notes = bm.get("notes") or []
    # 秒制自动识别：若所有带 t 的音符 t 都很小（最后一击在 80.6 s 而非 80625 ms），整体按秒处理
    _ts = [float(n.get("t", n.get("time"))) for n in raw_notes if n.get("t", n.get("time")) is not None]
    seconds_mode = bool(_ts) and max(_ts) < 200.0
    if seconds_mode:
        warn.append("检测到秒制 t（max t=%.3f s）→ 自动 ×1000 换算为毫秒（建议直接交付 ms 制）" % max(_ts))
        if "offsetMs" not in bm and abs(off) < 50:
            off = off  # offset 已是秒→下面统一换算
        off = off * 1000.0 if "offsetMs" not in bm else off
    for i, n in enumerate(raw_notes):
        t = n.get("t", n.get("time"))
        beat = n.get("beat")
        if t is not None:
            t = float(t)
            if seconds_mode or (t < 200.0 and beat is not None):
                t *= 1000.0
        if beat is None and t is not None:
            beat = (t - off) / spb
        beat = float(beat)
        if t is None:
            t = off + beat * spb
        nd_sec_flag = False
        typ_raw = str(n.get("type", "")).lower()
        typ = TYPE_ALIAS.get(typ_raw)
        item = str(n.get("item", "")).lower()
        lane = n.get("lane")
        ndb = n.get("durBeats")
        nd = n.get("dur")
        if nd is not None: nd = float(nd)
        hv = n.get("hold")
        if ndb is None and isinstance(hv, dict) and hv.get("beats") is not None:
            ndb = float(hv["beats"])
        if ndb is not None:
            ndb = float(ndb)
            if nd is None or typ == "hold" and nd == 0: nd = ndb * spb
        if nd is not None and ndb is None:
            if 0 < nd <= 8.0:
                if seconds_mode and nd > 0.3:   # 秒制：dur 为秒（如 0.9375 s = 2 拍）
                    nd = nd * 1000.0
                    ndb = nd / spb
                else:                            # 拍数（如 2、3、4）
                    ndb = nd; nd = ndb * spb
            else:
                ndb = nd / spb
        notes.append({"i": i, "id": n.get("id"), "t": t, "beat": beat, "type": typ, "type_raw": typ_raw,
                      "item": item, "lane": lane, "dur": nd, "durBeats": ndb,
                      "dir": str(n.get("dir", "any")).lower() if n.get("dir") is not None else "any",
                      "accent": int(n.get("accent", 0) or 0),
                      "hold": hv if isinstance(hv, dict) else None})
    sec_dev = []
    if len(sections) != len(EXPECTED_SECTIONS):
        sec_dev.append("section 数量 %d ≠ 定稿 %d" % (len(sections), len(EXPECTED_SECTIONS)))
    else:
        for got, exp in zip(sections, EXPECTED_SECTIONS):
            sid, nm, sb, eb, sm, em = exp
            if got["id"] != sid or got["name"] != nm or got["startBeat"] != sb or got["endBeat"] != eb:
                sec_dev.append("section[%s] 与定稿不同：%s/%s %s–%s（定稿 %s/%s %d–%d）" % (
                    got["id"], got["id"], got["name"], got["startBeat"], got["endBeat"], sid, nm, sb, eb))
    if beats is None:
        beats = int(round(sections[-1]["endBeat"])) if sections else int(round(dur / spb))
    return bpm, off, dur, approach, int(beats), sections, notes, sec_dev


# ---------------- 校验 V1–V15 ----------------
def validate(bm, verbose=False):
    errs, warns, info = [], [], []
    if not isinstance(bm, dict):
        return ["[解析] beatmap 顶层必须是 JSON 对象"], warns, info
    try:
        bpm, off, dur, approach, beats, sections, notes, sec_dev = normalize(bm, warns)
    except Exception as e:
        return ["[解析] 规范化失败：%s" % e], warns, info
    spb = 60000.0 / bpm
    TOL = 3.0
    def E(rule, msg): errs.append("[%s] %s" % (rule, msg))
    def W(msg): warns.append(msg)

    # V1 头
    if bm.get("version") not in EXPECTED_VERSION:
        E("V1", 'version 应为 "2.0" 或 2（实际 %r）' % (bm.get("version"),))
    if not (BPM_RANGE[0] <= bpm <= BPM_RANGE[1]) or abs(bpm - round(bpm)) > 1e-9:
        E("V1", "bpm 必须为 124–132 的整数（实际 %r）" % bpm)
    if bm.get("timeSignature") != "4/4":
        E("V1", 'timeSignature 必须为 "4/4"（实际 %r）' % bm.get("timeSignature"))

    # V4 元信息
    if not (EXPECTED_OFFSET_RANGE[0] <= off <= EXPECTED_OFFSET_RANGE[1]):
        E("V4", "offsetMs 必须在 0–50 ms（实际 %r）" % off)
    _end_ms = EXPECTED_DURATION_MS  # 定稿末段 endMs = 84375
    if sections and sections[-1].get("endMs") is not None:
        _end_ms = float(sections[-1]["endMs"])
    if dur < _end_ms - 1.0:
        E("V4", "durationMs=%r 小于末段 endMs=%.1f（音频必须覆盖全部 sections）" % (dur, _end_ms))
    elif dur > _end_ms + 1500.0:
        E("V4", "durationMs=%r 超过末段 endMs=%.1f + 1500 ms（尾韵余量过大，请核对音频）" % (dur, _end_ms))
    elif abs(dur - _end_ms) > 1.0:
        W("durationMs=%r 含尾韵/余量（末段 endMs=%.1f，允许 ≤ +1500 ms）" % (dur, _end_ms))
    if abs(approach - EXPECTED_APPROACH_MS) > 1.0:
        E("V4", "approachMs=%r 应为 937.5（2 拍）" % approach)
    if beats != EXPECTED_BEATS:
        E("V4", "beats=%r 应为 %d" % (beats, EXPECTED_BEATS)) if not sec_dev else W("beats=%r ≠ 定稿 %d" % (beats, EXPECTED_BEATS))

    # V12 段落
    for k, s in enumerate(sections):
        if s["id"] not in [x[0] for x in EXPECTED_SECTIONS]:
            E("V12", "section id 非法：%r" % (s["id"],))
        if None in (s["startBeat"], s["endBeat"], s["startMs"], s["endMs"]):
            E("V12", "section 缺字段（startBeat/endBeat/startMs/endMs）：%r" % (s.get("id"),)); continue
        if abs(s["startMs"] - (off + s["startBeat"] * spb)) > 1.0 or abs(s["endMs"] - (off + s["endBeat"] * spb)) > 1.0:
            E("V12", "section %s 的 startMs/endMs 与 startBeat/endBeat 换算不一致（应为 offset+beat×%.2f）" % (s["id"], spb))
        if k > 0 and abs(sections[k - 1]["endBeat"] - s["startBeat"]) > 1e-9:
            E("V12", "section %s 与前段不连续（前 endBeat=%s，本 startBeat=%s）" % (s["id"], sections[k - 1]["endBeat"], s["startBeat"]))
    if sections:
        if abs(sections[0]["startBeat"]) > 1e-9: E("V12", "首段 startBeat 必须为 0")
        if abs(sections[-1]["endBeat"] - beats) > 1e-9: E("V12", "末段 endBeat=%s ≠ beats=%s" % (sections[-1]["endBeat"], beats))
    if sec_dev:
        W("段落结构与定稿不一致（若 Lead 已裁决曲目结构变更可忽略）：" + "；".join(sec_dev))
    else:
        for got, exp in zip(sections, EXPECTED_SECTIONS):
            if abs(got["startMs"] - exp[4]) > 0.6 or abs(got["endMs"] - exp[5]) > 0.6:
                E("V12", "section %s 时间与定稿不符（%s–%s，应 %s–%s）" % (got["id"], got["startMs"], got["endMs"], exp[4], exp[5]))
    if not notes:
        E("V3", "notes 为空"); return errs, warns, info

    # V3/V2/V4 排序与网格
    for i, n in enumerate(notes):
        if n["type"] is None:
            E("V10", "第 %d 个音符 type 非法：%r" % (i + 1, n["type_raw"]))
        if n["item"] not in ITEM_INFO:
            E("V10", "第 %d 个音符 item 非法：%r" % (i + 1, n["item"]))
        if abs(n["beat"] * 2 - round(n["beat"] * 2)) > 1e-6:
            E("V2", "第 %d 个音符 beat=%r 不在 0.5 拍网格（禁止 16 分）" % (i + 1, n["beat"]))
        t_exp = off + n["beat"] * spb
        if abs(n["t"] - t_exp) > TOL:
            E("V4", "第 %d 个音符 t=%.2f 与 beat 换算 %.2f 相差 %.2f ms > %.0f ms" % (i + 1, n["t"], t_exp, abs(n["t"] - t_exp), TOL))
        if i > 0:
            pb = notes[i - 1]["beat"]
            if n["beat"] < pb - 1e-9:
                E("V3", "notes 未按 t/beat 升序：第 %d 个 beat=%r < 上一个 %r" % (i + 1, n["beat"], pb))
            elif abs(n["beat"] - pb) < 1e-9:
                E("V3", "拍 %.2f 出现多个音符（双押/同时押；单拇指禁止）" % n["beat"])
            elif n["beat"] - pb < 0.5 - 1e-9:
                E("V3", "拍 %.2f → %.2f 间隔 %.3f 拍 < 0.5 拍" % (pb, n["beat"], n["beat"] - pb))

    # V5–V10 逐音符
    for i, n in enumerate(notes):
        if n["type"] is None or n["item"] not in ITEM_INFO:
            continue
        exp_typ, exp_lane, cn = ITEM_INFO[n["item"]]
        if n["type"] != exp_typ:
            E("V10", "拍 %.2f %s(%s) 应为 type=%s，实际 %s" % (n["beat"], cn, n["item"], exp_typ, n["type"]))
        if n["lane"] != exp_lane:
            E("V10", "拍 %.2f %s(%s) 固定主轨应为 lane=%d，实际 %r" % (n["beat"], cn, n["item"], exp_lane, n["lane"]))
        if n["type"] == "hold":
            if n["dur"] is None:
                E("V6", "拍 %.2f %s 为 hold 但缺 dur（毫秒）" % (n["beat"], n["item"])); continue
            if not (703 - 1.0 <= n["dur"] <= 1875 + 1.0):
                E("V6", "拍 %.2f hold dur=%.1f ms 应在 1.5–4 拍（703–1875 ms）" % (n["beat"], n["dur"]))
            if n["durBeats"] is not None and abs(n["durBeats"] * spb - n["dur"]) > 2.0:
                E("V6", "拍 %.2f hold dur=%.1f 与 durBeats=%.2f（%.1f ms）不一致" % (n["beat"], n["dur"], n["durBeats"], n["durBeats"] * spb))
            hv = n["hold"]
            if hv is not None:
                if hv.get("beats") is not None and abs(float(hv["beats"]) * spb - n["dur"]) > 2.0:
                    E("V6", "拍 %.2f hold.beats 与 dur 不一致" % n["beat"])
                if hv.get("endMs") is not None and abs(float(hv["endMs"]) - (n["t"] + n["dur"])) > TOL:
                    E("V6", "拍 %.2f hold.endMs=%.2f 应为 t+dur=%.2f" % (n["beat"], float(hv["endMs"]), n["t"] + n["dur"]))
                cells_exp = int(math.ceil(n["dur"] / spb - 1e-9)) - 1
                if hv.get("cells") is not None and int(hv["cells"]) != cells_exp:
                    E("V6", "拍 %.2f hold.cells=%r 应为 %d" % (n["beat"], hv.get("cells"), cells_exp))
            end_beat = n["beat"] + n["dur"] / spb
            if i + 1 < len(notes) and notes[i + 1]["beat"] < end_beat + 0.5 - 1e-6:
                E("V7", "hold 拍 %.2f（至 %.2f）与后续音符拍 %.2f 冲突（需 ≥ 尾 + 0.5 拍）" % (n["beat"], end_beat, notes[i + 1]["beat"]))
        else:
            if n["dur"] not in (None, 0, 0.0):
                E("V10", "拍 %.2f %s(%s) 非 hold 不应有 dur（实际 %r）" % (n["beat"], cn, n["item"], n["dur"]))
        if n["type"] == "flip":
            if n["dir"] not in DIR_OK:
                W("拍 %.2f flip dir=%r 非法，按 any 处理" % (n["beat"], n["dir"]))
            if i > 0 and n["beat"] - notes[i - 1]["beat"] < 0.75 - 1e-9:
                E("V5", "拍 %.2f flip 与前音符间隔 %.3f 拍 < 0.75" % (n["beat"], n["beat"] - notes[i - 1]["beat"]))
            if i + 1 < len(notes) and notes[i + 1]["beat"] - n["beat"] < 0.75 - 1e-9:
                E("V5", "拍 %.2f flip 与后音符间隔 %.3f 拍 < 0.75" % (n["beat"], notes[i + 1]["beat"] - n["beat"]))

    bl = [n["beat"] for n in notes]
    # V8 8 分 run
    i = 0
    while i < len(bl) - 1:
        if abs(bl[i + 1] - bl[i] - 0.5) < 1e-9:
            j = i
            while j < len(bl) - 1 and abs(bl[j + 1] - bl[j] - 0.5) < 1e-9:
                j += 1
            run = j - i + 1
            if run > 4:
                E("V8", "8 分连打 run 长度 %d（拍 %.1f → %.1f）> 4" % (run, bl[i], bl[j]))
            if j + 1 < len(bl) and (bl[j + 1] - bl[j]) < 1.0 - 1e-9:
                E("V8", "8 分连打（%.1f → %.1f）后仅隔 %.2f 拍就有下一音符（需 ≥ 1.0 拍）" % (bl[i], bl[j], bl[j + 1] - bl[j]))
            i = j + 1
        else:
            i += 1
    # V9 密度窗口
    for x in bl:
        c4 = sum(1 for b in bl if x <= b < x + 4 - 1e-9)
        c8 = sum(1 for b in bl if x <= b < x + 8 - 1e-9)
        if c4 > 8: E("V9", "4 拍窗口（自拍 %.1f）起音 %d > 8" % (x, c4))
        if c8 > 14: E("V9", "8 拍窗口（自拍 %.1f）起音 %d > 14" % (x, c8))

    # V11 归属 / 首尾
    def sec_of(b):
        for s in sections:
            if s["startBeat"] is not None and s["startBeat"] - 1e-9 <= b < s["endBeat"] - 1e-9:
                return s
        return None
    for n in notes:
        if n["beat"] < -1e-9 or n["beat"] >= beats - 1e-9:
            E("V11", "拍 %.2f 超出 [0, %d)" % (n["beat"], beats))
        elif sec_of(n["beat"]) is None:
            E("V11", "拍 %.2f 不属于任何 section" % n["beat"])
        if 4 + 1e-9 < n["beat"] < 8 - 1e-9:
            E("V13", "拍 %.2f 出现在开灶空拍倒数窗 (4, 8) 内" % n["beat"])
    if bl[0] < 8 - 1e-9:
        E("V11", "首音符拍 %.2f < 8（须留 2 小节开场）" % bl[0])
    if bl[-1] > 172 + 1e-9:
        E("V11", "最后可判定音符拍 %.2f 超过 172（之后不得有音符）" % bl[-1])
    elif abs(bl[-1] - 172) > 1e-9:
        W("最后可判定音符拍 %.2f ≠ 172（定稿最后一击 = 80.625 s）" % bl[-1])

    # V13 前 4 个
    exp4 = [(8, "ribs"), (10, "ribs"), (12, "head"), (14, "fish")]
    if len(notes) < 4:
        E("V13", "音符数不足 4（缺开灶教学音符）")
    else:
        for k, (eb, ei) in enumerate(exp4):
            n = notes[k]
            if abs(n["beat"] - eb) > 1e-9 or n["item"] != ei or n["type"] != "chop":
                E("V13", "前 4 个音符第 %d 个应为 拍 %d chop %s，实际 拍 %.2f %s %s" % (k + 1, eb, ei, n["beat"], n["type"], n["item"]))

    # 逐段
    per = {s["id"]: [n for n in notes if s["startBeat"] - 1e-9 <= n["beat"] < s["endBeat"] - 1e-9] for s in sections}
    # V13b 首个长按与首个翻面位置（教学节奏）
    holds = [n for n in notes if n["type"] == "hold"]
    flips = [n for n in notes if n["type"] == "flip"]
    if holds:
        fh = holds[0]
        if abs(fh["beat"] - 28) > 1e-9 or fh["item"] != "sausage" or abs(fh["dur"] - 937.5) > 2.0:
            E("V13", "首个长按应为 拍 28 sausage 2 拍（dur 937.5 ms），实际 拍 %.2f %s dur=%r" % (fh["beat"], fh["item"], fh["dur"]))
    else:
        E("V13", "谱面没有 hold")
    if flips:
        ff = flips[0]
        if abs(ff["beat"] - 33) > 1e-9 or ff["item"] != "chicken":
            E("V13", "首个翻面应为 拍 33 chicken，实际 拍 %.2f %s" % (ff["beat"], ff["item"]))
    else:
        E("V13", "谱面没有 flip")
    # V14 腊味覆盖
    cnt = {}
    for n in notes: cnt[n["item"]] = cnt.get(n["item"], 0) + 1
    for it in ITEM_INFO:
        if cnt.get(it, 0) < 4:
            E("V14", "腊味 %s(%s) 出现 %d 次 < 4" % (it, ITEM_INFO[it][2], cnt.get(it, 0)))
    early = set(n["item"] for n in notes if n["beat"] <= 48 + 1e-9)
    miss = [it for it in ITEM_INFO if it not in early]
    if miss:
        E("V14", "拍 ≤ 48（22.5 s）内未登场：%s" % ", ".join("%s(%s)" % (m, ITEM_INFO[m][2]) for m in miss))
    n_hold = sum(1 for n in notes if n["type"] == "hold")
    n_flip = sum(1 for n in notes if n["type"] == "flip")
    if n_hold < 10: E("V14", "hold 总数 %d < 10" % n_hold)
    if n_flip < 15: E("V14", "flip 总数 %d < 15" % n_flip)
    _ratio = 100.0 * n_hold / len(notes)
    if not (5.0 <= _ratio <= 15.0):
        E("V14", "长按比例 %.1f%% 不在 5%%–15%%（参考 7.6%%）" % _ratio)

    # V12/V15 段预算
    if not sec_dev and set(per.keys()) == set(BUDGET.keys()):
        for sid, (lo, hi) in BUDGET.items():
            c = len(per[sid])
            if not (lo <= c <= hi):
                E("V12", "section %s 音符数 %d 不在容差 [%d, %d]" % (sid, c, lo, hi))
        if sum(1 for n in per["verse"] if n["type"] == "hold") < 3: E("V12", "verse 需 ≥ 3 个 hold")
        if sum(1 for n in per["build"] if n["type"] == "hold") < 3: E("V12", "build 需 ≥ 3 个 hold")
        # breathe：必须含拍 144 起 4 拍 hold leg
        bh = [n for n in per["breathe"] if n["type"] == "hold"]
        if not bh or abs(bh[0]["beat"] - 144) > 1e-9 or abs(bh[0]["dur"] - 1875.0) > 2.0 or bh[0]["item"] != "leg":
            E("V12", "breathe 必须含拍 144 起 4 拍 hold（leg，dur=1875 ms）")
        if sum(1 for n in per["drop_b"] if n["type"] == "flip") < 4: E("V12", "drop_b 需 ≥ 4 个 flip")
        if sum(1 for n in per["climax"]) < 8: E("V15", "climax 音符数 < 8")
    if not (145 <= len(notes) <= 175):
        E("V15", "全曲音符总数 %d 不在 145–175" % len(notes))

    # 重音提示
    specials = {80: "开碗", 128: "上菜", 152: "终爆", 160: "收尾强拍", 172: "最后一击"}
    for n in notes:
        if n["beat"] in specials and not n["accent"]:
            W("拍 %.0f（%s）建议加 accent:1" % (n["beat"], specials[n["beat"]]))

    anal = analyze(bpm, off, dur, approach, beats, sections, notes)
    info.append(anal)
    if verbose:
        info.append({"notes": notes, "per": {k: [(n["beat"], n["type"], n["item"]) for n in v] for k, v in per.items()}})
    return errs, warns, info


def analyze(bpm, off, dur, approach, beats, sections, notes):
    spb = 60000.0 / bpm
    ev = []
    for idx, n in enumerate(notes):
        ev.append(("head", n["beat"], idx))
        if n["type"] == "hold" and n["dur"]:
            cells = int(math.ceil(n["dur"] / spb - 1e-9)) - 1
            for k in range(1, cells + 1):
                ev.append(("cell", n["beat"] + k, idx))
            ev.append(("tail", n["beat"] + n["dur"] / spb, idx))
    ev.sort(key=lambda x: (x[1], {"head": 0, "cell": 1, "tail": 2}[x[0]]))
    combo = 0; ref_max = 0
    secmax = {s["id"]: 0 for s in sections}
    def s_of(b):
        for s in sections:
            if s["startBeat"] - 1e-9 <= b < s["endBeat"] - 1e-9: return s["id"]
        return None
    for kind, b, idx in ev:
        if kind == "cell":
            v = CELL_SCORE * mult(combo)
        elif kind == "tail":
            v = TAIL["P"] * mult(combo); combo += 1
        else:
            v = BASE["P"] * mult(combo); combo += 1
        ref_max += v
        sid = s_of(b)
        if sid: secmax[sid] += v
    combo_events = combo
    thresholds = {g: round10(ref_max * r) for g, r in GRADE_THRESHOLDS}
    def stat(ns, t0, t1):
        c = sum(1 for n in ns if n["type"] == "chop"); h = sum(1 for n in ns if n["type"] == "hold"); f = sum(1 for n in ns if n["type"] == "flip")
        cells = sum(max(0, int(math.ceil(n["dur"] / spb - 1e-9)) - 1) for n in ns if n["type"] == "hold" and n["dur"])
        bs = [n["beat"] for n in ns]; ts = [n["t"] for n in ns]
        d8 = sum(1 for i in range(len(bs) - 1) if abs(bs[i + 1] - bs[i] - 0.5) < 1e-9)
        peak1 = max([sum(1 for y in ts if x <= y < x + 1000.0 - 1e-9) for x in ts] or [0])
        return {"notes": len(ns), "chop": c, "hold": h, "flip": f, "cells": cells,
                "density": round(len(ns) / ((t1 - t0) / 1000.0), 2) if t1 > t0 else 0,
                "hold_pct": round(100.0 * h / len(ns), 1) if ns else 0, "eighth": d8, "peak1s": peak1}
    sec_stats = []
    for s in sections:
        st = stat([n for n in notes if s["startBeat"] - 1e-9 <= n["beat"] < s["endBeat"] - 1e-9], s["startMs"], s["endMs"])
        st.update(id=s["id"], name=s["name"], startMs=s["startMs"], endMs=s["endMs"]); sec_stats.append(st)
    ts = [n["t"] for n in notes]
    checkpoints = []
    for T in (15, 30, 45, 60, 75, 80.625, 84.375):
        Tms = T * 1000.0
        checkpoints.append((T, sum(1 for x in ts if x <= Tms + 1e-6), sum(1 for x in ts if x < Tms - 1e-6)))
    windows = []
    total_s = cur_end = 84375.0 / 1000.0
    for k in range(0, 6):
        a, b = k * 15.0, min((k + 1) * 15.0, total_s)
        if b - a < 1.0: continue
        c = sum(1 for x in ts if a * 1000 - 1e-6 <= x < b * 1000 - 1e-6)
        windows.append((a, round(b, 2), c, round(c / (b - a), 2)))
    peak1 = max([sum(1 for y in ts if x <= y < x + 1000 - 1e-9) for x in ts] or [0])
    peak2 = max([sum(1 for y in ts if x <= y < x + 2000 - 1e-9) for x in ts] or [0])
    bl = [n["beat"] for n in notes]
    max_run = run = 1
    for i in range(len(bl) - 1):
        if abs(bl[i + 1] - bl[i] - 0.5) < 1e-9:
            run += 1; max_run = max(max_run, run)
        else: run = 1
    d8_total = sum(1 for i in range(len(bl) - 1) if abs(bl[i + 1] - bl[i] - 0.5) < 1e-9)
    item_cnt = {}
    for n in notes: item_cnt[n["item"]] = item_cnt.get(n["item"], 0) + 1
    return {"notes": len(notes),
            "chop": sum(1 for n in notes if n["type"] == "chop"),
            "hold": sum(1 for n in notes if n["type"] == "hold"),
            "flip": sum(1 for n in notes if n["type"] == "flip"),
            "cells": sum(max(0, int(math.ceil(n["dur"] / spb - 1e-9)) - 1) for n in notes if n["type"] == "hold" and n["dur"]),
            "events": len(ev), "combo_events": combo_events, "ref_max": ref_max, "thresholds": thresholds,
            "sec_stats": sec_stats, "checkpoints": checkpoints, "windows": windows,
            "peak1s": peak1, "peak2s": peak2, "max8run": max_run, "eighth_gaps": d8_total,
            "item_counts": item_cnt, "sec_max": secmax, "beats": beats, "durationMs": dur, "approachMs": approach}


# ---------------- 输出 ----------------
def print_report(desc, errs, warns, info, verbose=False, as_json=False):
    summary = None
    if not as_json:
        print("=" * 72)
        print("《腊味节拍》v2 谱面校验 · %s" % desc)
        print("=" * 72)
    if info:
        a = info[0]
        summary = {"ok": len(errs) == 0, "errors": errs, "warnings": warns,
                   "notes": a["notes"], "chop": a["chop"], "hold": a["hold"], "flip": a["flip"],
                   "cells": a["cells"], "events": a["events"], "comboEvents": a["combo_events"],
                   "refMax": a["ref_max"], "thresholds": a["thresholds"],
                   "sections": {s["id"]: s["notes"] for s in a["sec_stats"]},
                   "items": a["item_counts"], "peak1s": a["peak1s"], "peak2s": a["peak2s"],
                   "max8run": a["max8run"], "eighthGaps": a["eighth_gaps"]}
        if not as_json:
            print("[分析器] 音符 %d（chop %d / hold %d / flip %d）· 持续分 %d · 尾判 %d · 判定事件 %d · 计入连击 %d" % (
                a["notes"], a["chop"], a["hold"], a["flip"], a["cells"], a["hold"], a["events"], a["combo_events"]))
            print("[分析器] 理论满分 refMax = %d · 阈值 S %d / A %d / B+ %d / B %d（C < %d）" % (
                a["ref_max"], a["thresholds"]["S"], a["thresholds"]["A"], a["thresholds"]["B+"], a["thresholds"]["B"], a["thresholds"]["B"]))
            print("[分析器] 8 分间隔起音 %d · 最长 8 分 run %d · 1s 峰值 %d · 2s 峰值 %d" % (a["eighth_gaps"], a["max8run"], a["peak1s"], a["peak2s"]))
            print("[分段] %-8s %-6s %5s %5s %5s %5s %6s %6s %5s %5s" % ("id", "name", "notes", "chop", "hold", "flip", "dens", "hold%", "8th", "peak"))
            for s in a["sec_stats"]:
                print("       %-8s %-6s %5d %5d %5d %5d %6.2f %5.1f%% %5d %5d" % (
                    s["id"], s["name"], s["notes"], s["chop"], s["hold"], s["flip"], s["density"], s["hold_pct"], s["eighth"], s["peak1s"]))
            print("[里程碑累计(含整拍)] " + " · ".join("%gs→%d(不含%d)" % (T, le, lt) for T, le, lt in a["checkpoints"]))
            print("[15s窗口] " + " · ".join("%g–%gs: %d (%.2f/s)" % (x, y, c, d) for x, y, c, d in a["windows"]))
            print("[腊味分布] " + ", ".join("%s:%d" % (k, a["item_counts"].get(k, 0)) for k in ITEM_INFO))
            if verbose and len(info) > 1:
                for k, v in info[1]["per"].items():
                    print("  [%s] " % k + " ".join("%g%s%s" % (b, {"chop": "切", "hold": "串", "flip": "翻"}[t], it) for b, t, it in v))
    if not as_json:
        if warns:
            print("\nWARN（%d）：" % len(warns))
            for w in warns: print("  ! " + w)
        if errs:
            print("\nERROR（%d）：" % len(errs))
            for e in errs: print("  x " + e)
            print("\n结果：FAIL（%d 个 ERROR）" % len(errs))
        else:
            print("\n结果：PASS（0 ERROR，%d WARN）" % len(warns))
        print("=" * 72)
    else:
        print(json.dumps(summary, ensure_ascii=False))
    return summary


def find_beatmap(explicit=None):
    if explicit:
        return explicit if os.path.isfile(explicit) else None
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(os.path.dirname(here))
    for rel in ("assets/v2/beatmap.json", "assets/v2/music/beatmap.json"):
        p = os.path.join(root, rel)
        if os.path.isfile(p):
            return p
    return None


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    flags = [a for a in argv[1:] if a.startswith("--")]
    verbose = "--verbose" in flags
    as_json = "--json" in flags
    selftest = "--selftest" in flags
    if "--write-ref" in flags:
        i = argv.index("--write-ref")
        out = argv[i + 1] if i + 1 < len(argv) else "beatmap_reference.json"
        with open(out, "w", encoding="utf-8") as f:
            json.dump(reference_beatmap(), f, ensure_ascii=False, indent=1)
        print("已写出参考谱面（canonical 毫秒制）：%s" % out)
        return 0
    ok = True
    # 自测（显式 --selftest，或既未给文件也找不到谱面）
    if selftest or (not args and not find_beatmap(None)):
        errs, warns, info = validate(reference_beatmap(), verbose)
        print_report("内置参考骨架（自测）", errs, warns, info, verbose, as_json)
        ok = ok and not errs
        if info:
            a = info[0]
            got = dict(notes=a["notes"], chop=a["chop"], hold=a["hold"], flip=a["flip"], cells=a["cells"],
                       events=a["events"], combo_events=a["combo_events"], ref_max=a["ref_max"],
                       S=a["thresholds"]["S"], A=a["thresholds"]["A"], Bplus=a["thresholds"]["B+"], B=a["thresholds"]["B"])
            bad = [(k, got[k], REF_EXPECT[k]) for k in REF_EXPECT if got.get(k) != REF_EXPECT[k]]
            if bad:
                print("自测与 spec §9 期望不一致：", bad); ok = False
            elif not as_json:
                print("自测：分析器数值与 spec §9 期望完全一致 ✔")
        if selftest:
            return 0 if ok else 1
    path = find_beatmap(args[0] if args else None)
    if not path:
        print("找不到谱面：%s" % (args[0] if args else "assets/v2/beatmap.json / assets/v2/music/beatmap.json"))
        return 2
    try:
        with open(path, "r", encoding="utf-8") as f:
            bm = json.load(f)
    except Exception as e:
        print("读取/解析失败：%s（%s）" % (path, e)); return 2
    errs, warns, info = validate(bm, verbose)
    print_report(os.path.relpath(path), errs, warns, info, verbose, as_json)
    return 0 if not errs else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
