// Lead 快速验收：真实加载 v2/dist/index.html，截图标题→首局开灶→切/串/翻→中段（自动跟拍 ~22s）
import path from 'node:path';
import { launch, DIST, SHOTS, sleep, waitState } from './v2_harness.mjs';

const page = await launch('file:///' + DIST.replace(/\\/g, '/'), { width: 360, height: 780, port: 9481 });
await sleep(800);
let s = await page.state();
console.log('title:', s && { state: s.state, chart: s.chart && { bpm: s.chart.bpm, notes: s.chart.analysis && s.chart.analysis.notes, placeholder: s.chart.placeholder }, audio: s.audio });
await page.screenshot(path.join(SHOTS, 'lead_v2_01_title.png'));

await page.tapLogical(135, 330);
s = await waitState(page, 'playing', 6000);
console.log('started:', s && { state: s.state, audio: s.audio && { dur: s.audio.duration, decodeMs: s.audio.decodeMs, sfx: s.audio.sfxLoaded, missing: s.audio.sfxMissing }, firstRun: s.firstRun });

const notes = await page.evaluate('window.__LW2.notes()');
let done = new Set(), shots = {};
let stats = { chop: 0, hold: 0, flip: 0, empty: 0 };
let holding = false, holdNote = null, holdEnd = 0;
const tEndMs = 23500;
while (true) {
  const st = await page.state();
  if (!st || st.state !== 'playing') break;
  const now = st.time * 1000;
  if (now > tEndMs) break;
  // 1) holding logic
  if (holding) {
    if (now >= holdEnd - 15) {
      const x = holdNote.lane * 90 + 45, y = 320;
      await page.mouseUp(x, y);
      holding = false; done.add(holdNote.i); stats.hold++;
      await sleep(30);
    } else { await sleep(5); continue; }
  }
  // 2) find next pending note within 140ms window
  const n = notes.find(x => !done.has(x.i) && x.t >= now - 140 && x.t <= now + 140);
  if (n) {
    const x = n.lane * 90 + 45, y = 320;
    if (n.type === 'hold') {
      await page.mouseDown(x, y);
      holding = true; holdNote = n; holdEnd = n.end;
      await sleep(20);
    } else if (n.type === 'flip') {
      const p1 = page.toClient(x, y), p2 = page.toClient(x + 55, y);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p1.x, y: p1.y, button: 'left', clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p2.x, y: p2.y, button: 'left', buttons: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p2.x, y: p2.y, button: 'left', clickCount: 1 });
      done.add(n.i); stats.flip++; await sleep(35);
    } else {
      await page.pressLogical(x, y, 16);
      done.add(n.i); stats.chop++; await sleep(35);
    }
    if (!shots.play && stats.chop >= 6) { shots.play = 1; await page.screenshot(path.join(SHOTS, 'lead_v2_02_play.png')); }
    if (!shots.hold && n.type === 'hold') { await sleep(120); shots.hold = 1; await page.screenshot(path.join(SHOTS, 'lead_v2_03_hold.png')); }
    if (!shots.flip && n.type === 'flip') { await sleep(60); shots.flip = 1; await page.screenshot(path.join(SHOTS, 'lead_v2_04_flip.png')); }
  } else {
    await sleep(12);
  }
}
s = await page.state();
console.log('played:', stats, s && { t: +s.time.toFixed(2), score: s.score, combo: s.combo, maxCombo: s.maxCombo, hp: s.hp, judge: s.judge, section: s.section && s.section.id, grade: s.grade });
await page.screenshot(path.join(SHOTS, 'lead_v2_05_mid.png'));
const errs = page.consoleMsgs.filter(m => m.type === 'error' || m.type === 'log:error').map(m => m.text);
console.log('console errors:', errs, 'exceptions:', page.exceptions.length);
if (page.exceptions.length) console.log(JSON.stringify(page.exceptions[0]).slice(0, 600));
page.close();
