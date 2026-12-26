# 腊味节拍 · 三源图像素精修版

[360 宽手机等效构图](../../assets/v2/_preview_mobile_hd.png) · [旧版与新版本体对照](../../assets/v2/_compare_hd.png) · [精灵总览](../../assets/v2/_preview_sprites.png) · [22 套特效逐帧](../../assets/v2/_preview_vfx.png) · [机器可读清单](art_v2_hd_manifest.json)

**接入注意**　标题背景自带阿椒大立绘，标题页应停用原来的小阿椒叠层。建议游戏名放在最上方约 60 逻辑像素内，避免覆盖脸部。对局仍使用骨骼动画。手机图是用已导出 PNG 合成的尺寸检查，未代替真机和开发版截图。

## 第一轮 · AI 源图转为像素底稿

源图分别为 [阿椒主视觉](../../assets/v2/art_src/src_keyart_ajiao.png)、[九味青底图](../../assets/v2/art_src/src_items_9.png)、[灶房舞台](../../assets/v2/art_src/src_stage_bg.png)。均由团队先生成彩色插画，再做像素采样。

使用 PixelForge 的 hybrid 采样、Kuwahara 半径 2、Endesga 32 色、4×4 Bayer 强度 0.16、1× 输出。两张竖图先取宽 540，九味原图宽 1254，首轮中间稿取宽 576。转换文件存放于 `assets/v2/art_src/round1/forge_*.png`。按原图青底与主体色差分离九个连通区，保留肉架内孔、鱼尾和香肠扎绳，分别等比放入透明 96×96 方框。首轮竖图统一 540×960。

[首轮预览](../../assets/v2/art_src/round1/preview.png) 中可以看到旧标题位置残留的横纹，青底与肉皮的接缝不够干净，舞台中部丢失色阶。首轮只用于比对。

## 第二轮 · 逐张修边、重配色与重新构图

[第二轮预览](../../assets/v2/art_src/round2/preview.png) · [阿椒精修原稿](../../assets/v2/art_src/round2/bg_title.png) · [舞台精修原稿](../../assets/v2/art_src/round2/bg_stage.png)

从全尺寸源图重新采样。阿椒图裁去带旧字样的顶部，抬高五官位置，在底部拼入第三张源图的柴火灶。舞台保留彩灯串、红灯笼、烟花、青花瓷和炉火，局部压低中区对比度，以蓝紫色阶和少量有序抖动留出落点。轨道 y=98–423 各动画帧逐像素一致。为控制包体，540×960 精修稿保留在 round2，静态与循环背景的运行时帧均为 270×480。四帧循环保留星点和灶火跳动，云层及灯笼另外输出。

| 食材 | 轮廓与细节检查 | 反光色 |
|---|---|---|
| leg 后腿 | 留足棒骨、绑绳与横切面周围的透明空间 | 琥珀金 |
| ribs 排骨 | 保留单根肋骨间的暗缝、肥膘高光 | 橙 |
| tail 猪尾 | 保留卷曲中心的负形 | 桃红 |
| head 猪头 | 区分双耳、鼻孔和面颊亮面 | 珊瑚粉 |
| fish 腊鱼 | 以斜向外形、尾鳍和鳞片反光区分 | 青白 |
| chicken 腊鸡 | 保留冠、翅和短腿扎结 | 明黄 |
| duck 腊鸭 | 加强扁喙和颈部转折 | 翠绿 |
| goose 腊鹅 | 留足长颈和头顶空间 | 冰蓝 |
| sausage 香肠 | 清理扎绳间隙，保留每节油光 | 樱粉 |

九味均为 96×96。主体上缘为 1 像素奶白反光，外层深墨线，底缘使用专属色。操作标识单独叠画，避免图鉴重复显示。九张图的 2× 源图精度与手机 64 CSS 像素等效宽度均已看图检查。

## 第三轮 · 角色、交互与段落色彩

- 从阿椒低模和骨骼重新渲染 192×176 帧，保留 5 动作共 22 帧，增加围裙走线、袖口、帽沿辣椒、眼神光、刀背和刀印。材质以六档光照区分。砧板重画为 540×44，补木纹、铆钉、回纹。UI 用新字栅格、锐化后的色块和纹饰，所有运行时图片解码后 alpha 只取 0 或 255。
- `sprites/op_marks` 横排三帧，帧 0 白蓝刀印、帧 1 橙红绳框、帧 2 金绿火苗加双向箭头。按动作取帧，覆盖在同尺寸音符上。360 CSS 宽画面里每个目标可见区域 64×64。
- `vfx/item_aura` 是九帧索引图，顺序为 leg、ribs、tail、head、fish、chicken、duck、goose、sausage。对应食材背后按需播放或固定取帧，勿让整套色相逐帧乱跳。
- `vfx/section_lights` 是八帧索引图，与实际谱面依次对应 intro 开灶蓝、verse 上桌绿、build 熏火橙、drop_a 开席红、drop_b 上菜金、breathe 回气紫、climax 终爆粉金、outro 收尾暖橙。新增 rainbow 彩虹飘带和 festival_stars 彩色星芒。firework、confetti、burst 保留多色造型。可调节整层透明度控制光晕强度。
- 对照图与预览保存在运行时目录外。旧版在 `assets/v2/_bright_backup/`，用于复现原始锚点和时序。JSON 内的 frameW、frameH、anchor 按源像素，裁切时使用原值，绘制到 270×480 逻辑坐标时宽高与锚点除以 pixelRatio。设备高分屏应直接从源图采样，关闭平滑。索引 PNG 含无损透明通道。

## 48 色

保留上一版 32 色，新增 16 个暗部、焦糖、脂肪、肤色和蓝紫色阶。所有色值按全局索引排列，各图只写使用到的颜色。

| 色号 | HEX |
|---|---|
| 00–07 | #211645 #513073 #a41e53 #dd1242 #ff3140 #ff721f #ffb51f #fff064 |
| 08–15 | #fffdef #ffda97 #f68b48 #7776c3 #aee7ff #087999 #00d9ac #91fff4 |
| 16–23 | #212795 #294bd4 #237bf3 #22caff #6241d6 #9c48ef #e04ddf #ff4e91 |
| 24–31 | #ff8773 #ffd346 #91f54c #23ae73 #ffffff #ffb7e8 #ffe996 #a474ff |
| 32–39 | #160f24 #371531 #672037 #91272a #a44928 #bd6135 #8c4e4d #c98a73 |
| 40–47 | #f5b8a5 #161852 #2c227b #332bb0 #4131cd #513ee2 #876aff #aabaff |

## 复现和验证

在项目根目录运行 `python -B assets/v2/3d/gen_source.py` 重新整理首轮的 PixelForge 中间稿，再运行 `python -B assets/v2/3d/gen_all.py` 从三张完整源图重建精修素材、角色与特效。加 `--check` 仅读取运行时文件并重建清单、核对图。验证文件配对、帧宽、帧数、时序、锚点、色板、透明通道、空帧、重复帧、角色和食材留边以及谱面区域静止。依赖 NumPy、Pillow、OpenCV 与本机中文字库。

## 运行时完整映射

合计 77 套、249 帧，PNG 共 383,406 字节。各条带均配同名 JSON。表中锚点和帧宽高均用源文件像素。

| 路径 | 每帧 | 帧数 | fps | 循环 | 锚点 | 倍率 | 字节 |
|---|---|---:|---:|---|---|---|---:|
| sprites/action_icons.png | 48×48 | 3 | 1 | False | [24, 24] | 2× | 710 |
| sprites/basket.png | 144×72 | 1 | 1 | False | [72, 36] | 2× | 1020 |
| sprites/bg_stage.png | 270×480 | 1 | 1 | False | [0, 0] | 1× | 15119 |
| sprites/bg_stage_anim.png | 270×480 | 4 | 6 | True | [0, 0] | 1× | 21141 |
| sprites/bg_title.png | 270×480 | 1 | 1 | False | [0, 0] | 1× | 55102 |
| sprites/bg_title_anim.png | 270×480 | 4 | 6 | True | [0, 0] | 1× | 64515 |
| sprites/board.png | 540×44 | 1 | 1 | False | [0, 0] | 2× | 824 |
| sprites/bowl_fenzhengrou.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1329 |
| sprites/bowl_jiasharou.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1207 |
| sprites/bowl_paigu.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1358 |
| sprites/bowl_shaobai.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1287 |
| sprites/bowl_tianshaobai.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1285 |
| sprites/bowl_xiangwan.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1276 |
| sprites/bowl_zhengji.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1338 |
| sprites/bowl_zhengyu.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1118 |
| sprites/bowl_zhouzi.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 1278 |
| sprites/button.png | 368×112 | 2 | 1 | False | [184, 56] | 2× | 1584 |
| sprites/chef_cheer.png | 192×176 | 6 | 12 | True | [76, 166] | 2× | 13420 |
| sprites/chef_chop.png | 192×176 | 4 | 24 | False | [76, 166] | 2× | 9674 |
| sprites/chef_hold.png | 192×176 | 4 | 10 | True | [76, 166] | 2× | 8764 |
| sprites/chef_idle.png | 192×176 | 4 | 10 | True | [76, 166] | 2× | 8502 |
| sprites/chef_miss.png | 192×176 | 4 | 24 | False | [76, 166] | 2× | 9580 |
| sprites/chicken.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 3020 |
| sprites/clouds.png | 540×96 | 4 | 4 | True | [0, 0] | 2× | 2020 |
| sprites/digits.png | 24×36 | 10 | 1 | False | [12, 18] | 2× | 606 |
| sprites/duck.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2600 |
| sprites/fish.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2081 |
| sprites/goose.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2273 |
| sprites/hand_hold.png | 80×80 | 1 | 1 | False | [40, 40] | 2× | 475 |
| sprites/hand_swipe.png | 80×80 | 1 | 1 | False | [40, 40] | 2× | 409 |
| sprites/hand_tap.png | 80×80 | 1 | 1 | False | [40, 40] | 2× | 425 |
| sprites/head.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 3540 |
| sprites/hearth.png | 160×96 | 1 | 1 | False | [80, 48] | 2× | 1280 |
| sprites/jiudawan_spread.png | 540×360 | 1 | 1 | False | [270, 180] | 2× | 17560 |
| sprites/judge_good.png | 224×64 | 1 | 1 | False | [112, 32] | 2× | 572 |
| sprites/judge_great.png | 224×64 | 1 | 1 | False | [112, 32] | 2× | 525 |
| sprites/judge_miss.png | 224×64 | 1 | 1 | False | [112, 32] | 2× | 604 |
| sprites/judge_perfect.png | 224×64 | 1 | 1 | False | [112, 32] | 2× | 1024 |
| sprites/lantern.png | 68×112 | 1 | 1 | False | [34, 4] | 2× | 806 |
| sprites/lantern_anim.png | 48×64 | 4 | 6 | True | [24, 2] | 2× | 1333 |
| sprites/leg.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2578 |
| sprites/logo.png | 420×128 | 1 | 1 | False | [210, 64] | 2× | 1900 |
| sprites/op_marks.png | 96×96 | 3 | 1 | False | [48, 48] | 2× | 1167 |
| sprites/panel.png | 476×528 | 1 | 1 | False | [238, 264] | 2× | 1240 |
| sprites/pole.png | 480×32 | 1 | 1 | False | [240, 16] | 2× | 310 |
| sprites/rank_a.png | 128×128 | 1 | 1 | False | [64, 64] | 2× | 976 |
| sprites/rank_b.png | 128×128 | 1 | 1 | False | [64, 64] | 2× | 956 |
| sprites/rank_bplus.png | 128×128 | 1 | 1 | False | [64, 64] | 2× | 951 |
| sprites/rank_c.png | 128×128 | 1 | 1 | False | [64, 64] | 2× | 955 |
| sprites/rank_s.png | 128×128 | 1 | 1 | False | [64, 64] | 2× | 1164 |
| sprites/ribs.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2903 |
| sprites/sausage.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2712 |
| sprites/stars.png | 540×128 | 4 | 6 | True | [0, 0] | 2× | 2387 |
| sprites/steamer.png | 112×96 | 1 | 1 | False | [56, 48] | 2× | 1100 |
| sprites/tail.png | 96×96 | 1 | 1 | False | [48, 48] | 2× | 2368 |
| vfx/burst.png | 128×128 | 8 | 24 | False | [64, 64] | 2× | 6240 |
| vfx/coin.png | 48×48 | 6 | 18 | False | [24, 24] | 2× | 1246 |
| vfx/combo_big.png | 192×128 | 6 | 20 | False | [96, 64] | 2× | 7801 |
| vfx/confetti.png | 128×128 | 10 | 16 | False | [64, 64] | 2× | 5955 |
| vfx/ember.png | 96×96 | 8 | 16 | True | [48, 48] | 2× | 2675 |
| vfx/festival_stars.png | 96×96 | 8 | 16 | True | [48, 48] | 2× | 1894 |
| vfx/firework.png | 192×192 | 10 | 20 | False | [96, 96] | 2× | 18591 |
| vfx/flash.png | 96×96 | 4 | 32 | False | [48, 48] | 2× | 1138 |
| vfx/glow.png | 128×128 | 6 | 12 | True | [64, 64] | 2× | 3703 |
| vfx/grease.png | 96×96 | 6 | 24 | False | [48, 48] | 2× | 2388 |
| vfx/item_aura.png | 112×112 | 9 | 1 | False | [56, 56] | 2× | 3209 |
| vfx/judge_shine.png | 192×96 | 4 | 24 | False | [96, 48] | 2× | 1229 |
| vfx/juice.png | 128×128 | 6 | 24 | False | [64, 64] | 2× | 4357 |
| vfx/lightning.png | 96×192 | 6 | 24 | False | [48, 96] | 2× | 8509 |
| vfx/note_trail.png | 64×64 | 4 | 20 | True | [32, 32] | 2× | 805 |
| vfx/rainbow.png | 128×128 | 8 | 16 | True | [64, 64] | 2× | 6436 |
| vfx/ring.png | 160×160 | 6 | 24 | False | [80, 80] | 2× | 5337 |
| vfx/section_lights.png | 270×48 | 8 | 1 | False | [135, 24] | 2× | 3376 |
| vfx/slash.png | 192×128 | 5 | 30 | False | [96, 64] | 2× | 4067 |
| vfx/spark.png | 128×128 | 6 | 24 | False | [64, 64] | 2× | 3461 |
| vfx/star.png | 64×64 | 6 | 24 | False | [32, 32] | 2× | 1226 |
| vfx/steam.png | 96×128 | 8 | 10 | True | [48, 64] | 2× | 3512 |
