// 独立验收脚本（测试角色编写，不改 src/dist/build.py）
// 用法: node tests/qa_tester.mjs
// 产出: 控制台 PASS/FAIL、docs/qa_shots/*.png、docs/qa_shots/qa_results.json
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve('.');
const SHOTS = path.join(ROOT, 'docs', 'qa_shots');
fs.mkdirSync(SHOTS, { recursive: true });
const URL_GAME = pathToFileURL(path.join(ROOT, 'dist', 'index.html')).href;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 独立 CDP 封装（不复用主程 cdp 逻辑） ---------------- */
async function launch(url, opts = {}) {
  const port = opts.port || 9481;
  const prof = path.join(process.env.TEMP || '/tmp', 'qa-lw-' + port + '-' + Date.now());
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    `--remote-debugging-port=${port}`, '--user-data-dir=' + prof,
    '--autoplay-policy=no-user-gesture-required', url];
  const proc = spawn(CHROME, args, { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(150);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find(t => t.type === 'page');
    } catch { /* retry */ }
  }
  if (!target) { proc.kill(); throw new Error('no chrome target'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map(); const consoleMsgs = []; const exceptions = []; const failedReqs = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      consoleMsgs.push({ type: m.params.type, text: m.params.args.map(a => a.value !== undefined ? a.value : (a.description || '')).join(' ') });
    }
    if (m.method === 'Runtime.exceptionThrown') {
      exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Log.entryAdded') consoleMsgs.push({ type: 'log:' + m.params.entry.level, text: m.params.entry.text });
    if (m.method === 'Network.loadingFailed') failedReqs.push(m.params);
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
    setTimeout(() => { if (pending.has(i)) { pending.delete(i); rej(new Error('CDP timeout ' + method)); } }, 15000);
  });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: opts.width || 540, height: opts.height || 960, deviceScaleFactor: opts.dpr || 1, mobile: opts.mobile !== false });
  await sleep(300);
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error('eval error: ' + (r.result.exceptionDetails.exception?.description || JSON.stringify(r.result.exceptionDetails)).slice(0, 500));
    return r.result?.result?.value;
  };
  let rect = null;
  const refreshRect = async () => {
    rect = await evaluate(`(()=>{const r=document.getElementById('stage').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight};})()`);
    return rect;
  };
  await refreshRect();
  const toClient = (lx, ly) => ({ x: rect.x + lx * rect.w / 270, y: rect.y + ly * rect.h / 480 });
  const rawMouse = async (type, lx, ly, extra = {}) => {
    const p = toClient(lx, ly);
    await send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1, ...extra });
  };
  const tap = async (lx, ly, holdMs = 30) => {
    await sleep(15); await rawMouse('mousePressed', lx, ly); await sleep(holdMs);
    await rawMouse('mouseReleased', lx, ly); await sleep(25);
  };
  const stroke = async (pts, stepMs = 8) => {
    await rawMouse('mousePressed', pts[0][0], pts[0][1]);
    await sleep(stepMs);
    for (let i = 1; i < pts.length; i++) {
      await rawMouse('mouseMoved', pts[i][0], pts[i][1], { buttons: 1 });
      await sleep(stepMs);
    }
    const last = pts[pts.length - 1];
    await rawMouse('mouseReleased', last[0], last[1]);
    await sleep(10);
  };
  const hline = (x1, x2, y, steps = 6) => { const a = []; for (let i = 0; i <= steps; i++) a.push([x1 + (x2 - x1) * i / steps, y]); return a; };
  const vline = (x, y1, y2, steps = 7) => { const a = []; for (let i = 0; i <= steps; i++) a.push([x, y1 + (y2 - y1) * i / steps]); return a; };
  const screenshot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.result?.data) { const p = path.join(SHOTS, name); fs.writeFileSync(p, Buffer.from(r.result.data, 'base64')); return p; }
    return null;
  };
  const waitFor = async (expr, timeoutMs = 3000, stepMs = 25) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await evaluate(expr)) return true; } catch { /* navigation */ }
      await sleep(stepMs);
    }
    return false;
  };
  const reload = async () => {
    await send('Page.reload', { ignoreCache: true });
    await sleep(250);
    const ok = await waitFor(`document.readyState==='complete' && !!window.__LW && window.__LW.screen!==undefined`, 8000, 60);
    await sleep(200);
    await refreshRect();
    return ok;
  };
  const setViewport = async (w, h, dpr = 1, mobile = true) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
    await sleep(350);
    await refreshRect();
    return rect;
  };
  const close = () => { try { ws.close(); } catch {} proc.kill(); };
  return { send, evaluate, tap, stroke, hline, vline, rawMouse, screenshot, waitFor, reload, refreshRect, setViewport,
    consoleMsgs, exceptions, failedReqs, close, sleep, get rect() { return rect; }, toClient };
}

/* ---------------- 结果记录 ---------------- */
const results = [];
function check(id, name, ok, evidence, sev) {
  results.push({ id, name, status: ok ? 'PASS' : 'FAIL', sev: ok ? null : (sev || 'P2'), evidence });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${name} :: ${typeof evidence === 'string' ? evidence : JSON.stringify(evidence)}`);
}
function note(id, text) { results.push({ id, name: 'NOTE', status: 'NOTE', evidence: text }); console.log(`NOTE [${id}] ${text}`); }

const SNAP = `JSON.stringify((()=>{const L=window.__LW; return {state:L.state,time:L.time,score:L.score,fire:L.fire,combo:L.combo,paused:L.paused,muted:L.muted,best:L.best,stats:L.stats,result:L.result,screen:L.screen,items:L.items.map(i=>({type:i.type,x:i.x,y:i.y,w:i.w,h:i.h,first:!!i.first,guarantee:!!i.guarantee,remaining:i.remaining,chainExempt:!!i.chainExempt,skewed:!!i.skewed,speedMul:i.speedMul}))}})())`;
const SNAP_B = `JSON.stringify((()=>{const L=window.__LW; return {state:L.state,time:L.time,score:L.score,fire:L.fire,combo:L.combo,paused:L.paused,stats:L.stats,result:L.result,items:L.items.map(i=>({type:i.type,x:i.x,y:i.y,w:i.w,h:i.h,first:!!i.first,guarantee:!!i.guarantee,remaining:i.remaining,chainExempt:!!i.chainExempt,speedMul:i.speedMul,bands:L.debug.bands(i)}))}})())`;

async function main() {
  /* ================= A. 静态 / 加载 ================= */
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
  const size = fs.statSync(path.join(ROOT, 'dist', 'index.html')).size;
  const httpRefs = [...html.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map(m => m[0]);
  const dataPngs = (html.match(/data:image\/png;base64,/g) || []).length;
  check('A1', '单文件体积≤2MiB 且 12 个素材内联', size <= 2 * 1024 * 1024 && dataPngs === 12, { size, KiB: +(size / 1024).toFixed(1), dataPngs });
  check('A2', 'HTML 无外链 http(s) 引用', httpRefs.length === 0, { httpRefs });

  const c = await launch(URL_GAME, { port: 9483, width: 540, height: 960, dpr: 1, mobile: false });
  const ev = c.evaluate;
  // v2：记录 Canvas fillText 的实际绘制坐标/字号（含 ctx 变换），用于自动校验弹字分槽不重叠
  const installRec = async () => ev(`(()=>{ if(!window.__qaOrigFT){ window.__qaOrigFT = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function(text,x,y){ if(window.__qaRecOn){ let fs=10,w=0,gx=x,gy=y; try{ const m=this.getTransform(); const sc=m.a||1; const f=/[\\d.]+px/.exec(this.font); if(f) fs=parseFloat(f[0]); w=this.measureText(String(text)).width*sc; fs=fs*sc; gx=(m.e||0)+sc*x; gy=(m.f||0)+sc*y; }catch(e){} window.__qaRecs.push({text:String(text),x:gx,y:gy,fs:fs,w:w}); } return window.__qaOrigFT.apply(this,arguments); }; window.__qaRecOn=false; window.__qaRecs=[]; } return true; })()`);
  const recStart = async () => { await installRec(); return ev(`(()=>{ window.__qaRecs=[]; window.__qaRecOn=true; return true; })()`); };
  const recStop = async () => JSON.parse(await ev(`(()=>{ window.__qaRecOn=false; return JSON.stringify(window.__qaRecs.slice()); })()`));
  const loaded = await c.waitFor(`document.readyState==='complete' && !!window.__LW && window.__LW.screen==='title'`, 8000, 50);
  check('A3', '页面加载进入标题页且 __LW 调试口存在', loaded, { rect: await c.refreshRect(), state: await ev(`__LW.state`) });
  const domExt = await ev(`(()=>({scripts:[...document.querySelectorAll('script[src]')].length, links:[...document.querySelectorAll('link[href]')].length, imgs:[...document.querySelectorAll('img')].length, res: performance.getEntriesByType('resource').map(r=>r.name).filter(n=>!n.startsWith('data:'))}))()`);
  check('A4', '无外链脚本/样式/图片资源', domExt.scripts === 0 && domExt.links === 0 && domExt.imgs === 0 && domExt.res.length <= 1, domExt);
  const canvasInfo = await ev(`(()=>{const c=document.getElementById('stage'); return {w:c.width,h:c.height,title:document.title,meta:document.querySelector('meta[name=viewport]').content};})()`);
  check('A5', '逻辑画布 270×480、标题/视口元信息正确', canvasInfo.w === 270 && canvasInfo.h === 480 && canvasInfo.title === '腊味一刀' && /viewport-fit=cover/.test(canvasInfo.meta), canvasInfo);
  await c.screenshot('01_title_540x960.png');

  /* ================= B. 标题→开灶 / 首件保底 / 首刀 ================= */
  await c.tap(135, 356); // 开灶按钮视觉中心
  const tStart = Date.now();
  const started = await c.waitFor(`__LW.state==='play'`, 600);
  let s = JSON.parse(await ev(SNAP));
  check('B1', '标题页点「开灶！」进入对局（1次点击）', started && s.state === 'play' && s.score === 0 && Math.abs(s.fire - 8) < 0.1, { state: s.state, score: s.score, fire: +s.fire.toFixed(2), time: +s.time.toFixed(2), waitMs: Date.now() - tStart });

  // 首件：t=1.0 出现 leg，first=true，居中、宽带、减速；并抓引导截图
  const firstSeen = await c.waitFor(`__LW.items.length>0`, 1600, 20);
  const first1 = JSON.parse(await ev(SNAP_B));
  const fi = first1.items[0];
  await c.screenshot('02_first_item_guide.png');
  await sleep(420);
  const first2 = JSON.parse(await ev(SNAP_B));
  const fi2 = first2.items.find(i => i.type === 'leg' && i.first) || first2.items[0];
  const speedMeas = fi && fi2 ? (fi2.y - fi.y) / (first2.time - first1.time) : null;
  const expectedSpeed = 105 * 0.85 * 0.72 * 0.65;
  check('B2', '首件固定为腊后腿 first=true、居中、全宽×16px 落刀带（v2）',
    firstSeen && fi && fi.type === 'leg' && fi.first === true && Math.abs((fi.x + fi.w / 2) - 135) < 2 && fi.bands[0].w === 36 && fi.bands[0].h === 16,
    { item: fi && { type: fi.type, x: fi.x, y: +fi.y.toFixed(1), w: fi.w, h: fi.h, first: fi.first, bandW: fi.bands[0] && fi.bands[0].w, bandH: fi.bands[0] && fi.bands[0].h }, spawnTime: +first1.time.toFixed(2) });
  check('B3', '首件下落速度≈0.65倍（缓速儿童教学）', speedMeas != null && Math.abs(speedMeas / expectedSpeed - 1) < 0.22,
    { measuredPxPerSec: speedMeas && +speedMeas.toFixed(1), expectedPxPerSec: +expectedSpeed.toFixed(1), ratio: speedMeas && +(speedMeas / expectedSpeed).toFixed(2) });

  // 首刀：真实指针划过红油带，测「操作→分数变化」延迟
  {
    const before = JSON.parse(await ev(SNAP_B));
    const it = before.items.find(i => i.first) || before.items[0];
    const br = it.bands[0];
    const cy = br.y + br.h / 2;
    await c.rawMouse('mousePressed', br.x - 12, cy);
    await sleep(25);
    const t0 = Date.now();
    await c.rawMouse('mouseMoved', br.x + br.w + 12, cy, { buttons: 1 });
    let lat = null; let after = null;
    for (let k = 0; k < 30; k++) {
      const cur = JSON.parse(await ev(SNAP));
      if (cur.score > before.score) { after = cur; lat = Date.now() - t0; break; }
      await sleep(4);
    }
    await c.rawMouse('mouseReleased', br.x + br.w + 12, cy);
    await sleep(40);
    if (!after) after = JSON.parse(await ev(SNAP));
    check('B4', '首件正刀成功：+20分、连击1、灶火回火、首次反馈≤120ms',
      !!after && after.score - before.score === 20 && after.combo === 1 && after.stats.good === 1 && (after.fire - before.fire) > 0.4 && lat != null && lat <= 120,
      { ds: after.score - before.score, combo: after.combo, dfire: +(after.fire - before.fire).toFixed(2), latencyMs: lat, itemsLeft: after.items.length });
    await c.screenshot('03_after_first_cut.png');
    // v2：首刀后应弹「正刀！灶火回升」且「滑过红油带」引导消失
    await sleep(20);
    await recStart(); await sleep(140); const b4rec = await recStop();
    const b4texts = b4rec.map(x => x.text);
    const toastOk = b4texts.includes('正刀！灶火回升');
    const guideGone = !b4texts.includes('滑过红油带');
    check('B4b', '首刀后弹出「正刀！灶火回升」且引导「滑过红油带」消失', toastOk && guideGone, { toastOk, guideGone, sample: [...new Set(b4texts)].slice(0, 14) });
  }

  // B5 引导保底（v2）：首件被歪刀后引导继续指向下一目标；下一件正刀后才消失
  await ev(`__LW.debug.start()`);
  const gotFirst5 = await c.waitFor(`__LW.items.some(i=>i.first)`, 1600, 20);
  await c.waitFor(`__LW.items.some(i=>i.first && i.y>=76)`, 900, 20);
  const b5s = JSON.parse(await ev(SNAP_B));
  const f5 = b5s.items.find(i => i.first);
  if (f5) await c.stroke(c.hline(f5.x - 12, f5.x + f5.w + 14, f5.y + 4, 6), 7); // 16px 带宽从 y+8 起；y+4 在外框内、带上方 → 歪刀
  await sleep(80);
  const b5a = JSON.parse(await ev(SNAP));
  await sleep(40);
  await recStart(); await sleep(140); const b5rec = await recStop();
  const guideStill = b5rec.some(x => x.text === '滑过红油带');
  check('B5a', '首件被歪刀（带上方 y+4 横划）：skew=1、不得分、且「滑过红油带」引导保留',
    !!f5 && b5a.stats.skew === 1 && b5a.stats.good === 0 && b5a.score === 10 && guideStill,
    { stats: { good: b5a.stats.good, skew: b5a.stats.skew }, score: b5a.score, guideStill, item: f5 && { x: f5.x, y: +f5.y.toFixed(1), h: f5.h, band: f5.bands[0] && { y: +f5.bands[0].y.toFixed(1), h: f5.bands[0].h } } });
  const gotNext = await c.waitFor(`__LW.items.some(i=>!i.first && i.y>=90)`, 2800, 20);
  const b5n = JSON.parse(await ev(SNAP_B));
  const n5 = b5n.items.find(i => !i.first);
  if (gotNext && n5) {
    const nb = n5.bands[0];
    await c.stroke(c.hline(nb.x - 12, nb.x + nb.w + 14, nb.y + nb.h / 2, 6), 7);
    await sleep(70);
  }
  const b5b = JSON.parse(await ev(SNAP));
  await recStart(); await sleep(140); const b5rec2 = await recStop();
  const guideGone2 = !b5rec2.some(x => x.text === '滑过红油带');
  check('B5b', '下一件正刀后引导「滑过红油带」消失、首次正刀标记生效', gotNext && b5b.stats.good >= 1 && b5b.score >= 30 && guideGone2,
    { gotNext, good: b5b.stats.good, score: b5b.score, guideGone: guideGone2, time: +b5b.time.toFixed(2) });

  /* ================= C. 判定核心 ================= */
  const fresh = async (opts = {}) => {
    await ev(`(()=>{__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(${opts.time != null ? opts.time : 2}); __LW.debug.setScore(${opts.score || 0}); __LW.debug.setFire(${opts.fire != null ? opts.fire : 8});})()`);
    await sleep(60);
  };
  const spawnAt = async (type, cx, y, extra = {}) => JSON.parse(await ev(`JSON.stringify((()=>{const it=__LW.debug.spawn('${type}', ${cx}, Object.assign({speedMul:0}, ${JSON.stringify(extra)}, {y:${y} - __LW.config.SPAWN_Y})); return {type:it.type,x:it.x,y:it.y,w:it.w,h:it.h,first:!!it.first,guarantee:!!it.guarantee,remaining:it.remaining,bands:__LW.debug.bands(it)};})())`));

  // C1 正刀 leg
  await fresh();
  let it = await spawnAt('leg', 135, 90);
  let b0 = JSON.parse(await ev(SNAP));
  let cy = it.bands[0].y + it.bands[0].h / 2;
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, cy, 6), 7);
  let a0 = JSON.parse(await ev(SNAP));
  check('C1', '正刀 leg：+20、combo=1、灶火+0.55（扣自然消耗）、目标消失',
    a0.score - b0.score === 20 && a0.combo === 1 && Math.abs((a0.fire - b0.fire) - 0.55) < 0.04 && a0.items.length === 0 && a0.stats.good === 1 && a0.stats.skew === 0,
    { ds: a0.score - b0.score, combo: a0.combo, dfire: +(a0.fire - b0.fire).toFixed(3), stats: { good: a0.stats.good, skew: a0.stats.skew, miss: a0.stats.miss } });

  // C2 5 连击：倍率 1.2、连击里程碑 +1 灶火、封顶 10
  await fresh();
  for (let i = 0; i < 5; i++) await spawnAt('leg', 135, 90);
  b0 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(100, 172, 90 + 11 + 5, 7), 7);
  await sleep(30);
  a0 = JSON.parse(await ev(SNAP));
  check('C2', '5 连击：单刀多目标 20+20+20+20+24=104 分，倍率 1.2，灶火封顶 10',
    a0.score === 104 && a0.combo === 5 && a0.stats.mult === 1.2 && Math.abs(a0.fire - 10) < 0.05 && a0.items.length === 0 && a0.stats.good === 5,
    { score: a0.score, combo: a0.combo, mult: a0.stats.mult, fire: +a0.fire.toFixed(2), good: a0.stats.good });

  // C3 歪刀：立即消失、仅 -0.5、断连、不追加漏切
  await fresh();
  it = await spawnAt('ribs', 135, 90);
  b0 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(it.x - 10, it.x + it.w + 12, it.y + 3, 6), 7); // 外框内、落刀带上方
  await sleep(60);
  a0 = JSON.parse(await ev(SNAP));
  check('C3', '歪刀 ribs：+10、断连、灶火-0.5、目标立即消失',
    a0.score - b0.score === 10 && a0.combo === 0 && Math.abs((a0.fire - b0.fire) + 0.5) < 0.04 && a0.stats.skew === 1 && a0.items.length === 0,
    { ds: a0.score - b0.score, combo: a0.combo, dfire: +(a0.fire - b0.fire).toFixed(3), stats: { skew: a0.stats.skew, miss: a0.stats.miss }, items: a0.items.length });
  await sleep(420);
  a0 = JSON.parse(await ev(SNAP));
  check('C3b', '歪刀后不再追加漏切（420ms 后 miss 仍为 0）', a0.stats.miss === 0 && a0.stats.skew === 1 && a0.items.length === 0, { stats: a0.stats, items: a0.items.length });

  // C4 一刀划过「外框上方→带」不应误判歪刀
  await fresh();
  it = await spawnAt('leg', 135, 90);
  const br4 = it.bands[0]; // y ≈ 101..111
  await c.stroke([[100, it.y + 3], [127, it.y + 3], [127, br4.y + br4.h + 3]], 12); // 进入外框(上方) 再向下穿过带
  await sleep(50);
  a0 = JSON.parse(await ev(SNAP));
  check('C4', '同一刀先碰外框再滑进红油带 → 判正刀而非歪刀', a0.stats.good === 1 && a0.stats.skew === 0 && a0.score === 20 && a0.items.length === 0, { stats: { good: a0.stats.good, skew: a0.stats.skew }, score: a0.score });

  // C5 在外框上方按下→抬起仍判歪刀一次
  await fresh();
  it = await spawnAt('leg', 135, 90);
  await c.rawMouse('mousePressed', 105, it.y + 3);
  await sleep(15);
  await c.rawMouse('mouseMoved', 130, it.y + 3, { buttons: 1 });
  await sleep(15);
  await c.rawMouse('mouseReleased', 130, it.y + 3);
  await sleep(60);
  a0 = JSON.parse(await ev(SNAP));
  check('C5', '起刀入框未碰带即抬起：歪刀一次、不重复计分', a0.stats.skew === 1 && a0.stats.good === 0 && a0.combo === 0 && a0.score === 10 && a0.items.length === 0, { stats: { good: a0.stats.good, skew: a0.stats.skew }, score: a0.score, items: a0.items.length });

  // C6 漏切（真实下落触底）：-0.7、断连；先切 1 件建立连击
  await fresh();
  it = await spawnAt('leg', 135, 90);
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, it.bands[0].y + 5, 5), 7);
  let pre = JSON.parse(await ev(SNAP));
  await ev(`(()=>{const it=__LW.debug.spawn('leg', 90, {speedMul:1}); it.y=380; return true;})()`);
  const missed = await c.waitFor(`__LW.stats.miss===1`, 2000, 12);
  await sleep(40);
  a0 = JSON.parse(await ev(SNAP));
  check('C6', '漏切（真实下落到竹箕）：灶火-0.7、断连、miss=1、不得分',
    missed && a0.stats.miss === 1 && a0.combo === 0 && a0.stats.maxCombo === 1 && a0.score === pre.score && Math.abs((a0.fire - pre.fire) + 0.7 + 0.035 * (a0.time - pre.time)) < 0.06,
    { stats: a0.stats, combo: a0.combo, dfire: +(a0.fire - pre.fire).toFixed(3), dt: +(a0.time - pre.time).toFixed(2), score: a0.score });

  // C7 轻点不切（对局中只有滑动才切）
  await fresh();
  it = await spawnAt('leg', 135, 90);
  await c.tap(135, 106); // 点在落刀带上
  await sleep(40);
  a0 = JSON.parse(await ev(SNAP));
  check('C7', '轻点目标不触发切刀/得分', a0.score === 0 && a0.stats.good === 0 && a0.items.length === 1 && a0.paused === false, { score: a0.score, items: a0.items.length, paused: a0.paused });

  /* ================= D. 香肠串切 / 保底 / 余料 ================= */
  // D1 自然刷出的首串香肠（t≈12.5，v2 保底）：megaBand 覆盖整串 24×60，任一位置一刀切完5节 → 串切×5
  await ev(`(()=>{__LW.debug.start(); __LW.debug.setTime(12.2); __LW.debug.setFire(4);})()`);
  const gotS = await c.waitFor(`__LW.items.some(i=>i.type==='sausage')`, 1600, 20);
  const sb = JSON.parse(await ev(SNAP_B));
  const sgr = sb.items.find(i => i.type === 'sausage');
  const megaD1 = JSON.parse(await ev(`JSON.stringify((()=>{const i=__LW.items.find(i=>i.type==='sausage'); return i&&i.megaBand? {relX:i.megaBand.relX,relY:i.megaBand.relY,w:i.megaBand.w,h:i.megaBand.h,absY:i.y+i.megaBand.relY}:null;})())`));
  check('D1a', '自然流程 t≈12.5 刷出首串香肠：guarantee=true、速度×0.9、megaBand 覆盖整串 24×60',
    gotS && !!sgr && sgr.guarantee === true && sgr.speedMul === 0.9 && !!megaD1 && megaD1.w === 24 && megaD1.h === 60 && Math.abs(megaD1.absY - sgr.y) < 0.6,
    { time: +sb.time.toFixed(2), item: sgr && { x: +sgr.x.toFixed(1), y: +sgr.y.toFixed(1), guarantee: sgr.guarantee, speedMul: sgr.speedMul }, megaBand: megaD1, sectionBands: sgr.bands.length });
  await c.screenshot('04_first_sausage_guarantee.png');
  const sgrNow = JSON.parse(await ev(`JSON.stringify((()=>{const i=__LW.items.find(i=>i.type==='sausage'); return i?{x:i.x,y:i.y,w:i.w,h:i.h}:null;})())`));
  let beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(sgrNow.x - 12, sgrNow.x + sgrNow.w + 14, sgrNow.y + sgrNow.h * 0.5, 6), 7);
  await sleep(70);
  let aD1 = JSON.parse(await ev(SNAP));
  check('D1b', '首串香肠保底：中段一刀切完5节 → 串切×5、+50、本刀+102、灶火+3.5(5×0.3+5连+1+串切+1)',
    aD1.stats.good === 5 && aD1.combo === 5 && aD1.stats.maxChain === 5 && aD1.score - beforeD1.score === 102 && aD1.items.length === 0 && Math.abs((aD1.fire - beforeD1.fire) - 3.5) < 0.08,
    { ds: aD1.score - beforeD1.score, good: aD1.stats.good, combo: aD1.combo, maxChain: aD1.stats.maxChain, dfire: +(aD1.fire - beforeD1.fire).toFixed(2), items: aD1.items.length });
  check('D1c', '首串保底一刀后整串消失（无余料）', aD1.items.length === 0, { items: aD1.items.length });
  await sleep(460);
  aD1 = JSON.parse(await ev(SNAP));
  check('D1d', '首串保底后 460ms：无追加漏切/歪刀（miss=0、skew=0、目标不残留）', aD1.stats.miss === 0 && aD1.stats.skew === 0 && aD1.items.length === 0,
    { stats: { good: aD1.stats.good, skew: aD1.stats.skew, miss: aD1.stats.miss }, items: aD1.items.length });

  // D1e/D1f 首串保底边界（v2 修复）：划最上第0节 / 最下第4节位置同样切完5节
  let gs;
  for (const [id, off, label] of [['D1e', 6, '最上第0节'], ['D1f', 58, '最下第4节']]) {
    await ev(`(()=>{__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(12); __LW.debug.setFire(4);})()`);
    await sleep(40);
    gs = await spawnAt('sausage', 135, 90, { guarantee: true });
    const bb = JSON.parse(await ev(SNAP));
    await c.stroke(c.hline(gs.x - 12, gs.x + gs.w + 14, gs.y + off, 6), 7);
    await sleep(60);
    const aa = JSON.parse(await ev(SNAP));
    check(id, `首串保底边界：横划${label}(y+${off})同样切完5节 → 串切×5、102、整串消失`,
      aa.stats.good === 5 && aa.stats.maxChain === 5 && aa.score - bb.score === 102 && aa.items.length === 0 && aa.stats.miss === 0 && aa.stats.skew === 0,
      { good: aa.stats.good, maxChain: aa.stats.maxChain, ds: aa.score - bb.score, items: aa.items.length, stats: { skew: aa.stats.skew, miss: aa.stats.miss } });
  }

  // D2 非保底香肠：同刀只切 1 节 → 余料落出仅一次漏切
  await fresh();
  gs = await spawnAt('sausage', 135, 90, { speedMul: 0 });
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(gs.x - 12, gs.x + gs.w + 14, gs.y + 6, 6), 7);
  await sleep(50);
  aD1 = JSON.parse(await ev(SNAP));
  pre = aD1;
  await ev(`(()=>{const i=__LW.items[0]; i.y=__LW.config.FLOOR_Y - i.h + 1; return true;})()`);
  await sleep(430);
  aD1 = JSON.parse(await ev(SNAP));
  check('D2', '非保底香肠同刀切1节(+10)：剩余落出只算 1 次漏切 -0.7，不追加歪刀',
    aD1.stats.miss === 1 && aD1.stats.skew === 0 && aD1.stats.good === 1 && aD1.score === 10 && aD1.items.length === 0 && Math.abs((aD1.fire - pre.fire) + 0.7 + 0.035 * (aD1.time - pre.time)) < 0.08,
    { stats: aD1.stats, score: aD1.score, dfire: +(aD1.fire - pre.fire).toFixed(3), dt: +(aD1.time - pre.time).toFixed(2) });

  // D3 非保底香肠：同刀竖切 2 节 → 2 节正刀但无串切；剩余落出仍只 1 次漏切
  await fresh();
  gs = await spawnAt('sausage', 135, 90);
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.vline(gs.x + gs.w / 2, gs.y + 6, gs.y + 18, 5), 9);
  await sleep(50);
  aD1 = JSON.parse(await ev(SNAP));
  const mid3 = aD1;
  await ev(`(()=>{const i=__LW.items[0]; i.y=__LW.config.FLOOR_Y - i.h + 1; return true;})()`);
  await sleep(430);
  aD1 = JSON.parse(await ev(SNAP));
  check('D3', '非保底香肠同刀切2节：good=2、无串切(仅20分)、剩余落出仅1次漏切',
    mid3.stats.good === 2 && mid3.score - beforeD1.score === 20 && mid3.stats.maxChain === 2 && mid3.items[0].remaining === 3 && aD1.stats.miss === 1 && aD1.stats.skew === 0 && aD1.items.length === 0,
    { good: mid3.stats.good, maxChain: mid3.stats.maxChain, ds: mid3.score - beforeD1.score, missAfter: aD1.stats.miss, skew: aD1.stats.skew });

  // D4 非保底香肠竖切全部 5 节：串切×5，得分 10+10+10+10+12 +50 = 102
  await fresh();
  gs = await spawnAt('sausage', 135, 90);
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.vline(gs.x + gs.w / 2, gs.y + gs.h - 3, gs.y + 3, 9), 8);
  await sleep(60);
  aD1 = JSON.parse(await ev(SNAP));
  check('D4', '香肠串同刀竖切 5 节：串切×5、+50 固定奖、总计 102 分、目标消失',
    aD1.stats.good === 5 && aD1.stats.maxChain === 5 && aD1.score - beforeD1.score === 102 && aD1.combo === 5 && aD1.items.length === 0,
    { ds: aD1.score - beforeD1.score, good: aD1.stats.good, maxChain: aD1.stats.maxChain, combo: aD1.combo, items: aD1.items.length, dfire: +(aD1.fire - beforeD1.fire).toFixed(2) });

  // D5 香肠歪刀：+5、-0.5、消失、不追加漏切
  await fresh();
  gs = await spawnAt('sausage', 135, 90);
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(gs.x - 10, gs.x + gs.w + 12, gs.y + 1, 6), 7); // 外框顶边，未碰任何节带
  await sleep(60);
  aD1 = JSON.parse(await ev(SNAP));
  await sleep(320);
  const aD1b = JSON.parse(await ev(SNAP));
  check('D5', '香肠串歪刀：+5、灶火-0.5、目标消失、不追加漏切',
    aD1.score - beforeD1.score === 5 && Math.abs((aD1.fire - beforeD1.fire) + 0.5) < 0.05 && aD1.stats.skew === 1 && aD1.items.length === 0 && aD1b.stats.miss === 0 && aD1.combo === 0,
    { ds: aD1.score - beforeD1.score, dfire: +(aD1.fire - beforeD1.fire).toFixed(3), stats: aD1.stats, items: aD1.items.length, missLater: aD1b.stats.miss });

  // D6 非保底香肠同刀切 3 节（尾段）即串切 → 剩余 2 节免漏切
  await fresh();
  gs = await spawnAt('sausage', 135, 90);
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.vline(gs.x + gs.w / 2, gs.y + 58, gs.y + 26, 7), 8);
  await sleep(60);
  aD1 = JSON.parse(await ev(SNAP_B));
  const rem6 = aD1.items.find(i => i.type === 'sausage');
  const sc6 = aD1.score - beforeD1.score;
  await ev(`(()=>{const i=__LW.items.find(i=>i.type==='sausage'); if(i) i.y=__LW.config.FLOOR_Y - i.h + 1; return true;})()`);
  await sleep(430);
  const aD1e = JSON.parse(await ev(SNAP));
  check('D6', '非保底香肠同刀切3节即串切：+50、剩余2节 chainExempt、落出免漏切',
    aD1.stats.good === 3 && aD1.stats.maxChain === 3 && sc6 === 80 && rem6 && rem6.remaining === 2 && rem6.chainExempt === true && aD1e.stats.miss === 0 && aD1e.items.length === 0,
    { good: aD1.stats.good, maxChain: aD1.stats.maxChain, ds: sc6, remaining: rem6 && rem6.remaining, chainExempt: rem6 && rem6.chainExempt, missAfter: aD1e.stats.miss });

  // D7（v2 回归）香肠切掉中段后再划过已切空中段：外框仅按剩余节判定 → 不判歪刀
  await fresh();
  gs = await spawnAt('sausage', 135, 90);
  const d7b2 = gs.bands[2];
  await c.stroke(c.hline(d7b2.x - 4, d7b2.x + d7b2.w + 4, d7b2.y + d7b2.h / 2, 5), 8);
  await sleep(50);
  const d7mid = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(gs.x - 10, gs.x + gs.w + 12, gs.y + 30, 6), 8);
  await sleep(60);
  const d7after = JSON.parse(await ev(SNAP));
  check('D7', '香肠已切空的中段再划过：不判歪刀、不得分、剩余4节仍在',
    d7mid.stats.good === 1 && d7after.stats.good === 1 && d7after.stats.skew === 0 && d7after.stats.miss === 0 && d7after.score === d7mid.score && d7after.items.length === 1 && d7after.items[0].remaining === 4,
    { mid: { good: d7mid.stats.good, skew: d7mid.stats.skew }, after: { good: d7after.stats.good, skew: d7after.stats.skew, miss: d7after.stats.miss }, score: d7after.score, remaining: d7after.items[0] && d7after.items[0].remaining });

  /* ================= E. 一刀流 / 78s 冲刺 ================= */
  await fresh({ time: 5 });
  for (let i = 0; i < 20; i++) await spawnAt('leg', 135, 90);
  beforeD1 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(100, 172, 106, 7), 7);
  await sleep(40);
  aD1 = JSON.parse(await ev(SNAP));
  const flowInfo = { combo: aD1.combo, score: aD1.score, flowIn: +(aD1.stats.flowUntil - aD1.time).toFixed(2), fire: +aD1.fire.toFixed(2), maxCombo: aD1.stats.maxCombo };
  check('E1', '20 连击触发一刀流：20 刀累计 536 分、flowUntil≈+3s、灶火封顶10',
    aD1.combo === 20 && aD1.score === 536 && aD1.stats.flowUntil - aD1.time > 2.4 && aD1.stats.flowUntil - aD1.time < 3.05 && Math.abs(aD1.fire - 10) < 0.05,
    flowInfo);

  // 一刀流中得分 ×1.5：combo21 mult=1.8 → 20*1.8*1.5=54
  it = await spawnAt('leg', 135, 90);
  let bE = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, it.bands[0].y + 5, 5), 7);
  await sleep(40);
  let aE = JSON.parse(await ev(SNAP));
  check('E1b', '一刀流期间得分 ×1.5（20×1.8×1.5=54）', aE.score - bE.score === 54, { ds: aE.score - bE.score, combo: aE.combo, mult: aE.stats.mult });

  // 一刀流缓速：同阶段对比 普通 vs 一刀流 下落速度（用游戏内时间 S.time 计，剔除顿帧）
  const measureFall = async () => {
    await ev(`__LW.debug.clearItems()`);
    await ev(`__LW.debug.spawn('leg', 60, {speedMul:1, y:20})`);
    await sleep(120);
    const q1 = JSON.parse(await ev(`JSON.stringify({t:__LW.time, y:__LW.items[0].y})`));
    await sleep(450);
    const q2 = JSON.parse(await ev(`JSON.stringify({t:__LW.time, y:__LW.items[0].y})`));
    return (q2.y - q1.y) / (q2.t - q1.t);
  };
  await fresh({ time: 5 });
  const vNormal = await measureFall();
  await fresh({ time: 5 });
  for (let i = 0; i < 20; i++) await spawnAt('leg', 135, 90);
  await c.stroke(c.hline(100, 172, 106, 7), 7);
  await sleep(120);
  const vFlow = await measureFall();
  check('E1c', '一刀流期间下落速度×0.72（普通 vs 一刀流同阶段实测比值 0.64–0.80）', vNormal > 30 && vFlow / vNormal >= 0.64 && vFlow / vNormal <= 0.80,
    { normalPxPerSec: +vNormal.toFixed(1), flowPxPerSec: +vFlow.toFixed(1), ratio: +(vFlow / vNormal).toFixed(3), expected: 0.72 });

  // 一刀流结束后得分回落：等 flow 结束
  await c.waitFor(`__LW.time > __LW.stats.flowUntil + 0.08`, 4000, 40);
  await ev(`__LW.debug.clearItems()`);
  it = await spawnAt('leg', 135, 90);
  bE = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, it.bands[0].y + 5, 5), 7);
  await sleep(40);
  aE = JSON.parse(await ev(SNAP));
  check('E1d', '一刀流结束后（>3s）倍率回落为 20×1.8=36', aE.score - bE.score === 36 && aE.stats.flowUntil < aE.time, { ds: aE.score - bE.score, combo: aE.combo, mult: aE.stats.mult });

  // E2 78s 冲刺 ×1.25
  await fresh({ time: 78.4 });
  it = await spawnAt('leg', 135, 90);
  bE = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, it.bands[0].y + 5, 5), 7);
  await sleep(40);
  aE = JSON.parse(await ev(SNAP));
  check('E2', '78s 收摊冲刺：得分×1.25（20→25）、stats.sprint=true', aE.score - bE.score === 25 && aE.stats.sprint === true, { ds: aE.score - bE.score, sprint: aE.stats.sprint, time: +aE.time.toFixed(2) });
  await c.screenshot('05_sprint_78s.png');

  // E3 冲刺与一刀流叠乘 + 20 连击（78.2s 起）
  await fresh({ time: 78.2 });
  for (let i = 0; i < 20; i++) await spawnAt('leg', 135, 90);
  await c.stroke(c.hline(100, 172, 106, 7), 7);
  await sleep(30);
  await ev(`__LW.debug.clearItems()`);
  aE = JSON.parse(await ev(SNAP));
  it = await spawnAt('leg', 135, 90);
  bE = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(it.bands[0].x - 10, it.bands[0].x + it.bands[0].w + 12, it.bands[0].y + 5, 5), 7);
  await sleep(40);
  const aE2 = JSON.parse(await ev(SNAP));
  check('E3', '冲刺+一刀流叠乘：20×1.8×1.5×1.25=67.5→68；冲刺段20连击累计 670',
    aE.score === 670 && aE2.score - bE.score === 68 && aE.stats.sprint === true,
    { sprint20Score: aE.score, nextGain: aE2.score - bE.score, sprint: aE2.stats.sprint, flowIn: +(aE2.stats.flowUntil - aE2.time).toFixed(2) });
  await c.screenshot('06_flow_sprint.png');

  /* ================= F. 暂停 / 失焦 / 自动暂停 ================= */
  await fresh({ time: 2 });
  await spawnAt('leg', 135, 200);
  await sleep(120);
  let p1 = JSON.parse(await ev(SNAP));
  await c.tap(240, 22); // 暂停热区中心 (218..262 × 0..44)，视觉按钮 228..252×10..34
  await sleep(100);
  let p2 = JSON.parse(await ev(SNAP_B));
  await sleep(420);
  let p3 = JSON.parse(await ev(SNAP_B));
  check('F1', '暂停按钮：进入暂停、时间/目标位置冻结（无时间流逝）', p2.paused === true && p3.paused === true && p3.time === p2.time && Math.abs(p3.items[0].y - p2.items[0].y) < 0.001,
    { paused: p2.paused, timeFrozen: p3.time === p2.time, yFrozen: p3.items[0].y === p2.items[0].y });
  await c.screenshot('07_pause.png');
  // 暂停中轻点空白处：不恢复；暂停中滑动：不切、不计分
  await c.tap(135, 420);
  await sleep(60);
  let p4 = JSON.parse(await ev(SNAP));
  await c.stroke(c.hline(100, 172, 200 + 11, 6), 8);
  await sleep(60);
  let p5 = JSON.parse(await ev(SNAP));
  check('F2', '暂停中：点空白不恢复、滑动不切/不产生刀光/不改分', p4.paused === true && p5.paused === true && p5.score === p4.score && p5.stats.good === 0 && p5.items.length === 1,
    { pausedAfterTap: p4.paused, pausedAfterSwipe: p5.paused, score: p5.score, good: p5.stats.good });
  // 继续按钮：热区中心 (135,238)
  await c.tap(135, 238);
  await sleep(60);
  let p6 = JSON.parse(await ev(SNAP));
  await sleep(360);
  let p7 = JSON.parse(await ev(SNAP));
  check('F3', '点「继续」恢复：时间继续走、无时间跳跃惩罚、暂停期间不计时', p6.paused === false && p7.time > p6.time + 0.25 && (p7.time - p3.time) < 0.75,
    { paused: p6.paused, dtAfterResume: +(p7.time - p6.time).toFixed(2), timeSincePauseStart: +(p7.time - p3.time).toFixed(2) });

  // 暂停按钮扩展热区：点视觉按钮外侧但在 44×44 热区内仍应暂停
  await fresh({ time: 2 });
  await c.tap(220, 4); // 热区内 (x∈218..262, y∈0..44)，视觉按钮外 (x<228 或 y<10)
  await sleep(80);
  let ph = JSON.parse(await ev(SNAP));
  check('F4', '暂停热区≥44×44：点视觉按钮外沿(220,4)仍暂停', ph.paused === true, { paused: ph.paused });
  await c.tap(135, 238); await sleep(60);
  await c.tap(205, 22); // 热区外 (x<218)
  await sleep(60);
  let ph2 = JSON.parse(await ev(SNAP));
  await c.tap(250, 48); // 热区下方 (y>44)
  await sleep(60);
  let ph3 = JSON.parse(await ev(SNAP));
  check('F5', '暂停热区外(205,22)/(250,48)不误触发暂停', ph2.paused === false && ph3.paused === false, { afterX205: ph2.paused, afterY48: ph3.paused });

  // 失焦自动暂停 + 不自动恢复
  await fresh({ time: 2 });
  await sleep(220);
  await ev(`window.dispatchEvent(new Event('blur'))`);
  await sleep(100);
  let b1 = JSON.parse(await ev(SNAP));
  await sleep(420);
  let b2 = JSON.parse(await ev(SNAP));
  await c.screenshot('08_auto_pause_blur.png');
  check('F6', '失焦(blur)自动暂停：时间冻结且不会自动恢复', b1.paused === true && b2.paused === true && b2.time === b1.time, { paused: b1.paused, stillPausedAfter420ms: b2.paused, timeFrozen: b2.time === b1.time });
  await c.tap(135, 238);
  await sleep(60);
  let b3 = JSON.parse(await ev(SNAP));
  await sleep(320);
  let b4 = JSON.parse(await ev(SNAP));
  check('F6b', '自动暂停后点「继续」才恢复（无自动恢复）', b3.paused === false && b4.time > b3.time + 0.2, { paused: b3.paused, dt: +(b4.time - b3.time).toFixed(2) });

  // visibilitychange(hidden)
  await fresh({ time: 2 });
  await sleep(200);
  await ev(`(()=>{Object.defineProperty(document,'hidden',{get:()=>true, configurable:true}); document.dispatchEvent(new Event('visibilitychange')); return true;})()`);
  await sleep(120);
  let v1 = JSON.parse(await ev(SNAP));
  await sleep(320);
  let v2 = JSON.parse(await ev(SNAP));
  await ev(`(()=>{try{delete document.hidden;}catch(e){} return true;})()`);
  check('F7', '切后台(visibilitychange hidden)自动暂停且冻结时间', v1.paused === true && v2.paused === true && v2.time === v1.time, { paused: v1.paused, frozen: v2.time === v1.time });
  await c.tap(135, 238); await sleep(120);

  /* ================= G. 结算 / 评级 / 重开 / 标题 ================= */
  await fresh();
  await ev(`(()=>{__LW.debug.setScore(1500); __LW.debug.end(false); return true;})()`);
  await sleep(80);
  let r = JSON.parse(await ev(SNAP));
  check('G1', '1500 分结算：B档腊味熟手、离 A 档差 1300 分、新纪录入 best', r.state === 'result' && r.result.grade === 'B' && r.result.gradeName === '腊味熟手' && /还差 1300 分/.test(r.result.gapText) && /A/.test(r.result.gapText) && r.result.isNew === true && r.result.best === 1500,
    { grade: r.result.grade, name: r.result.gradeName, gap: r.result.gapText, isNew: r.result.isNew, best: r.result.best });
  await c.screenshot('09_result_B_1500.png');
  // 结算页滑动不触发任何玩法
  let rb = JSON.parse(await ev(SNAP_B));
  await c.stroke(c.hline(40, 230, 300, 6), 8);
  await sleep(60);
  let ra = JSON.parse(await ev(SNAP));
  check('G2', '结算页滑动不切/不改结果/不误触', ra.state === 'result' && ra.score === rb.score && ra.result.grade === rb.result.grade, { state: ra.state, score: ra.score });
  // 1 次点击「再来一刀」重开：测点击→可操作延迟
  {
    await c.rawMouse('mousePressed', 135, 350);
    await sleep(25);
    const t0 = Date.now();
    await c.rawMouse('mouseReleased', 135, 350);
    let lat = null; let rr = null;
    for (let k = 0; k < 40; k++) {
      const cur = JSON.parse(await ev(SNAP));
      if (cur.state === 'play') { lat = Date.now() - t0; rr = cur; break; }
      await sleep(4);
    }
    await sleep(80);
    if (!rr) rr = JSON.parse(await ev(SNAP));
    check('G3', '结算页「再来一刀」：1 次点击即重开（score=0、combo=0、灶火8、time<0.3、延迟≤120ms）',
      rr.state === 'play' && rr.score === 0 && rr.combo === 0 && Math.abs(rr.fire - 8) < 0.15 && rr.time < 0.3 && lat != null && lat <= 120,
      { state: rr.state, score: rr.score, fire: +rr.fire.toFixed(2), time: +rr.time.toFixed(2), oneTapLatencyMs: lat });
  }
  // 评级边界表
  const gradeTable = [];
  for (const sc of [0, 999, 1000, 2799, 2800, 4499, 4500, 9999]) {
    await fresh();
    await ev(`(()=>{__LW.debug.setScore(${sc}); __LW.debug.end(false); return true;})()`);
    await sleep(35);
    const rr = JSON.parse(await ev(SNAP));
    gradeTable.push({ score: sc, grade: rr.result.grade, name: rr.result.gradeName, gap: rr.result.gapText, ext: rr.result.extinguished });
  }
  const gt = Object.fromEntries(gradeTable.map(x => [x.score, x]));
  const gradeOk = gt[0].grade === 'C' && /还差 1000 分/.test(gt[0].gap)
    && gt[999].grade === 'C' && /还差 1 分/.test(gt[999].gap)
    && gt[1000].grade === 'B' && /还差 1800 分/.test(gt[1000].gap)
    && gt[2799].grade === 'B' && /还差 1 分/.test(gt[2799].gap)
    && gt[2800].grade === 'A' && /还差 1700 分/.test(gt[2800].gap)
    && gt[4499].grade === 'A' && /还差 1 分/.test(gt[4499].gap)
    && gt[4500].grade === 'S' && /已封刀/.test(gt[4500].gap)
    && gt[9999].grade === 'S' && /已封刀/.test(gt[9999].gap);
  check('G4', '评级边界 S≥4500 / A≥2800 / B≥1000 / C，且各档「离下一档差 N 分」正确', gradeOk, gradeTable);

  // 自然衰减熄火：熄火打烊 + C学徒 + gap 基于分数
  await fresh();
  await ev(`(()=>{__LW.debug.setScore(1200); __LW.debug.setFire(0.001); return true;})()`);
  await sleep(280);
  r = JSON.parse(await ev(SNAP));
  check('G5', '灶火自然耗尽：熄火打烊印章 + 评级C学徒 + 分数离A档差1600分 + 正刀率显示—(null)', r.state === 'result' && r.result.extinguished === true && r.result.grade === 'C' && r.result.gradeName === '学徒' && /分数离 A 档/.test(r.result.gapText) && /还差 1600 分/.test(r.result.gapText) && r.result.accuracy === null,
    { extinguished: r.result.extinguished, grade: r.result.grade, name: r.result.gradeName, gap: r.result.gapText, score: r.result.score, accuracy: r.result.accuracy });
  await c.screenshot('10_result_extinguish.png');

  // 歪刀导致灶火≤0 的熄火路径（GDD §4：灶火≤0 立即熄火；§9：印章显示熄火打烊+评级）
  await fresh();
  await ev(`(()=>{__LW.debug.setScore(1500); __LW.debug.setFire(0.2); return true;})()`);
  it = await spawnAt('ribs', 135, 90);
  const exBefore = c.exceptions.length;
  await c.stroke(c.hline(it.x - 10, it.x + it.w + 12, it.y + 3, 6), 7);
  await sleep(80);
  let ex1 = JSON.parse(await ev(SNAP));
  const exNew = c.exceptions.slice(exBefore);
  check('G6', '歪刀把灶火打到 0：熄火打烊 + 评级C学徒 + 分数离A档差1290分', ex1.state === 'result' && ex1.result && ex1.result.extinguished === true && ex1.result.grade === 'C' && ex1.result.gradeName === '学徒' && /分数离 A 档/.test(ex1.result.gapText) && /还差 1290 分/.test(ex1.result.gapText),
    { state: ex1.state, extinguished: ex1.result && ex1.result.extinguished, grade: ex1.result && ex1.result.grade, name: ex1.result && ex1.result.gradeName, score: ex1.result && ex1.result.score, gap: ex1.result && ex1.result.gapText });
  check('G6b', '把灶火打到 0 的那一刀不抛未捕获异常（onMove 空 stroke 保护）', exNew.length === 0,
    { newExceptions: exNew.map(x => String(x).split('\n')[0]) });
  await c.screenshot('11_result_skew_extinguish.png');

  // 漏切导致灶火≤0 的熄火路径
  await fresh();
  await ev(`(()=>{__LW.debug.setScore(1500); __LW.debug.setFire(0.2); return true;})()`);
  await ev(`(()=>{const i=__LW.debug.spawn('leg', 135, {speedMul:1}); i.y=__LW.config.FLOOR_Y - i.h - 4; return true;})()`);
  await sleep(420);
  let ex2 = JSON.parse(await ev(SNAP));
  check('G7', '漏切把灶火打到 0：熄火打烊 + 评级C学徒 + 分数离A档差1300分', ex2.state === 'result' && ex2.result && ex2.result.extinguished === true && ex2.result.grade === 'C' && ex2.result.gradeName === '学徒' && /分数离 A 档/.test(ex2.result.gapText) && /还差 1300 分/.test(ex2.result.gapText),
    { state: ex2.state, extinguished: ex2.result && ex2.result.extinguished, grade: ex2.result && ex2.result.grade, name: ex2.result && ex2.result.gradeName, score: ex2.result && ex2.result.score, gap: ex2.result && ex2.result.gapText });

  // G9 高分熄火文案：不再显示跨档「离 S 档…」
  await fresh();
  await ev(`(()=>{__LW.debug.setScore(5000); __LW.debug.setFire(0.005); return true;})()`);
  await sleep(280);
  const ex3 = JSON.parse(await ev(SNAP));
  check('G9', '高分熄火(5000分)：强制C档 + gap「分数已达 A 档线 · 熄火定级 C」且不显示跨档', ex3.state === 'result' && ex3.result.extinguished === true && ex3.result.grade === 'C' && /分数已达 A 档线/.test(ex3.result.gapText) && !/离 S 档/.test(ex3.result.gapText),
    { extinguished: ex3.result.extinguished, grade: ex3.result.grade, gap: ex3.result.gapText, score: ex3.result.score });

  // 回标题 + 热区尺寸
  await fresh();
  await ev(`__LW.debug.end(false)`);
  await sleep(60);
  await c.tap(135, 417); // CFG.UI.toTitle 中心
  await sleep(80);
  let tt = JSON.parse(await ev(SNAP));
  check('G8', '结算页「回标题」可点击并回到标题页', tt.state === 'title', { state: tt.state });
  const ui = await ev(`JSON.parse(JSON.stringify(__LW.config.UI))`);
  const rectCheck = Object.entries(ui).map(([k, v]) => ({ k, w: v.w, h: v.h, ok: v.w >= 44 && v.h >= 44 }));
  const badRects = rectCheck.filter(x => !x.ok);
  check('H1', '全部可点按钮热区 ≥44×44 逻辑px', badRects.length === 0, { rects: rectCheck, bad: badRects });
  const bottomZone = Object.entries(ui).filter(([, v]) => v.y + v.h > 440).map(([k]) => k);
  check('H2', '底部 40px 拇指安全区(440–480)内无交互按钮', bottomZone.length === 0, { bottomZone });
  const hitOk = await c.tap(36, 322); // start 热区左上边缘
  await sleep(80);
  let st2 = JSON.parse(await ev(SNAP));
  check('H3', '开灶按钮热区边缘(36,322)可触发开局', st2.state === 'play', { state: st2.state });

  // 音效开关持久化（标题页 & 暂停页）
  await c.tap(135, 238); await sleep(60); // 可能无关
  await ev(`__LW.debug.title()`); await sleep(80);
  let m0 = JSON.parse(await ev(SNAP));
  await c.tap(246, 24); // CFG.UI.soundTitle 中心 (222..270 × 0..48)
  await sleep(80);
  let m1 = JSON.parse(await ev(SNAP));
  let ls1 = await ev(`localStorage.getItem('larouxiangchou:muted')`);
  await c.reload();
  let m2 = JSON.parse(await ev(SNAP));
  check('H4', '音效开关：标题页点击切静音并写入 localStorage，刷新后保持', m0.muted === false && m1.muted === true && ls1 === '1' && m2.muted === true && m2.state === 'title',
    { initialMuted: m0.muted, afterTap: m1.muted, storageKey: ls1, afterReload: m2.muted });
  await c.tap(246, 24); await sleep(60);
  let m3 = JSON.parse(await ev(SNAP));
  await c.reload();
  let m4 = JSON.parse(await ev(SNAP));
  check('H5', '再次点击恢复音效并持久化（刷新后 muted=false）', m3.muted === false && m4.muted === false && await ev(`localStorage.getItem('larouxiangchou:muted')`) === '0',
    { afterTap: m3.muted, afterReload: m4.muted, storage: await ev(`localStorage.getItem('larouxiangchou:muted')`) });
  // 暂停页音效开关
  await c.tap(135, 356); await sleep(120); // 开灶
  await c.tap(240, 22); await sleep(80);
  let pm0 = JSON.parse(await ev(SNAP));
  await c.tap(246, 24); await sleep(80);
  let pm1 = JSON.parse(await ev(SNAP));
  check('H6', '暂停页音效开关：可切换静音且不误恢复/不误暂停', pm0.paused === true && pm0.muted === false && pm1.paused === true && pm1.muted === true, { paused0: pm0.paused, muted0: pm0.muted, paused1: pm1.paused, muted1: pm1.muted });
  await c.tap(246, 24); await sleep(60); // 恢复音效
  await c.tap(135, 238); await sleep(60); // 继续
  await ev(`__LW.debug.title()`); await sleep(80);
  // 最高分持久化
  let bestLs = await ev(`localStorage.getItem('larouxiangchou:best')`);
  await c.reload();
  let bestAfter = await ev(`({best:__LW.best, ls:localStorage.getItem('larouxiangchou:best')})`);
  check('H7', '本机最高分：结算写入 localStorage 且刷新后保持（≥1500 来自 G1）', Number(bestLs) >= 1500 && bestAfter.best >= 1500 && Number(bestAfter.ls) >= 1500, { beforeReload: bestLs, after: bestAfter });

  /* ================= I. HUD 区不切 ================= */
  await fresh();
  await ev(`__LW.debug.spawn('leg', 135, {speedMul:0, y:5})`); // 目标 y=71，落刀带 y≈82..92
  await sleep(40);
  let hb = JSON.parse(await ev(SNAP));
  // 起手在 HUD (30,40)，滑到落刀带高度再横扫
  await c.rawMouse('mousePressed', 30, 40);
  await sleep(15);
  await c.rawMouse('mouseMoved', 30, 85, { buttons: 1 }); await sleep(10);
  for (let x = 50; x <= 250; x += 25) { await c.rawMouse('mouseMoved', x, 85, { buttons: 1 }); await sleep(8); }
  await c.rawMouse('mouseReleased', 250, 85);
  await sleep(60);
  let ha = JSON.parse(await ev(SNAP));
  check('I1', '起手在 HUD 区(y<64)滑到落刀带高度横扫：不产生刀光、不切、不得分', ha.score === hb.score && ha.stats.good === 0 && ha.stats.skew === 0 && ha.items.length === 1 && ha.combo === 0,
    { score: ha.score, good: ha.stats.good, skew: ha.stats.skew, items: ha.items.length });
  // 同一目标，起手在主玩法区横扫：应正刀
  await c.stroke(c.hline(30, 250, 86, 8), 8);
  await sleep(50);
  let ha2 = JSON.parse(await ev(SNAP));
  check('I2', '同一目标起手在玩法区(y≥72)横扫落刀带：正刀得分', ha2.stats.good === 1 && ha2.score === 20 && ha2.items.length === 0, { good: ha2.stats.good, score: ha2.score });

  // I3 不切时同屏目标数上限（自然刷怪 15s 不操作）
  await ev(`(()=>{__LW.debug.start(); return true;})()`);
  let maxIdle = 0; const idleSamples = [];
  const ti0 = Date.now();
  while (Date.now() - ti0 < 15000) {
    const q = JSON.parse(await ev(`JSON.stringify({n:__LW.items.length, st:__LW.state})`));
    if (q.st !== 'play') break;
    if (q.n > maxIdle) maxIdle = q.n;
    idleSamples.push(q.n);
    await sleep(200);
  }
  const idleEnd = JSON.parse(await ev(SNAP));
  check('I3', '不切时同屏目标数上限为 3（自然刷怪 15s 不操作观察）', maxIdle === 3 && idleSamples.every(n => n <= 3), { maxIdle, samples: idleSamples.length, inGameTime: +idleEnd.time.toFixed(1), misses: idleEnd.stats.miss, itemsAtEnd: idleEnd.items.length });
  await ev(`__LW.debug.title()`); await sleep(60);

  /* ================= J. 真机触控事件路径（touch） ================= */
  try {
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await c.reload();
    await c.refreshRect();
    const p = c.toClient(135, 356);
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
    await sleep(40);
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(120);
    let ts = JSON.parse(await ev(SNAP));
    check('J1', '触摸事件路径：touchStart/touchEnd 点「开灶」可开局', ts.state === 'play', { state: ts.state });
    // 触摸滑动切首件
    const t1 = await c.waitFor(`__LW.items.some(i=>i.first)`, 1800, 20);
    const sb2 = JSON.parse(await ev(SNAP_B));
    const fit = sb2.items.find(i => i.first);
    if (t1 && fit) {
      const by = fit.bands[0].y + fit.bands[0].h / 2;
      const pts = []; for (let i = 0; i <= 6; i++) pts.push([fit.bands[0].x - 10 + (fit.bands[0].w + 20) * i / 6, by]);
      let cp = c.toClient(pts[0][0], pts[0][1]);
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cp.x, y: cp.y, id: 1 }] });
      await sleep(12);
      for (let i = 1; i < pts.length; i++) {
        cp = c.toClient(pts[i][0], pts[i][1]);
        await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cp.x, y: cp.y, id: 1 }] });
        await sleep(10);
      }
      await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(80);
      const ta = JSON.parse(await ev(SNAP));
      check('J2', '触摸滑动切首件：正刀 +20、good=1', ta.stats.good === 1 && ta.score >= 20 && ta.combo >= 1, { good: ta.stats.good, score: ta.score, combo: ta.combo });
    } else {
      check('J2', '触摸滑动切首件：正刀 +20、good=1', false, { reachedItem: t1, hasItem: !!fit }, 'P2');
    }
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await c.reload(); await c.refreshRect();
  } catch (e) {
    check('J1', '触摸事件路径测试', false, { error: String(e) }, 'P2');
  }

  /* ================= K. 视口适配（360×780 / 270×480 / 390×844 / 360×800） ================= */
  await ev(`__LW.debug.title()`); await sleep(60);
  const vps = [];
  for (const [w, h] of [[360, 780], [270, 480], [390, 844], [360, 800]]) {
    const rc = await c.setViewport(w, h, 1, true);
    await sleep(200);
    const info = await ev(`(()=>{const r=document.getElementById('stage').getBoundingClientRect(); const cs=getComputedStyle(document.getElementById('viewport')); return {x:r.x,y:r.y,w:r.width,h:r.height,iw:innerWidth,ih:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,padT:cs.paddingTop,padB:cs.paddingBottom,scale:+(r.width/270).toFixed(3),fitW:+(r.width/innerWidth*100).toFixed(1),fitH:+(r.height/innerHeight*100).toFixed(1)};})()`);
    const inside = info.x >= -0.5 && info.y >= -0.5 && info.x + info.w <= info.iw + 0.5 && info.y + info.h <= info.ih + 0.5;
    const noScroll = info.sw <= info.iw && info.sh <= info.ih;
    const expS = Math.min(w / 270, h / 480, 2.2);
    const expW = 270 * expS, expH = 480 * expS;
    const sizeOk = Math.abs(info.w - expW) < 0.6 && Math.abs(info.h - expH) < 0.6;
    const fills = info.fitW >= 99.5 || info.fitH >= 99.5;
    vps.push({ vp: w + 'x' + h, ...info, expW, expH, sizeOk, fills, inside, noScroll, pauseHitPx: +(44 * info.scale).toFixed(1), minFontCssPx: +(8 * info.scale).toFixed(1) });
    if (w === 360 && h === 780) await c.screenshot('12_vp_360x780.png');
    if (w === 270 && h === 480) await c.screenshot('13_vp_270x480.png');
    if (w === 390 && h === 844) await c.screenshot('14_vp_390x844.png');
    check('K' + vps.length, `视口 ${w}×${h} 竖屏：连续缩放铺满一个方向（期望 ${expW.toFixed(1)}×${expH.toFixed(1)}）、完整可见、不溢出、不滚动`, inside && noScroll && sizeOk && fills && info.iw === w && info.ih === h,
      { canvas: `${info.w.toFixed(1)}×${info.h.toFixed(1)} @(${info.x.toFixed(1)},${info.y.toFixed(1)})`, expect: `${expW.toFixed(1)}×${expH.toFixed(1)}`, scale: info.scale, fitW: info.fitW + '%', fitH: info.fitH + '%', scroll: `${info.sw}×${info.sh}`, pauseHitPx: +(44 * info.scale).toFixed(1), minFontCssPx: +(8 * info.scale).toFixed(1) });
  }
  note('K5', '连续缩放 v2 实测：' + JSON.stringify(vps.map(v => ({ vp: v.vp, canvas: `${v.w.toFixed(1)}×${v.h.toFixed(1)}`, scale: v.scale, fitW: v.fitW + '%', fitH: v.fitH + '%', pauseHitPx: v.pauseHitPx, minFontCssPx: v.minFontCssPx }))));
  await c.setViewport(540, 960, 1, false);
  await c.reload(); await c.refreshRect();

  /* ================= L. 90 秒完整一局（实时真玩机器人） ================= */
  // 先清 localStorage 里最高分由本局来测
  await ev(`(()=>{try{localStorage.removeItem('larouxiangchou:best');}catch(e){} return true;})()`);
  await c.reload(); await c.refreshRect();
  await c.tap(135, 356);
  await c.waitFor(`__LW.state==='play'`, 600);
  const runStart = Date.now();
  let firstCutTime = null, firstCutWall = null;
  let lastSig = '', lastEvTime = null, lastEvWall = null;
  let maxGap10 = 0, maxGapAll = 0;
  let maxGap10At = 0, maxGapAllAt = 0;
  let maxOnScreen = 0, maxCombo = 0, minFire = 99, chainCount = 0, flowSeen = false, sprintSeen = false, maxChain = 0;
  let strokes = 0, wasted = 0, missSeen = 0, skewSeen = 0;
  let lastEmptySince = null, longestEmpty = 0, longestEmptyAt = 0;
  let firstTenEvents = [];
  const bigGaps = [];
  const typesCut = new Set();
  let midShot = false, midShot2 = false, end = null;
  let pollCount = 0;
  while (Date.now() - runStart < 102000) {
    let sn;
    try { sn = JSON.parse(await ev(SNAP_B)); } catch (e) { break; }
    if (sn.state !== 'play') { end = sn; break; }
    pollCount++;
    const fireT = sn.time;
    const sig = sn.score + '|' + sn.stats.good + '|' + sn.stats.skew + '|' + sn.stats.miss;
    if (sig !== lastSig) {
      if (firstCutTime == null && sn.stats.good > 0) { firstCutTime = fireT; firstCutWall = Date.now() - runStart; }
      if (lastEvTime != null) {
        const g = fireT - lastEvTime;
        if (g > maxGapAll) { maxGapAll = g; maxGapAllAt = lastEvTime; }
        if (lastEvTime < 10 && g > maxGap10) { maxGap10 = g; maxGap10At = lastEvTime; }
        if (fireT <= 11) firstTenEvents.push(+g.toFixed(2));
        if (g > 1.2) bigGaps.push({ g: +g.toFixed(2), at: +lastEvTime.toFixed(2) });
      }
      lastEvTime = fireT;
      lastSig = sig;
    }
    if (sn.items.length > maxOnScreen) maxOnScreen = sn.items.length;
    if (sn.combo > maxCombo) maxCombo = sn.combo;
    if (sn.fire < minFire) minFire = sn.fire;
    if (sn.stats.maxChain > maxChain) maxChain = sn.stats.maxChain;
    if (sn.stats.skew > skewSeen) skewSeen = sn.stats.skew;
    if (sn.stats.miss > missSeen) missSeen = sn.stats.miss;
    if (sn.stats.flowUntil > sn.time) flowSeen = true;
    if (sn.stats.sprint) sprintSeen = true;
    // 空窗：没有「可切目标」（任一落刀带中心落在 88..424）
    const sliceable = sn.items.filter(i => (i.bands || []).some(b => b && (b.y + b.h / 2) >= 88 && (b.y + b.h / 2) <= 424));
    if (sliceable.length === 0) {
      if (lastEmptySince == null) lastEmptySince = fireT;
      const e = fireT - lastEmptySince;
      if (e > longestEmpty) { longestEmpty = e; longestEmptyAt = lastEmptySince; }
    } else lastEmptySince = null;
    if (!midShot && fireT >= 16) { midShot = true; await c.screenshot('15_play_mid_16s.png'); }
    if (!midShot2 && fireT >= 45) { midShot2 = true; await c.screenshot('16_play_mid_45s.png'); }
    // 选择目标
    let act = null, actType = 'other';
    for (const i of sliceable) {
      if (i.type === 'sausage') {
        const bs = i.bands.filter(b => b && (b.y + b.h / 2) >= 84 && (b.y + b.h / 2) <= 430);
        if (bs.length > 0) { act = i; actType = 'sausage'; break; }
      }
    }
    if (!act) { for (const i of sliceable) { act = i; break; } }
    if (act) {
      const beforeStats = { good: sn.stats.good, skew: sn.stats.skew, miss: sn.stats.miss };
      strokes++;
      if (act.type === 'sausage') {
        if (act.guarantee) {
          const ys = Math.max(78, Math.min(440, act.y + act.h * 0.5));
          const xs = Math.max(2, act.x - 12), xe = Math.min(268, act.x + act.w + 14);
          await c.stroke(c.hline(xs, xe, ys, 6), 7);
        } else {
          const x = act.x + act.w / 2;
          const y1 = Math.max(74, Math.min(442, act.y + act.h - 2));
          const y2 = Math.max(74, Math.min(442, act.y + 2));
          await c.stroke(c.vline(x, y1, y2, 8), 8);
        }
      } else {
        const b = act.bands.find(b => b && (b.y + b.h / 2) >= 84 && (b.y + b.h / 2) <= 430) || act.bands[0];
        const ys = Math.max(74, Math.min(444, b.y + b.h / 2));
        const xs = Math.max(2, b.x - 10), xe = Math.min(268, b.x + b.w + 12);
        await c.stroke(c.hline(xs, xe, ys, 6), 7);
      }
      const chk = JSON.parse(await ev(SNAP));
      if (chk.stats.good === beforeStats.good && chk.stats.skew === beforeStats.skew && chk.stats.miss === beforeStats.miss) wasted++;
      for (const i of act.bands ? [act] : []) typesCut.add(i.type);
    } else {
      await sleep(30);
    }
  }
  if (!end) { try { end = JSON.parse(await ev(SNAP)); } catch {} }
  const runWall = ((Date.now() - runStart) / 1000).toFixed(1);
  const fin = end && end.result;
  note('L0', `90s 实时真玩：墙钟 ${runWall}s，poll=${pollCount}，状态=${end && end.state}`);
  check('L1', '完整 90 秒一局正常走完并进入结算（实时时钟）', end && end.state === 'result' && fin && Math.abs((fin.time || 0) - 90) < 0.4 && fin.score > 0,
    { state: end && end.state, inGameTime: fin && +fin.time.toFixed(2), wallSec: runWall, score: fin && fin.score, grade: fin && fin.grade, gradeName: fin && fin.gradeName, gap: fin && fin.gapText, maxCombo: fin && fin.maxCombo, maxChain: fin && fin.maxChain, accuracy: fin && fin.accuracy, cuts: fin && fin.cuts, icons: fin && fin.icons });
  check('L2', '对局中同屏目标 ≤3 组（实时采样）', maxOnScreen <= 3, { maxOnScreen, note: '机器人秒切目标，另见 I3 不切 15s 观察 max=3' });
  check('L3', '首局 10 秒内出现首次成功反馈（首刀时刻）', firstCutTime != null && firstCutTime <= 10, { firstCutInGameTime: firstCutTime && +firstCutTime.toFixed(2), firstCutWallSec: firstCutWall && +(firstCutWall / 1000).toFixed(2) });
  check('L4', '「最长无反馈等待≤1.2s」（以得分/连击/失误变化为反馈事件，间隔实测）', maxGapAll <= 1.2,
    { maxGapAllSec: +maxGapAll.toFixed(2), atGameTime: +maxGapAllAt.toFixed(2), maxGapFirst10s: +maxGap10.toFixed(2), atGameTime10: +maxGap10At.toFixed(2), gapsInFirst11s: firstTenEvents.slice(0, 16), allGapsOver1_2: bigGaps.slice(0, 16) });
  check('L5', '实测：香肠串切与 78s 冲刺 在本局自然触发', sprintSeen && maxChain >= 3, { sprintSeen, maxChain, chainCount });
  check('L5b', '实测：一刀流在 90s 机器人局自然触发（连击达 20）', flowSeen, { flowSeen, maxCombo, misses: missSeen, skews: skewSeen, note: '受控 20 连击机制验证见 E1；此处反映自然对局可达性' }, 'P2');
  check('L6', '有效操作率：机器人滑刀无效（未引起任何判定）比例 ≤10%', strokes > 0 && wasted / strokes <= 0.10, { strokes, wasted, rate: strokes ? +(wasted / strokes).toFixed(2) : null });
  note('L7', `空窗（无任何可切目标，游戏内秒）：最长 ${longestEmpty.toFixed(2)}s @约${longestEmptyAt.toFixed(1)}s；本局最低灶火 ${minFire.toFixed(2)}；被切种类 ${[...typesCut].join(',')}`);
  await c.screenshot('17_result_full90.png');
  // 结算后 1 次点击重开（用真实一局结算页）
  await c.rawMouse('mousePressed', 135, 350); await sleep(25);
  const tR = Date.now(); await c.rawMouse('mouseReleased', 135, 350);
  let rlat = null, rr2 = null;
  for (let k = 0; k < 40; k++) { const cur = JSON.parse(await ev(SNAP)); if (cur.state === 'play') { rlat = Date.now() - tR; rr2 = cur; break; } await sleep(4); }
  await sleep(80);
  if (!rr2) rr2 = JSON.parse(await ev(SNAP));
  check('L8', '完整一局结算页「再来一刀」1 次点击重开（score=0、time<0.3、延迟≤120ms）', rr2.state === 'play' && rr2.score === 0 && rr2.time < 0.3 && rlat != null && rlat <= 120, { state: rr2.state, score: rr2.score, time: +rr2.time.toFixed(2), latencyMs: rlat });

  /* ================= M. 串切/连击弹字槽位（v2 验证） ================= */
  await fresh({ time: 5 });
  // 先切 1 件消除「正刀！灶火回升」首次提示噪声，再切 8 件到 combo 9（途中触发 5 连击弹字）
  let mFirst = await spawnAt('leg', 60, 90);
  await c.stroke(c.hline(mFirst.bands[0].x - 10, mFirst.bands[0].x + mFirst.bands[0].w + 12, mFirst.bands[0].y + mFirst.bands[0].h / 2, 5), 7);
  await sleep(140);
  const mCombo0 = JSON.parse(await ev(SNAP));
  for (let i = 0; i < 8; i++) await spawnAt('leg', 135, 90);
  await c.stroke(c.hline(100, 172, 106, 7), 7);
  await sleep(230);
  const mCombo = JSON.parse(await ev(SNAP));
  gs = await spawnAt('sausage', 135, 156);
  await sleep(20);
  await c.stroke(c.vline(gs.x + gs.w / 2, gs.y + gs.h - 3, gs.y + 3, 9), 8);
  await sleep(50);
  const mAfter = JSON.parse(await ev(SNAP));
  await c.screenshot('18_overlap_chain_combo10_v2.png');
  // 用 fillText 记录一帧内所有弹字实际绘制框（含 ctx 变换），自动校验槽位重叠
  await recStart(); await sleep(70); const mRec = await recStop();
  const popRaw = mRec.filter(t => /串切|连击|本刀/.test(t.text) && t.y >= 70 && t.y <= 440);
  const dedup = {};
  for (const t of popRaw) { const k = t.text; if (!dedup[k] || t.fs > dedup[k].fs) dedup[k] = t; }
  const boxes = Object.values(dedup);
  const boxOf = (b) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, y0: b.y - b.fs / 2, y1: b.y + b.fs / 2 });
  const allPairs = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j], A = boxOf(a), B = boxOf(b);
    const ox = Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0), oy = Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0);
    if (ox > 1 && oy > 1) allPairs.push({ a: a.text, b: b.text, ox: +ox.toFixed(1), oy: +oy.toFixed(1) });
  }
  const isComboOldNew = (pr) => /连击/.test(pr.a) && /连击/.test(pr.b);
  const roleOverlaps = allPairs.filter(pr => !isComboOldNew(pr));
  const comboMilestoneOverlaps = allPairs.filter(isComboOldNew);
  const needTexts = ['10 连击!', '串切 ×5! +50', '本刀 +120'];
  const hasAll = needTexts.every(t => boxes.some(b => b.text === t));
  check('M1', '串切×5且同帧连击10：三类弹字分槽（连击 102 / 串切 148 / 本刀 171）出现且互不重叠（v2 修复）',
    mCombo0.combo === 1 && mCombo.combo === 9 && mAfter.stats.maxChain === 5 && hasAll && roleOverlaps.length === 0,
    { comboAfterLegs: mCombo.combo, maxChain: mAfter.stats.maxChain, boxes: boxes.map(b => ({ text: b.text, x: +b.x.toFixed(1), y: +b.y.toFixed(1), fs: +b.fs.toFixed(1), w: +b.w.toFixed(1) })), roleOverlaps, allPairs, frameSamples: popRaw.length });
  check('M1b', '连续连击里程碑（5→10）在 0.8s 内复用同一 COMBO 槽位时：旧弹字应被清除/错开而不叠压（v2 残留 P2）',
    comboMilestoneOverlaps.length === 0,
    { comboMilestoneOverlaps, note: '旧「5 连击」弹字 life 0.8s 未随新里程碑清除；本复现中 5 连击弹字残留约 0.4s 与新「10 连击!」叠压；串切主文案不受影响' }, 'P2');
  check('M2', '串切时不再逐节弹 +10/+14（只保留汇总「本刀 +N」）', !mRec.some(t => /^\+\d+$/.test(t.text) && t.y >= 120 && t.y <= 240),
    { strayPlusInChainArea: [...new Set(mRec.filter(t => /^\+\d+$/.test(t.text) && t.y >= 120 && t.y <= 240).map(t => t.text + '@' + t.y.toFixed(0)))] });

  /* ================= 收尾：console / 异常 / 资源 ================= */
  const errs = c.consoleMsgs.filter(m => m.type === 'error' || m.type === 'log:error');
  check('N1', '整轮验收 console 无 error、无未捕获异常', errs.length === 0 && c.exceptions.length === 0, { consoleErrors: errs.slice(0, 5), exceptions: c.exceptions.slice(0, 5), consoleTotal: c.consoleMsgs.length, sample: c.consoleMsgs.slice(0, 6) });
  check('N2', '全程无外部网络请求失败/外链加载', c.failedReqs.length === 0 || c.failedReqs.every(r => r.blockedReason === undefined), { failedReqs: c.failedReqs.length });

  c.close();

  const summary = { at: new Date().toISOString(), pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length, results };
  fs.writeFileSync(path.join(SHOTS, 'qa_results.json'), JSON.stringify(summary, null, 1));
  console.log(`\nSUMMARY pass=${summary.pass} fail=${summary.fail} (results -> docs/qa_shots/qa_results.json)`);
  for (const r of results.filter(r => r.status === 'FAIL')) console.log('FAILED:', r.id, r.name, JSON.stringify(r.evidence));
}

main().catch(e => { console.error('FATAL', e); process.exit(2); });
