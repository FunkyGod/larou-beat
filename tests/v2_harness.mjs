// 《腊味节拍》v2 · CDP 测试公用工具（headless Chrome）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = path.join(ROOT, 'v2', 'dist', 'index.html');
export const SHOTS = path.join(ROOT, 'docs', 'v2', 'shots');
export const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TEMP = process.env.TEMP || '/tmp';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(url, opts = {}) {
  const port = opts.port || 9460;
  const prof = path.join(TEMP, 'chrome-lw2-' + port + '-' + Date.now());
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    `--remote-debugging-port=${port}`, '--user-data-dir=' + prof,
    '--autoplay-policy=' + (opts.autoplayPolicy || 'no-user-gesture-required'),
    '--window-size=' + (opts.width || 360) + ',' + (opts.height || 780),
    'about:blank',
  ];
  const proc = spawn(CHROME, args, { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(150);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {}
  }
  if (!target) { proc.kill(); throw new Error('no chrome target'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const consoleMsgs = [];
  const exceptions = [];
  const requests = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      consoleMsgs.push({ type: m.params.type, text: m.params.args.map((a) => a.value !== undefined ? a.value : (a.description || '')).join(' ') });
    }
    if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails);
    if (m.method === 'Log.entryAdded') consoleMsgs.push({ type: 'log:' + m.params.entry.level, text: m.params.entry.text });
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
  });
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: opts.width || 360, height: opts.height || 780, deviceScaleFactor: opts.dsf || 2, mobile: true,
  });
  await send('Page.navigate', { url });
  await sleep(500);
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error('eval error: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
    return r.result?.result?.value;
  };
  const rect = async () => evaluate(`(()=>{const r=document.getElementById('stage').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight};})()`);
  let cachedRect = await rect();
  let logicalH = await evaluate('(window.__LW2 && window.__LW2.layout) ? window.__LW2.layout.H : 480');
  const refreshRect = async () => { cachedRect = await rect(); logicalH = await evaluate('(window.__LW2 && window.__LW2.layout) ? window.__LW2.layout.H : 480'); return cachedRect; };
  const refreshLayout = async () => { cachedRect = await rect(); logicalH = await evaluate('(window.__LW2 && window.__LW2.layout) ? window.__LW2.layout.H : 480'); return { rect: cachedRect, logicalH }; };
  const toClient = (lx, ly) => ({ x: cachedRect.x + lx * cachedRect.w / 270, y: cachedRect.y + ly * cachedRect.h / logicalH });
  const mouseDown = async (lx, ly) => {
    const p = toClient(lx, ly);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const mouseMove = async (lx, ly) => {
    const p = toClient(lx, ly);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'left', buttons: 1 });
  };
  const mouseUp = async (lx, ly) => {
    const p = toClient(lx, ly);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const pressLogical = async (lx, ly, holdMs = 22) => {
    await mouseDown(lx, ly); await sleep(holdMs); await mouseUp(lx, ly);
  };
  const tapLogical = async (lx, ly) => { await pressLogical(lx, ly, 25); await sleep(35); };
  const screenshot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.result?.data) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(r.result.data, 'base64')); return true; }
    return false;
  };
  const state = () => evaluate('window.__LW2 ? window.__LW2.getState() : null');
  const close = () => { try { ws.close(); } catch {} try { proc.kill(); } catch {} };
  return {
    send, evaluate, rect: refreshRect, refreshLayout, toClient, getLogicalH: () => logicalH,
    mouseDown, mouseMove, mouseUp, pressLogical, tapLogical,
    screenshot, state, consoleMsgs, exceptions, requests, close, sleep,
  };
}

export async function waitFor(page, expr, timeoutMs = 5000, stepMs = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await page.evaluate(expr);
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

export async function waitState(page, target, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await page.state();
    if (s && s.state === target) return s;
    await sleep(20);
  }
  return null;
}

/** 真实按下以命中当前最近音符（poll nextCue，等待 dt 进入目标区间） */
export async function hitCueReal(page, opts = {}) {
  const target = opts.targetDelta == null ? 8 : opts.targetDelta;
  const timeoutMs = opts.timeoutMs || 4000;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const cue = await page.evaluate('window.__LW2.nextCue()');
    if (!cue) { await sleep(20); continue; }
    const dt = cue.dt;
    if (dt <= target + 6 && dt > target - 80) {
      const x = opts.x != null ? opts.x : cue.lane * 90 + 45;
      const y = opts.y != null ? opts.y : 300;
      await page.pressLogical(x, y, 18);
      await sleep(30);
      return cue;
    }
    if (dt > target + 160) await sleep(Math.min(50, dt - target - 80));
    else if (dt > target + 45) await sleep(8);
    else await sleep(1);
  }
  return null;
}
