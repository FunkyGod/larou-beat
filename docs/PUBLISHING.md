# 《腊味节拍》· 阿椒的灶房交响 · 发布记录

发布账号：TapTap Play「古妞妞」/ TapTap 开发者平台 588792「猫咪不吃愚的taptap工作室」/ 小红书 / 抖音小站 / Cloudflare（funkygod.vip）/ GitHub FunkyGod。

| 平台 | 状态 | 链接 / 编号 | 产物 | 备注 |
|---|---|---|---|---|
| TapTap Play | ✅ 已上线 | https://play.taptap.com/p/5uuvkr-larou-beat （game id `u-qfnyx5vtyx`，code `5uuvkr`，快照 `20f07789bed24b9efb83`） | `v2/publish/taptap-play/` | 注入 `tap-host-bridge.js`、安全区 CSS；`game.json`：desc 45 字、`inputs:["tap","swipe","mouse"]`、`ai:false`、`devModel:"undisclosed"`；无头 smoke 无报错 |
| Cloudflare Pages | ✅ 已部署 | https://larou-beat.funkygod.vip | `tools/build-pages.mjs` → `dist/pages/index.html` | 项目 `larou-beat`，GitHub `FunkyGod/larou-beat` main 自动构建；CNAME `larou-beat.funkygod.vip` → `larou-beat.pages.dev`；部署 `4a4b03f4` 成功 |
| GitHub | ✅ 已推送 | https://github.com/FunkyGod/larou-beat | 仓库根 | MIT；提交 `FunkyGod <39259580+FunkyGod@users.noreply.github.com>`；已脱敏（.gitignore 排除大备份/素材源/日志） |
| TapTap 开发者平台 | ✅ 已上线 | app_id `1212382`，版本 `V-20261226`（version_id `1591534`），类别 music，H5 包 id `987114`；商店页 https://www.taptap.cn/app/1212382 （HTTP 200） | H5 zip（单目录 `larou/index.html`，1.76MB）+ `v2/publish/taptap-platform/` | 历经多次素材驳回：开发者的话引导评价、宣传图拼贴/画风割裂、标题字体平涂描边临时感；v8 改用游戏内原始像素 LOGO 合成统一像素灶房主视觉（`banner-v8.png`/`square-v8.png`，asset `1770395`/`1770391`），17:44 重新提审，**18:04 审核通过并自动发布上线**（日志 `review_approved` + `published`） |
| 小红书小工具 | ✅ 已发布 | appId `6b2f4da5261c1b00159eaa6c`，v1.0.0 | `v2/publish/xiaohongshu/` + `v2/publish/larou-xhs-1.0.0.zip`（1.76MB，6 文件） | 脚本外链化、去 fetch 音频兜底；`audit_artifact.py` PASS；用户扫码确认预览后送审；2026-12-26 20:48 审核通过并发布（redapp status=2「已发布」） |
| 抖音小站 | ✅ 已发布（后台筛选确认） | task_id `7723451089978182415`，app_id `tt8de3fb5e12cb0c4721`，v0.0.4（仅手机端） | `v2/publish/douyin/` | 创作者中心「已发布」筛选包含《腊味节拍》、2026-12-26 13:27、播放 2；不以 CLI published 字段推断审核通过；check 0 error，双 DPR 自检通过 |
| B站 Toy | ⏳ 待共用账号准入 | 白名单由甲流发布跟进任务统一处理，本任务不重复授权或查资格 | `v2/publish/bilibili-toy/larou-toy.zip`，1,858,292 B，83 文件，入口 3,026 B | 目录与 ZIP 预检均零错误零警告；本地开局/77 图/15 音效通过；未上传或送审 |

## 审核回查清单

### 2026-12-26 15:21（北京时间）实时回查与修复

- 小红书：`redapp status --source thirdAgent --app-id 6b2f4da5261c1b00159eaa6c --agent` 返回 v1.0.0「审核中」，rejectReason 为空；未重复提交。
- 抖音：任务 `7723451089978182415` / `tt8de3fb5e12cb0c4721` / v0.0.4 仍为处理成功、已投稿；另在创作者中心「内容管理」选择「已发布」，列表包含《腊味节拍》、2026-12-26 13:27、播放 2。以此后台筛选证据确认已发布，不以 CLI published 字段推断审核通过。
- TapTap：完整历史仅一个资料版本；audit `1591534` 二次审核于 2026-12-26 13:51:54 退回，指出横图左右分栏画风割裂、方图矩形轨道贴片边界生硬。已制作统一连续像素灶房场景，加完整标题「腊味节拍」。最终文件 `v2/publish/taptap-platform/banner-final.png`（2048×1152、2,833,128 B）、`square-final.png`（1440×1440、2,942,417 B），已上传并回填后读回成功。素材编号 `1763418` / `1763421`；最新 precheck-review：同版 `1591534`、passed、blockers=[]；warning 仅保留历史 AUDIT_REJECTED。本轮沿用立即上线设置，实际重提回执见下方续记。
- TapTap 包体仍为 H5 `987114`，隐私、AI 声明、适龄均 approved；小游戏广告原已关闭。本轮不重传包体。
- B站 Toy：已新增 `v2/publish/bilibili-toy/build.py`，83 文件、总 2,501,506 B、入口 3,026 B；toy_preflight 零错误零警告；实际开局、77 图、15 音效加载通过。未查白名单、未登录、未上传；由甲流发布跟进任务统一处理账号准入。
- Play / Pages：公开入口和游戏标题可访问，Play 可见 iframe 快照 `20f07789bed24b9efb83`。本轮自动实际开局未确认：独立浏览器对 Play 未取得运行态；Pages 返回标题态未开局；用户浏览器窗口最小化，视口为 0，恢复因 USER_INPUT_ACTIVE 被拒绝，未绕过。不能据此写为本轮已验证可玩。
- 仓库内未找到 AGENTS.md（D:/、D:/Code/ 亦无）；已阅读发布文档与当前 diff。原有 30 个截图/report 改动未还原、未提交。回归在 `v2/publish/bilibili-toy/verification/baseline/` 隔离副本执行，未改主版本或 `v2/dist/index.html`；结果见下方续记。

- TapTap 开发者平台：`taptap-cli` `app get-version`（version `V-20261226`）查看 app 1212382 审核结果；若再驳回按原因调整素材后 save-changes + submit-review。
- 小红书小工具：`redapp status --appId 6b2f4da5261c1b00159eaa6c`。
- 抖音小站：`douyin-interact-bridge-cli status --task 7723451089978182415 --json`，或创作者中心「内容管理」。
- B站 Toy：留意小站私信/申请帖回复，获得白名单后 `toy_login` → 打包拆分 → `toy_preflight` → `toy_preview` → `toy_submit`。

### 2026-12-26 16:05（北京时间）回归修复与重新提审

- 修复范围仅 `tests/` 与 `v2/publish/bilibili-toy/verification/baseline/tests/` 副本，`v2/dist/index.html` 与隔离副本 SHA256 均保持 `7057358f9fab1c6426baea8e4b4905ac839cc338da3869fe6cc86325cb48ffa1` 未动；未改游戏判定、未降低任何断言或阈值。
- `tests/v2_full.mjs`：A7 改为先读状态断言再截图（避免截图耗时越过 3.75s 首音符边界）；B36/B38/B39 翻面用例改为按音符 index 锁定等待（`waitCueIndex`/`seekToCue`），取景截图与正式滑动判定分两轮，去掉 waitCue 后多余 state 读取，杜绝误锁下一枚音符；长按用例同样按 index 锁定并带定位重试；E4 帧率改取对局中新鲜采样；各页面改为顺序执行，消除后台全曲渲染与其它页面帧率/判定取样争抢。
- `tests/lead_acceptance.mjs`：真实 CDP 指针调度按实测输入延迟自适应补偿目标 dt（Δ≈L−targetDt），判定窗口用例未落入目标档位时重开本轮重试（仍为真实 pointerdown/up，分档断言不变）；长按等待循环增加非 playing 退出守卫。
- `tests/v2_harness.mjs`：支持 `LW_TEST_GPU=1` 时去掉强制 `--disable-gpu`（默认仍为软件渲染）；baseline 副本的 `v2_full.mjs`/`lead_acceptance.mjs` 已同步。
- 真实结果：`node tests/v2_full.mjs`（默认软件渲染）170/170 全绿（日志 `v2/publish/bilibili-toy/verification/v2_full-fixed-software.log`）；`LW_TEST_GPU=1 node tests/v2_full.mjs` 亦 170/170（日志 `v2_full-fixed-gpu.log`）；`node tests/lead_acceptance.mjs` 25/25 全绿（日志 `lead_acceptance-fixed.log`）。报告 `docs/v2/shots/v2_full_report.json` 与 `lead_acceptance_report.json` 已更新为全绿。
- TapTap 重新提审：2026-12-26 16:04:42（北京时间）`submit-review` 成功，idempotency-key `larou-taptap-1212382-V-20261226-resubmit-20261226160422`；回执 `audit_id` `1591534`、`status` `reviewing`；内置 precheck `passed`、`blockers=[]`（warning 仅历史 `AUDIT_REJECTED`）。随后 `get-version` 回查 `V-20261226` 为 `status=reviewing`（审核中），最新日志 `review_submitted` 时间戳 `1798272282`（16:04:42）。本轮未重传包体、未重复上传旧图；回执存 `v2/publish/bilibili-toy/verification/taptap-resubmit.json`、`taptap-get-version-after-resubmit.json`。

## 复现与验证

- 基线：`node tests/v2_full.mjs`（170/170）、`node tests/lead_acceptance.mjs`（25/25）保持全绿（适配只改 `v2/publish/` 副本）；`LW_TEST_GPU=1 node tests/v2_full.mjs` 亦 170/170。测试时序修复与提审证据见 `v2/publish/bilibili-toy/verification/`。
- 各平台适配重建见 `v2/publish/README.md`。

### 2026-12-26 17:40（北京时间）实时回查与修复

- TapTap 开发者平台：`get-version` 回读 V-20261226 再次被驳回，原因：16:9 与 1:1 宣传图中的标题文字「腊味节拍」设计完成度不足（仅常规平涂字体加深色描边、缺少美术设计与背景融合、位置紧贴画面上边缘压住背景元素，有临时排版感），建议使用游戏内已有美术 LOGO 并调整留白。已用游戏内原始像素 LOGO `assets/v2/sprites/logo.png` 合成到干净的统一像素灶房底图 `banner-unified-2048x1152.png` / `square-unified-1440.png` 上，生成 `banner-v8.png`（2048×1152，2.78MB，LOGO 700px 宽，上留白 46px，暖色光晕+投影）与 `square-v8.png`（1440×1440，2.90MB，LOGO 600px 宽，上留白 54px）；两张均已上传并 `save-changes` 回填（asset `1770395`/`1770391`，updated_fields 含两图、stale=[]，回读 URL 一致），`precheck-review` passed、blockers=[]（无 PREAUDIT 提示）；17:44 重新提交审核成功，audit_id/version_id `1591534`，`get-version` 回读 V-20261226「审核中」。
- 小红书小工具：appId `6b2f4da5261c1b00159eaa6c` 仍 v1.0.0 status=1「审核中」，rejectReason 为空。
- 抖音小站：已确认上线（创作者中心「已发布」列表，13:27，v0.0.4），本轮未重复提交。
- 公开入口：TapTap Play https://play.taptap.com/p/5uuvkr-larou-beat 与自有站 https://larou-beat.funkygod.vip 均 HTTP 200。

### 2026-12-26 19:50（北京时间）实时回查：TapTap 开发者平台已上线

- TapTap 开发者平台：`get-version` 回读 app `1212382` 版本 `V-20261226`（version_id `1591534`）`status=online`「已上线」，日志 `review_approved` + `published` 时间 1798279476（北京时间 18:04:36）；商店页 https://www.taptap.cn/app/1212382 HTTP 200。v8 宣传图（游戏内像素 LOGO + 统一像素灶房主视觉）已通过审核。
- 小红书小工具：appId `6b2f4da5261c1b00159eaa6c` 仍 v1.0.0 status=1「审核中」，rejectReason 为空。
- 抖音小站：已上线（创作者中心「已发布」，v0.0.4），公开链接 https://play.taptap.com/p/5uuvkr-larou-beat 与 https://larou-beat.funkygod.vip 均 HTTP 200。
- B站 Toy：账号不在 Toy CLI 白名单（TOY_AUTH_DENIED），等官方资格审核。

### 2026-12-26 20:10（北京时间）中断续接核验

- 只读实时核对 TapTap V-20261226：仍为 online，review_approved 与 published 均为18:04:36；未重复上传、提审或发布。小红书 v1.0.0 仍审核中，驳回原因空。
- 已完成回归日志：软件渲染170/170、GPU 170/170、独立验收25/25。未重复跑全套；既有 tests/ 与截图/report 改动保持现状，未还原、未提交。主版本无 diff。
- Pages 公开站实际开局证据：`v2/publish/bilibili-toy/verification/public-diagnostic.json`，独立无头 Chrome 原生 trusted 输入，title→playing，84.375s音乐、15音效、无控制台错误/异常。
- TapTap Play 正式公开入口已实际验证：独立无头浏览器访问 /p/ 地址，连接其跨站 OOPIF，按实际画布缩放换算原生点击坐标后 title→playing；AudioContext running、BGM 84.375s、15/15音效、missing=[]、无异常。证据 `v2/publish/bilibili-toy/verification/play-public.json` 与 `play-public.png`。前次未开局是验收器未连接跨进程 frame，以及点击 iframe 中心落在缩小画布边缘；未改线上游戏，未接管用户账号会话或 OAuth。
- B站待发布 ZIP 已备齐，继续由统一账号准入任务处理；无需用户扫码、实名、验证码或付费。小红书与B站仍待外部平台结果。

### 2026-12-26 21:00（北京时间）实时回查：小红书小工具已发布

- 小红书小工具：redapp 实时查询 appId `6b2f4da5261c1b00159eaa6c` v1.0.0，`status=2`「已发布」，`rejectReason` 为空（redapp list 显示 `gmtUpdate 2026-12-26 20:48:46`）。
- 至此《腊味节拍》主要平台均已上线/发布：TapTap Play、TapTap 开发者平台（https://www.taptap.cn/app/1212382 ）、Cloudflare Pages、抖音小站、小红书小工具、GitHub。仅 B站 Toy 受账号 Toy CLI 白名单限制（TOY_AUTH_DENIED），等平台资格审核。
