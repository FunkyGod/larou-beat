# 《腊味节拍》v2 · 接口与素材契约（Lead 汇总，开发A 阶段1接口 + 团队约定）

> 目的：音乐家 / 美术 / 策划 / 开发按同一套字段与文件命名交付，`v2/build.py` 自动内联，不来回返工。
> 路径全部相对项目根 `D:/Code/game_larouxiangchou/`。若某条与定稿 `docs/v2/GDD_v2.md` 冲突，以 GDD 为准并由 Lead 更新本文件。

## 1. 画布与缩放（开发已实现）
- 逻辑画布固定 **270×480**（9:16），`ctx.imageSmoothingEnabled=false`，CSS `image-rendering: pixelated`。
- 舞台按 `scale=min(availW/270, availH/480, 4)` 连续缩放铺满竖屏并居中（360×780→360×640；390×844→390×693.33）。
- 所有美术精灵按 **1× 逻辑像素** 输出（在 270×480 画布上 1:1 绘制），不要输出 2×/4× 大图；预览图可另存 `_preview_*.png`。

## 2. 音频与谱面（音乐家 → 开发）
| 文件 | 格式/约束 |
|---|---|
| `assets/v2/music/theme.mp3` | 正式曲；44.1kHz 立体声；**128kbps**（当前 1.37MB / 85.7s 合格）；BPM 128；首拍时间写入 `offsetMs` |
| `assets/v2/music/theme.wav` | 母带，仅存档，**不会**被内联 |
| `assets/v2/beatmap.json`（或 `assets/v2/music/beatmap.json`） | 谱面，UTF-8 JSON；`build.py` 自动内联 |
| `assets/v2/music/sfx/<name>.mp3` | **只内联 .mp3**（wav 不内联，若交 wav 请另转 mp3 同名文件）；短音效 ≤0.5s、≤24KB/个 |

**beatmap.json 规范（v2 定稿）**
```json
{
  "version": 2,
  "title": "腊味节拍",
  "bpm": 128,
  "timeSignature": "4/4",
  "offsetMs": 0,
  "durationMs": 85700,
  "approachMs": 1100,
  "sections": [
    { "name": "开灶", "startMs": 0, "endMs": 15000, "startBeat": 0, "endBeat": 32, "intensity": 0.3 }
  ],
  "notes": [
    { "t": 1875.0, "beat": 4.0, "lane": 0, "type": "tap",  "action": "cut",    "item": "leg" },
    { "t": 2812.5, "beat": 6.0, "lane": 1, "type": "hold", "action": "skewer", "item": "sausage", "dur": 937.5 },
    { "t": 3750.0, "beat": 8.0, "lane": 2, "type": "swipe","action": "flip",   "item": "goose",   "dir": "up" }
  ]
}
```
- `t`：音符**判定时刻**（毫秒，从音频 0 开始），必须与音乐拍点/重音对齐（误差 ≤ ±15ms）；`beat` 同步给出便于校对。
- `lane`：0=左 / 1=中 / 2=右（若 GDD 定 1 轨或 4 轨以 GDD 为准，字段不变）。
- `type`：`tap`（切/点）/ `hold`（长按，带 `dur` ms）/ `swipe`（滑，带 `dir`: up/down/left/right）；`action` 仅作表现（cut/skewer/flip）。
- `item`：`leg|ribs|tail|head|fish|chicken|duck|goose|sausage`（决定音符用哪张 3D 精灵图）。
- `sections[].name`：与 GDD 段落名一致（开灶 / 上桌 / 熏火 / 九大碗 / 收尾）。
- 同刻多音符（和弦）允许：同一 `t` 多条不同 lane。

**SFX 命名**（放 `assets/v2/music/sfx/`，mp3）：
`hit_perfect` `hit_great` `hit_good` `miss` `combo_milestone` `gong` `hold_tick` `swipe` `extinguish` `result_fanfare` `ui_tap`

## 3. 精灵与 VFX（美术 → 开发）
`v2/build.py` 自动递归收集 `assets/v2/sprites/**/*.png` 与 `assets/v2/vfx/**/*.png`，键为相对路径（如 `sprites/leg.png`、`vfx/ring.png`）；同目录 `*.json` 进 `meta`（键 `sprites/xxx.json`）。

**格式（统一用「横向等宽帧条带 + 同名 JSON」，单帧也写 JSON 便于取锚点）**
```json
{ "name": "chef_idle", "frameW": 96, "frameH": 88, "frames": 4, "fps": 10, "loop": true, "anchor": [38, 83] }
```
- 帧数 = 图片宽 / frameW；`anchor` 为脚底/中心锚点（像素坐标，相对单帧左上角）。VFX 条带：`{"frameW":48,"frameH":48,"frames":12,"fps":24,"loop":false,"anchor":[24,24]}`。
- 现有已产出：`sprites/chef_idle.png`（96×88×4 帧）、`sprites/chef_chop.png`（96×88×4 帧，24fps）、`sprites/leg.png|ribs.png|fish.png`（48×48 单帧）。**保持这些命名**，其余按下面清单补齐。

**素材清单（以美术 `docs/v2/art_v2.md` 为准；逻辑像素，1×，透明底 RGBA；条带横向等宽帧 + 同名 JSON `{name,frameW,frameH,frames,fps,loop,anchor}`）**

| 类别 | 文件（`assets/v2/sprites/`） | 单帧/帧数 | 说明 |
|---|---|---|---|
| 阿椒（3D 骨骼渲染） | `chef_idle` | 96×88，4 帧循环 | 待机跟拍律动（按拍循环） |
| | `chef_chop` | 96×88，4 帧 24fps | 挥刀切（tap 命中；swipe/翻面复用） |
| | `chef_hold` | 96×88，4 帧循环 | 长按/串（hold） |
| | `chef_cheer` | 96×88，6 帧循环 | 高连击/过关庆祝 |
| | `chef_miss` | 96×88，4 帧 24fps | 漏拍懊恼 |
| 9 种腊味（3D 渲染） | `leg` `ribs` `tail` `head` `fish` `chicken` `duck` `goose` `sausage` | 各 48×48 单帧 | 音符/图鉴图标 |
| 场景/道具 | `bg_title` 270×480、`bg_stage` 270×480、`hearth` 80×48、`steamer` 56×48、`lantern` 34×56、`pole` 240×16、`board` 96×32、`basket` 72×36 | 单帧 | bg_stage 为灶台+暗色谱面底，**不画轨道线/判定线** |
| UI | `logo` 210×64、`button` 184×56×2 帧（普通/按下，文字另叠）、`panel` 238×264、`rank_s/a/b/c` 64×64、`judge_perfect/great/good/miss` 112×32、`digits` 12×18×10 帧、`action_icons` 24×24×3 帧（切/串/翻） | | 时间紧可先出 logo/rank/judge，其余开发程序绘制 |
| VFX（`assets/v2/vfx/`） | `slash` 96×64×5@30、`juice` 64×64×6@24、`grease` 48×48×6@24、`steam` 48×64×8@10 循环、`ember` 48×48×8@16 循环、`ring` 80×80×6@24、`spark` 64×64×6@24、`firework` 96×96×10@20 | 横向条带 + JSON | anchor 为帧内坐标（slash [48,32] 等） |

## 4. 构建与产物（开发）
- `python v2/build.py` → `v2/dist/index.html`（当前 0.32 MiB，占位曲；正式素材到位后自动内联 theme.mp3、beatmap.json、sfx、sprites、vfx）。
- 体积目标 ≤ 4 MiB（硬上限 8 MiB）；超出优先降音频码率到 96–112kbps 或减 VFX 帧数。
- 调试口：`window.__LW2`（或 `window.__V2`，以开发实际实现为准）暴露 state/time/score/combo/fire/judge/notes 等供自动化验收。
- 单文件要求：无外链、无网络请求、离线可玩；console 0 error。

## 5. 协作红线
- 只写自己分区：策划 `docs/v2/GDD_v2.md`、`docs/v2/beatmap_spec.md`；音乐 `assets/v2/music/**`、`assets/v2/beatmap.json`、`docs/v2/music_design.md`；美术 `assets/v2/sprites/**`、`assets/v2/vfx/**`、`assets/v2/3d/**`、`docs/v2/art_*`；开发 `v2/**`、`tests/v2_*`、`docs/v2/tech_v2.md`。Lead 写 `docs/v2/BRIEF.md`、`docs/v2/INTERFACES.md`、`docs/v2/GDD_v2.md`（定稿）。
- 任何接口变更先在回复里点明，由 Lead 裁决并更新本文件。


---

## 6. Lead 最终裁决（覆盖上文冲突处）
见 `docs/v2/GDD_v2.md` §17：素材命名以美术 `art_v2.md` 为准（board=270×22、rank 含 rank_bplus）；音乐 `theme.mp3` + `assets/v2/music/sfx/*.mp3`（命名按 GDD §10.4）；谱面 `assets/v2/beatmap.json`（ms 制 canonical，开发做宽松归一化）；音符统一 48×48 精灵；缺的素材由开发程序绘制兜底。
