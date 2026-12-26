# 《腊味节拍》· 阿椒的灶房交响 · 发布记录

发布账号：TapTap Play「古妞妞」/ TapTap 开发者平台 588792「猫咪不吃愚的taptap工作室」/ 小红书 / 抖音小站 / Cloudflare（funkygod.vip）/ GitHub FunkyGod。

| 平台 | 状态 | 链接 / 编号 | 产物 | 备注 |
|---|---|---|---|---|
| TapTap Play | ✅ 已上线 | https://play.taptap.com/p/5uuvkr-larou-beat （game id `u-qfnyx5vtyx`，code `5uuvkr`，快照 `20f07789bed24b9efb83`） | `v2/publish/taptap-play/` | 注入 `tap-host-bridge.js`、安全区 CSS；`game.json`：desc 45 字、`inputs:["tap","swipe","mouse"]`、`ai:false`、`devModel:"undisclosed"`；无头 smoke 无报错 |
| Cloudflare Pages | ✅ 已部署 | https://larou-beat.funkygod.vip | `tools/build-pages.mjs` → `dist/pages/index.html` | 项目 `larou-beat`，GitHub `FunkyGod/larou-beat` main 自动构建；CNAME `larou-beat.funkygod.vip` → `larou-beat.pages.dev`；部署 `4a4b03f4` 成功 |
| GitHub | ✅ 已推送 | https://github.com/FunkyGod/larou-beat | 仓库根 | MIT；提交 `FunkyGod <39259580+FunkyGod@users.noreply.github.com>`；已脱敏（.gitignore 排除大备份/素材源/日志） |
| TapTap 开发者平台 | ⏳ 审核中（二次提审） | app_id `1212382`，版本 `V-20261226`（audit_id `1591534`），类别 music，H5 包 id `987114` | H5 zip（单目录 `larou/index.html`，1.76MB）+ `v2/publish/taptap-platform/` | 首次提审被驳回（开发者的话引导评价 + 16:9/1:1 宣传图未清晰传递玩法）；已删引导句并重做像素风主视觉（`banner-1920x1080.png`、`square-1440.png`），预审 `preaudit_status: passed`，已重新提交，audit_id `1591534` reviewing；隐私/AI 声明/适龄 8+ 已提交 |
| 小红书小工具 | ⏳ 审核中 | appId `6b2f4da5261c1b00159eaa6c`，v1.0.0，status=1 | `v2/publish/xiaohongshu/` + `v2/publish/larou-xhs-1.0.0.zip`（1.76MB，6 文件） | 脚本外链化、去 fetch 音频兜底；`audit_artifact.py` PASS（1 warn：assets-data.js 2.29MiB 文本）；用户已扫码确认预览后送审 |
| 抖音小站 | ⏳ 已投稿·审核中 | task_id `7723451089978182415`，app_id `tt8de3fb5e12cb0c4721`，v0.0.4（仅手机端） | `v2/publish/douyin/`（`dist/index.html` 2.5MB + SDK） | 移除运行时 WebAudio 合成音；4 处 `ctx.clip` 改离屏轨道层/源裁剪；`screen`→`lighter`；画布尺寸改 `window.innerWidth/Height`；`openplay-orientation: portrait`；`dy.deferFeedReady()`；Feed 场景隐藏自绘按钮/操作卡、底部留黑保障平台「进入详情」按钮；check 0 error，selftest 双 DPR 2/2 passed；首屏样式校验通过；门户勾选协议并点「发布到抖音」完成投稿（2026-12-26 13:27） |
| B站 Toy | 🚧 受阻（平台准入） | 账号「猫咪不吃愚」(mid 36555712) 不在 Toy CLI 白名单；资格申请帖 https://www.bilibili.com/opus/1286004068519510024 | 未生成（单文件 2.5MB 超入口 1MB 上限，需拆分/改 Canvas 版） | 等官方审核+私信通知后再授权打包；`toy_preflight` 需拆分内联资源 |

## 审核回查清单

- TapTap 开发者平台：`taptap-cli` `app get-version`（version `V-20261226`）查看 app 1212382 审核结果；若再驳回按原因调整素材后 save-changes + submit-review。
- 小红书小工具：`redapp status --appId 6b2f4da5261c1b00159eaa6c`。
- 抖音小站：`douyin-interact-bridge-cli status --task 7723451089978182415 --json`，或创作者中心「内容管理」。
- B站 Toy：留意小站私信/申请帖回复，获得白名单后 `toy_login` → 打包拆分 → `toy_preflight` → `toy_preview` → `toy_submit`。

## 复现与验证

- 基线：`node tests/v2_full.mjs`（170/170）、`node tests/lead_acceptance.mjs`（25/25）保持全绿（适配只改 `v2/publish/` 副本）。
- 各平台适配重建见 `v2/publish/README.md`。
