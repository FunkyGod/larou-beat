// 用法: node tests/autoplay.mjs [--shots]  —— 真实玩 26s 验证节奏；--shots 时更新 docs/shots/{title,play,result}.png
import { launch } from './cdp.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const SHOTS = process.argv.includes('--shots');
const outDir = path.resolve('docs/shots');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, {recursive:true});
const url = pathToFileURL(path.resolve('dist/index.html')).href;
const c = await launch(url, {port:9470, width:540, height:960});
const ev=c.evaluate, sleep=c.sleep;
await sleep(500);
if (SHOTS) await c.screenshot(outDir+'/title.png');
console.log('title shot saved; state', await ev(`__LW.state`));
// start via button click
await c.tap(135, 356);
const t0=Date.now();
let maxOnScreen=0, minFire=99, maxCombo=0, chainPopped=false, flowSeen=false, sprintSeen=false, lastItems=0, error=null;
let shots=0, midShot=false;
const logs=[];
let strokes=0;
while (Date.now()-t0 < 26000) {
  let s;
  try { s = await ev(`({state:__LW.state,time:__LW.time,score:__LW.score,fire:__LW.fire,combo:__LW.combo,paused:__LW.paused,stats:__LW.stats,items:__LW.items.map(i=>({type:i.type,x:i.x,y:i.y,w:i.w,h:i.h,first:i.first,guarantee:!!i.guarantee,bands:__LW.debug.bands(i)}))})`); }
  catch(e){ error=String(e); break; }
  if (s.state!=='play') break;
  if (s.items.length>maxOnScreen) maxOnScreen=s.items.length;
  if (s.fire<minFire) minFire=s.fire;
  if (s.stats.maxCombo>maxCombo) maxCombo=s.stats.maxCombo;
  if (s.stats.maxChain>=3) chainPopped=true;
  if (s.stats.flowUntil>s.time) flowSeen=true;
  if (s.stats.sprint) sprintSeen=true;
  // periodic midsave
  if (!midShot && s.time>=16) { midShot=true; if (SHOTS) await c.screenshot(outDir+'/play.png'); shots++; console.log('play shot at time', s.time.toFixed(2), 'score', s.score, 'items', s.items.map(i=>i.type).join(',')); }
  if (Math.floor(s.time) % 5 === 0 && logs.length < 12 && (!logs.length || Math.floor(s.time) !== logs[logs.length-1].t)) logs.push({t:Math.floor(s.time), score:s.score, fire:+s.fire.toFixed(2), combo:s.combo, items:s.items.length});
  // pick target
  let target=null;
  for (const it of s.items) {
    if (it.type==='sausage') { target=it; break; }
  }
  if (!target) {
    for (const it of s.items) {
      const b=it.bands[0];
      if (b && b.y+b.h/2 >= 78 && b.y+b.h/2 <= 436) { target=it; break; }
    }
  }
  if (target) {
    strokes++;
    if (target.type==='sausage') {
      if (target.guarantee) {
        const y = target.y + target.h/2, x1=target.x-8, x2=target.x+target.w+10;
        const pts=[]; for(let i=0;i<=6;i++) pts.push([x1+(x2-x1)*i/6, y]);
        await c.stroke(pts, 7);
      } else {
        // 斜滑/竖滑贯穿整串
        const x=target.x+target.w/2;
        const pts=[[x-3,target.y+target.h-4],[x+1,target.y+target.h*0.55],[x+3,target.y+2]];
        await c.stroke(pts, 10);
      }
    } else {
      const b=target.bands[0];
      const y=b.y+b.h/2, x1=b.x-8, x2=b.x+b.w+10;
      const pts=[]; for(let i=0;i<=6;i++) pts.push([x1+(x2-x1)*i/6, y]);
      await c.stroke(pts, 7);
    }
  } else {
    await sleep(45);
  }
}
await sleep(100);
let end = await ev(`({state:__LW.state,time:__LW.time,score:__LW.score,fire:__LW.fire,stats:__LW.stats,result:__LW.result,items:__LW.items.map(i=>({type:i.type,x:i.x,y:i.y,w:i.w,h:i.h,bands:__LW.debug.bands(i)}))})`);
console.log('after 26s:', JSON.stringify({state:end.state,time:+end.time.toFixed(2),score:end.score,fire:+end.fire.toFixed(2),maxOnScreen,minFire:+minFire.toFixed(2),maxCombo,chainPopped,flowSeen,sprintSeen,strokes,stats:end.stats,items:end.items.length}));
console.log('pacing logs:', JSON.stringify(logs));
if (end.state==='play') {
  // 跳到 89.4s 等待正常打烊出结算
  await ev(`__LW.debug.skipSpawns(); __LW.debug.setTime(89.4);`);
  await sleep(1400);
  end = await ev(`({state:__LW.state,result:__LW.result})`);
  console.log('end state', end.state, end.result && JSON.stringify({grade:end.result.grade, score:end.result.score, combo:end.result.maxCombo, chain:end.result.maxChain, acc:end.result.accuracy, icons:end.result.icons, gap:end.result.gapText, ext:end.result.extinguished}));
  await sleep(150);
  if (SHOTS) await c.screenshot(outDir+'/result.png');
  console.log('result shot saved');
} else if (end.state==='result') {
  await sleep(150);
  if (SHOTS) await c.screenshot(outDir+'/result.png');
} else {
  console.log('unexpected end state', end.state, error);
}
console.log('console:', c.consoleMsgs.map(m=>m.type+':'+m.text).join(' | ') || '(none)');
console.log('exceptions:', c.exceptions.length, c.exceptions.map(e=>e.exception?.description||e.text).join(' | '));
c.close();
