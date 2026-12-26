# 《腊味节拍》谱面格式规范（beatmap_spec v2.0）

> 配套：`docs/v2/GDD_v2.md` v2.0 · 校验器：`docs/v2/validate_chart.py`（构建前必须跑，0 ERROR 才可出包）
> 交付物：**`assets/v2/beatmap.json`**（副本 `assets/v2/music/beatmap_v2.json`，由 `assets/v2/music/gen_music.py` 生成；`v2/build.py` 自动内嵌）
> 状态：**定稿对齐版**。曲目 `assets/v2/music/theme.mp3`（128 BPM、4/4、45 小节 = 180 拍 = 84.375 s、mp3 时长 84.4 s）与谱面（157 音符、8 段）均已交付，经 `validate_chart.py` 校验 **PASS（0 ERROR / 0 WARN）**。
> 原则：**音乐与谱面分离**——游戏运行时不硬编码任何时间点，全部由 `bpm / offsetMs / sections / notes` 推算。

---

## 1. 顶层 JSON（canonical，与已交付文件同构）

```json
{
  "version": "2.0",
  "title": "腊味节拍",
  "bpm": 128,
  "timeSignature": "4/4",
  "offsetMs": 0,
  "durationMs": 84375,
  "approachMs": 937.5,
  "beats": 180,
  "sections": [
    {"id": "intro",   "name": "开灶",         "startMs": 0,     "endMs": 7500,  "startBeat": 0,   "endBeat": 16},
    {"id": "verse",   "name": "上桌",         "startMs": 7500,  "endMs": 22500, "startBeat": 16,  "endBeat": 48},
    {"id": "build",   "name": "熏火",         "startMs": 22500, "endMs": 37500, "startBeat": 48,  "endBeat": 80},
    {"id": "drop_a",  "name": "九大碗·开席",  "startMs": 37500, "endMs": 52500, "startBeat": 80,  "endBeat": 112},
    {"id": "drop_b",  "name": "九大碗·上菜",  "startMs": 52500, "endMs": 67500, "startBeat": 112, "endBeat": 144},
    {"id": "breathe", "name": "回气",         "startMs": 67500, "endMs": 71250, "startBeat": 144, "endBeat": 152},
    {"id": "climax",  "name": "终爆",         "startMs": 71250, "endMs": 75000, "startBeat": 152, "endBeat": 160},
    {"id": "outro",   "name": "收尾",         "startMs": 75000, "endMs": 84375, "startBeat": 160, "endBeat": 180}
  ],
  "notes": [
    {"id": "n001", "t": 3750,  "beat": 8,    "type": "chop", "item": "ribs",   "lane": 0, "dur": 0},
    {"id": "n017", "t": 13125, "beat": 28,   "type": "hold", "item": "sausage","lane": 2, "dur": 937.5,
     "hold": {"beats": 2, "endMs": 14062.5, "cells": 1}},
    {"id": "n020", "t": 15469, "beat": 33,   "type": "flip", "item": "chicken","lane": 0, "dur": 0, "dir": "any"},
    {"id": "n060", "t": 37500, "beat": 80,   "type": "chop", "item": "ribs",   "lane": 0, "dur": 0, "accent": 1},
    {"id": "n157", "t": 80625, "beat": 172,  "type": "chop", "item": "ribs",   "lane": 0, "dur": 0, "accent": 1}
  ]
}
```

### 1.1 顶层字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `version` | string `"2.0"` | 是 | 兼容数字 `2` |
| `title` | string | 否 | `"腊味节拍"`，仅元信息 |
| `bpm` | number | 是 | **128**（允许 124–132 整数；变更须重出曲目与谱面；游戏不硬编码） |
| `timeSignature` | string | 是 | `"4/4"`（仅支持 4/4） |
| `offsetMs` | number（毫秒） | 是 | 音频 0 点到 **beat 0** 的毫秒数；当前 `0`（允许 0–50 ms 母带前导静音） |
| `durationMs` | number（毫秒） | 是 | 音频总长；当前 `84375`（`theme.mp3` 实测 84.4 s；曲式 84.375 s 收束到静音）。校验容差 ±100 ms |
| `approachMs` | number（毫秒） | 是 | 音符提前出现时间 = **2 拍 = 937.5 ms**（速度 324.27 px/s，生成线 y=98 → 判定线 y=402） |
| `beats` | int | 是 | 总拍数 = 45 小节 × 4 = **180**（`outro.endBeat`） |
| `sections` | array | 是 | 8 段，按时间升序、首尾相接覆盖 `[0, beats)`；每项 `{id, name, startMs, endMs, startBeat, endBeat}`（`intensity` 可选 0–1，供演出用） |
| `notes` | array | 是 | 按 `t`（及 `beat`）严格升序；每项见 §2 |

### 1.2 8 个段落（固定，与 `gen_music.py::SECTIONS` 一致）

| 顺序 | `id` | `name` | 小节（0 起） | 拍 | 时间（ms） | 小节数 |
|---|---|---|---|---|---|---|
| 1 | `intro` | 开灶 | 0–3 | 0–16 | 0–7500 | 4 |
| 2 | `verse` | 上桌 | 4–11 | 16–48 | 7500–22500 | 8 |
| 3 | `build` | 熏火 | 12–19 | 48–80 | 22500–37500 | 8 |
| 4 | `drop_a` | 九大碗·开席 | 20–27 | 80–112 | 37500–52500 | 8 |
| 5 | `drop_b` | 九大碗·上菜 | 28–35 | 112–144 | 52500–67500 | 8 |
| 6 | `breathe` | 回气 | 36–37 | 144–152 | 67500–71250 | 2 |
| 7 | `climax` | 终爆 | 38–39 | 152–160 | 71250–75000 | 2 |
| 8 | `outro` | 收尾 | 40–44 | 160–180 | 75000–84375 | 5 |

- 五段式概览：开灶 / 上桌 / 熏火 / 九大碗（`drop_a`+`drop_b`+`breathe`+`climax`）/ 收尾。
- `startMs = offsetMs + startBeat × 468.75`，`endMs = offsetMs + endBeat × 468.75`（±0.6 ms）。

---

## 2. `notes[]` 字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 建议 | `n001`… 递增（调试/日志） |
| `t` | number（毫秒） | 是 | 判定时刻（头判）的绝对时间：`t = offsetMs + beat × 60000 / bpm`（128 BPM → `beat × 468.75`）；整数毫秒或 1 位小数（舍入 ≤0.5 ms，校验容差 ±3 ms） |
| `beat` | number（0.5 的整数倍） | 是 | 拍位置（相对 beat 0）；**只允许 0.5 拍网格（4 分 / 8 分）；禁止 16 分**；校验以 `beat` 为准并核对 `t` |
| `type` | string | 是 | `"chop"`（切/点）· `"hold"`（串/按住）· `"flip"`（翻/滑）。别名见 §7 |
| `item` | string | 是 | 9 个之一：`leg ribs tail head fish chicken duck goose sausage`；必须与 `type` 对应（§2.1） |
| `lane` | int 0/1/2 | 是 | 视觉轨道（0 左 / 1 中 / 2 右）；**不影响判定**；必须等于该腊味的固定主轨（§2.1） |
| `dur` | number（毫秒） | 是 | 非 hold 必须为 `0`；`hold` 为持续毫秒 = `durBeats × 468.75`（2 拍 = 937.5；3 拍 = 1406.25；4 拍 = 1875），且 **1.5 拍 ≤ dur ≤ 4 拍（703–1875 ms）** |
| `hold` | object | hold 可选 | 冗余校验字段 `{ "beats": 持续拍数, "endMs": 尾判绝对毫秒 = t + dur, "cells": ceil(beats) − 1 }`；缺省时开发用 `dur` 计算（2 拍→1，3 拍→2，4 拍→3） |
| `dir` | string | 仅 flip 可选 | `"any"`（默认）/ `"left"` / `"right"` / `"up"`：**仅箭头视觉提示方向，判定接受任意方向**（参考谱面全部 `"any"`） |
| `accent` | 0/1 | 否 | 重音标记：参考谱面在拍 **80**（开碗）、**128**（上菜）、**152**（终爆）、**160**（收尾强拍）、**172**（最后一击）置 1；仅放大冲击环/微震，不影响判定与计分 |

### 2.1 固定映射（强约束）

| `type` | 操作 | `item`（中文） | 固定 `lane` | 判定方式 | 持续分 cells |
|---|---|---|---|---|---|
| `chop` | 切（轻点） | `ribs` 排骨 | **0** 左 | 单次（±50/95/140 ms） | — |
| `chop` | 切 | `head` 猪头 | **1** 中 | 单次 | — |
| `chop` | 切 | `fish` 腊鱼 | **2** 右 | 单次 | — |
| `hold` | 串（按住） | `leg` 腊后腿 | **0** 左 | 头判 + 持续分 + 尾判 | `ceil(dur/468.75) − 1` |
| `hold` | 串 | `tail` 猪尾 | **1** 中 | 同上 | 同上 |
| `hold` | 串 | `sausage` 香肠串 | **2** 右 | 同上 | 同上 |
| `flip` | 翻（滑动） | `chicken` 鸡 | **0** 左 | 单次（滑动手势） | — |
| `flip` | 翻 | `duck` 鸭 | **1** 中 | 单次（滑动手势） | — |
| `flip` | 翻 | `goose` 鹅 | **2** 右 | 单次（滑动手势） | — |

### 2.2 时间换算

```
SPB_MS = 60000 / bpm              （128 BPM → 468.75 ms/拍）
t(beat)     = offsetMs + beat × SPB_MS
beat(t)     = (t − offsetMs) / SPB_MS
t_end(hold) = t + dur = offsetMs + (beat + durBeats) × SPB_MS
```

---

## 3. 谱面硬约束（V1–V15；`docs/v2/validate_chart.py` 实现，构建前必须 0 ERROR）

| # | 规则 | 为什么 |
|---|---|---|
| V1 | `version ∈ {"2.0", 2}`；`bpm` 为 124–132 整数且全曲统一；`timeSignature == "4/4"` | 单曲单 BPM，网格一致 |
| V2 | 每个 `beat` 是 0.5 的整数倍 | 只用 4 分 / 8 分；**禁止 16 分**（234 ms 是单拇指最快安全间隔） |
| V3 | `notes` 按 `t/beat` 严格递增；任意两音符 `beat` 差 ≥ 0.5，且**不得相等（禁止双押/同时押/和弦）** | 单拇指永不出现同拍两音符 |
| V4 | `offsetMs ∈ [0, 50]`；`末段 endMs(84375) ≤ durationMs ≤ 末段 endMs + 1500`（允许尾韵余量；音频 85700 ms 亦可接受，>84375 时记 WARN）；`approachMs == 937.5`（±1）；`beats == 180`；`|t − (offsetMs + beat×SPB_MS)| ≤ 3 ms`；秒制 `t`（max t < 200）自动 ×1000 并 WARN | 谱面与 `theme.mp3` 对齐 |
| V5 | `flip` 与前一音符间隔 ≥ 0.75 拍（若存在），与后一音符间隔 ≥ 0.75 拍（若存在） | 滑动手势前后留拇指复位时间（≥352 ms） |
| V6 | `hold`：`dur ∈ [703, 1875] ms`（1.5–4 拍）；`dur/468.75` 与 `hold.beats` 一致（±2 ms）；`hold.endMs = t + dur`（±3 ms）；`hold.cells = ceil(dur/468.75) − 1` | 长按可跟拍、可校验 |
| V7 | `hold` 区间内及尾部之后 0.5 拍（234.375 ms）内无其他音符起音：`beat_next ≥ beat + durBeats + 0.5` | 单拇指按住期间无法处理别的音符 → 长按是「孤岛」 |
| V8 | 连续 0.5 拍间隔（8 分）起音构成的 run **最多 4 个音符**；且该 run 最后一个音符之后的下一个起音间隔 **≥ 1.0 拍** | 8 分连打不过 4 连，随后换气 |
| V9 | 任意 4 拍窗口起音数 ≤ 8；任意 8 拍窗口起音数 ≤ 14 | 密度上限 |
| V10 | `type ↔ item ↔ lane` 符合 §2.1；非 hold `dur == 0`；hold 必须有 `dur` | 数据一致性 |
| V11 | 每个 `beat ∈ [0, 180)` 且落在某 section；首音符 `beat ≥ 8`；**最后可判定音符 `beat = 172`**，其后无音符；`beat ∈ (4, 8)` 内无音符 | 开灶 2 小节开场倒数；最后一击落在 80.625 s 大锣，之后余韵无音符 |
| V12 | 8 段 `id/name/startBeat/endBeat/startMs/endMs` 与 §1.2 一致（±0.6 ms、±1 ms）；各段音符数在 §5.2 容差内；`breathe` 含拍 144 起 4 拍 `hold leg`（dur 1875、3 cells）；`drop_b` ≥ 4 个 flip；`verse`/`build` 各 ≥ 3 个 hold | 段落结构与音乐对齐 |
| V13 | 前 4 个音符必须是 `chop`（`ribs, ribs, head, fish`），拍位 **8、10、12、14**，间隔 2 拍；**首个长按 = 拍 28 `sausage` 2 拍（dur 937.5 ms）；首个翻面 = 拍 33 `chicken`**；`beat ∈ (4, 8)` 无音符 | 首局 10 秒教学与保底依赖；首个长按/翻面位置即教学节奏锚点（13.125 s / 15.469 s） |
| V14 | 9 种 `item` 各 ≥ 4 次；且 `beat ≤ 48`（22.5 s 前）9 种全部至少出现 1 次；`hold` 总数 ≥ 10；`flip` 总数 ≥ 15；**长按比例（hold/总音符）5%–15%**（参考 7.6%） | 9 种腊味 30 秒内认全；长按/翻面有足够练习量且不过量 |
| V15 | 全曲音符总数 145–175；`climax` ≥ 8 | 总节奏曲线与终爆强度 |

> `validate_chart.py` 输出：`[分析器]` 摘要（音符/类型/cells/判定事件/计入连击/`refMax`/四档阈值/峰值/8 分 run/段落统计/里程碑/15 s 窗口/腊味分布）+ `WARN` + `ERROR` + `PASS/FAIL`；`--json` 输出机器可读摘要；`--write-ref <out>` 可导出 canonical 参考谱面。
> **当前交付校验结果（`python docs/v2/validate_chart.py assets/v2/beatmap.json`）：PASS（0 ERROR，0 WARN）。**

---

## 4. 音乐事实与节拍锚点（对齐 `assets/v2/music/gen_music.py` 与 `theme.mp3`；已交付）

| 项 | 值 |
|---|---|
| BPM / 拍号 | 128 · 4/4（1 拍 = 468.75 ms，1 小节 = 1875 ms） |
| 小节 / 拍 / 时长 | 45 小节 = **180 拍 = 84375 ms**；`theme.mp3` 实测 84.4 s（84375 ms，末小节余韵收束到静音）；`offsetMs = 0` |
| 段落 | 8 段：开灶 4 小节 / 上桌 8 / 熏火 8 / 九大碗·开席 8 / 九大碗·上菜 8 / 回气 2 / 终爆 2 / 收尾 5 |
| 乐句 | 每 4 小节 / 每 8 拍为一组；drop 的填充小节为 bar 23（拍 92–96 区间内的末拍滚奏）与 bar 27（同）等 |

**节拍锚点（音乐已含对应元素，谱面/演出必须贴合）**

| 拍 | 时间（ms） | 音乐/谱面 | 游戏用途 |
|---|---|---|---|
| 0 | 0 | 大锣「开灶点火」+ pad | 亮相、阿椒 `chef_idle`、印章「开灶」 |
| 0–3 | 0–1406 | 4 下重鼓（每拍 1 下） | 砧板每拍脉冲 + 鼓点冲击环；提示「听鼓点 · 跟着点！」 |
| 4 / 5 / 6 | 1875 / 2344 / 2813 | 3 下木梆（`sfx count`） | 屏幕「3」「2」「1」大字（每拍 1 个） |
| 7 | 3281 | 吸气/空拍 + riser | 「开灶！」一闪 |
| **8 / 10 / 12 / 14** | 3750 / 4688 / 5625 / 6562 | 主题动机 + 每 2 拍清晰拍点 | **4 个教学「切」音符（首局保底）**：`ribs, ribs, head, fish` |
| 16 | 7500 | 上桌强拍（镲 + 爆竹） | 印章「上桌」；verse 起 |
| 28–30 | 13125–14063 | 长音/持续 2 拍 | **第 1 个长按**（`sausage`，2 拍，cells 1） |
| 33 / 35 / 38 | 15469 / 16406 / 17813 | 带「扬/翻」感的高音或电子声 | **第 1 组翻面**（`chicken` / `duck` / `goose`） |
| 48 | 22500 | 熏火强拍（中锣 + 加层） | 印章「熏火」；build 起；密度爬升 |
| 76–80 | 35625–37500 | riser + 鼓 fill，拍 79.5 收束 | 拍 80 前吸气（拍 79.5 后无音符） |
| **80** | **37500** | **大锣「九大碗开碗」+ 爆竹 + 全奏 hook** | **开碗**：印章「九大碗」、红金暖光、`drop_gong`、`accent:1` |
| 112–144 | 52500–67500 | 上菜：中锣 + 爆竹 + 全奏变奏 | 印章「上菜」；密度最高段（2.40/s）；拍 128 `accent:1` |
| 144–148 | 67500–69375 | 骤停：唢呐/古筝 4 拍长音托住 + 蒸汽 | **回气 4 拍长按**（`leg`，dur 1875 ms，cells 3：拍 145/146/147） |
| 148–152 | 69375–71250 | 上行短句 + 渐强 riser | 回气后半 4 分音符（切、切、翻、切） |
| **152** | **71250** | **大锣「终爆」+ 全奏冲刺** | 印章「终爆」、`accent:1`；4 分 + 8 分推进（拍 158.5→159→159.5→160 四连 8 分收束） |
| **160** | **75000** | **大锣「收尾」+ 镲 + 爆竹** | 印章「收尾」、`accent:1`；4 分渐疏 |
| **172** | **80625** | **大锣「最后一击」+ 底鼓 + 镲 + 终止和弦 + 古筝刮奏** | **最后一击**（`chop ribs, accent:1`）；阿椒 `cheer`；之后无音符 |
| 172–180 | 80625–84375 | 余韵（古筝刮奏/鞭炮/尾音衰减至静音，82.5 s 后到文件结束） | 烟花/谢幕/结算过渡；`durationMs` 84375 结束 → 结算 |

---

## 5. 段落预算（参考谱面 = 已交付谱面；容差供重写/微调时校验）

### 5.1 参考谱面分段统计（`validate_chart.py` 实测输出）

| section | 拍 | 时间（ms） | 音符 | 密度(个/s) | chop | hold | flip | 长按比例 | cells | 8 分起音（段内归属） | 峰值（1 s，段内） | 累计 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `intro` 开灶 | 0–16 | 0–7500 | 4 | 0.53 | 4 | 0 | 0 | 0% | 0 | 0 | 2 | 4 |
| `verse` 上桌 | 16–48 | 7500–22500 | 28 | 1.87 | 22 | 3 | 3 | 10.7% | 3 | 1 | 3 | 32 |
| `build` 熏火 | 48–80 | 22500–37500 | 30 | 2.00 | 23 | 3 | 4 | 10.0% | 3 | 6 | 4（t≈32.1 s） | 62 |
| `drop_a` 开席 | 80–112 | 37500–52500 | 32 | 2.13 | 26 | 3 | 3 | 9.4% | 3 | 8 | 4 | 94 |
| `drop_b` 上菜 | 112–144 | 52500–67500 | 36 | 2.40 | 30 | 1 | 5 | 2.8% | 1 | 11 | 4 | 130 |
| `breathe` 回气 | 144–152 | 67500–71250 | 5 | 1.33 | 3 | 1 | 1 | 20.0% | 3 | 0 | 3 | 135 |
| `climax` 终爆 | 152–160 | 71250–75000 | 10 | 2.67 | 9 | 0 | 1 | 0% | 0 | 3 | 4 | 145 |
| `outro` 收尾 | 160–180 | 75000–84375 | 12 | 1.28 | 10 | 1 | 1 | 8.3% | 1 | 1 | 3 | 157 |
| **合计** | 0–180 | 0–84375（音频 84.4 s） | **157** | **1.86** | **127** | **12** | **18** | **7.6%** | **15** | **30（跨段另 5，共 35）** | **4** | **157** |

- **判定事件** = 157 + 15（持续分）+ 12（长按尾判）= **184**；计入连击 = 157 + 12 = **169**。
- **长按 12 条**（逐条：拍 28 `sausage`(2)、42 `tail`(2)、45 `leg`(2)、53 `leg`(3)、62 `sausage`(2)、73 `tail`(2)、90 `sausage`(2)、102 `leg`(2)、110 `tail`(2)、134 `sausage`(2)、144 `leg`(4)、166 `tail`(2)）：2 拍×10 + 3 拍×1 + 4 拍×1 = 27 拍；cells = 1×10 + 2 + 3 = **15**。
- **翻面 18 次**：拍 33、35、38；51、58.5、67.5、71.5；83.5、95.5、99.5；114.5、122、131.5、138.5、142.5；150.5；155.5；163。
- **腊味分布**：ribs 50、head 41、fish 36、chicken 7、goose 6、duck 5、leg 4、tail 4、sausage 4；**9 种全部在拍 48（22.5 s）前登场**（最晚 `leg` 拍 45 = 21.09 s）。
- **8 分间隔起音 35 处**（按前音符归属：intro 0 / verse 1 / build 6 / drop_a 8 / drop_b 11 / breathe 0 / climax 3 / outro 1 = 30，加跨段 5 处：47.5→48、79.5→80、143.5→144、151.5→152、159.5→160）；**最长 8 分 run = 4**（158.5→159→159.5→160）；**16 分 = 0**；**双押 = 0**。
- **1 s / 2 s 窗口峰值 = 4 / 6**；与 `breathe` 的 4 拍孤岛长按（无并行音符）。
- **里程碑累计**（含该时刻整拍上的音符）：15 s→19（不含 18）；**30 s→45**；45 s→79；**60 s→114**（不含 113）；75 s→146（不含 145）；80.625 s→157。
- **15 s 窗口**：0–15 s 18（1.20/s）｜15–30 s 27（1.80/s）｜30–45 s 34（2.27/s）｜60–75 s 32（2.13/s）｜45–60 s 34（2.27/s）｜75–84.375 s 12（1.28/s）。

### 5.2 容差（重写/微调时 V12/V15 使用）

| section | 音符数 | 结构要求 |
|---|---|---|
| `intro` | **必须 4** | 仅拍 8/10/12/14 `chop ribs/ribs/head/fish`（V13） |
| `verse` | 26–32，hold ≥ 3，flip ≥ 3 | 4 分主体 + 长按 + 翻面；22.5 s 前 9 种腊味全部登场（V14） |
| `build` | 27–34，hold ≥ 3，flip ≥ 3 | 密度爬升至 2.0/s 左右；长按×3、翻面×4 |
| `drop_a` | 30–38，hold 3–4，flip ≥ 3 | 首音符拍 80（`accent:1`）；含 8 分成对 |
| `drop_b` | 32–40，flip ≥ 4 | 全曲最密（2.4/s 左右）；可含 8 分三连但 run ≤ 4 |
| `breathe` | 4–6；**必须含拍 144 起 4 拍 `hold leg`（dur 1875、cells 3）** | 拍 144–148 长按独占；148–152 为 4 分（切/切/翻/切） |
| `climax` | 8–12 | 拍 152（`accent:1`）；含 8 分推进，末段不得与拍 160 前的空档冲突 |
| `outro` | 10–14，hold 1，flip 1 | 拍 160（`accent:1`）起；**最后一击拍 172（`accent:1`）**；172.5 后无音符 |
| 全曲 | 145–175；hold 10–14；flip 15–22；9 种 item 各 ≥ 4 | — |

> 任何重写/微调都须再次通过 `validate_chart.py`；阈值与统计以分析器输出为准（若变化，同步更新 GDD §5.4/§6.2 对照值或注明以分析器为准）。

---

## 6. 参考谱面骨架（44 小节，157 音符；= 已交付 `assets/v2/beatmap.json`，已过 V1–V15）

> 记法：`拍位 操作 腊味`；切=`chop`、串=`hold`（括号为 `durBeats`；`dur(ms) = durBeats×468.75`）、翻=`flip`。`lane` 按 §2.1 自动（排骨/后腿/鸡=0，猪头/猪尾/鸭=1，腊鱼/香肠串/鹅=2）。`t(ms) = round(beat × 468.75)`。`accent:1`：拍 80、128、152、160、172。`dir:"any"` 用于全部 flip。

### 6.1 开灶 intro（bars 1–4，拍 0–16，0–7.5 s，4 音符）

| 小节 | 音符 |
|---|---|
| bar01 | （空拍：拍 0 大锣 + 拍 0–3 四下单鼓；拍 4/5/6 三下木梆 = 3-2-1；拍 7 吸气） |
| bar02 | （空拍至拍 8） |
| bar03 | 8 切 ribs · 10 切 ribs |
| bar04 | 12 切 head · 14 切 fish |

### 6.2 上桌 verse（bars 5–12，拍 16–48，7.5–22.5 s，28 音符：切 22 / 串 3 / 翻 3）

| 小节 | 音符 |
|---|---|
| bar05 | 16 切 head · 17 切 fish · 18 切 ribs · 19 切 head |
| bar06 | 20 切 fish · 21 切 ribs · 22 切 head · 23 切 fish |
| bar07 | 24 切 ribs · 25 切 head · 26 切 fish · 27 切 ribs |
| bar08 | **28 串 sausage(2 拍)** · 31 切 ribs |
| bar09 | 32 切 ribs · **33 翻 chicken** · 34 切 head · **35 翻 duck** |
| bar10 | 36 切 fish · 37 切 ribs · **38 翻 goose** · 39 切 head |
| bar11 | 40 切 ribs · 41 切 fish · **42 串 tail(2 拍)** |
| bar12 | 44.5 切 ribs · **45 串 leg(2 拍)** · 47.5 切 head |

### 6.3 熏火 build（bars 13–20，拍 48–80，22.5–37.5 s，30 音符：切 23 / 串 3 / 翻 4）

| 小节 | 音符 |
|---|---|
| bar13 | 48 切 ribs · 49 切 head · 50 切 fish · **51 翻 chicken** |
| bar14 | 52 切 ribs · **53 串 leg(3 拍)** |
| bar15 | 56.5 切 head · 57.5 切 ribs · **58.5 翻 duck** · 59.5 切 fish |
| bar16 | 60 切 ribs · 61 切 head · **62 串 sausage(2 拍)** |
| bar17 | 64.5 切 fish · 65.5 切 ribs · 66.5 切 head · **67.5 翻 goose** |
| bar18 | 68.5 切 ribs · 69.5 切 head · 70 切 fish · 70.5 切 ribs · **71.5 翻 chicken** |
| bar19 | 72.5 切 head · **73 串 tail(2 拍)** · 75.5 切 fish |
| bar20 | 76.5 切 ribs · 77.5 切 head · 78 切 ribs · 79 切 head · 79.5 切 fish |

### 6.4 九大碗·开席 drop_a（bars 21–28，拍 80–112，37.5–52.5 s，32 音符：切 26 / 串 3 / 翻 3）

| 小节 | 音符 |
|---|---|
| bar21 | **80 切 ribs `accent:1`** · 81 切 head · 82 切 fish · 82.5 切 ribs · **83.5 翻 chicken** |
| bar22 | 84.5 切 head · 85.5 切 ribs · 86.5 切 fish · 87 切 head · 87.5 切 ribs |
| bar23 | 88.5 切 fish · 89.5 切 ribs · **90 串 sausage(2 拍)** |
| bar24 | 92.5 切 head · 93.5 切 fish · 94.5 切 ribs · **95.5 翻 duck** |
| bar25 | 96.5 切 head · 97.5 切 ribs · 98.5 切 fish · **99.5 翻 goose** |
| bar26 | 100.5 切 ribs · 101.5 切 fish · **102 串 leg(2 拍)** |
| bar27 | 104.5 切 head · 105.5 切 ribs · 106.5 切 fish · 107 切 head · 107.5 切 ribs |
| bar28 | 108.5 切 fish · 109.5 切 head · **110 串 tail(2 拍)** |

### 6.5 九大碗·上菜 drop_b（bars 29–36，拍 112–144，52.5–67.5 s，36 音符：切 30 / 串 1 / 翻 5）

| 小节 | 音符 |
|---|---|
| bar29 | 112.5 切 ribs · 113.5 切 head · **114.5 翻 chicken** · 115.5 切 fish |
| bar30 | 116.5 切 ribs · 117.5 切 head · 118 切 fish · 118.5 切 ribs · 119.5 切 head |
| bar31 | 120 切 fish · 121 切 ribs · **122 翻 goose** · 123 切 head · 123.5 切 ribs |
| bar32 | 124 切 fish · 125 切 head · 126 切 ribs · 126.5 切 fish · 127.5 切 head（`accent:1` → 128 开上菜） |
| bar33 | **128 切 ribs `accent:1`** · 129 切 fish · 130 切 head · 130.5 切 ribs · **131.5 翻 duck** |
| bar34 | 132.5 切 fish · 133.5 切 head · **134 串 sausage(2 拍)** |
| bar35 | 136.5 切 ribs · 137.5 切 fish · **138.5 翻 chicken** · 139.5 切 head |
| bar36 | 140 切 ribs · 140.5 切 fish · 141.5 切 head · **142.5 翻 duck** · 143.5 切 ribs |

> 注：bar32 的最后一音为 127.5（`切 head`），bar33 首音 128 `切 ribs`（`accent:1`）——与交付文件一致。

### 6.6 回气 breathe（bars 37–38，拍 144–152，67.5–71.25 s，5 音符：切 3 / 串 1 / 翻 1）

| 小节 | 音符 |
|---|---|
| bar37 | **144 串 leg(4 拍 → 148；cells 3：拍 145/146/147)** |
| bar38 | 148.5 切 head · 149.5 切 ribs · **150.5 翻 goose** · 151.5 切 fish |

### 6.7 终爆 climax（bars 39–40，拍 152–160，71.25–75.0 s，10 音符：切 9 / 翻 1）

| 小节 | 音符 |
|---|---|
| bar39 | **152 切 ribs `accent:1`** · 153 切 head · 153.5 切 fish · 154.5 切 ribs · **155.5 翻 chicken** |
| bar40 | 156.5 切 head · 157.5 切 ribs · 158.5 切 fish · 159 切 head · 159.5 切 ribs（158.5→159→159.5→160 四连 8 分收束） |

### 6.8 收尾 outro（bars 41–45，拍 160–180，75.0–84.375 s，12 音符：切 10 / 串 1 / 翻 1）

| 小节 | 音符 |
|---|---|
| bar41 | **160 切 ribs `accent:1`** · 161 切 head · 162 切 fish · **163 翻 goose** |
| bar42 | 164 切 ribs · 165 切 head · **166 串 tail(2 拍)** |
| bar43 | 168.5 切 fish · 169.5 切 ribs · 170.5 切 head · 171.5 切 fish |
| bar44 | **172 切 ribs `accent:1`（最后一击）** |
| bar45 | （空拍：余韵至 84.375 s / 音频 84.4 s 结束） |

> 完整逐音符数据以 **`assets/v2/beatmap.json`** 为准（157 条）；本表与之逐条一致，可用 `python docs/v2/validate_chart.py assets/v2/beatmap.json --verbose` 核对。

---

## 7. 兼容与别名（构建/读取时容错）

| 可能的写法 | canonical |
|---|---|
| `type: "tap"` / `"cut"` | `"chop"` |
| `type: "swipe"` / `"slide"` / `"flick"` | `"flip"` |
| `type: "string"` / `"press"` / `"skewer"` | `"hold"` |
| 额外字段 `action: cut/skewer/flip` | 可忽略；若提供应与 `type` 对应 |
| `t` 为秒（< 200 浮点） | ×1000 毫秒 |
| `dur` 为拍数或秒（0 < dur ≤ 8） | ×468.75 毫秒（同时补 `durBeats`） |
| `offset` / `duration`（秒制） | ×1000 → `offsetMs` / `durationMs` |
| `sections` 用 `{start, end}`（秒/毫秒） | 自动换算并补 `startBeat/endBeat` |
| `version: 2` | 接受（等同 `"2.0"`） |

> 字段语义变更须同时更新本文件与 GDD §15，并由 Lead 同步全员。

---

## 8. 运行时分析器（开发实现要求）

1. **判定事件序列**：遍历 `notes`（按 `t` 升序）：每个音符 1 次头判事件；每个 `hold`：`cells = ceil(dur / SPB_MS) − 1`（2 拍→1、3 拍→2、4 拍→3），在 `t + k×SPB_MS`（k=1..cells）产生持续分事件，在 `t + dur` 产生 1 次尾判事件。连击只由「头判」与「尾判」推动；持续分按当前连击倍率计分但不改连击。
2. **连击倍率**：`combo < 10 → 1.00；< 25 → 1.05；< 50 → 1.10；< 100 → 1.15；< 150 → 1.20；≥ 150 → 1.30`（用判定事件发生前的 combo 查表）。
3. **基础分**：天衣 1000 / 巴适 700 / 要得 400（头判、chop、flip）；长按尾判 600 / 420 / 240；持续分 150。
4. **理论满分 `refMax`**：把全部事件按「天衣无缝 + 连击不断」模拟求和 → 参考谱面 = **192,525**。
5. **评级阈值**：`S = round10(refMax×0.90)`；`A = round10(refMax×0.78)`；`B+ = round10(refMax×0.66)`；`B = round10(refMax×0.50)`；`C` 其余；**熄火固定 C**。`round10(x) = Math.round(x/10)*10`。参考值：**S 173,270 / A 150,170 / B+ 127,070 / B 96,260**。「离下一档差多少」= `下一档阈值 − 本年味值`（向上取整到 10）。
6. **调试输出**：`notes / holds / cells / judgmentEvents / comboEvents / refMax / thresholds / 各段音符数与密度 / 校验结果`；`?debug=1` 面板与构建日志各打一份。
7. **构建闸门**：`v2/build.py` 内嵌前运行 `docs/v2/validate_chart.py assets/v2/beatmap.json`（或 `--json` 取摘要），有 ERROR 即中止并打印违例。

---

## 9. 交付状态、编译/校验命令与待对齐

**已交付并校验通过**
- `assets/v2/music/theme.mp3`（1.35 MB，128 kbps，44.1 kHz 立体声，84.4 s）+ `theme.wav` 母带；
- `assets/v2/beatmap.json`（= `assets/v2/music/beatmap_v2.json`，157 音符，8 段，canonical 毫秒制）；
- `assets/v2/music/sfx/*.mp3`：`hit_tianyi`、`hit_bashi`、`hit_yaode`、`hold_start`、`hold_cell`、`hold_end`、`flip`、`miss`、`combo`、`count`、`drop_gong`、`firework`、`stove_out`、`record`、`ui_tap`（命名以此为准；GDD §10.4 已对齐）；
- `docs/v2/validate_chart.py`（本规范校验器 + 分析器）：对上述谱面 **PASS（0 ERROR / 0 WARN）**，摘要 `157 / hold 12 / flip 18 / cells 15 / events 184 / combo 169 / refMax 192525 / S 173270 / A 150170 / B+ 127070 / B 96260`。

**命令**
```
python docs/v2/validate_chart.py                       # 校验 assets/v2/beatmap.json（找不到则自测）
python docs/v2/validate_chart.py --selftest            # 内置参考骨架自测（与 §5.1 期望值比对）
python docs/v2/validate_chart.py assets/v2/beatmap.json --json    # 机器可读摘要（CI/构建）
python docs/v2/validate_chart.py --write-ref tmp.json  # 导出 canonical 参考谱面
```

**待对齐（不阻塞当前交付）**
| 项 | 现状 | 处理 |
|---|---|---|
| 谱面文件 | `assets/v2/beatmap.json`（+ `music/beatmap_v2.json` 副本）已交付、PASS | 开发直接内嵌；`build.py` 接校验闸门 |
| `approachMs` | 谱面 `937.5`（2 拍）；`tech_v2.md`/Demo 旧值 `1100` | 开发改读 `approachMs`（缺省 2 拍） |
| 和弦/双押 | `INTERFACES.md` 写「和弦允许」 | **GDD 定稿：无和弦/无同时押**（V3）；Lead 更新接口文档 |
| `flip` 方向 | `tech_v2.md` 写「翻面方向」 | GDD：`dir` 仅箭头提示，判定接受任意方向 |
| 评级 5 档 | 美术现有 `stamp_S/A/B/C` 64×64 | 需美术补 `stamp_Bplus`（64×64）；程序兜底可用 `stamp_B` +「+」小标 |
| 阿椒 | `chef_idle/chop/hold/cheer/miss` 已出；`chef_flip` 未出 | 美术补 `chef_flip` 96×88×4（P0 兜底用 `chef_chop`） |
| `digits` | 仅 0–9（10 帧） | 符号 `× , . % + -` 由程序绘制或美术扩帧 |
| 谱面后续微调 | 若音乐家再改曲/谱 | 重新交付后跑 `validate_chart.py`；阈值/对照值以分析器为准 |

---

## 10. 变更记录

| 版本 | 变更 |
|---|---|
| v1 初稿 | 秒制字段草案；8 段结构、参考骨架 157 音符。 |
| v2.0（对齐音乐家交付） | 曲目定为 128 BPM、45 小节 = 180 拍 = 84.375 s（mp3 84.4 s）、8 段（intro 0–16 / verse 16–48 / build 48–80 / drop_a 80–112 / drop_b 112–144 / breathe 144–152 / climax 152–160 / outro 160–180）。canonical 字段 = 已交付 `assets/v2/beatmap.json`：毫秒制 `t/offsetMs/durationMs/approachMs`、`type: chop/hold/flip`、`item` 9 种、固定 `lane`、`dur` ms、`hold{beats,endMs,cells}` 可选、`dir` 仅 flip、`accent` 可选。V1–V15 校验规则与 `docs/v2/validate_chart.py` 实现；参考谱面 157 音符（chop 127 / hold 12 / flip 18；cells 15；判定事件 184；计入连击 169；`refMax 192,525`；阈值 S 173,270 / A 150,170 / B+ 127,070 / B 96,260）；交付谱面校验 PASS（0 ERROR / 0 WARN）。 |
