# 腊味节拍 · 阿椒的灶房交响

竖屏 9:16 像素风音乐节奏动作游戏：跟着 128 BPM 的川味年节电子曲（84.375 秒），用一根拇指把 9 种腊味踩点 **切 / 串 / 翻**，端出一桌九大碗。

- **在线试玩**：https://larou-beat.funkygod.vip
- **TapTap Play 社区版**：https://play.taptap.com/p/5uuvkr-larou-beat
- **成品**：`v2/dist/index.html`（单文件离线 HTML，约 2.50 MiB，零外链、零网络请求）
- **构建**：`python v2/build.py`（内联 `assets/v2/` 下素材并校验谱面）

## 玩法

- 全屏任意处：**点 = 切**（排骨 / 猪头 / 腊鱼）、**按住 = 串**（腊后腿 / 猪尾 / 香肠串）、**滑一下 = 翻**（鸡 / 鸭 / 鹅）
- 判定：天衣无缝 ±50 ms · 巴适 ±95 ms · 要得 ±140 ms；连击倍率 ×1.00→×1.30
- 灶火值 100 起，漏判扣火，归零「熄火·提前打烊」（评级固定 C）；首局保底不熄火
- 评级 S / A / B+ / B / C；结算一键「再来一局」

## 目录

- `v2/src/`：template.html、shell.js、audio.js、assets.js、game.js
- `v2/build.py`：单文件构建脚本
- `assets/v2/`：sprites、vfx、music（theme.mp3 + sfx + gen_music.py）、beatmap.json
- `docs/v2/`：GDD、移动端适配规范、美术/音乐/技术文档、验收报告与截图
- `tests/`：`node tests/v2_full.mjs`（170/170）、`node tests/lead_acceptance.mjs`（25/25）、`node tests/lead_full_run.mjs`
- `v2/publish/`：各平台适配产物（TapTap Play、TapTap 开发者平台等）
- `tools/build-pages.mjs`：Cloudflare Pages 构建脚本（复制 `v2/dist/index.html` 到 `dist/pages/index.html`）

## 验收

- `node tests/v2_full.mjs` → 170/170 PASS
- `node tests/lead_acceptance.mjs` → 25/25 PASS
- `node tests/lead_full_run.mjs` → 全曲 157/157 → A → 重开正常
- `python docs/v2/validate_chart.py assets/v2/beatmap.json` → PASS

## 发布

见 `docs/PUBLISHING.md`。
