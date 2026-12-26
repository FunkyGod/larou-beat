// Lead 全曲实跑验收：自动跟拍 84.4s → 结算 → 再来一局
import path from 'node:path';
import { launch, DIST, SHOTS, sleep, waitState } from './v2_harness.mjs';

const page = await launch('file:///' + DIST.replace(/\\/g, '/'), { width: 360, height: 780, port: 9491 });
await sleep(800);
await page.tapLogical(135, 330);
let s = await waitState(page, 'playing', 6000);
const notes = await page.evaluate('window.__LW2.notes()');
console.log('start', s.state, 'notes', notes.length, 'firstRun', s.firstRun);

const done = new Set();
let stats = { chop: 0, hold: 0, flip: 0 };
let holding = null; // {n, end}
let shots = 0;
const t0 = Date.now();
while (Date.now() - t0 < 95000) {
  const st = await page.state();
  if (!st) break;
  if (st.state !== 'playing') { console.log('state ->', st.state, 't=', st.time); break; }
  const now = st.time * 1000;
  if (holding) {
    if (now >= holding.end - 10) {
      await page.mouseUp(holding.n.lane * 90 + 45, 320);
      done.add(holding.n.i); stats.hold++; holding = null; await sleep(20);
    } else { await sleep(3); continue; }
  }
  const cue = await page.evaluate('window.__LW2.nextCue()');
  if (!cue) { await sleep(5); continue; }
  const n = notes[cue.index];
  if (!n || done.has(n.i)) { await sleep(5); continue; }
  const dt = cue.dt;
  if (dt > 70) { await sleep(Math.min(25, dt - 45)); continue; }
  if (dt < -20) { done.add(n.i); continue; }
  const x = n.lane * 90 + 45, y = 320;
  if (n.type === 'hold') {
    await page.mouseDown(x, y); holding = { n, end: n.end }; await sleep(10);
  } else if (n.type === 'flip') {
    const p1 = page.toClient(x, y), p2 = page.toClient(x + 55, y);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p1.x, y: p1.y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p2.x, y: p2.y, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p2.x, y: p2.y, button: 'left', clickCount: 1 });
    done.add(n.i); stats.flip++; await sleep(12);
  } else {
    await page.pressLogical(x, y, 12); done.add(n.i); stats.chop++; await sleep(12);
  }
  // 关键节点截图
  const tsec = (await page.state()).time;
  if (shots === 0 && tsec > 37.7) { shots = 1; await page.screenshot(path.join(SHOTS, 'lead_v2_10_drop.png')); }
  if (shots === 1 && tsec > 53.0) { shots = 2; await page.screenshot(path.join(SHOTS, 'lead_v2_11_drop_b.png')); }
}
await sleep(1200);
s = await page.state();
console.log('result:', s && { state: s.state, score: s.score, combo: s.combo, maxCombo: s.maxCombo, hp: s.hp, grade: s.grade, judge: s.judge, result: s.result && { grade: s.result.grade, ratio: s.result.ratio, gap: s.result.gapText || s.result.gap, best: s.result.best, newRecord: s.result.newRecord } });
console.log('played:', stats, 'of', notes.length);
await page.screenshot(path.join(SHOTS, 'lead_v2_12_result.png'));
if (s && s.state === 'result') {
  await sleep(500);
  await page.tapLogical(135, 400);
  await sleep(600);
  const s2 = await page.state();
  console.log('after again:', s2 && { state: s2.state, t: s2.time, score: s2.score, combo: s2.combo, hp: s2.hp, firstRun: s2.firstRun });
}
console.log('errors:', page.consoleMsgs.filter(m => m.type === 'error' || m.type === 'log:error').map(m => m.text), 'exceptions:', page.exceptions.length);
if (page.exceptions.length) console.log(JSON.stringify(page.exceptions[0]).slice(0, 500));
page.close();
