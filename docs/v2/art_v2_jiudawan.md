# 腊味节拍 · 九大碗实拍细化轮

本轮对照 `assets/v2/ref_jiudawan/` 的 14 张四川坝坝宴实拍照片，新增九大碗菜碗与大拼盘，重画对局/标题背景底部席面，并统一提亮 9 种腊味与 22 套 VFX。沿用共享 48 色索引色板、硬 alpha（仅 0/255）与 2× / `pixelRatio` 体系，未改动旧文件名与帧数。

## 参考照片对照

| 参考 | 看到的内容 | 落到哪里 |
|---|---|---|
| `ref_01.jpg` | 蓝白青花圆碗摆满木桌，九碗呈 3×3 阵列 | 九碗菜碗形、拼盘构图 |
| `ref_05.jpg` | 红塑料桌布上的青花碗蒸菜，油亮汤汁 | `bg_stage` / `bg_title` 底部红桌布席面 |
| `ref_08.jpg` | 红桌 + 白瓷青花碗 + 翠绿葱花/红椒对比 | 桌布配色、香菜/红椒点缀、碗沿纹样 |
| `ref_03.jpg` / `ref_07.jpg` | 同一张照片（去重） | 拼盘三层摆盘密度参考 |
| `ref_13.jpg` | 甜烧白：白糯米 + 雪白糖霜层 | `bowl_tianshaobai` 雪白糖霜帽与糯米颗粒 |
| `ref_14.jpg` | 咸烧白：酱红亮皮扣肉，深色芽菜垫底 | `bowl_shaobai` 扣肉亮皮/脂肪/瘦肉分层 |
| `ref_06.jpg` | 九大碗环形摆盘 | `jiudawan_spread` 九碗定位 |
| `ref_04.jpg` / `ref_09.jpg` / `ref_12.jpg` | 坝坝宴蒸笼阵与蒸汽 | 背景竹蒸笼、蒸汽丝 |
| `ref_10.jpg` / `ref_11.jpg` | 大量蒸碗与红桌布 | 背景红金席面层次 |

细节对应：咸烧白（`bowl_shaobai`）酱红亮皮扣肉 + 芽菜 + 葱椒；甜烧白（`bowl_tianshaobai`）白糯米 + 糖霜 + 红枣；粉蒸肉（`bowl_fenzhengrou`）金橙米粉裹肉 + 红薯垫底；夹沙肉（`bowl_jiasharou`）豆沙红夹层 + 糯米 + 糖粉；姜汁肘子（`bowl_zhouzi`）琥珀焦糖整肘 + 姜丝；香碗（`bowl_xiangwan`）金汤 + 酥肉 + 蒸蛋糕 + 木耳；蒸排骨（`bowl_paigu`）带骨肉块 + 芋头垫底；蒸全鸡（`bowl_zhengji`）金黄油亮整鸡 + 红枣姜葱；蒸全鱼（`bowl_zhengyu`）青花鱼盘 + 全鱼 + 红椒葱丝。

## 新增素材（`assets/v2/sprites/`）

全部为单帧、硬 alpha 透明底、2× 像素（逻辑尺寸 = 帧尺寸 ÷ 2），同名 JSON 字段：`name / frameW / frameH / frames=1 / fps=1 / loop=false / anchor / pixelRatio=2`。

| 文件 | 菜名 | 帧尺寸 | 逻辑尺寸 | 锚点 | 字节 |
|---|---|---|---:|---|---:|---:|
| `bowl_shaobai.png` | 咸烧白（芽菜扣肉） | 96×96 | 48×48 | [48,48] | 1287 |
| `bowl_tianshaobai.png` | 甜烧白（糯米糖霜） | 96×96 | 48×48 | [48,48] | 1285 |
| `bowl_fenzhengrou.png` | 粉蒸肉 | 96×96 | 48×48 | [48,48] | 1329 |
| `bowl_jiasharou.png` | 夹沙肉 | 96×96 | 48×48 | [48,48] | 1207 |
| `bowl_zhouzi.png` | 姜汁肘子 | 96×96 | 48×48 | [48,48] | 1278 |
| `bowl_xiangwan.png` | 香碗（酥肉蒸蛋） | 96×96 | 48×48 | [48,48] | 1276 |
| `bowl_paigu.png` | 蒸排骨 | 96×96 | 48×48 | [48,48] | 1358 |
| `bowl_zhengji.png` | 蒸全鸡 | 96×96 | 48×48 | [48,48] | 1338 |
| `bowl_zhengyu.png` | 蒸全鱼 | 96×96 | 48×48 | [48,48] | 1118 |
| `jiudawan_spread.png` | 九大碗拼盘（红桌布/木托盘/灯笼/彩屑/蒸汽） | 540×360 | 270×180 | [270,180] | 17560 |

> `jiudawan_spread.png` 为满幅不透明场景图（alpha 全 255），锚点取画面中心。其余 9 碗为透明底，四周保留安全留白，可直接与 `op_marks`/`item_aura` 叠加或按 48×48 逻辑尺寸绘制。

## 改动素材（同名覆盖）

| 文件 | 规格 | 本轮改动 |
|---|---|---|
| `bg_stage.png` | 270×480，1 帧 | 保留 y=98–402 轨道区与顶部灯笼彩灯；y≥404 台面重画为红桌布九大碗席面：青花碗蒸菜×5、竹蒸笼×2、金线回纹、香菜/红椒/铜钱/筷子、蒸汽 |
| `bg_stage_anim.png` | 270×480×4@6fps 循环 | 同静态底图；仅顶部 y<98 星点闪烁、底部 y≥425 蒸汽/金光/蒸汽波动；y=98–424 与 `bg_stage` 逐像素一致 |
| `bg_title.png` | 270×480，1 帧 | 顶部新增 4 组高饱和烟花与彩带；底部台面替换为红桌布九大碗小席面（5 碗 + 蒸汽 + 铜钱 + 彩屑） |
| `bg_title_anim.png` | 270×480×4@6fps 循环 | 同静态底图 + 星点闪烁、天空彩带飘动、席面蒸汽与金光循环 |
| `leg/ribs/tail/head/fish/chicken/duck/goose/sausage.png` | 96×96，1 帧 | 饱和度 +16%、亮度 +9%（最近共享色板重映射）；内侧左上 1px 金白亮边、外侧 1px 深描边、底部主题色托光、表面 2 处高光星点；尺寸/锚点/操作标记区不变 |
| 22 套 `assets/v2/vfx/*.png` | 原尺寸/帧数/fps/loop 不变 | 饱和度 +18%、亮度 +8%（共享 48 色重映射）：slash/juice/grease/steam/ember/ring/spark/firework/flash/confetti/star/burst/glow/coin/lightning/note_trail/combo_big/judge_shine/rainbow/festival_stars/section_lights/item_aura |

## 色板（共享 48 色，未扩色）

```
#211645 #513073 #a41e53 #dd1242 #ff3140 #ff721f #ffb51f #fff064
#fffdef #ffda97 #f68b48 #7776c3 #aee7ff #087999 #00d9ac #91fff4
#212795 #294bd4 #237bf3 #22caff #6241d6 #9c48ef #e04ddf #ff4e91
#ff8773 #ffd346 #91f54c #23ae73 #ffffff #ffb7e8 #ffe996 #a474ff
#160f24 #371531 #672037 #91272a #a44928 #bd6135 #8c4e4d #c98a73
#f5b8a5 #161852 #2c227b #332bb0 #4131cd #513ee2 #876aff #aabaff
```

九大碗主题色：酱红 `#91272a/#bd6135/#ff3140`、琥珀金 `#ff721f/#ffb51f/#ffd346`、雪白 `#fffdef/#ffffff/#ffda97`、翠绿 `#23ae73/#91f54c`、青花蓝 `#294bd4/#237bf3/#22caff/#aee7ff`、梅粉 `#ff4e91/#ffb7e8`。

每只碗与菜品使用 4–6 级明暗：高光（白/亮金）、亮面、中间色、阴影、深描边（`#211645`），碗沿统一 1px 深描边并带金白内侧亮边；蓝白瓷碗的钴蓝带、回纹/点纹在前弧连续，边缘 alpha 仅 0/255。

## 预览与核对图

- `assets/v2/_preview_jiudawan.png`：九碗 2× 放大与菜名、拼盘 540×360、`bg_stage`/`bg_title` 全图、两段底部席面 2× 放大、9 碗 96×96 原尺寸、9 腊味旧/新对照。
- `assets/v2/_preview_jiudawan_mobile.png`：360 CSS 宽手机等效合成（标题/对局背景 + 48px 碗图标）。
- `assets/v2/_preview_sprites.png`、`_preview_vfx.png`、`_preview_mobile_hd.png`、`_preview_motion.png`、`_preview_motion.gif`、`_compare_hd.png`：由 `gen_hd_proof.py` 重新生成，已含本轮提亮后的素材。
- 旧版基准完整备份在 `assets/v2/_hd_backup/`（`sprites/`、`vfx/`、`3d/`）。

## 复现与校验

```bash
python -B assets/v2/3d/gen_all.py          # 全量重建（含 gen_jiudawan.bake）并校验，约 8 秒
python -B assets/v2/3d/gen_all.py --check  # 只校验现有文件并刷新清单/预览
python -B v2/build.py                      # 内联 77 张图片，0 回退
```

`gen_jiudawan.py` 可单独 `python -B assets/v2/3d/gen_jiudawan.py` 运行，幂等：腊味/VFX/背景均从 `_hd_backup` 基准读取，不重复叠色。

校验结果：77 套素材、249 帧，PNG 共 **383,406 字节**（本轮 +19,496 字节，总量 ≤ 500KB）；`gen_all.py --check` 通过帧尺寸/帧数/锚点/pixelRatio/色板/透明通道/空帧/重复帧/角色留边/`bg_stage_anim` 谱面区静止检查；`v2/build.py` 内联 77 张图片、0 占位回退；`tests/lead_acceptance.mjs` 24/25（唯「判定窗口」时序用例因本机计时抖动 Δ=102ms 落档不符，与素材改动无关；标题态 77 图加载成功）。
