// 独立对抗测试（开发B）— 真实 Chrome headless + CDP
// 用法: node tests/qa_dev2.mjs
// 只读 dist/index.html / src / assets；不修改任何被测文件。
// 结果保存到系统临时目录（qa_dev2_results.json），并打印 PASS/FAIL 摘要。
import { spawn as spawnChrome } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist', 'index.html');
const URL_FILE = pathToFileURL(DIST).href;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TMP_OUT = path.join(os.tmpdir(), 'qa_dev2_out');
fs.mkdirSync(TMP_OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const notes = [];
let pass = 0, fail = 0;
function check(id, title, cond, detail) {
  const ok = !!cond;
  if (ok) pass++; else fail++;
  results.push({ id, title, status: ok ? 'PASS' : 'FAIL', detail: detail === undefined ? null : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${title}${ok ? '' : ' :: ' + JSON.stringify(detail)}`);
}

/* ---------------- 自包含 CDP 会话（不改 tests/cdp.mjs） ---------------- */
let nextPort = 9600;
async function open(opts = {}) {
  const port = opts.port || nextPort++;
  const prof = path.join(os.tmpdir(), `qa-dev2-chrome-${port}-${Date.now()}`);
  const width = opts.width || 540, height = opts.height || 960;
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'
  ];
  const proc = spawnChrome(CHROME, args, { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(150);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {}
  }
  if (!target) { proc.kill(); throw new Error('no chrome target on port ' + port); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let seq = 0;
  const pending = new Map();
  const consoleMsgs = [], exceptions = [], netUrls = [], netFailed = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      consoleMsgs.push({ type: m.params.type, text: m.params.args.map((a) => a.value !== undefined ? a.value : (a.description || '')).join(' ') });
    } else if (m.method === 'Runtime.exceptionThrown') {
      exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || 'exception');
    } else if (m.method === 'Log.entryAdded') {
      consoleMsgs.push({ type: 'log:' + m.params.entry.level, text: m.params.entry.text });
    } else if (m.method === 'Network.requestWillBeSent') {
      netUrls.push(m.params.request.url);
    } else if (m.method === 'Network.loadingFailed') {
      netFailed.push({ url: m.params.requestId, err: m.params.errorText });
    }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++seq; pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  if (opts.network) await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: opts.dsf || 1, mobile: !!opts.mobile });
  for (const src of opts.preload || []) await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
  const evalRaw = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error('page eval: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'error'));
    return r.result?.result?.value;
  };
  let rect = null;
  const refreshRect = async () => {
    rect = await evalRaw(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    return rect;
  };
  const toClient = (lx, ly) => ({ x: rect.x + lx * rect.w / 270, y: rect.y + ly * rect.h / 480 });
  let ready = false;
  async function navigate(url) {
    consoleMsgs.length = 0; exceptions.length = 0; netUrls.length = 0; netFailed.length = 0;
    await send('Page.navigate', { url });
    for (let i = 0; i < 100 && !ready; i++) {
      await sleep(80);
      try { ready = await evalRaw(`!!(window.__LW && document.readyState === 'complete')`); } catch {}
    }
    if (!ready) throw new Error('game did not boot: ' + url);
    await sleep(opts.settle == null ? 350 : opts.settle);
    await refreshRect();
    return ready;
  }
  const s = {
    proc, ws, send, eval: evalRaw, consoleMsgs, exceptions, netUrls, netFailed, refreshRect, get rect() { return rect; },
    sleep, navigate,
    async reload() {
      ready = false; consoleMsgs.length = 0; exceptions.length = 0; netUrls.length = 0; netFailed.length = 0;
      await send('Page.reload', { ignoreCache: true });
      for (let i = 0; i < 100 && !ready; i++) {
        await sleep(80);
        try { ready = await evalRaw(`!!(window.__LW && document.readyState === 'complete')`); } catch {}
      }
      if (!ready) throw new Error('game did not boot after reload');
      await sleep(250); await refreshRect();
    },
    async metrics(w, h, dsf = 1, mobile = false) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dsf, mobile });
      await evalRaw(`window.dispatchEvent(new Event('resize')); 1`);
      await sleep(100); await refreshRect();
    },
    async mouse(type, lx, ly, extra = {}) {
      if (!rect) await refreshRect();
      const p = toClient(lx, ly);
      await send('Input.dispatchMouseEvent', {
        type, x: p.x, y: p.y, button: 'left', clickCount: 1,
        buttons: type === 'mouseReleased' ? 0 : 1, ...extra
      });
    },
    async mouseClient(type, cx, cy, extra = {}) {
      await send('Input.dispatchMouseEvent', {
        type, x: cx, y: cy, button: 'left', clickCount: 1,
        buttons: type === 'mouseReleased' ? 0 : 1, ...extra
      });
    },
    async tap(lx, ly, hold = 35) {
      await s.mouse('mousePressed', lx, ly); await sleep(hold);
      await s.mouse('mouseReleased', lx, ly); await sleep(35);
    },
    async stroke(points, stepWait = 10) {
      await s.mouse('mousePressed', points[0][0], points[0][1]);
      await sleep(stepWait);
      for (let i = 1; i < points.length; i++) {
        await s.mouse('mouseMoved', points[i][0], points[i][1], { buttons: 1 });
        await sleep(stepWait);
      }
      const last = points[points.length - 1];
      await s.mouse('mouseReleased', last[0], last[1]);
      await sleep(20);
    },
    async touch(type, pts, idBase = 1) {
      if (!rect) await refreshRect();
      const touchPoints = (pts || []).map((p, i) => {
        const c = toClient(p[0], p[1]);
        return { x: c.x, y: c.y, id: p[2] != null ? p[2] : idBase + i, radiusX: 4, radiusY: 4, force: 1 };
      });
      await send('Input.dispatchTouchEvent', { type, touchPoints });
    },
    async close() {
      try { ws.close(); } catch {}
      try { proc.kill(); } catch {}
      await sleep(120);
    }
  };
  return s;
}

/* ---------------- 页面内读取/设置辅助 ---------------- */
const SNAP = `(() => {
  if (!window.__LW) return null;
  const L = __LW, st = L.stats;
  return {
    state: L.state, time: L.time, score: L.score, combo: L.combo, fire: L.fire,
    paused: L.paused, best: L.best, muted: L.muted,
    result: L.result ? Object.assign({}, L.result) : null,
    stats: st,
    items: L.items.map(i => ({
      type: i.type, x: i.x, y: i.y, w: i.w, h: i.h, alive: i.alive, first: i.first,
      skewed: i.skewed, guarantee: !!i.guarantee,
      sections: i.sections ? i.sections.slice() : null, remaining: i.remaining,
      chainExempt: !!i.chainExempt, bands: L.debug.bands(i)
    }))
  };
})()`;
async function snap(s) { return s.eval(SNAP); }
async function freshPlay(s, t = 20) {
  await s.eval(`(() => { __LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(${t}); return 1; })()`);
  await sleep(55);
}
async function spawn(s, type, cx, opts = {}) {
  const o = JSON.stringify(Object.assign({ y: 14, speedMul: 0 }, opts));
  return s.eval(`(() => {
    const it = __LW.debug.spawn(${JSON.stringify(type)}, ${cx}, ${o});
    return { type: it.type, x: it.x, y: it.y, w: it.w, h: it.h, baseX: it.baseX,
      first: it.first, guarantee: !!it.guarantee, sections: it.sections ? it.sections.slice() : null,
      remaining: it.remaining, bands: __LW.debug.bands(it) };
  })()`);
}
function sweepPoints(band, pad = 10, n = 4) {
  const y = band.y + band.h / 2, pts = [];
  for (let i = 0; i <= n; i++) pts.push([band.x - pad + (band.w + 2 * pad) * i / n, y]);
  return pts;
}
async function swipeBand(s, band, pad = 10, stepWait = 10) {
  await s.stroke(sweepPoints(band, pad), stepWait);
  await sleep(45);
}
const fireGain = (before, after, gain) => Math.abs((after.fire - before.fire) - (gain - 0.035 * (after.time - before.time))) < 0.09;

const srcFiles = {
  juice: fs.readFileSync(path.join(ROOT, 'prototype', 'juice.js'), 'utf8'),
  shell: fs.readFileSync(path.join(ROOT, 'src', 'shell.js'), 'utf8'),
  game: fs.readFileSync(path.join(ROOT, 'src', 'game.js'), 'utf8')
};
const EXPECTED_ASSETS = {
  bg: [270, 480], leg: [36, 32], ribs: [40, 26], tail: [32, 30], head: [40, 36],
  fish: [44, 22], chicken: [34, 32], duck: [38, 30], goose: [46, 38],
  sausage: [24, 60], chef: [48, 56], logo: [180, 44]
};

/* =========================================================================
 * 0. 静态审计：单文件 / 无外链 / assets 无遗漏 / dist 与 src 一致
 * ========================================================================= */
function staticAudit() {
  const html = fs.readFileSync(DIST, 'utf8');
  const bytes = fs.statSync(DIST).size;
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1].replace(/<\\\/script/gi, '</script'));
  const htmlNoJs = html.replace(/<script>[\s\S]*?<\/script>/gi, '');
  const extTags = [...htmlNoJs.matchAll(/<(?:script|link|img|iframe|audio|video|source)\b[^>]*\b(?:src|href)\s*=\s*["'](?!data:)[^"']+["']/gi)].map((m) => m[0]);
  const httpRefs = (htmlNoJs.match(/https?:\/\//g) || []).length;
  const markers = /\*__[A-Z_]+__\*\//.test(html);
  check('ENV2a', '单文件大小 ≤ 2MiB 且无未替换构建标记',
    bytes <= 2 * 1024 * 1024 && !markers, { bytes, KiB: +(bytes / 1024).toFixed(1), markers });
  check('ENV2b', 'HTML 外壳无外链标签/无 http(s) 引用',
    extTags.length === 0 && httpRefs === 0 && !/<link\b/i.test(htmlNoJs) && !/<script[^>]*\bsrc=/i.test(htmlNoJs),
    { extTags, httpRefs, htmlLen: htmlNoJs.length });
  const norm = (t) => t.replace(/\r\n/g, '\n').trim();
  const scriptsOk = scripts.length === 4 &&
    norm(scripts[0]) === norm(srcFiles.juice) &&
    norm(scripts[1]) === norm(srcFiles.shell) &&
    norm(scripts[3]) === norm(srcFiles.game);
  check('ENV2c', 'dist 内联脚本与当前 src/prototype 一致（非陈旧构建，忽略 CRLF/LF 差异）', scriptsOk,
    { blocks: scripts.length, lengths: scripts.map((x) => x.length) });
  const m = html.match(/window\.__LW_ASSETS\s*=\s*(\{[\s\S]*?\})\s*;/);
  let assets = {}, assetProblems = [];
  if (m) { try { assets = JSON.parse(m[1]); } catch (e) { assetProblems.push('json:' + e.message); } } else assetProblems.push('assets map missing');
  const keys = Object.keys(assets);
  const expectedKeys = Object.keys(EXPECTED_ASSETS);
  for (const k of expectedKeys) {
    const file = path.join(ROOT, 'assets', k + '.png');
    if (!fs.existsSync(file)) { assetProblems.push(k + ':file missing'); continue; }
    const buf = fs.readFileSync(file);
    const dw = buf.readUInt32BE(16), dh = buf.readUInt32BE(20);
    const exp = EXPECTED_ASSETS[k];
    if (dw !== exp[0] || dh !== exp[1]) assetProblems.push(`${k}:dims ${dw}x${dh}!=${exp[0]}x${exp[1]}`);
    const want = 'data:image/png;base64,' + buf.toString('base64');
    if (assets[k] !== want) assetProblems.push(k + ':embedded mismatch');
  }
  for (const k of keys) if (!(k in EXPECTED_ASSETS)) assetProblems.push(k + ':unexpected');
  check('ENV2d', '12 个素材全部内联、字节一致、尺寸符合 GDD', assetProblems.length === 0 && keys.length === 12,
    { count: keys.length, problems: assetProblems });
  notes.push({ id: 'STATIC', text: `dist ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB), 4 script blocks ${scripts.map((s) => s.length).join('/')}, assets ${keys.length}/12` });
}

/* =========================================================================
 * A. 主功能会话（540×960，鼠标事件）
 * ========================================================================= */
async function mainSession() {
  const s = await open({ width: 540, height: 960, settle: 450 });
  await s.navigate(URL_FILE);

  // 素材运行期解码 + 无 missing 日志
  const decoded = await s.eval(`Promise.all(Object.entries(__LW_ASSETS).map(([k, v]) => new Promise((res, rej) => {
    const img = new Image(); img.onload = () => res([k, img.naturalWidth, img.naturalHeight]); img.onerror = () => rej(new Error('decode ' + k)); img.src = v;
  })))`);
  const dimsOk = decoded.length === 12 && decoded.every(([k, w, h]) => w === EXPECTED_ASSETS[k][0] && h === EXPECTED_ASSETS[k][1]);
  const missingLogs = s.consoleMsgs.filter((m) => /asset missing|asset decode failed/.test(m.text));
  check('ENV2e', '运行期 12 张素材均成功解码、无占位回退日志', dimsOk && missingLogs.length === 0, { decoded, missingLogs });

  // 画面非空白（彩色像素数）
  const colors = await s.eval(`(() => { const d = document.getElementById('stage').getContext('2d').getImageData(0, 0, 270, 480).data; const set = new Set(); for (let i = 0; i < d.length; i += 4 * 53) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return set.size; })()`);
  check('ENV7', '标题页 canvas 渲染非空白（采样颜色 > 40）', colors > 40, { colors });

  /* ---------------- 输入类 ---------------- */
  // IN1 一次长滑动连续穿过 3 件（含首串保底香肠：新规格=任碰整串→同刀切完 5 节并消失）
  await freshPlay(s);
  await spawn(s, 'leg', 35);                                  // x≈17..53
  await spawn(s, 'sausage', 112, { guarantee: true });        // x≈100..124, mega 覆盖整串 24×60
  await spawn(s, 'ribs', 205);                                // x≈185..225
  const before1 = await snap(s);
  const line = [];
  for (let i = 0; i <= 12; i++) line.push([8 + (250 - 8) * i / 12, 96]);
  await s.stroke(line, 8);
  await sleep(90);
  const after1 = await snap(s);
  // 顺序：leg(20) → 香肠 5 节 combo2..6 = 10+10+10+12+12=54 + 串切50 → ribs combo7 round(20*1.2)=24
  const expectScore = 148;
  const countsOk1 = JSON.stringify(after1.stats.cutCounts) === JSON.stringify({ leg: 1, sausage: 5, ribs: 1 });
  check('IN1a', '长滑动连穿 3 件（含保底香肠）：同刀切完香肠 5 节、串切×5、目标全消失、无重复计分',
    after1.items.length === 0 && after1.stats.good === 7 && after1.stats.cuts === 7 && after1.stats.skew === 0 && after1.stats.miss === 0 &&
    after1.combo === 7 && after1.stats.maxChain === 5 && after1.stats.cutCounts.sausage === 5 && countsOk1 && after1.score === expectScore,
    { score: after1.score, expectScore, combo: after1.combo, stats: after1.stats, items: after1.items.length });
  check('IN1b', '长滑动命中灶火期望（多段回火后封顶 10，不溢出）',
    after1.fire <= 10 && after1.fire > 9.9,
    { fire: after1.fire, beforeFire: before1.fire });
  // 同一轨迹再划一次：目标已全部消失，不得重复计分/不得产生歪刀或断连
  await s.stroke(line, 8); await sleep(70);
  const after1b = await snap(s);
  check('IN1c', '同一轨迹重复划：无目标残留，不重复计分（score/good/cuts/cutCounts/combo 不变、skew=0）',
    after1b.score === after1.score && after1b.stats.good === 7 && after1b.stats.cuts === 7 && after1b.combo === 7 &&
    after1b.stats.skew === 0 && after1b.stats.miss === 0 &&
    JSON.stringify(after1b.stats.cutCounts) === JSON.stringify({ leg: 1, sausage: 5, ribs: 1 }),
    { scoreBefore: after1.score, scoreAfter: after1b.score, stats: after1b.stats });

  // IN1d 普通（非保底）香肠：同刀竖切第 1–3 节 → 串切×3；随后横划过中空区不应判歪刀；余料落出免漏切
  await freshPlay(s);
  const hg = await spawn(s, 'sausage', 135);  // 非保底，x=123..147, y=80..140
  const cxh = hg.x + hg.w / 2;
  await s.stroke([[cxh, hg.y + 10], [cxh, hg.y + 22], [cxh, hg.y + 34], [cxh, hg.y + 46]], 10);
  await sleep(80);
  const ih1 = await snap(s);
  const chainOk = ih1.stats.cuts === 3 && ih1.stats.maxChain === 3 && ih1.combo === 3 && ih1.score === 80 &&
    ih1.items.length === 1 && ih1.items[0].remaining === 2 && ih1.items[0].chainExempt === true &&
    JSON.stringify(ih1.items[0].sections) === JSON.stringify([false, true, true, true, false]) && ih1.stats.skew === 0;
  // 中空区：剩余节 0 (y 80..92) 与 4 (y 128..140) 之间 y=110 已无香肠
  await s.stroke([[hg.x - 8, hg.y + 30], [hg.x + hg.w / 2, hg.y + 30], [hg.x + hg.w + 12, hg.y + 30]], 10);
  await sleep(60);
  const ih2 = await snap(s);
  const hollowOk = ih2.score === 80 && ih2.combo === 3 && ih2.stats.skew === 0 && ih2.stats.miss === 0 &&
    ih2.items.length === 1 && ih2.items[0].remaining === 2 && ih2.stats.good === 3;
  // 余料落出：串切免漏切
  await s.eval(`(() => { const it = __LW.items[0]; it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(280);
  const ih3 = await snap(s);
  check('IN1d', '普通香肠同刀 3 节串切后：横穿中空区不判歪刀/不扣分断连；余料落出免漏切',
    chainOk && hollowOk && ih3.stats.miss === 0 && ih3.items.length === 0 && ih3.score === 80 && ih3.combo === 3,
    { chainOk, ih1: { score: ih1.score, combo: ih1.combo, stats: ih1.stats, items: ih1.items.map((i) => ({ sections: i.sections, remaining: i.remaining, chainExempt: i.chainExempt })) },
      hollowOk, ih2: { score: ih2.score, combo: ih2.combo, stats: { good: ih2.stats.good, skew: ih2.stats.skew, miss: ih2.stats.miss }, items: ih2.items.map((i) => ({ remaining: i.remaining })) },
      ih3: { stats: ih3.stats, items: ih3.items.length } });

  // IN2 同一目标外框多次触碰只扣一次歪刀
  await freshPlay(s);
  const head = await spawn(s, 'head', 135); // x=115..155, band y=93..103
  // 在 band 上方、outer 内 zigzag 多次，最后向右离开 outer，全程不碰 band
  await s.stroke([[120, 82], [150, 83], [120, 85], [150, 87], [120, 89], [150, 90], [165, 84]], 8);
  await sleep(80);
  let sk = await snap(s);
  const skA = { score: sk.score, combo: sk.combo, skew: sk.stats.skew, miss: sk.stats.miss, good: sk.stats.good, items: sk.items.length, fire: sk.fire };
  check('IN2a', '外框 zigzag 多次触碰 + 离开：只扣一次歪刀 +15、目标消失',
    sk.score === 15 && sk.stats.skew === 1 && sk.stats.good === 0 && sk.items.length === 0 && sk.combo === 0,
    skA);
  // 在 outer 内结束（不离开）：onUp 补判一次歪刀
  await freshPlay(s);
  const ribs2 = await spawn(s, 'ribs', 135); // band y=88..98; outer 80..106
  await s.mouse('mousePressed', 120, 82); await sleep(10);
  await s.mouse('mouseMoved', 150, 84, { buttons: 1 }); await sleep(10);
  await s.mouse('mouseReleased', 150, 84); await sleep(80);
  sk = await snap(s);
  check('IN2b', '起手在 outer 内未碰 band、于 outer 内抬起：只补判一次歪刀 +10',
    sk.score === 10 && sk.stats.skew === 1 && sk.stats.good === 0 && sk.items.length === 0 && sk.combo === 0,
    { score: sk.score, stats: sk.stats, items: sk.items.length });
  // 再划一次不得追加
  await s.stroke(sweepPoints({ x: 115, y: 88, w: 40, h: 10 }, 8), 8); await sleep(50);
  sk = await snap(s);
  check('IN2c', '歪刀后目标消失，再划过原位置不追加得分/歪刀/漏切',
    sk.score === 10 && sk.stats.skew === 1 && sk.stats.miss === 0 && sk.stats.good === 0, { score: sk.score, stats: sk.stats });

  // IN3 HUD / 按钮起手滑动不切
  await freshPlay(s);
  const legHud = await spawn(s, 'leg', 135);
  await s.stroke([[110, 40], [160, 40], [160, 80], [110, 96], [110, 40]], 8);
  await sleep(70);
  let h = await snap(s);
  check('IN3a', 'HUD 区(y<64)起手后滑入玩法区：整刀无效、不切不扣',
    h.score === 0 && h.stats.good === 0 && h.stats.skew === 0 && h.items.length === 1 && h.stats.cuts === 0,
    { score: h.score, stats: h.stats, items: h.items.length });
  // 从暂停按钮热区(218..262,0..44)起手滑出，不切也不暂停
  await s.stroke([[248, 22], [160, 22], [150, 96], [110, 96]], 8);
  await sleep(60);
  h = await snap(s);
  check('IN3b', '暂停按钮热区起手滑动：不切、不触发暂停',
    h.paused === false && h.state === 'play' && h.score === 0 && h.items.length === 1 && h.stats.good === 0,
    { paused: h.paused, state: h.state, score: h.score, items: h.items.length });
  // 暂停态：在“继续”按钮上滑动不恢复、划过玩法区不切
  await s.tap(248, 22); await sleep(70);
  let pz = await snap(s);
  const pausedOk = pz.paused === true;
  await s.stroke([[135, 238], [135, 260], [135, 300]], 8); await sleep(50);
  await s.mouse('mousePressed', 100, 200); await s.mouse('mouseMoved', 170, 200, { buttons: 1 }); await s.mouse('mouseReleased', 170, 200); await sleep(50);
  pz = await snap(s);
  check('IN3c', '暂停中：按钮上滑动不恢复、玩法区滑动不切',
    pausedOk && pz.paused === true && pz.score === 0 && pz.stats.good === 0 && pz.items.length === 1,
    { pausedOk, paused: pz.paused, score: pz.score, stats: pz.stats });
  await s.tap(135, 238); await sleep(70);
  pz = await snap(s);
  check('IN3d', '暂停后点击“继续”按钮恢复', pz.paused === false && pz.state === 'play', { paused: pz.paused });

  // 标题 / 结算按钮上滑动不触发
  await s.eval(`__LW.debug.title(); 1`); await sleep(60);
  await s.stroke([[135, 356], [135, 380], [135, 420]], 8); await sleep(60);
  let stateTitleSwipe = (await snap(s)).state;
  const mutedBefore = await s.eval(`__LW.muted`);
  await s.stroke([[248, 22], [200, 120], [120, 260]], 8); await sleep(50);
  const mutedAfter = await s.eval(`__LW.muted`);
  check('IN3e', '标题页按钮滑动不开始游戏、不误触音效开关',
    stateTitleSwipe === 'title' && mutedBefore === mutedAfter, { state: stateTitleSwipe, mutedBefore, mutedAfter });
  await s.tap(135, 356); await sleep(100);
  check('IN3f', '标题页单击“开灶！”开始游戏（坐标映射正常）', (await snap(s)).state === 'play', { state: await s.eval(`__LW.state`) });
  // 结算页按钮滑动
  await freshPlay(s); await s.eval(`__LW.debug.setTime(89.85); 1`); await sleep(650);
  let rs = await snap(s);
  const resOk = rs.state === 'result';
  await s.stroke([[135, 330], [135, 360], [135, 390]], 8); await sleep(60);
  rs = await snap(s);
  check('IN3g', '结算页“再来一刀”按钮上滑动不重开', resOk && rs.state === 'result', { resOk, state: rs.state });

  // IN7 快速连续重开 5 局状态干净
  // 当前处于 result：先点击“再来一刀”进入 play，之后每局自然打烊→点击重开。
  const bestBeforeRestarts = (await snap(s)).best;
  await s.tap(135, 350); await sleep(80);
  let restarts = [];
  for (let i = 0; i < 5; i++) {
    await s.eval(`(() => { __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setScore(${110 + i}); __LW.debug.setTime(89.9); return 1; })()`);
    await sleep(360); // 自然到点结算
    await s.tap(135, 350); await sleep(70); // 点“再来一刀”
    const r = await snap(s);
    restarts.push({ i, state: r.state, paused: r.paused, t: +r.time.toFixed(3), score: r.score, combo: r.combo, fire: +r.fire.toFixed(3),
      stats: { good: r.stats.good, skew: r.stats.skew, miss: r.stats.miss, cuts: r.stats.cuts, maxCombo: r.stats.maxCombo, maxChain: r.stats.maxChain, flowUntil: r.stats.flowUntil, sprint: r.stats.sprint },
      items: r.items.length, result: r.result, best: r.best });
  }
  const clean = restarts.every((r) => r.state === 'play' && r.paused === false && r.t < 0.4 && r.score === 0 && r.combo === 0 &&
    Math.abs(r.fire - 8) < 0.06 && r.stats.good === 0 && r.stats.skew === 0 && r.stats.miss === 0 && r.stats.cuts === 0 &&
    r.stats.maxCombo === 0 && r.stats.maxChain === 0 && r.stats.flowUntil === 0 && r.stats.sprint === false &&
    r.items === 0 && r.result === null);
  check('IN7a', '连续点击“再来一刀”重开 5 局：每局 state/分数/连击/灶火/统计/items/result/暂停全部重置',
    clean, restarts);
  check('IN7b', '重开不清最高分且保留本机最高', restarts.every((r) => r.best >= bestBeforeRestarts) && restarts[restarts.length - 1].best >= 114,
    { bestBeforeRestarts, bestAfter: restarts[restarts.length - 1].best });
  // 重开后重新跑真实首件保底：等待 t≈1.0s 第一件 leg
  await sleep(1150);
  const firstR = await snap(s);
  const firstItem = firstR.items.find((it) => it.first);
  check('IN7c', '第 5 次重开后真实流程首件仍为 leg、first 标记、宽带宽(36)与加厚带高(16)存在',
    !!firstItem && firstItem.type === 'leg' && firstItem.w === 36 && firstItem.bands[0].w >= 35 && firstItem.bands[0].h === 16,
    { items: firstR.items.map((x) => ({ type: x.type, first: x.first, band: x.bands[0] })) });
  // 切第一件，确认重开后输入与计分正常
  if (firstItem) {
    await swipeBand(s, firstItem.bands[0], 10, 8); await sleep(60);
    const f2 = await snap(s);
    check('IN7d', '重开后首件正刀计分正常(+20)', f2.score === 20 && f2.combo === 1, { score: f2.score, combo: f2.combo });
  }

  // RL10 首件歪刀回归：真实开局首件 leg（first，带高 16）从下缘外框横划（不碰落刀带）→ 只扣一次歪刀、立即消失、无后续漏切
  await s.eval(`__LW.debug.start(); 1`);
  let firstSkewItem = null;
  for (let i = 0; i < 70 && !firstSkewItem; i++) {
    await sleep(20);
    firstSkewItem = await s.eval(`(() => { const it = __LW.items.find(i => i.first); return it ? { x: it.x, y: it.y, w: it.w, h: it.h, band: __LW.debug.bands(it)[0] } : null; })()`);
  }
  let firstSkewResult = null;
  if (firstSkewItem) {
    const fy = firstSkewItem.y + firstSkewItem.h - 2;   // 带下缘之外、外框之内（带 y+8..y+24；此处 y+30）
    const beforeF = await snap(s);
    await s.stroke([[firstSkewItem.x - 8, fy], [firstSkewItem.x + firstSkewItem.w / 2, fy], [firstSkewItem.x + firstSkewItem.w + 8, fy]], 10);
    await sleep(80);
    const afterF = await snap(s);
    await sleep(360);
    const laterF = await snap(s);
    firstSkewResult = { fy, band: firstSkewItem.band, after: { score: afterF.score, combo: afterF.combo, stats: afterF.stats, items: afterF.items.length },
      df: +(afterF.fire - beforeF.fire).toFixed(3), laterMiss: laterF.stats.miss, laterItems: laterF.items.length };
  }
  check('RL10', '首件（保底 leg）从外框下缘歪刀：立即消失、+10、灶火-0.5、无后续漏切',
    !!firstSkewItem && !!firstSkewResult && firstSkewResult.after.score === 10 && firstSkewResult.after.stats.skew === 1 &&
    firstSkewResult.after.stats.good === 0 && firstSkewResult.after.stats.miss === 0 && firstSkewResult.after.combo === 0 &&
    firstSkewResult.after.items === 0 && Math.abs(firstSkewResult.df + 0.5) < 0.1 && firstSkewResult.laterMiss === 0 &&
    firstSkewResult.laterItems === 0 && firstSkewItem.band.h === 16,
    { firstSkewItem, firstSkewResult });

  /* ---------------- 规则类 ---------------- */
  // RL1 歪刀立即消失、无后续漏切（含低火熄火另测）
  await freshPlay(s);
  const skewRibs = await spawn(s, 'ribs', 135);
  const b0 = await snap(s);
  await s.stroke([[skewRibs.x - 8, skewRibs.y + 2], [skewRibs.x + skewRibs.w + 12, skewRibs.y + 2]], 8);
  await sleep(70);
  const b1 = await snap(s);
  const imm = { items: b1.items.length, score: b1.score, stats: { skew: b1.stats.skew, miss: b1.stats.miss, good: b1.stats.good }, df: +(b1.fire - b0.fire).toFixed(3) };
  await sleep(420);
  const b2 = await snap(s);
  check('RL1a', '普通目标歪刀：立即消失、只扣一次(-0.5 灶火/+10)、不追加漏切',
    b1.items.length === 0 && b1.score === 10 && b1.stats.skew === 1 && b1.stats.miss === 0 && b1.stats.good === 0 &&
    b2.stats.miss === 0 && b2.stats.skew === 1 && b2.score === 10 && Math.abs((b1.fire - b0.fire) + 0.5) < 0.08,
    { imm, afterWait: { miss: b2.stats.miss, skew: b2.stats.skew, score: b2.score, items: b2.items.length }, b0: b0.fire });
  // 香肠歪刀（从最顶外框上方横穿，不碰节带）
  await freshPlay(s);
  const sSkew = await spawn(s, 'sausage', 135);
  const bs0 = await snap(s);
  await s.stroke([[sSkew.x - 8, sSkew.y + 1], [sSkew.x + sSkew.w + 12, sSkew.y + 1]], 8);
  await sleep(90);
  const bs1 = await snap(s);
  await sleep(300);
  const bs2 = await snap(s);
  check('RL1b', '香肠整串歪刀：立即消失、+5、灶火 -0.5、无后续漏切',
    bs1.items.length === 0 && bs1.score === 5 && bs1.stats.skew === 1 && bs1.stats.miss === 0 &&
    bs2.stats.miss === 0 && Math.abs((bs2.fire - bs0.fire) + 0.5) < 0.1,
    { s1: { score: bs1.score, stats: bs1.stats, items: bs1.items.length, df: bs1.fire - bs0.fire }, s2: bs2.stats });

  // RL2 香肠同刀 1–2 节后余料落出仅一次 -0.7
  // 1 节：水平切第 1 节（索引1）带
  await freshPlay(s);
  const sg1 = await spawn(s, 'sausage', 135);
  const secBand1 = sg1.bands[1];
  const c0 = await snap(s);
  await swipeBand(s, secBand1, 8, 8); await sleep(70);
  const c1 = await snap(s);
  const cut1Ok = c1.score === 10 && c1.combo === 1 && c1.stats.maxChain === 1 && c1.items.length === 1 &&
    c1.items[0].remaining === 4 && c1.items[0].sections[1] === true && c1.items[0].chainExempt === false;
  // 其余落出
  await s.eval(`(() => { const it = __LW.items[0]; it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(260);
  const c2 = await snap(s);
  await sleep(320);
  const c3 = await snap(s);
  check('RL2a', '香肠同刀仅 1 节：不触发串切；余料落出只扣一次漏切 -0.7、不重复',
    cut1Ok && c2.stats.miss === 1 && c2.stats.skew === 0 && c2.score === 10 && c2.combo === 0 && c2.items.length === 0 &&
    Math.abs((c2.fire - c1.fire) + 0.7 + 0.035 * (c2.time - c1.time)) < 0.08 && c3.stats.miss === 1 && c3.combo === 0,
    { cut1Ok, c1: { score: c1.score, combo: c1.combo, items: c1.items, maxChain: c1.stats.maxChain }, c2: { stats: c2.stats, score: c2.score, fire: c2.fire, time: c2.time }, c3: { stats: c3.stats, fire: c3.fire } });

  // 2 节：竖向一刀穿过第 1、2 节（不碰第 3 节）
  await freshPlay(s);
  const sg2 = await spawn(s, 'sausage', 135);
  const cx2 = sg2.x + sg2.w / 2;
  // 非保底香肠：第0节带 y+2.5..9.5，第1节带 y+14.5..21.5，第2节带 y+26.5..33.5，第3节带 y+38.5..45.5
  await s.stroke([[cx2, sg2.y + 10], [cx2, sg2.y + 22], [cx2, sg2.y + 34]], 10);
  await sleep(75);
  const d1 = await snap(s);
  const cut2Ok = d1.score === 20 && d1.combo === 2 && d1.stats.maxChain === 2 && d1.items.length === 1 &&
    d1.items[0].remaining === 3 && d1.items[0].sections[1] === true && d1.items[0].sections[2] === true &&
    d1.items[0].sections[3] === false && d1.items[0].chainExempt === false && d1.stats.skew === 0;
  await s.eval(`(() => { const it = __LW.items[0]; it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(280);
  const d2 = await snap(s);
  await sleep(300);
  const d3 = await snap(s);
  check('RL2b', '香肠同刀 2 节（不串切）；余料落出仅一次漏切 -0.7、断连',
    cut2Ok && d2.stats.miss === 1 && d2.stats.skew === 0 && d2.items.length === 0 && d2.combo === 0 && d2.score === 20 &&
    Math.abs((d2.fire - d1.fire) + 0.7 + 0.035 * (d2.time - d1.time)) < 0.08 && d3.stats.miss === 1,
    { cut2Ok, d1: { score: d1.score, combo: d1.combo, stats: d1.stats, items: d1.items }, d2: { stats: d2.stats, fire: d2.fire, time: d2.time }, d3: { stats: d3.stats } });

  // RL3 首串香肠保底（新规格：任碰整串 24×60 → 同刀切完全部 5 节 → 串切×5、目标消失）
  // 3a 中部横切
  await freshPlay(s);
  const g1 = await spawn(s, 'sausage', 135, { guarantee: true });
  const e0 = await snap(s);
  await s.stroke([[g1.x - 10, g1.y + g1.h * 0.5], [g1.x + g1.w / 2, g1.y + g1.h * 0.5], [g1.x + g1.w + 10, g1.y + g1.h * 0.5]], 8);
  await sleep(90);
  const e1 = await snap(s);
  // 得分：5 节 combo1..5 = 10+10+10+10+12 = 52，串切 +50 = 102；灶火 5×0.3+连击5(+1)+串切(+1)=+3.5 → 8+3.5 封顶 10
  const centerOk = e1.stats.cuts === 5 && e1.stats.good === 5 && e1.combo === 5 && e1.stats.maxChain === 5 && e1.score === 102 &&
    e1.items.length === 0 && e1.stats.skew === 0 && e1.stats.cutCounts.sausage === 5 && e1.fire <= 10 && e1.fire > 9.9;
  await sleep(300);
  const e2 = await snap(s);
  check('RL3a', '保底香肠中部横切：切完 5 节、串切×5、得分 102、灶火封顶 10、目标消失且无漏切',
    centerOk && e2.stats.miss === 0 && e2.items.length === 0 && e2.combo === 5 && e2.stats.maxChain === 5,
    { centerOk, e1: { score: e1.score, combo: e1.combo, fire: e1.fire, stats: e1.stats, items: e1.items.map((i) => ({ remaining: i.remaining, sections: i.sections, chainExempt: i.chainExempt })) }, e2: { stats: e2.stats, items: e2.items.length } });

  // 3b 任意高度（顶部/底部/原空隙/中心）横切：都必须同刀切完 5 节 + 串切×5
  const probeHits = async (label, relY) => {
    await freshPlay(s);
    const g = await spawn(s, 'sausage', 135, { guarantee: true });
    const yy = g.y + relY;
    await s.stroke([[g.x - 10, yy], [g.x + g.w / 2, yy], [g.x + g.w + 10, yy]], 8);
    await sleep(95);
    const z = await snap(s);
    return { label, relY, yy, cuts: z.stats.cuts, maxChain: z.stats.maxChain, combo: z.combo, score: z.score, skew: z.stats.skew,
      items: z.items.length, fire: z.fire,
      ok: z.stats.cuts === 5 && z.stats.maxChain === 5 && z.combo === 5 && z.score === 102 && z.stats.skew === 0 && z.items.length === 0 && z.stats.miss === 0 };
  };
  const scanOffsets = [1, 6, 10.5, 20, 30, 42, 49.5, 54, 59];
  const scan = [];
  for (const ry of scanOffsets) scan.push(await probeHits('y+' + ry, ry));
  check('RL3b', '保底香肠任意高度横切（含顶部/底部/原空隙共 9 个位置）：均切完 5 节+串切×5、无歪刀',
    scan.every((x) => x.ok), { scan });

  // 3d 真实流程：t≈12.5 首串香肠 guarantee=true；中部首划切完 5 节
  await s.eval(`(() => { __LW.debug.start(); __LW.debug.clearItems(); __LW.debug.setTime(12.35); return 1; })()`);
  let realSau = null;
  for (let i = 0; i < 50 && !realSau; i++) {
    await sleep(25);
    realSau = await s.eval(`(() => { const it = __LW.items.find(i => i.type === 'sausage'); return it ? { x: it.x, y: it.y, w: it.w, h: it.h, guarantee: !!it.guarantee, time: __LW.time } : null; })()`);
  }
  let realCenterOk = false;
  let realCenterDetail = null;
  if (realSau) {
    const yy = realSau.y + realSau.h * 0.5;
    await s.stroke([[realSau.x - 10, yy], [realSau.x + realSau.w / 2, yy], [realSau.x + realSau.w + 10, yy]], 8);
    await sleep(100);
    const zr = await snap(s);
    realCenterOk = zr.stats.cuts === 5 && zr.stats.maxChain === 5 && zr.score === 102 && zr.combo === 5 && zr.items.length === 0 && zr.stats.skew === 0;
    realCenterDetail = { cuts: zr.stats.cuts, maxChain: zr.stats.maxChain, combo: zr.combo, score: zr.score, skew: zr.stats.skew, items: zr.items.length };
  }
  check('RL3d', '真实时间表 t≈12.5 首串香肠带 guarantee 且中部首划切完 5 节/串切×5/102 分',
    !!realSau && realSau.guarantee === true && realCenterOk, { realSau, realCenterDetail });
  // 3e 真实流程：首串在顶部（靠近挂绳处）划过 → 同样应切完 5 节串切
  await s.eval(`(() => { __LW.debug.start(); __LW.debug.clearItems(); __LW.debug.setTime(12.35); return 1; })()`);
  let realSau2 = null;
  for (let i = 0; i < 50 && !realSau2; i++) {
    await sleep(25);
    realSau2 = await s.eval(`(() => { const it = __LW.items.find(i => i.type === 'sausage'); return it ? { x: it.x, y: it.y, w: it.w, h: it.h, guarantee: !!it.guarantee } : null; })()`);
  }
  let realTop = null;
  if (realSau2) {
    const yy = Math.max(realSau2.y + 6, 73); // 确保在可切区域 y≥72 内（香肠刚出场时 y≈66..68）
    await s.stroke([[realSau2.x - 10, yy], [realSau2.x + realSau2.w / 2, yy], [realSau2.x + realSau2.w + 10, yy]], 8);
    await sleep(100);
    const zr = await snap(s);
    realTop = { yy, cuts: zr.stats.cuts, maxChain: zr.stats.maxChain, combo: zr.combo, score: zr.score, skew: zr.stats.skew, items: zr.items.length };
  }
  check('RL3e', '真实流程保底香肠顶部首划：应切完 5 节串切、102 分、无歪刀、目标消失',
    !!realTop && realTop.cuts === 5 && realTop.maxChain === 5 && realTop.score === 102 && realTop.combo === 5 && realTop.skew === 0 && realTop.items === 0,
    { realSau2, realTop });

  // RL4 一刀流：触发/刷新/到期
  await freshPlay(s, 20);
  const batchLegs = async (n) => {
    await s.eval(`(() => { for (let i = 0; i < ${n}; i++) __LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); return 1; })()`);
    await s.stroke([[110, 96], [135, 96], [160, 96]], 12);
    await sleep(45);
  };
  await s.eval(`__LW.debug.setTime(20); 1`); await sleep(35);
  await batchLegs(19);
  let l19 = await snap(s);
  const noFlow19 = l19.combo === 19 && l19.stats.flowUntil === 0;
  await batchLegs(1);
  let l20 = await snap(s);
  const t20 = l20.time, f20 = l20.stats.flowUntil;
  const trig20 = l20.combo === 20 && f20 > t20 && Math.abs(f20 - (t20 + 3)) < 0.35;
  // 提前注入 2s 时间，保持 flow 仍在（设到 flowUntil-0.9），批量切到 39 不刷新
  const tAdv = f20 - 0.9;
  await s.eval(`__LW.debug.setTime(${tAdv}); 1`); await sleep(45);
  await batchLegs(19);
  let l39 = await snap(s);
  const noRefresh39 = l39.combo === 39 && Math.abs(l39.stats.flowUntil - f20) < 0.08 && l39.stats.flowUntil > l39.time;
  // 再切 1 刀到 40：刷新到 current+3
  await batchLegs(1);
  let l40 = await snap(s);
  const f40 = l40.stats.flowUntil;
  const t40 = l40.time;
  const refresh40 = l40.combo === 40 && f40 > f20 + 0.8 && f40 > t40 && Math.abs(f40 - (t40 + 3)) < 0.35;
  // 到期前 0.4s 切一刀：应享 flow ×1.5；mult(41)=2.6 → 20*2.6*1.5 = 78
  await s.eval(`__LW.debug.setTime(${f40 - 0.4}); 1`); await sleep(25);
  const preS = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(45);
  const l41 = await snap(s);
  const ds41 = l41.score - preS.score;
  const preFlowOk = l41.combo === 41 && ds41 === 78;
  // 到期后切一刀：无 flow 加成；mult 仍 2.6 → 52
  await s.eval(`__LW.debug.setTime(${f40 + 0.15}); 1`); await sleep(30);
  const postS = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(45);
  const l42 = await snap(s);
  const ds42 = l42.score - postS.score;
  const expiredOk = l42.combo === 42 && ds42 === 52;
  check('RL4a', '一刀流：19 连不触发，20 连触发 3s（触发刀按原倍率）', noFlow19 && trig20, { combo19: l19.combo, flow19: l19.stats.flowUntil, f20, t20 });
  check('RL4b', '一刀流：39 连不刷新，40 连刷新时长（time+3 而非叠加）', noRefresh39 && refresh40, { f20, f39: l39.stats.flowUntil, tAdv, f40, t40 });
  check('RL4c', '一刀流到期边界：到期前 0.4s 得分 ×1.5(=78)，到期后恢复(=52)',
    preFlowOk && expiredOk, { preS: { time: preS.time, score: preS.score }, l41: { combo: l41.combo, ds41, flowUntil: l41.stats.flowUntil, time: l41.time }, postS: { time: postS.time }, l42: { combo: l42.combo, ds42 } });

  // RL5 冲刺 78s 边界、叠乘、串切 +50 不吃倍率
  await freshPlay(s, 30);
  await s.eval(`__LW.debug.setTime(77.5); 1`); await sleep(35);
  let sp0 = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(40);
  let sp1 = await snap(s);
  const pre78 = sp1.score - sp0.score === 20 && sp1.stats.sprint === false;
  // 78s 后冲刺：×1.25 → 25
  await s.eval(`__LW.debug.setTime(78.05); 1`); await sleep(60);
  let sp2 = await snap(s);
  const sprintFlag = sp2.stats.sprint === true && sp2.time >= 78;
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(40);
  let sp3 = await snap(s);
  const sprint25 = sp3.score - sp2.score === 25;
  // 冲刺 + 连击倍率：先切 19 个（到 19 连），再切第 20（触发 flow）、第 21（flow×冲刺 叠乘）
  await freshPlay(s, 30);
  await s.eval(`__LW.debug.setTime(78.1); 1`); await sleep(50);
  for (let k = 0; k < 19; k++) await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 10); await sleep(50);
  let m19 = await snap(s);
  // combo19 累计分应为 625（按每刀 round(20*mult*1.25)）
  const expect19 = 4 * 25 + 5 * 30 + 5 * 35 + 5 * 40;
  const m19ok = m19.combo === 19 && m19.stats.sprint === true && m19.score === expect19 && m19.stats.flowUntil === 0;
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(45);
  let m20 = await snap(s);
  const ds20 = m20.score - m19.score; // 触发刀旧倍率 20*1.8*1.25 = 45
  const flow = m20.stats.flowUntil > m20.time;
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(45);
  let m21 = await snap(s);
  const ds21 = m21.score - m20.score; // combo21 mult1.8 * flow1.5 * sprint1.25 *20 = 67.5 → round 68
  // 同一 flow+sprint 下切保底香肠（新规格：整串切完 5 节，combo 22..26）：
  // 22/23/24 mult1.8 → round(10*1.8*1.5*1.25)=round(33.75)=34 ×3；
  // 25/26 mult2.0 → round(10*2*1.5*1.25)=round(37.5)=38 ×2；串切 +50 固定 → 34*3+38*2+50 = 228
  const m21b = await snap(s);
  const gs = await spawn(s, 'sausage', 135, { guarantee: true });
  await s.stroke([[gs.x - 10, gs.y + gs.h * 0.5], [gs.x + gs.w / 2, gs.y + gs.h * 0.5], [gs.x + gs.w + 10, gs.y + gs.h * 0.5]], 8);
  await sleep(60);
  const m21c = await snap(s);
  const dsSau = m21c.score - m21b.score;
  check('RL5a', '冲刺边界：77.5s 切 leg 得 20（无冲刺），78.05s 起 ×1.25 得 25',
    pre78 && sprintFlag && sprint25, { pre78, sprintFlag, sp3ds: sp3.score - sp2.score });
  check('RL5b', '冲刺+连击倍率：19 连累计 625，第 20 刀 45，第 21 刀 flow×sprint 叠乘 round(67.5)=68',
    m19ok && ds20 === 45 && flow && m21.combo === 21 && ds21 === 68,
    { m19ok, m19score: m19.score, expect19, ds20, flow: m20.stats.flowUntil, t20: m20.time, ds21, combo21: m21.combo });
  check('RL5c', 'flow+sprint 下保底香肠 5 节串切：34×3 + 38×2 + 串切 +50(固定) = 228（不吃额外倍率）',
    m21c.score - m21b.score === 228 && m21c.combo === 26 && m21c.stats.maxChain === 5 && m21c.items.length === 0 && m21c.stats.skew === 0,
    { dsSau, combo: m21c.combo, stats: { maxChain: m21c.stats.maxChain, skew: m21c.stats.skew, cutCounts: m21c.stats.cutCounts }, scoreBefore: m21b.score, scoreAfter: m21c.score, flowUntil: m21c.stats.flowUntil, time: m21c.time, sprint: m21c.stats.sprint });

  // RL6 熄火提前结束且强制 C；90s 正常结束
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setScore(5000); __LW.debug.setFire(0.005); 1`); await sleep(220);
  let ex = await snap(s);
  const extPass = ex.state === 'result' && ex.result && ex.result.extinguished === true && ex.result.grade === 'C' &&
    ex.result.gradeName === '学徒' && ex.result.score === 5000 && ex.result.time < 90 &&
    /熄火/.test(ex.result.gapText || '') && !/已封刀/.test(ex.result.gapText || '');
  check('RL6a', '自然熄火提前结束：强制 C/学徒、时间<90、文案不再出现“已封刀/川味一刀”矛盾',
    extPass, ex.result);
  // 由漏切触发熄火：火 0.3 漏切 -0.7 → 立即熄火
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setFire(0.3); 1`);
  const legM = await spawn(s, 'leg', 135);
  await sleep(40);
  await s.eval(`(() => { const it = __LW.items[0]; it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(250);
  let ex2 = await snap(s);
  check('RL6b', '漏切致灶火归零：立即熄火结算、强制 C、≤0 火条归零',
    ex2.state === 'result' && ex2.result && ex2.result.extinguished === true && ex2.result.grade === 'C' && ex2.fire <= 0.02,
    { state: ex2.state, result: ex2.result, fire: ex2.fire });
  // RL6d 高分状态下漏切/歪刀把灶火打到 ≤0：必须按“熄火打烊”强制 C（不是按分数给 A/B/S）
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setScore(3000); __LW.debug.setFire(0.25); 1`);
  await spawn(s, 'leg', 135);
  await sleep(40);
  await s.eval(`(() => { const it = __LW.items[0]; it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(260);
  const ex3 = await snap(s);
  check('RL6d', '高分(3000)时漏切把灶火打到 ≤0：应熄火提前结束并强制 C（熄火打烊）',
    ex3.state === 'result' && ex3.result && ex3.result.extinguished === true && ex3.result.grade === 'C' && ex3.result.gradeName === '学徒' && ex3.result.time < 90,
    { state: ex3.state, result: ex3.result, fire: ex3.fire });
  // 90s 自然打烊（无操作，skipSpawns）
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setTime(89.85); 1`); await sleep(420);
  let nat = await snap(s);
  check('RL6c', '90s 到点自然打烊：不熄火、C 档(0分)、result.time=90',
    nat.state === 'result' && nat.result && nat.result.extinguished === false && nat.result.grade === 'C' && nat.result.time === 90 && nat.time === 90,
    nat.result);

  // RL7 灶火上限/连击加成/倍率边界/断连
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setFire(5); 1`);
  const f0 = await snap(s);
  for (let k = 0; k < 5; k++) await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 9); await sleep(70);
  const f1 = await snap(s);
  check('RL7a', '灶火：5 连击一刀切 5 件 → +0.55×5 + 连击5加+1 = +3.75（含衰减）',
    f1.combo === 5 && fireGain(f0, f1, 3.75) && f1.fire <= 10 && f1.fire > 8.7,
    { df: f1.fire - f0.fire, dt: f1.time - f0.time, f0: f0.fire, f1: f1.fire, combo: f1.combo });
  // 上限 10
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setFire(9.9); 1`);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(55);
  const f2 = await snap(s);
  check('RL7b', '灶火上限 10：9.9 回火 0.55 被封顶 10（不溢出）',
    f2.fire <= 10 && f2.fire > 9.96, { fire: f2.fire, time: f2.time, combo: f2.combo });
  // 倍率：通过 20/40 批次并把 flow 推进到过期，测 combo 50/51 上限 3.0；同时验证 49→50
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.setFire(10); 1`); await sleep(30);
  await batchLegs(20); // combo 20, flow trigger
  let q = await snap(s);
  await s.eval(`__LW.debug.setTime(${q.stats.flowUntil + 0.2}); 1`); await sleep(35);
  await batchLegs(20); // combo 40, flow refresh
  q = await snap(s);
  await s.eval(`__LW.debug.setTime(${q.stats.flowUntil + 0.2}); 1`); await sleep(35);
  await batchLegs(9);  // combo 49, no flow
  let q49 = await snap(s);
  await batchLegs(1);  // combo 50: 触发刀按旧倍率；mult=3.0，无 flow → round(20*3)=60
  let q50 = await snap(s);
  await s.eval(`__LW.debug.setTime(${q50.stats.flowUntil + 0.2}); 1`); await sleep(35);
  await batchLegs(1);  // combo 51: 无 flow，仍 mult 3.0 → 60（封顶，不再涨）
  let q51 = await snap(s);
  const mult0 = await s.eval(`__LW.stats.mult`);
  const m49ok = Math.abs(q49.stats.mult - 2.8) < 1e-9;
  check('RL7c', '连击倍率边界：49 连 mult 2.8；50 连 mult 3.0 且该刀 60 分；51 连仍 3.0/60 分（封顶）',
    q49.combo === 49 && m49ok && (q50.score - q49.score) === 60 && q50.combo === 50 && q50.stats.mult === 3.0 &&
    q51.combo === 51 && q51.stats.mult === 3.0 && (q51.score - q50.score) === 60 && mult0 === 3.0,
    { mult49: q49.stats.mult, score50: q50.score, score49: q49.score, mult50: q50.stats.mult, mult51: q51.stats.mult, ds50: q50.score - q49.score, ds51: q51.score - q50.score, flow50: q50.stats.flowUntil, t50: q50.time, t51: q51.time });
  // 断连：漏切清零，再切从 combo1/mult1.0 起
  await freshPlay(s, 20);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(50);
  const cA = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 70, { y: 20, speedMul: 0 }); 1`);
  await sleep(30);
  await s.eval(`(() => { const it = __LW.items.find(i => i.type === 'leg'); it.y = __LW.config.FLOOR_Y - it.h + 1; })()`);
  await sleep(260);
  const cB = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(50);
  const cC = await snap(s);
  check('RL7d', '漏切断连：combo 归 0/mult 1.0，再次正刀 combo=1/mult=1.0、+20 分',
    cA.combo === 1 && cB.combo === 0 && cB.stats.mult === 1 && cB.stats.miss === 1 &&
    cC.combo === 1 && cC.stats.mult === 1 && cC.score - cB.score === 20,
    { cA: cA.combo, cB: { combo: cB.combo, mult: cB.stats.mult, miss: cB.stats.miss }, cC: { combo: cC.combo, mult: cC.stats.mult, ds: cC.score - cB.score } });

  // RL8 暂停/失焦/visibility 时间冻结且不自动恢复
  await freshPlay(s, 20);
  const moving = await spawn(s, 'leg', 135, { speedMul: 1 }); // 会下落
  await sleep(120);
  const pa = await snap(s);
  await s.tap(248, 22); await sleep(80);
  const pb = await snap(s);
  await sleep(520);
  const pc = await snap(s);
  const frozenManual = pb.paused === true && pc.paused === true && pb.time === pc.time && Math.abs(pb.fire - pc.fire) < 1e-9 &&
    pb.items[0] && pc.items[0] && pb.items[0].y === pc.items[0].y;
  await s.tap(135, 238); await sleep(70);
  await sleep(280);
  const pd = await snap(s);
  const resumed = pd.paused === false && pd.time > pc.time + 0.15 && pd.items[0] && pd.items[0].y > pc.items[0].y;
  check('RL8a', '手动暂停：时间/灶火/下落目标坐标全部冻结；点击继续恢复推进', frozenManual && resumed,
    { pb: { paused: pb.paused, t: pb.time, y: pb.items[0]?.y }, pc: { paused: pc.paused, t: pc.time, y: pc.items[0]?.y }, pd: { paused: pd.paused, t: pd.time, y: pd.items[0]?.y } });
  // blur 自动暂停
  await s.eval(`window.dispatchEvent(new Event('blur')); 1`); await sleep(90);
  const be = await snap(s);
  await sleep(450);
  const bf = await snap(s);
  const blurAuto = be.paused === true && bf.paused === true && be.time === bf.time && be.items[0] && bf.items[0] && be.items[0].y === bf.items[0].y;
  // 等 500ms 仍不自动恢复（已等 450ms + 90ms），再用点击继续
  await s.tap(135, 238); await sleep(80);
  const bg = await snap(s);
  check('RL8b', 'window blur 自动暂停：时间冻结、不自动恢复；点击继续后恢复', blurAuto && bg.paused === false,
    { be: { paused: be.paused, t: be.time }, bf: { paused: bf.paused, t: bf.time }, bg: { paused: bg.paused, t: bg.time } });
  // visibilitychange hidden 自动暂停、visible 不自动恢复
  await s.eval(`(() => { try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); } catch (e) {} document.dispatchEvent(new Event('visibilitychange')); return document.hidden; })()`);
  await sleep(90);
  const ve = await snap(s);
  await s.eval(`(() => { try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); } catch (e) {} document.dispatchEvent(new Event('visibilitychange')); return document.hidden; })()`);
  await sleep(350);
  const vf = await snap(s);
  await s.tap(135, 238); await sleep(70);
  const vg = await snap(s);
  check('RL8c', 'visibilitychange hidden 自动暂停；visible 不自动恢复；点击继续恢复',
    ve.paused === true && vf.paused === true && vf.time === ve.time && vg.paused === false,
    { ve: { paused: ve.paused, t: ve.time }, vf: { paused: vf.paused, t: vf.time }, vg: { paused: vg.paused } });

  // RL9 按住指针时失焦再回来
  await freshPlay(s, 20);
  await s.mouse('mousePressed', 135, 200); await sleep(25);
  await s.mouse('mouseMoved', 150, 220, { buttons: 1 }); await sleep(25); // 已激活 stroke
  await s.eval(`window.dispatchEvent(new Event('blur')); 1`); await sleep(90);
  const h1 = await snap(s);
  await sleep(260);
  const h2 = await snap(s);
  // 暂停中松开鼠标
  await s.mouse('mouseReleased', 160, 240); await sleep(80);
  const h3 = await snap(s);
  // 恢复（模拟回到前台后点击继续，或通过正常点击）
  await s.tap(135, 238); await sleep(90);
  const h4 = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(60);
  const h5 = await snap(s);
  check('RL9a', '按住指针时失焦：自动暂停冻结；暂停中松开不产生刀光/计分；恢复后输入正常',
    h1.paused === true && h2.paused === true && h1.time === h2.time && h3.paused === true && h3.score === 0 &&
    h3.stats.good === 0 && h3.stats.skew === 0 && h4.paused === false && h5.state === 'play' && h5.stats.good === 1 && h5.score === 20,
    { h1: { paused: h1.paused, t: h1.time }, h2: { paused: h2.paused, t: h2.time }, h3: { paused: h3.paused, score: h3.score, stats: h3.stats }, h4: { paused: h4.paused }, h5: { state: h5.state, score: h5.score, stats: h5.stats } });
  // 变体：按住 blur → 直接 resume（不松手）→ 松开 → 不应产生幽灵刀/歪刀，输入仍正常
  await freshPlay(s, 20);
  await s.mouse('mousePressed', 60, 200); await sleep(25);
  await s.mouse('mouseMoved', 150, 220, { buttons: 1 }); await sleep(25);
  await s.eval(`window.dispatchEvent(new Event('blur')); 1`); await sleep(80);
  await s.eval(`__LW.debug.resume(); 1`); await sleep(80);
  await s.mouse('mouseReleased', 170, 230); await sleep(80);
  const hr = await snap(s);
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(60);
  const hr2 = await snap(s);
  check('RL9b', '按住 blur 后直接 resume 再松手：无幽灵计分，后续滑动正常',
    hr.paused === false && hr.score === 0 && hr.stats.good === 0 && hr.stats.skew === 0 && hr2.score === 20 && hr2.stats.good === 1,
    { hr: { paused: hr.paused, score: hr.score, stats: hr.stats }, hr2: { score: hr2.score, stats: hr2.stats } });

  check('MAIN-EXC', '主会话全程无未捕获异常', s.exceptions.length === 0, { exceptions: s.exceptions.slice(0, 5), logs: s.consoleMsgs.slice(0, 5) });
  await s.close();
}

/* =========================================================================
 * B. 视口 / 命中坐标 + 离开画布（鼠标，可在 letterbox 区域外移）
 * ========================================================================= */
async function viewportSession() {
  const s = await open({ width: 360, height: 780, settle: 450 });
  await s.navigate(URL_FILE);
  const vps = [
    { w: 360, h: 780, dsf: 1 },
    { w: 390, h: 844, dsf: 3 },
    { w: 277, h: 480, dsf: 1 },
    { w: 540, h: 960, dsf: 1 },
    { w: 240, h: 400, dsf: 1 }
  ];
  for (const vp of vps) {
    await s.metrics(vp.w, vp.h, vp.dsf, false);
    const m = await s.eval(`(() => ({
      innerW: innerWidth, innerH: innerHeight, dpr: devicePixelRatio,
      canvasW: document.getElementById('stage').width, canvasH: document.getElementById('stage').height,
      vv: (() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { w: r.width, h: r.height }; })()
    }))()`);
    const fit = Math.min(vp.w / 270, vp.h / 480);
    const expS = Math.min(fit, 2.2); // 新壳：连续 fit、上限 2.2×
    const r = s.rect;
    const tol = 0.3;
    const sizeOk = Math.abs(r.w - 270 * expS) < tol && Math.abs(r.h - 480 * expS) < tol && m.canvasW === 270 && m.canvasH === 480;
    const centered = Math.abs(r.x - (vp.w - r.w) / 2) < 0.6 && Math.abs(r.y - (vp.h - r.h) / 2) < 0.6;
    const inView = r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= vp.w + 0.01 && r.y + r.h <= vp.h + 0.01;
    // 标题页点开始（真实坐标映射）
    await s.eval(`__LW.debug.title(); 1`); await sleep(50);
    await s.tap(135, 356); await sleep(90);
    const started = (await snap(s)).state === 'play';
    // 对局：真实坐标切一件
    await s.eval(`(() => { __LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(20); return 1; })()`);
    await sleep(45);
    const it = await spawn(s, 'leg', 135);
    await swipeBand(s, it.bands[0], 10, 10);
    const cut = await snap(s);
    // 暂停/继续按钮映射
    await s.tap(248, 22); await sleep(80);
    const paused = (await snap(s)).paused;
    await s.tap(135, 238); await sleep(80);
    const resumed = (await snap(s)).paused === false;
    check(`ENV1-${vp.w}x${vp.h}@${vp.dsf}`, `视口 ${vp.w}×${vp.h} dpr${vp.dsf}：连续 fit(≤2.2×)、居中不溢出、点击/滑动/暂停命中正确`,
      sizeOk && centered && inView && started && cut.score === 20 && cut.stats.good === 1 && paused === true && resumed,
      { fit: +fit.toFixed(4), expS: +expS.toFixed(4), rect: r, metrics: m, sizeOk, centered, inView, started, score: cut.score, stats: cut.stats, paused, resumed });
    if (vp.w === 277) notes.push({ id: 'ENV1-277-note', text: `277×480: rect=${JSON.stringify(r)}，x=3.5px 为半 CSS 像素（命中换算正常；DPR2/3 为整数设备像素）` });
    if (vp.w === 390) notes.push({ id: 'ENV1-390-note', text: `390×844 dpr3: rect=${JSON.stringify(r)}（连续缩放 1.444×，CSS 高度 693.33px 非整数；像素风最近邻放大可能出现列/行宽度交替，属新壳设计取舍，命中正常）` });
  }
  // IN5 离开画布/边界/回来/在外抬起（640×960 时 2× 舞台 540×960 居中，左右各有 50px letterbox 可把指针移出画布）
  await s.metrics(640, 960, 1, false);
  await freshPlay(s, 20);
  let it5 = await spawn(s, 'leg', 135);
  const r = s.rect;
  // 起点在画布内左侧，y 对应 band 中心 96；向右拖到画布外（仍在本视口内）
  await s.mouse('mousePressed', 20, 96); await sleep(30);
  const y96css = r.y + 96 * r.h / 480;
  await s.mouseClient('mouseMoved', r.x + r.w + 20, y96css, { buttons: 1 }); await sleep(45);
  // 回到画布外左侧（夹到 x=0），再回到画布内
  const y200css = r.y + 200 * r.h / 480;
  await s.mouseClient('mouseMoved', r.x - 30, y200css, { buttons: 1 }); await sleep(40);
  await s.mouse('mouseMoved', 100, 150, { buttons: 1 }); await sleep(40);
  await s.mouse('mouseReleased', 100, 150); await sleep(70);
  let o1 = await snap(s);
  const outOk = o1.state === 'play' && o1.score === 20 && o1.stats.good === 1 && o1.stats.skew === 0 && o1.stats.miss === 0 && o1.items.length === 0;
  // 回来后再正常切一件
  await s.eval(`__LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); 1`);
  await s.stroke([[110, 96], [135, 96], [160, 96]], 8); await sleep(55);
  let o2 = await snap(s);
  const afterReturnOk = o2.score === 40 && o2.stats.good === 2;
  // 在画布外抬起：起点/移动都避开目标，抬起在画布外右侧
  const itX = await spawn(s, 'leg', 70, { y: 140 }); // y=206 band~217..227，避开 y=300
  await s.mouse('mousePressed', 20, 300); await sleep(25);
  const y300css = r.y + 300 * r.h / 480;
  await s.mouseClient('mouseMoved', r.x + r.w + 25, y300css, { buttons: 1 }); await sleep(35);
  await s.mouseClient('mouseReleased', r.x + r.w + 25, y300css); await sleep(60);
  // 下一次滑动应能切，说明 pointerup 在画布外也释放了主指针
  const itEnd = await spawn(s, 'leg', 200, { y: 14 });
  await swipeBand(s, itEnd.bands[0], 10, 10);
  let o3 = await snap(s);
  check('IN5', '离开画布/拖出边界再回来：clamp 坐标不崩、不重复计分；画布外抬起后主指针正常释放可继续切',
    outOk && afterReturnOk && o3.state === 'play' && o3.stats.good === 3 && o3.score === 60 && o3.stats.skew === 0,
    { outOk, o1: { score: o1.score, stats: o1.stats, items: o1.items.length }, o2: { score: o2.score, stats: o2.stats }, o3: { state: o3.state, score: o3.score, stats: o3.stats }, itX: itX.type, itEnd: itEnd.type });
  check('ENV1-EXC', '视口/离开画布会话无未捕获异常', s.exceptions.length === 0, { exceptions: s.exceptions.slice(0, 5) });
  await s.close();
}

/* =========================================================================
 * C. 触屏会话（移动设备模拟 390×844 DPR3）：多指 / pointercancel
 * ========================================================================= */
async function touchSession() {
  const s = await open({ width: 390, height: 844, dsf: 3, mobile: true, settle: 450 });
  await s.navigate(URL_FILE);
  await s.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await sleep(100);
  await s.refreshRect();

  // IN4 多指同时按下只认第一指
  await freshPlay(s, 20);
  const A = await spawn(s, 'leg', 80);   // x=62..98, band x≈66..94 y 91..101
  const B = await spawn(s, 'leg', 200);  // x=182..218, band x≈186..214
  const ya = A.bands[0].y + A.bands[0].h / 2, yb = B.bands[0].y + B.bands[0].h / 2;
  // 第一指 A 在左外侧按下；第二指 B 在右外侧按下（应被忽略）
  await s.touch('touchStart', [[30, ya]]);
  await sleep(25);
  await s.touch('touchStart', [[30, ya, 1], [150, yb, 2]]);
  await sleep(25);
  // 第二指 B 划过目标 B：不应切
  await s.touch('touchMove', [[30, ya, 1], [235, yb, 2]]);
  await sleep(35);
  const m1 = await snap(s);
  const bIgnored = m1.score === 0 && m1.stats.good === 0 && m1.items.length === 2 && m1.stats.skew === 0;
  // 第一指 A 划过目标 A（第二指停在 B 上）：只切 A
  await s.touch('touchMove', [[120, ya, 1], [235, yb, 2]]);
  await sleep(35);
  await s.touch('touchMove', [[120, ya, 1], [180, yb, 2]]); await sleep(25);
  const m2 = await snap(s);
  const aCutOnly = m2.score === 20 && m2.combo === 1 && m2.stats.good === 1 && m2.items.length === 1 && m2.items[0].type === 'leg' && m2.items[0].x > 100;
  await s.touch('touchEnd', []);
  await sleep(80);
  // 新单指划过剩余目标 B：正常切
  await s.touch('touchStart', [[150, yb]]);
  await sleep(25);
  await s.touch('touchMove', [[235, yb]]);
  await sleep(30);
  await s.touch('touchEnd', []);
  await sleep(70);
  const m3 = await snap(s);
  check('IN4', '多指同时按下：只认第一指；第二指划过目标不切，第一指正常结算，抬起后新单指正常',
    bIgnored && aCutOnly && m3.score === 40 && m3.stats.good === 2 && m3.items.length === 0 && m3.stats.skew === 0,
    { bIgnored, m1: { score: m1.score, stats: m1.stats, items: m1.items.length }, aCutOnly, m2: { score: m2.score, stats: m2.stats, items: m2.items.map((i) => i.x) }, m3: { score: m3.score, stats: m3.stats } });

  // IN6 pointercancel：新规格=只取消当前 stroke，不结算 pending 歪刀，目标保留；之后仍可操作
  await freshPlay(s, 20);
  const ribs = await spawn(s, 'ribs', 135); // outer 80..106, band 88..98
  const c0 = await snap(s);
  // 按下/移动到 outer 内、band 上方（保持 pending）
  await s.touch('touchStart', [[ribs.x + 4, ribs.y + 1]]);
  await sleep(25);
  await s.touch('touchMove', [[ribs.x + 14, ribs.y + 1]]);
  await sleep(25);
  const beforeCancel = await snap(s);
  await s.touch('touchCancel', []);
  await sleep(80);
  const afterCancel = await snap(s);
  const cancelClean = afterCancel.score === 0 && afterCancel.stats.good === 0 && afterCancel.stats.skew === 0 && afterCancel.stats.miss === 0 &&
    afterCancel.combo === 0 && afterCancel.items.length === 1 && afterCancel.fire > c0.fire - 0.05 && afterCancel.fire <= c0.fire + 0.001;
  // 恢复：在远离 ribs 的位置新切一件 leg（避免与保留的 ribs 重叠）
  const legNew = await spawn(s, 'leg', 70);
  await s.touch('touchStart', [[legNew.bands[0].x - 8, legNew.bands[0].y + legNew.bands[0].h / 2]]);
  await sleep(25);
  await s.touch('touchMove', [[legNew.bands[0].x + legNew.bands[0].w + 10, legNew.bands[0].y + legNew.bands[0].h / 2]]);
  await sleep(30);
  await s.touch('touchEnd', []);
  await sleep(70);
  const recovered = await snap(s);
  check('IN6a', 'pointercancel 后恢复：新的触摸可正常切分、不粘指针，被取消的目标仍在场',
    recovered.stats.good === 1 && recovered.score === 20 && recovered.stats.skew === 0 && recovered.stats.miss === 0 &&
    recovered.items.length === 1 && recovered.items[0].type === 'ribs',
    { beforeCancel: { items: beforeCancel.items.length, stats: beforeCancel.stats }, afterCancel: { score: afterCancel.score, stats: afterCancel.stats, items: afterCancel.items.map((i) => i.type) }, recovered: { score: recovered.score, stats: recovered.stats, items: recovered.items.map((i) => i.type) } });
  check('IN6b', 'pointercancel 取消手势：不结算 pending 歪刀（0 分/0 歪刀/灶火不扣/连击不变/目标保留）',
    cancelClean, { cancelClean, c0Fire: c0.fire, beforeCancel: { score: beforeCancel.score, items: beforeCancel.items.length }, afterCancel: { score: afterCancel.score, fire: afterCancel.fire, stats: afterCancel.stats, items: afterCancel.items.length } });
  check('TOUCH-EXC', '触屏会话无未捕获异常', s.exceptions.length === 0, { exceptions: s.exceptions.slice(0, 5) });
  await s.close();
}

/* =========================================================================
 * D. 离线 / 无网络重载
 * ========================================================================= */
async function offlineSession() {
  const s = await open({ width: 540, height: 960, network: true, settle: 450 });
  await s.navigate(URL_FILE);
  s.netUrls.length = 0; s.netFailed.length = 0; s.consoleMsgs.length = 0; s.exceptions.length = 0;
  await s.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await s.reload();
  const state = await s.eval(`({ state: __LW.state, assets: Object.keys(__LW_ASSETS).length, online: navigator.onLine,
    extRes: performance.getEntriesByType('resource').filter(e => /^https?:/.test(e.name)).length,
    extTags: document.querySelectorAll('script[src],link[href],img[src],iframe[src],audio[src],video[src]').length })`);
  // 离线状态下真正开始并切一件（hit mapping + 逻辑）
  await s.eval(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(20); 1`); await sleep(40);
  const it = await spawn(s, 'leg', 135);
  await swipeBand(s, it.bands[0], 10, 10);
  const cut = await snap(s);
  const badNet = s.netUrls.filter((u) => !/^(file:|data:)/i.test(u));
  check('ENV3', '离线断网重载：单文件正常启动、无外部请求/无外链资源、离线可正常游玩',
    state.state === 'title' && state.assets === 12 && badNet.length === 0 && state.extRes === 0 && state.extTags === 0 &&
    cut.state === 'play' && cut.score === 20 && cut.stats.good === 1 && s.exceptions.length === 0 && s.consoleMsgs.filter((m) => m.type === 'error' || /^log:error/.test(m.type)).length === 0,
    { state, cut: { state: cut.state, score: cut.score, stats: cut.stats }, netUrls: s.netUrls.slice(0, 8), badNet, exceptions: s.exceptions, console: s.consoleMsgs.slice(0, 5) });
  await s.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await s.close();
}

/* =========================================================================
 * E. localStorage 异常 / 损坏
 * ========================================================================= */
async function storageSession() {
  // 5a: localStorage 访问即抛错（getter 抛 + Storage 方法抛）
  const preA = `(() => {
    try { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } }); } catch (e) {}
    try { Storage.prototype.getItem = function () { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); }; } catch (e) {}
  })();`;
  let s = await open({ width: 540, height: 960, preload: [preA], settle: 450 });
  await s.navigate(URL_FILE);
  const how = await s.eval(`(() => { try { localStorage; return 'accessible'; } catch (e) { return 'threw:' + e.name; } })()`);
  await s.tap(135, 356); await sleep(90);
  await freshPlayKeepBest(s, 20);
  let it = await spawn(s, 'leg', 135);
  await swipeBand(s, it.bands[0], 10, 10); await sleep(60);
  await s.eval(`__LW.debug.end(false); 1`); await sleep(100);
  const res = await snap(s);
  await s.tap(135, 350); await sleep(80);
  const afterRestart = (await snap(s)).state;
  check('ENV4a', 'localStorage 完全不可用（抛 SecurityError）：启动/游玩/结算/重开不崩，最高分降级 0、不谎报新纪录',
    how !== 'accessible' && res.state === 'result' && res.result && res.result.best === 0 && res.result.isNew === false && afterRestart === 'play' && s.exceptions.length === 0,
    { how, result: res.result && { score: res.result.score, best: res.result.best, isNew: res.result.isNew }, afterRestart, exceptions: s.exceptions.slice(0, 3) });
  await s.close();

  // 5b: 正常 localStorage：损坏值/负数/浮点/静音值 + 跨重载持久化
  s = await open({ width: 540, height: 960, settle: 450 });
  await s.navigate(URL_FILE);
  const steps = [];
  for (const [bestVal, mutedVal, expBest, expMuted] of [['abc', 'yes', 0, false], ['-50', '0', 0, false], ['123.9', '1', 123, true]]) {
    await s.eval(`(() => { localStorage.setItem('larouxiangchou:best', ${JSON.stringify(bestVal)}); localStorage.setItem('larouxiangchou:muted', ${JSON.stringify(mutedVal)}); return 1; })()`);
    await s.reload();
    const got = await s.eval(`({ best: __LW.best, muted: __LW.muted })`);
    steps.push({ bestVal, mutedVal, got, expBest, expMuted, ok: got.best === expBest && got.muted === expMuted });
  }
  // 清空为干净初始，再验证正常写入/静音开关/跨重载读取
  await s.eval(`(() => { localStorage.removeItem('larouxiangchou:best'); localStorage.setItem('larouxiangchou:muted', '0'); return 1; })()`);
  await s.reload();
  await s.tap(135, 356); await sleep(80);
  await freshPlayKeepBest(s, 20);
  it = await spawn(s, 'leg', 135); await swipeBand(s, it.bands[0], 10, 10); await sleep(50);
  await s.eval(`__LW.debug.setScore(345); __LW.debug.end(false); 1`); await sleep(100);
  let endR = await snap(s);
  const st1 = await s.eval(`({ storedBest: localStorage.getItem('larouxiangchou:best'), best: __LW.best })`);
  await s.reload();
  const persisted = await s.eval(`__LW.best`);
  // 新纪录/非新纪录判定 + 静音开关写入/重载
  let newRecordOk = endR.result && endR.result.best === 345 && endR.result.isNew === true && endR.result.score === 345 && st1.storedBest === '345';
  await s.tap(135, 356); await sleep(80);
  await freshPlayKeepBest(s, 20);
  await s.eval(`__LW.debug.setScore(100); __LW.debug.end(false); 1`); await sleep(90);
  const lowR = await snap(s);
  const nonNewOk = lowR.result && lowR.result.best === 345 && lowR.result.isNew === false;
  await s.eval(`__LW.debug.title(); 1`); await sleep(60);
  await s.tap(248, 22); await sleep(60);
  const muteState = await s.eval(`({ muted: __LW.muted, stored: localStorage.getItem('larouxiangchou:muted') })`);
  await s.reload();
  const mutedPersist = await s.eval(`__LW.muted`);
  await s.eval(`localStorage.setItem('larouxiangchou:muted','0'); 1`);
  check('ENV4b', 'localStorage 损坏/负数/浮点/静音值解析安全；正常最高分/新纪录/非新纪录/静音开关跨重载持久化',
    steps.every((x) => x.ok) && newRecordOk && persisted === 345 && nonNewOk && muteState.muted === true && muteState.stored === '1' && mutedPersist === true,
    { steps, endResult: endR.result, persisted, lowResult: lowR.result && { best: lowR.result.best, isNew: lowR.result.isNew }, muteState, mutedPersist, exceptions: s.exceptions.slice(0, 3) });
  await s.close();

  // 5c: setItem 抛 QuotaExceededError（读仍可用）
  const preC = `(() => { try { Storage.prototype.setItem = function () { throw new DOMException('quota exceeded', 'QuotaExceededError'); }; } catch (e) {} })();`;
  s = await open({ width: 540, height: 960, preload: [preC], settle: 450 });
  await s.navigate(URL_FILE);
  await s.tap(135, 356); await sleep(80);
  await freshPlayKeepBest(s, 20);
  await s.eval(`__LW.debug.setScore(77); __LW.debug.end(false); 1`); await sleep(90);
  endR = await snap(s);
  check('ENV4c', 'localStorage 配额满（setItem 抛错）：结算不崩、不谎报新纪录、内存流程继续可重开',
    endR.state === 'result' && endR.result && endR.result.best === 0 && endR.result.isNew === false && s.exceptions.length === 0 && endR.result.score === 77,
    { result: endR.result && { best: endR.result.best, isNew: endR.result.isNew, score: endR.result.score }, exceptions: s.exceptions.slice(0, 3) });
  await s.close();
}
// 与 freshPlay 相同，但不重置 best（其实 debug.start 本来也不重置 best；保留别名便于语义清晰）
async function freshPlayKeepBest(s, t) { await freshPlay(s, t); }

/* =========================================================================
 * F. 音频异常环境
 * ========================================================================= */
async function audioSessions() {
  const envs = [
    { id: 'ENV5a', name: 'AudioContext 不存在（undefined）', pre: `(() => { try { window.AudioContext = undefined; } catch (e) {} try { window.webkitAudioContext = undefined; } catch (e) {} })();` },
    { id: 'ENV5b', name: 'AudioContext 构造函数抛错（被策略拒绝）', pre: `(() => { class BadAudio { constructor() { throw new Error('audio blocked by policy'); } } try { Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: BadAudio }); } catch (e) {} try { Object.defineProperty(window, 'webkitAudioContext', { configurable: true, writable: true, value: BadAudio }); } catch (e) {} })();` },
    { id: 'ENV5c', name: 'AudioContext.resume() 返回 rejected Promise', pre: `(() => { window.__QA_unhandled = 0; window.addEventListener('unhandledrejection', (e) => { window.__QA_unhandled++; e.preventDefault(); }); try { const Real = window.AudioContext; if (Real) { const Wrapped = class extends Real { resume() { return Promise.reject(new Error('resume denied')); } }; Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: Wrapped }); } } catch (e) { window.__QA_wrapFail = String(e); } })();` }
  ];
  for (const env of envs) {
    const s = await open({ width: 540, height: 960, preload: [env.pre], settle: 450 });
    await s.navigate(URL_FILE);
    await s.tap(135, 356); await sleep(90);          // 真实手势开灶
    await freshPlayKeepBest(s, 20);                   // debug.start 也会再 unlock
    let it = await spawn(s, 'leg', 135);
    await swipeBand(s, it.bands[0], 10, 10); await sleep(60);
    await s.tap(248, 22); await sleep(70);             // 暂停
    await s.tap(135, 238); await sleep(70);            // 继续
    let mid = await snap(s);
    await s.eval(`__LW.debug.end(false); 1`); await sleep(80);
    let r = await snap(s);
    await s.tap(135, 350); await sleep(80);            // 再来一刀
    let again = await snap(s);
    const unhandled = await s.eval(`window.__QA_unhandled || 0`);
    check(env.id, `音频异常：${env.name} → 开灶/切/暂停恢复/结算/重开不崩且无未捕获异常`,
      mid.state === 'play' && mid.score === 20 && mid.stats.good === 1 && mid.paused === false &&
      r.state === 'result' && again.state === 'play' && s.exceptions.length === 0 && unhandled === 0,
      { mid: { state: mid.state, score: mid.score, paused: mid.paused, stats: mid.stats }, rState: r.state, again: again.state, exceptions: s.exceptions.slice(0, 5), unhandled, console: s.consoleMsgs.slice(0, 4) });
    await s.close();
  }
  // 5d 探索：访问 window.AudioContext 属性本身抛 SecurityError（更苛刻环境）
  const preD = `(() => { try { Object.defineProperty(window, 'AudioContext', { configurable: true, get() { throw new Error('audio access blocked'); } }); } catch (e) {} try { Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined }); } catch (e) {} })();`;
  const s = await open({ width: 540, height: 960, preload: [preD], settle: 450 });
  await s.navigate(URL_FILE);
  const bootEx = s.exceptions.length;
  await s.tap(135, 356); await sleep(100);
  const afterTapState = await s.eval(`__LW.state`);
  // 尝试切一件，看 onDown 是否被异常打断
  let cutOk = null;
  try {
    await freshPlayKeepBest(s, 20);
    const it = await spawn(s, 'leg', 135);
    await swipeBand(s, it.bands[0], 10, 10); await sleep(60);
    const z = await snap(s);
    cutOk = z.score === 20 && z.stats.good === 1;
  } catch (e) { cutOk = 'eval-fail:' + e.message; }
  check('ENV5d', 'AudioContext 属性 getter 抛 SecurityError 时：开灶/滑动仍不崩、可切分（苛刻环境）',
    bootEx === 0 && s.exceptions.length === 0 && afterTapState === 'play' && cutOk === true,
    { bootEx, exceptions: s.exceptions.slice(0, 5), afterTapState, cutOk });
  if (bootEx > 0 || s.exceptions.length > 0 || cutOk !== true) notes.push({ id: 'ENV5d', severity: 'P2', text: `window.AudioContext 属性读取抛错时：开灶后 state=${afterTapState}，exceptions=${JSON.stringify(s.exceptions.slice(0, 2))}，切分结果=${JSON.stringify(cutOk)}；根因是 Juice.createSfx.ensure() 中访问 window.AudioContext 不在 try 内，异常从 onTap/onDown 抛出打断输入处理。建议 ensure() 把访问构造器包进 try/catch（一行修复）。` });
  await s.close();
}

/* =========================================================================
 * G. 性能：粒子高峰帧耗时 / 同屏对象数 / 绘制次数
 * ========================================================================= */
async function perfSession() {
  const prePerf = `(() => {
    window.__QA = { counting: false, samples: [], frameDraws: 0, frameFills: 0 };
    const origRAF = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = function (cb) {
      return origRAF(function (ts) {
        const qa = window.__QA;
        qa.frameDraws = 0; qa.frameFills = 0;
        const t0 = performance.now();
        try { cb(ts); }
        finally {
          const dur = performance.now() - t0;
          if (qa.counting) {
            let parts = 0, pops = 0;
            try { const f = __LW.stats.fx; parts = f.particles; pops = f.pops; } catch (e) {}
            qa.samples.push({ dur, parts, pops, draws: qa.frameDraws, fills: qa.frameFills });
            if (qa.samples.length > 4000) qa.samples.shift();
          }
        }
      });
    };
    const P = CanvasRenderingContext2D.prototype;
    const od = P.drawImage; P.drawImage = function () { if (window.__QA.counting) window.__QA.frameDraws++; return od.apply(this, arguments); };
    const of = P.fillRect; P.fillRect = function () { if (window.__QA.counting) window.__QA.frameFills++; return of.apply(this, arguments); };
  })();`;
  const s = await open({ width: 540, height: 960, preload: [prePerf], settle: 450 });
  await s.navigate(URL_FILE);
  // 空闲基线（标题页）
  await s.eval(`(() => { __QA.counting = true; __QA.samples = []; return 1; })()`);
  await sleep(1000);
  const idle = await s.eval(`(() => { __QA.counting = false; const a = __QA.samples.slice(); __QA.samples = []; return a; })()`);

  // 正常刷怪同屏上限 ≤3：spawn 满 3 个不动目标，等待多轮刷怪到期（0.25s 顺延上限）
  const capStart = await s.eval(`(() => { __LW.debug.start(); __LW.debug.setTime(20); for (let i = 0; i < 3; i++) __LW.debug.spawn('leg', 50 + i * 70, { y: 14, speedMul: 0 }); return __LW.items.length; })()`);
  await sleep(1000);
  const capEnd = await s.eval(`({ items: __LW.items.length, time: __LW.time })`);
  check('ENV6a', '同屏目标正常上限 ≤3：已有 3 个目标时，刷怪槽顺延到期(0.25s)后被丢弃，1s 内仍为 3',
    capStart === 3 && capEnd.items === 3, { capStart, capEnd });

  // 粒子高峰：6 波 × 10 个叠放 leg 一刀切（每刀 10 粒 + 弹字），叠加到粒子池上限 200
  await freshPlay(s, 20);
  await s.eval(`(() => { __QA.samples = []; __QA.counting = true; return 1; })()`);
  let pushed = 0;
  for (let w = 0; w < 6; w++) {
    await s.eval(`(() => { for (let i = 0; i < 10; i++) __LW.debug.spawn('leg', 135, { y: 14, speedMul: 0 }); return __LW.items.length; })()`);
    await s.stroke([[110, 96], [135, 96], [160, 96]], 8);
    await sleep(8);
    pushed++;
  }
  await sleep(1300);
  const peakAll = await s.eval(`(() => { __QA.counting = false; const a = __QA.samples.slice(); __QA.samples = []; return a; })()`);
  const pct = (arr, p) => {
    if (!arr.length) return null;
    const b = arr.slice().sort((x, y) => x - y);
    return b[Math.min(b.length - 1, Math.floor(b.length * p))];
  };
  const idleDur = idle.map((x) => x.dur);
  const peakSamples = peakAll.filter((x) => x.parts >= 150);
  const peakDur = peakSamples.map((x) => x.dur);
  const peakDraws = peakSamples.map((x) => x.draws);
  const maxParts = Math.max(0, ...peakAll.map((x) => x.parts));
  const maxPops = Math.max(0, ...peakAll.map((x) => x.pops));
  const maxDraws = Math.max(0, ...peakAll.map((x) => x.draws));
  const maxFramesOver16 = [...idle, ...peakAll].filter((x) => x.dur > 16.7).length;
  check('ENV6b', '粒子高峰：粒子池封顶 ≤200、弹字 ≤24、高峰帧耗时无 >16.7ms 长帧',
    peakSamples.length >= 10 && maxParts > 0 && maxParts <= 200 && maxPops <= 24 && peakDur.length > 0 && maxFramesOver16 === 0,
    { idleFrames: idle.length, peakFrames: peakSamples.length, maxParts, maxPops, maxDraws, peakDurs: peakDur, peakMsP50: pct(peakDur, 0.5), peakMsP95: pct(peakDur, 0.95), peakMsMax: Math.max(0, ...peakDur), maxFramesOver16 });
  notes.push({
    id: 'PERF', text: `空闲(标题) ${idle.length} 帧: callback p50=${pct(idleDur, 0.5)?.toFixed(2)}ms p95=${pct(idleDur, 0.95)?.toFixed(2)}ms max=${Math.max(0, ...idleDur).toFixed(2)}ms, drawImage/帧 p95=${pct(idle.map(x => x.draws), 0.95)}; 粒子高峰(parts≥150) ${peakSamples.length} 帧: p50=${pct(peakDur, 0.5)?.toFixed(2)}ms p95=${pct(peakDur, 0.95)?.toFixed(2)}ms max=${Math.max(0, ...peakDur).toFixed(2)}ms, drawImage/帧 avg=${(peakDraws.reduce((a, b) => a + b, 0) / Math.max(1, peakDraws.length)).toFixed(1)} p95=${pct(peakDraws, 0.95)} max=${maxDraws}, 峰值粒子=${maxParts} 弹字=${maxPops}, fillRect/帧 avg=${(peakSamples.reduce((a, b) => a + b.fills, 0) / Math.max(1, peakSamples.length)).toFixed(0)}; 六波共 push items=${pushed}×10`
  });
  check('ENV6c', '性能会话无未捕获异常', s.exceptions.length === 0, { exceptions: s.exceptions.slice(0, 4) });
  await s.close();
}

/* =========================================================================
 * 运行
 * ========================================================================= */
console.log('== 0. 静态审计 ==');
staticAudit();
try { console.log('\n== A. 主功能会话 =='); await mainSession(); } catch (e) { check('MAIN-HARNESS', '主会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== B. 视口/边界会话 =='); await viewportSession(); } catch (e) { check('VIEW-HARNESS', '视口会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== C. 触屏会话 =='); await touchSession(); } catch (e) { check('TOUCH-HARNESS', '触屏会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== D. 离线会话 =='); await offlineSession(); } catch (e) { check('OFFLINE-HARNESS', '离线会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== E. 存储会话 =='); await storageSession(); } catch (e) { check('STORAGE-HARNESS', '存储会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== F. 音频会话 =='); await audioSessions(); } catch (e) { check('AUDIO-HARNESS', '音频会话执行未异常中断', false, { error: String(e && e.stack || e) }); }
try { console.log('\n== G. 性能会话 =='); await perfSession(); } catch (e) { check('PERF-HARNESS', '性能会话执行未异常中断', false, { error: String(e && e.stack || e) }); }

console.log('\n== NOTES ==');
for (const n of notes) console.log(JSON.stringify(n));
const out = { when: new Date().toISOString(), pass, fail, results, notes };
fs.writeFileSync(path.join(TMP_OUT, 'qa_dev2_results.json'), JSON.stringify(out, null, 2));
console.log(`\nSUMMARY pass=${pass} fail=${fail} (results: ${path.join(TMP_OUT, 'qa_dev2_results.json')})`);
process.exit(0);
