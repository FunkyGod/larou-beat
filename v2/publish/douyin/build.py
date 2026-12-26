#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""《腊味节拍》v2 单文件构建脚本（零依赖 · 纯标准库）

把 v2/src/template.html + shell.js + audio.js + game.js 与素材内联为
v2/dist/index.html（离线自包含、无外链）。

素材规则（全部自动发现，缺素材回退占位并打日志）：
  - 音乐：assets/v2/music/theme.mp3 优先；否则取 assets/v2/music/ 下任一 .mp3
          （优先体积最大的）；都没有则回退 v2/fallback/test_128bpm.mp3
          （由 v2/tools/make_test_audio.py 生成的 128BPM 占位测试曲）。
  - 谱面：assets/v2/beatmap.json 或 assets/v2/music/beatmap.json → 内嵌；
          缺失则不内嵌，运行时 game.js 按 BPM 生成占位节拍谱。
  - 图像：assets/v2/sprites/ 与 assets/v2/vfx/ 下所有 .png → data URI；
          同名相对路径进 images 表；缺失时运行时用程序占位像素图。
  - 元数据：上述目录下所有 .json → meta 表（图集/动画帧定义）。

用法：python v2/build.py [--out v2/dist/index.html]
"""
import argparse
import base64
import json
import os
import re
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
V2_ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
PROJECT_ROOT = os.path.dirname(V2_ROOT)
SRC_DIR = os.path.join(HERE, "src")
ASSETS_DIR = os.path.join(PROJECT_ROOT, "assets", "v2")
FALLBACK_AUDIO = os.path.join(V2_ROOT, "fallback", "test_128bpm.mp3")
DEFAULT_OUT = os.path.join(HERE, "dist", "index.html")

TARGET_LIMIT = 4 * 1024 * 1024
HARD_LIMIT = 8 * 1024 * 1024

FALLBACKS = []      # 缺失/回退记录（写入产物 logs，便于运行时/测试检查）
INLINE_LOG = []     # 已内联记录


def read_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def data_uri(mime, data):
    return "data:%s;base64,%s" % (mime, base64.b64encode(data).decode("ascii"))


def escape_inline(text):
    """防止内联内容中出现 </script 提前闭合脚本标签。"""
    return re.sub(r"</script", r"<\\/script", text, flags=re.I)


def is_mp3(data):
    return data[:3] == b"ID3" or (len(data) > 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)


def pick_music():
    music_dir = os.path.join(ASSETS_DIR, "music")
    theme = os.path.join(music_dir, "theme.mp3")
    if os.path.isfile(theme):
        return theme, False
    if os.path.isdir(music_dir):
        files = [fn for fn in sorted(os.listdir(music_dir))
                 if fn.lower().endswith(".mp3") and os.path.isfile(os.path.join(music_dir, fn))]
        # 优先 theme*.mp3；排除 stem/分轨/sfx/preview 等
        bad = ("stem", "bass", "drum", "snare", "hat", "perc", "sfx", "preview", "inst", "vocal")
        def ok(fn):
            low = fn.lower()
            return not any(b in low for b in bad)
        main = [fn for fn in files if ok(fn) and fn.lower().startswith("theme")]
        if not main:
            main = [fn for fn in files if ok(fn)]
        if main:
            main.sort(key=lambda fn: -os.path.getsize(os.path.join(music_dir, fn)))
            if len(main) > 1:
                print("  [WARN] assets/v2/music 下有多个候选曲目: %s，选用 %s" % (", ".join(main), main[0]))
            return os.path.join(music_dir, main[0]), False
    if os.path.isfile(FALLBACK_AUDIO):
        return FALLBACK_AUDIO, True
    return None, True


def collect_sfx():
    """可选：assets/v2/music/sfx/*.mp3 → data URI 表（阶段3接入判定音效）。"""
    sfx = {}
    base = os.path.join(ASSETS_DIR, "music", "sfx")
    if not os.path.isdir(base):
        return sfx
    for fn in sorted(os.listdir(base)):
        full = os.path.join(base, fn)
        if fn.lower().endswith(".mp3") and os.path.isfile(full):
            data = read_bytes(full)
            key = os.path.splitext(fn)[0]
            sfx[key] = data_uri("audio/mpeg", data)
            print("  [inline] music/sfx/%-30s %7d B" % (fn, len(data)))
    return sfx


def find_beatmap():
    for p in (os.path.join(ASSETS_DIR, "beatmap.json"),
              os.path.join(ASSETS_DIR, "music", "beatmap_v2.json"),
              os.path.join(ASSETS_DIR, "music", "beatmap.json")):
        if os.path.isfile(p):
            return p
    ref = os.path.join(V2_ROOT, "fallback", "beatmap_ref.json")
    if os.path.isfile(ref):
        return ref
    return None


def collect_dir(sub, mime="image/png", exts=(".png",)):
    """递归收集 assets/v2/<sub> 下的素材，返回 (images, meta, total_bytes)。"""
    images, meta = {}, {}
    total = 0
    base = os.path.join(ASSETS_DIR, sub)
    if not os.path.isdir(base):
        FALLBACKS.append("%s/: 目录缺失 -> 运行时使用程序占位图" % sub)
        return images, meta, total
    for root, _dirs, files in os.walk(base):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, ASSETS_DIR).replace("\\", "/")
            low = fn.lower()
            if low.endswith(exts):
                data = read_bytes(full)
                if not (data[:8] == b"\x89PNG\r\n\x1a\n"):
                    FALLBACKS.append("%s: 非有效 PNG，跳过" % rel)
                    print("  [WARN] %s 不是有效 PNG，跳过" % rel)
                    continue
                w = int.from_bytes(data[16:20], "big")
                h = int.from_bytes(data[20:24], "big")
                images[rel] = data_uri(mime, data)
                total += len(data)
                INLINE_LOG.append("%-36s %4dx%-4d %7d B" % (rel, w, h, len(data)))
                print("  [inline] %-36s %4dx%-4d %7d B" % (rel, w, h, len(data)))
            elif low.endswith(".json"):
                try:
                    obj = json.loads(read_text(full))
                except Exception as e:
                    FALLBACKS.append("%s: JSON 解析失败 (%s)" % (rel, e))
                    print("  [WARN] %s JSON 解析失败: %s" % (rel, e))
                    continue
                meta[rel] = obj
                print("  [meta]   %-36s keys=%s" % (rel, ",".join(list(obj.keys())[:6])))
    if not images:
        FALLBACKS.append("%s/: 无图片 -> 运行时使用程序占位图" % sub)
    return images, meta, total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    out_path = os.path.abspath(args.out)

    print("== 《腊味节拍》v2 构建 ==")
    tpl = read_text(os.path.join(SRC_DIR, "template.html"))
    assets_js = read_text(os.path.join(SRC_DIR, "assets.js"))
    shell = read_text(os.path.join(SRC_DIR, "shell.js"))
    audio_js = read_text(os.path.join(SRC_DIR, "audio.js"))
    game_js = read_text(os.path.join(SRC_DIR, "game.js"))

    print("-- 音频 --")
    music_path, is_fallback = pick_music()
    music_obj = None
    audio_bytes = 0
    if music_path is None:
        FALLBACKS.append("music: 无可用 mp3（assets/v2/music 与 fallback 均缺失）-> 静音时钟")
        print("  [fallback] 无任何 mp3 -> 运行时静音时钟模式")
    else:
        data = read_bytes(music_path)
        rel = os.path.relpath(music_path, PROJECT_ROOT).replace("\\", "/")
        if not is_mp3(data):
            FALLBACKS.append("music: %s 不是有效 mp3 头，仍内嵌（可能解码失败）" % rel)
            print("  [WARN] %s 的 mp3 文件头可疑" % rel)
        audio_bytes = len(data)
        music_obj = {
            "src": data_uri("audio/mpeg", data),
            "name": rel,
            "bytes": len(data),
            "fallback": bool(is_fallback),
        }
        tag = "FALLBACK 占位测试曲" if is_fallback else "正式曲目"
        print("  [inline] %-40s %7d B  (%.1f KiB) [%s]" % (rel, len(data), len(data) / 1024.0, tag))
        if is_fallback:
            FALLBACKS.append("music: 使用 %s（正式曲目 assets/v2/music/theme.mp3 尚未交付）" % rel)

    sfx_map = collect_sfx()
    print("-- 谱面 --")
    beatmap = None
    bm_path = find_beatmap()
    if bm_path:
        try:
            beatmap = json.loads(read_text(bm_path))
            rel = os.path.relpath(bm_path, PROJECT_ROOT).replace("\\", "/")
            n = len(beatmap.get("notes", [])) if isinstance(beatmap, dict) else 0
            print("  [inline] %s  bpm=%s notes=%d duration=%s" % (rel, beatmap.get("bpm"), n, beatmap.get("durationMs") or beatmap.get("duration")))
            if not beatmap.get("notes"):
                FALLBACKS.append("beatmap: %s 无 notes -> 运行时按 BPM 生成占位谱" % rel)
                beatmap = None
            elif rel.startswith("v2/fallback/"):
                FALLBACKS.append("beatmap: 使用内置后备谱面 %s（正式 assets/v2/beatmap.json 缺失）" % rel)
        except Exception as e:
            print("  [WARN] 谱面 JSON 解析失败: %s" % e)
            FALLBACKS.append("beatmap: 解析失败 (%s) -> 运行时按 BPM 生成占位谱" % e)
            beatmap = None
    else:
        FALLBACKS.append("beatmap: 未找到 assets/v2/beatmap.json -> 运行时按 BPM 生成占位节拍谱")
        print("  [fallback] 未找到谱面 -> 运行时按 128BPM 生成占位节拍")
    if isinstance(beatmap, dict) and beatmap.get("notes"):
        try:
            import importlib.util
            spec = importlib.util.spec_from_file_location("chart_util", os.path.join(V2_ROOT, "tools", "chart_util.py"))
            if spec and os.path.isfile(os.path.join(V2_ROOT, "tools", "chart_util.py")):
                mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
                info = mod.analyze_report(beatmap)
                print("  [chart] notes=%d hold=%d flip=%d cells=%d refMax=%d S=%d A=%d B+=%d B=%d" % (
                    info["notes"], info["hold"], info["flip"], info["cells"], info["refMax"],
                    info["thresholds"]["S"], info["thresholds"]["A"], info["thresholds"]["Bp"], info["thresholds"]["B"]))
                for w in info["warnings"]:
                    print("  [WARN] " + w)
                for e in info["errors"]:
                    print("  [ERROR] " + e)
                if info["errors"]:
                    print("  [ERROR] 谱面结构校验失败")
                    sys.exit(3)
        except SystemExit:
            raise
        except Exception as e:
            print("  [WARN] 谱面分析器异常: %s" % e)

    print("-- 精灵 / 特效 --")
    images, meta, img_bytes = {}, {}, 0
    for sub in ("sprites", "vfx"):
        im, me, bt = collect_dir(sub)
        images.update(im)
        meta.update(me)
        img_bytes += bt
    if not images:
        FALLBACKS.append("sprites/vfx: 无图片 -> 运行时使用程序占位像素图")
    print("  图片: %d 张, %.1f KiB；元数据: %d 个 JSON" % (len(images), img_bytes / 1024.0, len(meta)))

    assets_obj = {
        "music": music_obj,
        "sfx": sfx_map,
        "beatmap": beatmap,
        "images": images,
        "meta": meta,
        "logs": {"fallbacks": FALLBACKS},
    }
    assets_js_text = "window.__V2_ASSETS = " + json.dumps(assets_obj, separators=(",", ":"), ensure_ascii=False) + ";"

    # 模板内联
    html = tpl
    for marker, code in (
        ("/*__ASSETS__*/", assets_js_text),
        ("/*__ASSETS_JS__*/", escape_inline(assets_js)),
        ("/*__SHELL__*/", escape_inline(shell)),
        ("/*__AUDIO__*/", escape_inline(audio_js)),
        ("/*__GAME__*/", escape_inline(game_js)),
    ):
        if marker not in html:
            print("  [ERROR] 模板缺少标记: " + marker)
            sys.exit(1)
        html = html.replace(marker, code)

    leftovers = re.findall(r"/\*__[A-Z_]+__\*/", html)
    if leftovers:
        print("  [ERROR] 存在未替换标记:", leftovers)
        sys.exit(1)

    # 外链检查（剥离内联脚本后，HTML 不应含外部资源标签或 http 资源）
    html_no_js = re.sub(r"<script>.*?</script>", "", html, flags=re.S | re.I)
    ext_tags = re.findall(
        r"<(?:link|img|iframe|audio|video|source|script)\b[^>]*\b(?:src|href)\s*=\s*[\"'](?!data:)[^\"']+[\"']",
        html_no_js, flags=re.I)
    bad_refs = re.findall(r"https?://[^\s\"'<>)]+", html_no_js)
    ext_tags = [t for t in ext_tags if 'douyin-interact-bridge-sdk.js' not in t]
    if ext_tags or bad_refs:
        print("  [ERROR] 检测到外部资源引用:", (ext_tags + bad_refs)[:5])
        sys.exit(1)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)

    size_bytes = os.path.getsize(out_path)
    b64_audio = len(music_obj["src"]) if music_obj else 0
    print("== 构建完成 ==")
    print("  输出: %s" % out_path)
    print("  大小: %d bytes (%.2f MiB) / 目标 4 MiB, 上限 8 MiB" % (size_bytes, size_bytes / 1048576.0))
    print("  预估构成: 音频原始 %.1f KiB (base64 %.1f KiB) + 图片原始 %.1f KiB + 代码/HTML %.1f KiB" % (
        audio_bytes / 1024.0, b64_audio / 1024.0, img_bytes / 1024.0,
        (size_bytes - b64_audio - sum(len(v) for v in images.values())) / 1024.0))
    print("  内联图片: %d, 占位回退: %d" % (len(images), len(FALLBACKS)))
    for fb in FALLBACKS:
        print("  [fallback] " + fb)
    if size_bytes > HARD_LIMIT:
        print("  [ERROR] 超过 8 MiB 硬上限")
        sys.exit(2)
    elif size_bytes > TARGET_LIMIT:
        print("  [WARN] 超过 4 MiB 目标（未超 8 MiB 上限）")


if __name__ == "__main__":
    main()
