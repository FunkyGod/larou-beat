# v2/publish · 各平台适配产物

所有平台适配都从 `v2/src/` 的副本出发，不改动根目录主版本与 `v2/dist/index.html`。

| 目录 | 平台 | 说明 |
|---|---|---|
| `taptap-play/` | TapTap Play 社区版 | 由 `v2/dist/index.html` + `tap-host-bridge.js`（注入到 index.html）+ `game.json`/`locales`/`cover.webp` 组成；已上线 https://play.taptap.com/p/5uuvkr-larou-beat |
| `xiaohongshu/` | 小红书小工具 | `v2/src/` 拆分外链脚本（`js/*.js`），移除 `fetch` 音频兜底；`audit_artifact.py` PASS；已送审 |
| `taptap-platform/` | TapTap 开发者平台 | 宣传图 `banner-1920x1080.png`、`square-1440.png`（像素风玩法主视觉）与说明；H5 zip 由 `v2/dist/index.html` 放入单目录 `larou/` 打包 |
| `douyin/` | 抖音小站 | `src/` 为抖音适配版源码（去 WebAudio 合成音、去 `ctx.clip`/`screen`、加 `dy.deferFeedReady()` 与 Feed 场景处理），`python v2/publish/douyin/build.py` 生成 `dist/index.html`；`dy_actions.json` 为无头自检用例 |

## 抖音小站重建与自检

```bash
python v2/publish/douyin/build.py --out v2/publish/douyin/dist/index.html
# 复制 douyin-interact-bridge-sdk.js 到 dist/（build.py 不复制）
douyin-interact-bridge-cli check v2/publish/douyin/dist --json
douyin-interact-bridge-cli preview v2/publish/douyin/dist --selftest-browser auto \
  --actions v2/publish/douyin/dy_actions.json --evidence v2/publish/douyin/dy_evidence --no-open --json
```

## 小红书小工具打包

```bash
# 从 v2/dist/index.html 拆出 5 段内联脚本到 xiaohongshu/js/，index.html 改为外链
python C:/Users/11316/.agents/skills/minitool-zip-builder/scripts/audit_artifact.py v2/publish/xiaohongshu
# zip 根为 index.html + js/，用 redapp upload/preview/submit 上传送审
```
