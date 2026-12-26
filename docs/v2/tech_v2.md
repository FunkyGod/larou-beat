# 《腊味节拍》v2 · 技术实现与验证（阶段1 底座 + 阶段3 完整版）

> 角色：developer ｜ 交付：`v2/**`、`tests/v2_full.mjs`、`docs/v2/tech_v2.md`、`docs/v2/shots/v2_full_*.png`
> 实现依据：`docs/v2/GDD_v2.md`（含 §17 Lead 定稿裁决）、`docs/v2/beatmap_spec.md`、`docs/v2/INTERFACES.md` §6、`docs/v2/art_v2.md`。
> 当前产物：`v2/dist/index.html` **2.50 MiB**（2,623,514 B），单文件离线、无外链；**170/170** 自动验收通过、console 0 error。

## 1. 交付清单

```
v2/
  build.py                  # 零依赖构建：内联 src + 素材 + 谱面 + SFX → v2/dist/index.html
  src/template.html         # 270×480 舞台 + 像素渲染 CSS
  src/assets.js             # 素材访问层（sprites/vfx 条带 + 同名 JSON 元数据，缺失返回 null）
  src/shell.js              # 舞台缩放、单指 Pointer Events、rAF 循环、FPS/失焦事件
  src/audio.js              # V2Audio：解锁/解码/主时钟/延迟补偿/暂停恢复 + SFX 15 个（合成兜底）
  src/game.js               # 完整游戏：状态机/判定/计分/灶火/评级/动画/VFX/渲染/调试口
  fallback/test_128bpm.mp3  # 阶段1占位曲（正式曲缺失时兜底；当前未使用）
  fallback/beatmap_ref.json # 参考谱面兜底（正式 beatmap 缺失时由 build 采用并记日志）
  tools/make_test_audio.py  # 占位曲生成器
  tools/make_ref_beatmap.py # 参考谱面生成器（157 音符，理论满分 192,525）
  tools/chart_util.py       # 构建期谱面分析器（归一化、理论满分、阈值、结构校验）
  dist/index.html           # 最终单文件（2.07 MiB）
tests/
  v2_harness.mjs            # Chrome headless + CDP 公用工具（真实鼠标/触摸坐标换算）
  v2_full.mjs               # 完整验收测试（98 项，含 84s 真曲终）
docs/v2/
  tech_v2.md                # 本文件
  shots/v2_full_*.png       # 15 张验收截图 + v2_full_report.json
```

构建：`python v2/build.py`；测试：`node tests/v2_full.mjs`（约 95s；首局全曲在后台真实等待 84s，其余页面并行/穿插执行）。

## 2. 技术选型（未变）

- 单文件离线 HTML + Canvas 2D（逻辑宽 270、**逻辑高随视口自适应 480–800**）+ Web Audio API；0 运行时依赖、0 构建依赖。
- **真·竖屏满屏（无黑边）**：逻辑宽固定 270，逻辑高 `H = clamp(round(270×视口高/视口宽), 480, 800)`；竖屏时画布 CSS 尺寸 = 视口可用尺寸（最近邻放大 `imageSmoothingEnabled=false` + `image-rendering: pixelated`）。
  - 360×780 → H=585、CSS 360×780；390×844 → H=584、CSS 390×844；412×915 → H=600、CSS 412×915；270×480 → H=480、CSS 270×480。
  - 横屏（宽>高）显示「请竖屏游玩」遮罩并自动暂停（reason=rotate），转回竖屏保持暂停等待点击继续。
- 音频解码用 `decodeAudioData`（data URI → atob → ArrayBuffer → AudioBuffer），不用 `<audio>`（时钟粒度/seek 不可靠）。

### 当前素材与体积

| 项 | 文件 | 大小/状态 |
|---|---|---|
| BGM | `assets/v2/music/theme.mp3`（128kbps/44.1k/立体声/84.375s） | 1,350,843 B（base64 1.72 MiB）；解码 ~210–225ms（headless） |
| 谱面 | `assets/v2/beatmap.json`（ms 制 canonical，157 音符 / 12 hold / 18 flip / 15 cells） | 27.6 KiB；理论满分 192,525；阈值 S173270 / A150170 / B+127070 / B96260 |
| SFX | `assets/v2/music/sfx/*.mp3` ×15（命中三档/长按/尾判/翻面/漏/熄火/连击/开碗锣/倒数/UI/烟花/新纪录） | 全部内嵌，缺失时合成兜底（当前 0 合成） |
| 精灵/VFX | `assets/v2/sprites` 44 张（39 静态/动画 + 5 循环动画：bg_title_anim/bg_stage_anim/clouds/stars/lantern_anim）+ `assets/v2/vfx` 18 张（8 原有加亮加帧 + 10 新增：flash/confetti/star/burst/glow/coin/note_trail/combo_big/judge_shine/lightning） | 62 张 / 247.2 KiB PNG + 62 JSON |
| 代码/HTML | — | ~284 KiB |
| **合计** | `v2/dist/index.html` | **2.32 MiB**（2,430,340 B；目标 ≤4 MiB，硬上限 8 MiB） |

构建期校验：无外部资源标签、HTML 无 http 外链；谱面结构校验（同时音符/非法 hold 会中止构建）；打印分析器结果（notes/hold/flip/cells/refMax/阈值）。素材缺失记录进 `window.__V2_ASSETS.logs.fallbacks` 并在运行时以程序绘制兜底（当前 fallbacks=0）。

## 3. 节奏时钟（核心，沿用阶段1实测）

```
songTime(s) = ctx.currentTime - startCtxTime - latency - userOffset
  startCtxTime = when - offset（when = ctx.currentTime + LEAD 0.07s）
  latency = ctx.outputLatency 优先，为 0 回退 baseLatency，钳制 ≤0.25s（headless 实测 64ms）
```

- 视觉位置每帧由 `note.t - songTime` 现算；rAF 的 dt 只驱动粒子/闪烁/飘字，不参与判定与进度。
- 判定在 `pointerdown` 回调内：`tapSongMs = audio.songTimeAt(event.timeStamp)*1000 + calibMs`（`event.timeStamp` 换算到歌曲时间，主线程卡顿也按真实按下时刻）；翻面以 pointerdown 时刻判定；长按尾判用抬起时刻。
- 首次手势（标题页 pointerdown）回调栈内同步 `new AudioContext + resume()`；随后解码 BGM + 15 个 SFX（只解码一次，重开/回标题复用 AudioBuffer）。
- 暂停：`audio.pause()`（记录 `pausedAt` + 停止音源），所有更新冻结；恢复：先显示 0.5s「预备」倒计时（state=resuming），再 `audio.resume()` 从 `pausedAt` 新建 Source 续播。切后台/失焦（blur / visibilitychange hidden / pagehide）自动暂停，必须点击继续。
- 长按暂停：暂停中松手不判尾（标记 `releasedWhilePaused`）；恢复后可继续按住（再按下即接续）或自动收尾。
- BGM 解码失败 → 静音回退时钟（performance.now），仍可玩；SFX 缺失 → WebAudio 振荡器/噪声合成替代。
- 静音：BGM 增益与独立 SFX 增益（默认 SFX = BGM ×0.5 ≈ −6dB）同时归零；偏好持久化 `lw_v2_muted`。

## 4. 操作判定状态机（GDD §3.3 完整实现）

输入全部全屏任意处（单指，只取第一个 pointerId）；HUD 暂停热区 `(242–266, 18–42)` 与顶部 20px 不参与判定。

| 操作 | 实现 |
|---|---|
| 切 chop | `pointerdown` 立即在全部未判定音符中取 `|Δ|` 最小者（≤140ms），按 50/95/140ms 分级；`|Δ|>140` 空挥（不罚、不判，播放小刀光/水花反馈） |
| 串 hold | 头判同切（≤140ms）→ `ACTIVE_HOLD`：每整拍（`t + k×spb`, k=1..cells）结算 150×当前倍率（不加连击/不动灶火，冒油星 + 音效）；抬起时 `Δr = t_up - t_end`：`Δr < -140ms` 尾漏（−4、连击 0、0 分）；±140ms 内按 50/95/140 分级（600/420/240）；`Δr > +140ms` 或超尾 +140ms 未松手 → 自动按要得（240）收尾并吞掉该指针后续事件 |
| 翻 flip | `pointerdown` 命中窗口内翻面音符 → `PENDING_FLIP`（不立即判）；同指针在 350ms 内累计位移 ≥30 逻辑像素 → 以 **pointerdown 时刻**的 Δ 判定（50/95/140）；未达阈值/超时/抬起 → 丢弃不罚，音符继续下落至 t+150ms 自动漏判 |
| 漏了 | 每帧扫描未判定音符 `now ≥ t + 150ms` → 判漏（切/翻/长按整条）：连击清零、灶火 −6、miss+1、灰烟团 + 低频音效 + 阿椒 miss |

- 长按期间同一时间无其他音符（谱面约束），单指；新指针在按住/待判翻面期间被忽略。
- 首局保底：`lw_v2_played` 不存在时，前 4 个音符到达 `t` 的帧若仍待判则自动天衣（Δ=0，全套反馈；玩家窗口内先点则按玩家判定、不重复计分）；灶火下限 20（`changeHp` 后钳制），首局不可能熄火。
- 实时输入与调试判定共用同一组 `pressAt / moveAt / upAt` 函数（调试口只是绕过 DOM 时间戳），保证测试覆盖的就是真实状态机。

## 5. 计分 / 连击 / 灶火 / 评级 / 结算

- 基础分：天衣 1000 / 巴适 700 / 要得 400；长按持续 150；尾判 600/420/240。倍率按判定**前**连击查表：0–9 ×1.00、10–24 ×1.05、25–49 ×1.10、50–99 ×1.15、100–149 ×1.20、≥150 ×1.30；持续分用当前倍率、不改连击；内部精确累加（全谱全完美=192,525），显示/存档四舍五入。
- 灶火：初始/上限 100；漏 −6、尾漏 −4、天衣 +2、巴适 +1、要得/持续/空挥 0；≤0 → 熄火（state=stoveout：停止判定、冻结画面 2px 下沉 + 压暗 55% + 烟雾 + 阿椒 miss 定格 + `stove_out` 音效/闷锣，1.2s 后强制 C 结算并标「熄火 · 提前打烊」）。
- 评级：`R = 得分 / 理论满分`（加载谱面实时分析，不硬编码）；S≥90%、A≥78%、B+≥66%、B≥50%、C<50%；熄火固定 C。阈值 `round10(refMax×比例)`（192,525 → 173270/150170/127070/96260）。「离下一档」= `ceil10(下一档阈值 − 得分)`，S 显示最高评价文案，熄火仍显示差值并提示先别熄火。
- 结算字段：评级印章（`rank_*` 素材或程序兜底）、收工/打烊、副标/第二行、年味值大字、本机最高 +「新纪录！」/「首次开灶」、下一档差值、最高连击、四档计数（天衣/巴适/要得/漏了，含长按尾判）、达成率、灶火终值与档位、首局保底提示、理论满分对照；S/A 烟花（`firework` VFX ×2–3 + 音效）、cheer；B+/B 蒸汽/油星；C miss/淡烟。
- 结算交互：出现后 **0.35s 防误触**；之后「再来一局」按钮或全屏任意处 **1 次点击即重开**（复用 AudioBuffer 从 0 开播，状态清零）；「回到标题」小热区 (86–186, 436–464)；静音热区 (238–270, 444–472)。首局在结算页出现时写 `lw_v2_played="1"`。
- 存档：`lw_v2_best` = JSON `{score, grade, maxCombo, acc}`（兼容旧纯数字）；`lw_v2_played`；`lw_v2_muted`；读写全部 try/catch 静默降级。仅在 `score > 旧最高` 且 >0 时更新并标新纪录。
- 暂停遮罩：歇口气 / 当前年味值 / 最高连击 / 轻点继续 / 手动或切后台来源 / 暂停段落与秒数 /「重新开始」按钮（(35–235, 366–400)）/ 手感校准 `−` `+`（−120…+120ms，步进 10ms，实时作用于判定）/ 右上静音。恢复 0.5s 预备。

## 6. 谱面接入与宽松归一化

`v2/build.py` 按序查找并内联：`assets/v2/beatmap.json` → `assets/v2/music/beatmap_v2.json` → `assets/v2/music/beatmap.json` → 后备 `v2/fallback/beatmap_ref.json`（记 fallback）；当前使用正式谱面（157 音符）。

运行时 `normalizeBeatmap()` 兼容：
- 时间制：识别 `offsetMs/durationMs/approachMs/timeUnit` 或 `max(t)>500` → ms；否则按秒（`offset`/`t` 秒制 ×1000）。同时给出 `beat` 且与 `t` 偏差 >15ms 时以 `beat` 为准（`t = offset + beat×spb`）。
- 类型别名：`tap/cut/slice/click→chop`、`swipe/slide/flick→flip`、`string/press/long/drag→hold`；缺 type 时用 `action`（cut/skewer/flip）或 `item` 反推。
- 腊味/主轨：`leg/ribs/chicken=0`、`head/tail/duck=1`、`fish/sausage/goose=2`；`item` 合法时以 `item` 的固定 type/lane 为准，缺失时由 type+lane 反推；非 hold 的 dur 归零。
- 长按 `dur`：canonical ms（≥10 视为 ms）；拍数（1.4–8，如 2/3/4）按 `×spb` 换算；秒制小数（<1.4，如 0.9375）按秒换算；同时有 `hold.beats` 时以拍数为准。`cells = ceil(durBeats)-1`，`endMs = t + dur`。
- `sections`：兼容 `{id,name/label,startMs/endMs,startBeat/endBeat}`、秒制 `{start,end,beats}`；缺失/无 id 时映射 8 个固定 id；完全缺失时按 128BPM 默认 8 段生成。`approach = 2 拍 = 2×spb`（128BPM = 937.5ms），从 `y=98` 匀速落到 `y=402`（324.27px/s）。
- 无任何 beatmap（含后备缺失）时才用运行时占位谱（记录 `chart.placeholder=true`）。

分析器（`v2/tools/chart_util.py` + JS `analyzeChart`）：构造全部判定事件（头判/持续分/尾判）排序模拟全完美不断连，得 `refMax` 与阈值；当前谱面 157 音符（切 127/串 12/翻 18）、持续分 15、判定事件 184、连击事件 169、`refMax=192,525`。

## 7. 画面、精灵与 VFX

- **逻辑坐标**：HUD 0–32；顶部舞台 0–98（阿椒 96×88 于 x=87,y=8；灯笼 x4/232；竹竿）；轨道区 98–402（3 轨各 90px，轨道区压暗 35%）；砧板 `board` 270×22 于 y=402–424（每拍宽度脉冲 1.0→1.06，drop/重拍更强；刀位白闪）；底部操作区 424–480（`hearth/steamer/basket` + 档位火苗/烟，纯装饰，点击仍有效）；进度条 y=96–98（段落刻度）。
- **音符**：统一 48×48 精灵（`leg/ribs/tail/head/fish/chicken/duck/goose/sausage`），按轨中心 x=45/135/225、底部中心对齐当前 y（落线时 y=402）绘制；裁剪在轨道区 98–402（从顶部舞台带下沿淡入，0.10s 内 alpha 0.15→1 并从 0.6× 弹到 1×）；操作标记由程序叠画：切=右上白色刀印角标；串=橙色油绳圈（四边细框+绳结+底边）；翻=左上金色火苗纹 + 左右交替闪烁箭头。
- **长按体（油带）**：未命中时从头部向上延伸至尾部；`ACTIVE_HOLD` 时头部钉在 y=402，油带从 y=402 向上延伸并随尾部接近收束（顶部金/白收尾标记 + 流动高光条纹，宽度 24px，橙色渐变）；已实测可见（截图 `v2_full_hold_*.png`）。
- **场景律动**：每拍砧板脉冲 + 3 刀位 `ring` 冲击环（弱 0.8/重 1.05/drop 1.15+双环；回气段停）；灯笼每 2 拍摆动、drop 段按拍变亮；环境蒸汽（随灶火档位间隔 420/620/900ms）、火星、drop 段红金漂浮粒子（上限 24，tag 5）；drop 段红金叠色 + 12% 边缘暖光 + 开碗暖光爆闪；弱火压暗 12%；战斗/场景叠色按段落（intro 冷暗 / verse–build 暖 / drop 红金 / breathe 收暗 / outro 回落）。
- **段落印章**：按 sections 切换触发（开灶/上桌/熏火/九大碗/上菜/回气/终爆/收尾），居中 0.6s 半透明底衬 + 大字；drop_a 开碗额外大冲击环 + 开碗锣 + 烟花。开灶倒计时「3/2/1/开灶！」按 beat 4–7 中央大字。
- **教学提示**：最近待判音符最后 1.25 拍显示「切！点一下 / 按住别松！· 串 / 滑一下！· 翻面」胶囊；裁决区显示白色/橙色双环/金色弧线 cue；首局额外显示 `hand_tap/hold/swipe` 手势图（缺失时程序手指）。首局前 4 音符展示引导。
- **阿椒 5 clip**（`chef_idle/chop/hold/cheer/miss`，96×88，帧宽=图宽/帧数，同名 JSON 的 frames/fps 优先；播放节奏按 GDD：chop 200ms、hold 循环 120ms/帧、cheer 360ms、miss 240ms、idle 与标题按 128 BPM 拍点驱动）：优先级 `miss > hold（ACTIVE_HOLD 锁定）> chop/cheer（chop 排队，cheer 不排队）> idle`；触发：命中 chop 动作（天衣且 combo≥10 且距上次 cheer ≥4 拍 → cheer）、长按保持 hold、4 拍长按完成 cheer、段落开始空闲 cheer、漏/熄火 miss（熄火定格末帧）、结算 S/A cheer 循环、C miss 定格。
- **VFX（真实素材条带 + 程序兜底）**：`slash / juice / grease / steam / ember / ring / spark / firework`（+可选 `combo / smoke`，缺失时程序绘制/粒子替代）；锚点取同名 JSON；按层绘制：层0 冲击环/背景 → 音符/油带 → 砧板 → 层2 刀光/爆汁/火星/蒸汽/烟 → 飘字/飘分 → HUD/印章 → 层4 结算烟花。
- **对象池**：粒子 120（固定池；单次新生成 ≤24；标签 1 命中/2 烟/3 蒸汽/4 火星/5 drop 环境/6 烟花；按 tag 分层绘制）；特效 48（精灵条带或程序兜底，loop 特效带有限时长防止占满池）；飘字 10（同刀位 0.12s 内覆盖；优先 `judge_perfect/great/good/miss` 素材 112×32，按 0.72–0.86 缩放到轨道宽内，缺失用文字）；飘分 8。
- **HUD**：灶火火苗（12×12 按档位跳动）+ 70×8 槽（≤30 闪烁 + 暗红描边 + 弱火档位字）；年味值 6 位右对齐 + 当前倍率；连击 ≥5 显示「24连」+ 倍率小字，断连抖动「断连」；暂停热区 24×24；`?debug=1` 调试面板（t/beat/FPS、理论满分与 R%、score/combo/hp、四档/持续/空挥、最近 5 个 Δ、段落/音符数/校准值）。

## 8. 调试口 `window.__LW2`（`?debug=1` 面板同源数据）

- 属性 getter：`state, score, scoreExact, combo, maxCombo, hp, time, timeMs, judge{perfect,great,good,miss,tianyi,bashi,yaode,loule,cells,empty,judged}, lastDeltas, grade, best, audioReady, audio, clockMode, durationMs, refMax, thresholds, bpm, section, beat, multiplier, firstRun, played, stoveOut, muted, calibMs, hold, pendingFlip, result, perf, scale, chartInfo, assets`。
- `getState()` 快照（测试用）；`notes()` 当前全部音符状态；`nextCue()` 最近待判音符 `{index,t,lane,type,item,dt}`；`pendingList()`。
- 测试钩子（仅用于自动化，不改变正常逻辑）：`debugSeek(ms,{firstRun})`（以 ms 开新局并跳过更早音符，真实音频从该处播放）、`debugPressNote(index, deltaMs, {swipe,swipeDist,swipeMs,up,releaseDeltaMs,tapUp})`（走真实 `pressAt/moveAt/upAt`）、`debugUpAt(deltaFromEndMs)`、`debugReleaseNow()`、`debugFinish()`、`debugSetHp(v)`、`debugSetScore(v)`、`debugGradeFor(score,stoveOut)`、`debugNextTier(score)`、`debugWin()`、`setCalib(ms)`、`clearStorage()`。
- 兼容别名 `window.__V2_DEBUG = window.__LW2`。

## 9. 自动验收 `node tests/v2_full.mjs` — **98/98 PASS**

| 组 | 覆盖要点 | 结果 |
|---|---|---|
| 静态 S1–S6 | 无外链标签/script src、HTML 无 http、内嵌 audio+png、真实 beatmap(157)、体积 2.07 MiB、47 图 + 15 SFX | 6/6 |
| A 首局全曲（真实等待 ~84s） | 真实谱面/阈值/素材齐全、开灶解码 84.375s+15SFX、首局 4 音符自动天衣（Δ=0、4000 分、连击 4）、首局前不写 played、全程漏拍灶火下限 20 不熄火、曲终结算（4 天衣/153 漏/得分 4000/连击 4/评级 C/达成率 2%/新纪录 JSON 写入/`lw_v2_played=1`/离 B 差 92,260）、console 0 error、60fps | 19/19 |
| B 特性（360×780） | 标题静音按钮不误触开局、持久化、判定常数、暂停热区/冻结/校准±/resuming 0.5s/继续/重开、blur 自动暂停与恢复、切边界（±50/51/95/140/141/96；计分 1000/700/400；空挥）、t+150 自动漏判（−6）、灶火加扣（+2/+1/0/−6/−4）、hold 头判+持续分+尾判（真实指针 1750 分）、尾漏（−4、96）、超尾自动要得（240、1390）、flip 真实滑动命中（pointerdown 时刻）、点按不误判并自动漏、短滑/超时丢弃、6 档倍率全谱 157 音符验证（连击 169、全完美 189,930 → S）、结算 S 全字段、回到标题、B+ 预览离下一档 22,980（向上取整 10）、0.35s 防误触、0.35s 后 1 次点击重开状态清零、评级阈值五档 + 熄火固定 C、熄火演出 1.2s→强制 C 结算→重开、九大碗 drop 段命中、暂停静音 + reload 持久化、真实 SFX 无合成兜底 | 61/61 |
| C 390×844 | 390×693.33 居中、缩放坐标点击开灶与命中第 1 拍（无空挥/漏拍）、console 0 error | 5/5 |
| D 真实 17s 自动跟拍 | 真实鼠标事件按 beatmap 时间点跟拍 23 命中（切 20/串 1/翻 2）、漏 0、空挥 0、得分 24,060、连击 24、倍率 1.05、持续分 1、真实 SFX（天衣/长按/翻面）、60fps、0 error | 7/7 |

**截图**（`docs/v2/shots/`）：`v2_full_title_360x780.png`、`v2_full_title_390x844.png`、`v2_full_firstrun_tutorial_360x780.png`、`v2_full_playing_combo_vfx_360x780.png`、`v2_full_hold_360x780.png`、`v2_full_hold_live_360x780.png`、`v2_full_flip_360x780.png`、`v2_full_drop_360x780.png`、`v2_full_paused_360x780.png`、`v2_full_stoveout_360x780.png`、`v2_full_result_360x780.png`（S 评级+烟花）、`v2_full_result_firstrun_360x780.png`（首局 C）、`v2_full_result_stoveout_360x780.png`（熄火 C）、`v2_full_playing_390x844.png`；数据 `v2_full_report.json`。

## 10. 已知限制 / 未验证项

1. 仅 Chrome headless（桌面引擎）验证；**iOS Safari / Android 微信真机未实测**（需阶段4用 Cindy 手机预览验证 `outputLatency`、音频解锁、触控手势、帧率）。`outputLatency` 在部分浏览器可能为 0（已回退 baseLatency）；蓝牙耳机延迟需用暂停遮罩「手感校准 ±120ms」。
2. 音频解码 84s 曲在 headless 约 210–225ms；低端手机可能 0.5–1.5s（标题页有「灶火预热中…」加载态）。
3. 九大碗 drop 环境粒子/蒸汽等部分 VFX 在非关键帧截图可能不明显；烟团/火苗/cue 光圈/箭头/油带/手势部分素材美术未出，由程序绘制兜底（可用但不替换美术图）。
4. 结算页「S」时阿椒 cheer 循环、烟花 3 次（200/580/960ms）已实现；真机音画同步需人工试听确认。
5. 评级/阈值随谱面实时重算：若音乐家再改谱面，重新运行 `python v2/build.py` 即可自动更新（测试中硬编码的 192,525/157 等断言需同步更新）。
6. 首局保底判定：玩家若在窗口内提前点（超出天衣窗）按玩家实际判定，不强行改判天衣；未操作则到拍自动天衣（符合 GDD §7.3）。
7. 测试中的 `debugSeek/debugPressNote/debugFinish/debugSetHp/debugSetScore` 为自动化钩子，正常游玩路径不触发；`?debug=1` 面板仅调试可见。


## 11. 真·竖屏满屏 + 动效全开升级（最终版，2026-12-26）

### 11.1 满屏竖屏（无黑边）

- `v2/src/shell.js`：`W=270` 固定，`H = clamp(round(270 × availH / availW), 480, 800)`；竖屏时 `canvas` CSS 宽高 = 视口可用宽高（铺满，无黑边）；每次视口/方向变化调用 `game.onResize(sh)`（重置 `canvas.height=H`、重建离屏背景与边缘光贴图、保持最近邻）。
- `v2/src/game.js`：`applyLayout(H)` 计算 `HIT_Y = H - 56 - 22`（底部操作区 56 + 砧板 22；H=480 时仍为 402）、`BOARD_BOTTOM = HIT_Y + 22`。所有音符生成/下落（`SPAWN_Y=98 → HIT_Y`，APPROACH=2 拍）、长按油带、刀位光效、判定飘字、教学提示/手势、3-2-1 倒数、段落印章、底部灶台/火盆/蒸笼/竹箕、粒子锚点均按 `HIT_Y/H` 实时定位；**判定仍为全屏任意处**（x 固定 3 轨视觉，y 不影响判定），HUD 暂停热区/顶部 20px 不参与判定。
- 背景三段切片映射：`bg_stage_anim / bg_stage` 按 顶栏 0–98 / 轨道 98–402 / 底部 402–480 分别映射到 0–98 / 98–HIT_Y / HIT_Y–H，顶部舞台与底部操作区保持原比例，轨道区随高度延伸；`bg_title_anim / bg_title` 铺满到 270×H，标题页各区块用 `TY(y)=y+(H-480)·y/480` 等比延展。
- 固定交互坐标（兼容旧脚本）：暂停遮罩面板/重新开始/校准按钮/静音、结算页按钮/回到标题/静音均保持在顶部 480 逻辑区内；H>480 的底部延伸区用于节庆页脚/操作口诀/波纹装饰（结算页有满屏延伸页脚）。
- 横屏：`#rotate-hint`（纯 CSS 动画图标 +「请竖屏游玩」）覆盖全屏并触发自动暂停；转回竖屏隐藏遮罩、保持暂停不自动恢复。
- 实测：360×780（H585）、390×844（H584）、412×915（H600）、270×480（H480）画布 rect 均等于视口（无黑边）；判定线附近坐标点击真实命中；横竖屏切换无报错。

### 11.2 动效清单（全部接入，保持 60fps）

- **循环动画素材**：`bg_title_anim`（4 帧@6 标题动态背景）、`bg_stage_anim`（4 帧@6 对局动态背景）、`clouds`（4 帧@4 飘云层 + 水平循环漂移）、`stars`（4 帧@6 闪烁星点层）、`lantern_anim`（4 帧@6 灯笼循环摆动，锚点 [12,1]，左右挂点 x=20/250）；缺失时逐项回退静态/程序绘制。
- **VFX 18 套**：原有 8 套（slash/juice/grease/steam/ember/ring/spark/firework）加亮加帧 + 新增 10 套（flash/confetti/star/burst/glow/coin/note_trail/combo_big/judge_shine/lightning）全部映射并叠加混合（flash/glow/star/burst/spark/firework/slash/shine/lightning/combo_big 用 `lighter`）；每套均有程序兜底（彩带、星芒、光晕、金币、闪电、扫光等）。
- **标题页**：阿椒按 128BPM 拍点跳舞（上下律动 3px + 左右摇摆 2px + 拍点缩放）、灯笼光晕随拍/左右摇摆、Logo 金粉扫光（cvSweep 循环）、定时烟花（1.2–2.1s 随机）+ 持续彩带/星屑/金粉飘落、云层滚动、开灶按钮呼吸光 + 按下缩放、三操作卡上下微浮、最高分胶囊闪光、整体暖光叠加。
- **对局常驻**：动态背景 + 闪烁星点层 + 滚动飘云层 + 持续飘落彩带/花瓣（drop 更密、回气稀疏）、灯笼循环摆动、底部火苗按灶火档位跳动、蒸汽上冒（旺/中/弱 340/500/760ms）、竹竿/挂饰轻摆、砧板每拍脉冲 + 三刀位叠加发光 + 横梁高光、轨道边缘流动光斑、轨道底部刀位柔光、音符 `note_trail` 拖尾 + 拖尾星屑 + 落线光晕、翻面箭头闪烁、长按油带流动高光、星空闪烁（缺失程序兜底）。
- **命中/判定**：每次命中叠 slash + flash + shine + star + burst + juice/spark/glow + 多色油滴（红/橙/金/白 8–25 颗）+ 星芒；天衣触发金屏闪（goldFlash）+ 星爆 + 屏幕 1–2px 微震；天衣每 5 连/重音音符追加 `lightning` 竖向金红闪电；判定字 pop 缩放 + 上浮 + 叠加光晕（使用 `judge_perfect/great/good/miss` 素材或文字）；连击数字描边发光 + 弹跳放大 + 变色 + 暗色底衬；10 连击 `combo_big` 爆炸底 + burst/star/glow + 彩带 + 金币 + 里程碑音效；长按持续分发光/油星/星屑。
- **九大碗 drop / 终爆**：开碗三连 `firework` 烟花 + 全屏彩带 ×2 波 + 金币 + 金雨 + 闪电 + 开碗暖光爆闪 + 轻震；drop/climax 每拍彩带/金币/金雨/星粒；背景颗粒叠加随拍亮度起伏；全屏红金边缘光随拍脉冲（`cvEdgeGlow` screen）+ 两侧流动光斑；段落切换：印章弹入 + 大冲击环 + burst/star 冲击波 + 横向彩光扫过 + 彩带星屑。
- **结算页**：评级印章弹入放大（1.55→1，340ms）+ 金晕呼吸 + 扩散光环；年味值 780ms 滚动累加；S/A 烟花 2–3 发 + 持续彩带/金雨 + 阿椒 cheer 循环；B+/B 彩带/金币；C 淡烟/miss；`bg_stage_anim` 循环 + 星点层；底部满屏延伸页脚（金红波纹 + 「九大碗开席」金字）。熄火：全屏压暗 + 灶口红光渐隐 + 烟团 + 闪电/粒子 + 熄火大字。
- **转场/交互**：标题→对局闪白渐隐（transFlash）+ 开场光晕；重开彩带/金币闪入 + 金闪；对局→结算定格 + 闪白/光晕；暂停遮罩 160ms 淡入 + 满屏底部操作口诀；按钮按下缩放 5% + 发光反馈。
- **性能**：粒子池 240 预分配、特效池 64、飘字 10、飘分 8，渲染循环零对象分配；单帧粒子生成预算 ≤40（`spawnBudget` 每帧重置）；headless 实测 360×780 / 390×844 / 412×915 / 270×480 全部 58–60fps（≥55）。

### 11.3 最终验证：`node tests/v2_full.mjs` — **119/119 PASS**

新增/更新覆盖：S6 内嵌 62 张图（含 5 套循环动画 + 10 套新 VFX）与 15 SFX；B6b 运行时加载 10 套新 VFX + 5 套循环动画；C1–C8：390×844 满屏 rect=390×844@0,0、H=584/判定线 506、动态判定线坐标命中、横屏 844×390 显示「请竖屏游玩」+自动暂停 reason=rotate、转回竖屏保持暂停不自动恢复、继续后满屏恢复、0 error；E1–E5 满屏矩阵：360×780（H585/hitY507）、412×915（H600/hitY522）、270×480（H480/hitY402）均 rect=视口、动态坐标命中、fps≥55、0 error；A（首局全曲 84s 真实等待、首局保底/灶火下限 20）、B（全部判定/计分/灶火/熄火/结算/暂停/静音/重开）、D（17s 真实跟拍 23 命中/漏 0/空挥 0/60fps）全绿。A11 在最终构建实测 77.4s 正常进入结算（此前一次超时为多页并行时 audio 线程抖动；等待上限已放宽到 120s 并在超时时打印诊断）。

**最终截图**（`docs/v2/shots/`）：`v2_full_title_360x780.png`、`v2_full_title_390x844.png`、`v2_full_title_412x915.png`、`v2_full_firstrun_tutorial_360x780.png`、`v2_full_playing_combo_vfx_360x780.png`、`v2_full_hold_360x780.png`、`v2_full_hold_live_360x780.png`、`v2_full_flip_360x780.png`、`v2_full_drop_360x780.png`、`v2_full_paused_360x780.png`、`v2_full_stoveout_360x780.png`、`v2_full_result_360x780.png`（S+烟花+页脚）、`v2_full_result_firstrun_360x780.png`、`v2_full_result_stoveout_360x780.png`、`v2_full_playing_390x844.png`、`v2_full_playing_412x915.png`、`v2_full_landscape_hint.png`；数据 `v2_full_report.json`。


## 12. 移动端适配修复 + HD 2× 精修素材接入（最终版，2026-12-26）

> 依据：`docs/v2/mobile_adaptation.md`、`docs/v2/qa_checklist.md` J 类 26–33、`docs/v2/art_v2_hd.md`（67 套 239 帧，PNG 363,910 B）。

### 12.1 2× 后备分辨率（真正用上 2× 细节）

- `v2/src/shell.js`：逻辑坐标保持 `270×H`，画布后备缓冲改为 **540×2H**（`PIXEL_SCALE=2`），每次 resize/每帧 `ctx.setTransform(2,0,0,2,0,0)`、`imageSmoothingEnabled=false`；CSS 尺寸仍=可用视口，输入坐标仍按逻辑 270×H 换算。
- 素材按 JSON `pixelRatio` 归一化：
  - `pixelRatio=2` 素材（chef 192×176 → 逻辑 96×88；9 腊味 96×96 → 48×48；board 540×44 → 270×22；op_marks 96×96 → 48×48；logo/button/panel/rank/judge/UI/hand/hearth/steamer/basket/pole/lantern/lantern_anim/clouds/stars 等）按 `frameW/2 × frameH/2` 逻辑尺寸绘制，在 2× 后备上 1:1 源像素映射，边缘锐利。
  - `pixelRatio=1` 的 270×480 背景（bg_title/bg_stage/bg_title_anim/bg_stage_anim）映射到 270×H 逻辑（2× 后备下最近邻整数放大）；`drawStageBackdrop` 按 `fw/270、fh/480` 归一化顶 0–98 / 轨 98–402 / 底 402–480 三段。
  - VFX 18+4 套按逻辑基准表（VFX_LOGICAL）归一化锚点与尺寸；`item_aura` 按九味索引固定取帧（leg→0 … sausage→8，不逐帧乱跳色相）；`section_lights` 8 帧与 8 段落一一对应，作为轨道顶彩灯带按当前段取帧 + 转段高亮；`rainbow`/`festival_stars` 循环飘带星芒；`op_marks` 三帧（切/串/翻）直接叠在音符上，缺失时才用程序叠画。`judge_*`/`chef`/VFX 全部经 pixelRatio/逻辑表换算。
- 预渲染贴图同步 2×（光晕 256px、边缘光 540×2H、Logo 扫光 64×160），保证 2× 后备下发光/描边清晰。
- 性能：2× 后备（4× 像素）下 headless 实测 58–60 fps（360×780 / 390×844 / 412×915 / 430×932 / 360×640 / 320×568 / 270×480）；粒子池 240 预分配 + 单帧预算 40，渲染循环零对象分配。若真机低端机低于 55fps 可把 `shell.js` 的 `PIXEL_SCALE` 改为 1 即回退 1× 后备（逻辑与素材归一化无需改动）。

### 12.2 标题页（新 HD 主视觉）

- `bg_title/bg_title_anim` 已自带阿椒大立绘 + 月轮/腊味架/灯笼/福字；**移除标题层 drawChef 与额外灯笼层**，避免双人重叠。
- 重排布局（480 基准，`TY(y)=y+(H-480)·y/480` 适配满屏）：Logo 顶部 y≈2–48（宽度动态避开右上静音热区，间距 ≥8，不遮脸）；三操作卡 y≈320（精简为两行：主文案 11px + 副文案 9px，微浮动）；本机最高胶囊 y≈360（11px + 闪光）；「开灶！」按钮 y≈381–437（呼吸光 + 按下缩放 + 加载态「灶火预热中…」）；底部两行深色底衬提示（9px）：①轻点开始/建议开声音/蓝牙延迟可暂停校准 ②首局保底或副标题+BPM+离线；右上 48×48+ 静音热区。保留星点/云层轻叠、烟花、彩带、Logo 金粉扫光与 2× 素材带来的 HD 细节。

### 12.3 触控热区与误触保护（规则 T1/T2/T3）

- `hitSize() = max(48, ceil(60 / scale))`（逻辑热区；360 宽 48→64 CSS px、320 宽 51→60.4 CSS px、270 宽 60）：`controlRects()` 统一生成全部热区，`layout.controls` 可读取：
  - 标题静音 `(W-hs-8, 6, hs, hs)`；对局暂停同位置（右上 48×48+，对局中不提供静音）；暂停遮罩静音同位置。
  - 暂停「重新开始」`(35, calRowY-8-max(48,hs), 200, max(48,hs))`；校准行 `[− hs×hs] [数值 64×hs] [+ hs×hs]`，底部距逻辑底 8、行间距 ≥8、与「重新开始」间距 8。
  - 结算「再来一局」`(43, yb-8-max(52,hs), 184, max(52,hs))`；底部行 `yb=H-hs-8`：回到标题 `(87, yb, 96, hs)`、静音 `(W-hs-8, yb, hs, hs)`（间距 19–31 ≥8）；结算 0.35s 防误触（按钮变暗 + 进度条）+ 0.35s 后全屏任意处 1 次点击重开。
- 对局判定排除：暂停热区矩形 + 顶部 HUD 条 `y<20` 不参与判定（不空挥/不判漏/不中断长按）；全屏其余位置仍为切/串/翻判定；单指模型（第二指/掌缘忽略：长按期间第二指点 HUD/暂停热区不影响长按）。
- 校准：`lw_v2_calib` 持久化（±120ms、±10ms 步进、±120 钳制），调整时播 `count` 木梆「试拍」；重载保留；仅移动判定时刻，判定线/音符视觉不动。

### 12.4 文字可读性、HUD 与安全区

- 字号分级：L1 大字 16–34px（评级/年味值 21/连击 20/开灶 19/再来一局 17/印章 22/倒计时 44/26）；L2 关键信息 ≥10–12px（HUD 年味值数字 12、倍率 10、灶火档位 10、连击「连」10、判定字素材约 26px 高、教学主文案 11、暂停正文 10–14、校准值 13、结算标签 10/数值 12、回到标题 11、本机最高/新纪录/下一档 10）；L3 辅助 9px（提示/来源/页脚/评分行等）；`+ms` 误差 8px（L4）；**无 6–7px 承载信息文本**（仅 `?debug=1` 调试面板 7px，L4）。
- HUD：整条 `rgba(14,9,18,0.74)` 深色半透明底衬 + 右侧年味值独立底衬；新增「年味值」小标签 + 6 位数字 12px +「倍率 ×1.00」10px（右对齐到暂停热区左侧，不重叠）；灶火槽加深底/亮芯/档位 10px；连击 20px 描边发光 + 暗底衬；全部文字带深色阴影/描边。
- 标题/暂停/结算关键文字均配深色胶囊或面板底衬；`#viewport` 安全区外背景改为明亮同色系渐变（非黑），`theme-color=#2a1650`；`env(safe-area-inset-*)` 保持，画布=扣除安全区后的可用视口。
- 暂停/横屏/后台 rAF 降频（`shouldThrottle()` → shell 约 11fps 渲染；`document.hidden` 跳过渲染），音乐暂停后不空转；恢复/续播/对局不受影响。

### 12.5 最终验证：`node tests/v2_full.mjs` — **166/166 PASS**

在原有 119 项（A 首局全曲真实等待 84s、B 判定/计分/灶火/熄火/结算/暂停/静音/重开、C 390×844、D 17s 真实跟拍）之外新增/更新：
- S6 内嵌 67 张图（含 op_marks、10 套新 VFX、5 套循环动画、HD 2× 素材）与 15 SFX；S7 源码无 6–7px 信息文本；S8 HUD 含「年味值」标签与深色底衬。
- E 满屏矩阵扩展为 6 档（360×780 H585、412×915 H600、270×480 H480、360×640 H480、430×932 H585、320×568 H480）：rect=视口、HIT_Y=H-78、动态判定线坐标命中、fps≥55、**E6 热区规格**（≥hs 逻辑且 ≥60 CSS px、间距 ≥8、均在画布内）；412×915 暂停/结算截图。
- C 390×844：满屏、动态判定线命中、横屏「请竖屏游玩」+自动暂停、转回保持暂停、恢复、暂停/结算截图。
- F 移动端适配 24 项：标题静音热区内/外边界、对局暂停热区内角命中且不判定、顶部 HUD 条不判定、暂停热区外 3px 走全屏判定、长按下第二指点 HUD/暂停被忽略（保持 ACTIVE_HOLD、0 空挥/0 漏）并正常尾判、暂停 −/+ 独立生效、校准持久化 lw_v2_calib + 试拍音效、暂停静音独立、重新开始热区内角、重载校准保留、校准作用于真实判定（calib 0→+40ms 同窗口 Δ 后移约 40ms 且命中等级变化）、结算 0.35s 连点 10 次不重开、静音/回到标题不穿透、再来一局 1 次点击重开、安全区模拟（top 47/bottom 34 → 390×763、H=528、判定线 450、控件不越界、恢复 390×844）。
- B9/B10/B14/B46/B58 按新动态热区位置更新（`layout.controls` 取中心点击）。

**最终截图**（`docs/v2/shots/`，全部为新 HD 素材 + 2× 后备）：`v2_full_title_360x780.png`、`v2_full_title_390x844.png`、`v2_full_title_412x915.png`、`v2_full_playing_combo_vfx_360x780.png`、`v2_full_playing_390x844.png`、`v2_full_playing_412x915.png`、`v2_full_hold_360x780.png`、`v2_full_hold_live_360x780.png`、`v2_full_flip_360x780.png`、`v2_full_drop_360x780.png`、`v2_full_firstrun_tutorial_360x780.png`、`v2_full_paused_360x780.png`、`v2_full_paused_390x844.png`、`v2_full_paused_412x915.png`、`v2_full_result_360x780.png`、`v2_full_result_390x844.png`、`v2_full_result_412x915.png`、`v2_full_result_firstrun_360x780.png`、`v2_full_result_stoveout_360x780.png`、`v2_full_stoveout_360x780.png`、`v2_full_landscape_hint.png`；报告 `v2_full_report.json`。


## 13. 九大碗细化轮接入（最终版，2026-12-26）

> 依据：`docs/v2/art_v2_jiudawan.md`（77 套 / 249 帧，PNG 383,406 B；新增 `bowl_shaobai/tianshaobai/fenzhengrou/jiasharou/zhouzi/xiangwan/paigu/zhengji/zhengyu` 9 碗 96×96@2× + `jiudawan_spread` 540×360@2×→逻辑 270×180；同名覆盖 bg_stage/bg_stage_anim/bg_title/bg_title_anim、9 腊味与 22 套 VFX 提亮）。

### 13.1 接入方式（不改判定/数值/谱面）

- **资产加载**：`refreshSprites()` 新增 `spread = V2A.sprite('jiudawan_spread')` 与 `bowls = [bowl_shaobai, bowl_tianshaobai, bowl_fenzhengrou, bowl_jiasharou, bowl_zhouzi, bowl_xiangwan, bowl_paigu, bowl_zhengji, bowl_zhengyu]`（各 96×96@2×，逻辑 48×48）；`build.py` 自动内联，当前 77 图 / 77 JSON，0 回退。
- **对局九大碗 drop 展示**：新增 `dropSpreadAlpha(nowMs)`：`drop_a` 从段首 37.5s 起 420ms 淡入 → `drop_b` 保持 1.0 → `breathe` 520ms 淡出 → 其余 0；在 `renderPlayfield` 轨道区（98..HIT_Y）中上部居中绘制 `jiudawan_spread`（逻辑 270×180：`sy = PLAY_TOP + (HIT_Y-PLAY_TOP-180)/2`），整体透明度 0.50（预合成缓存 `cvSpreadCache`：暖光 + 拼盘 + 上下金线，每帧仅 1 次 drawImage，降低 drop 段开销），裁剪在轨道区内、绘制于音符/油带/刀光之前，**不遮挡判定线/砧板/HUD/音符操作标记**，与「九大碗」印章/开碗烟花/彩带叠加。
- **结算页**：
  - S/A（非熄火）：在信息面板（y 94–326）后以 0.78 透明度展示 `jiudawan_spread` 作底纹（面板深色遮罩 0.58）；同时在年味值/下一档、统计 2×3 行、评分行分别追加半透明深色底衬/描边卡片，保证分数、统计、按钮可读（实测截图）。
  - 所有评级：在面板底 326 与「再来一局」按钮之间的空隙展示 **9 碗小图标行**（按可用高度自适应 22–30 逻辑像素/碗、间距≥1，宽度 ≤258 居中，配叠加金晕）；有足够空间时（H≥585）页脚「九大碗开席 · 阿椒的灶房交响」/「轻点任意处 · 再来一局」排在其下方；空余不足（H=480/热区60）自动省略不重叠。
- **标题/对局背景**：使用美术新 `bg_title_anim`（新增烟花彩带+底部九大碗小席面）与 `bg_stage_anim`（轨道区逐像素不变、底部红桌布席面）；标题布局保持无叠层阿椒、Logo 顶部、底部卡片/按钮/提示不变。
- 9 腊味保持 48×48 逻辑（2× 后备 1:1 映射新提亮素材）；22 套 VFX 按逻辑基准表归一化新提亮素材。

### 13.2 验证：`node tests/v2_full.mjs` — **170/170 PASS**

- 更新/新增断言：S6 内嵌 77 图（含 jiudawan_spread + 9 碗 + Anim/op_marks/VFX）；B6b 运行时加载拼盘/9 碗；B57 真实命中 drop 开碗前两拍并截图（t≈38.1s，spreadAlpha=1.00）；B57b drop 段含拼盘展示 fps≥55；B57c 时间轴 drop_b=1.00 / 回气 0.65 / 非 drop=0.00；C7b 390×844 S 评级结算（含拼盘）；E7 412×915 S 评级结算（含拼盘）；其余 A/B/C/D/E/F 全套回归通过（A11 全曲真实等待 77.9s 正常结算，0 error/exception）。
- 分辨率/帧率：360×780、390×844、412×915、430×932、360×640、320×568、270×480 均满屏无黑边；常规对局 56–60fps（headless 多页并行时最低 56，≥55 阈值）；drop 展示段 56fps（同屏多页并行）；单页正常 60fps。
- 构建产物：**2,623,514 B（2.50 MiB，sha256 7057358f…）**，77 图 / 377.9 KiB 原始 PNG + 15 SFX + 真实谱面，fallback=0；≤4 MiB。

**最终截图**（`docs/v2/shots/`，已重拍）：`v2_full_title_360x780.png` / `_390x844.png` / `_412x915.png`（含新背景烟花彩带与底部席面）、`v2_full_playing_combo_vfx_360x780.png` / `_390x844.png` / `_412x915.png`、`v2_full_drop_360x780.png`（九大碗拼盘 spread 展示 + 印章/彩带/烟花）、`v2_full_result_360x780.png`（S 评级含拼盘背景 + 9 碗图标行）、`v2_full_result_390x844.png`、`v2_full_result_412x915.png`（均 S 评级含拼盘）、`v2_full_result_firstrun_360x780.png`、`v2_full_result_stoveout_360x780.png`、`v2_full_paused_360x780.png` / `_390x844.png` / `_412x915.png`、`v2_full_hold_360x780.png`、`v2_full_hold_live_360x780.png`、`v2_full_flip_360x780.png`、`v2_full_firstrun_tutorial_360x780.png`、`v2_full_stoveout_360x780.png`、`v2_full_landscape_hint.png`；报告 `v2_full_report.json`。
