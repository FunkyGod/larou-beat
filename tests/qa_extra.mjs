// 补充取证（独立验收用）：首件纵向容错、鱼/鸭漂移、猪尾摆动、金边硬菜配置、香肠提示遮挡坐标
import { launch } from './cdp.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const url = pathToFileURL(path.resolve('dist/index.html')).href;
const c = await launch(url, {port: 9491, width: 540, height: 960});
const ev = c.evaluate, sleep = c.sleep;
const out = {};
async function swipe(x1, x2, y, steps=6){
  const pts=[]; for(let i=0;i<=steps;i++) pts.push([x1+(x2-x1)*i/steps, y]);
  await c.stroke(pts, 7);
}
// 1) 首件纵向容错（v2）：16px 落刀带(y+8..y+24)，y+5 仍应在带外→歪刀
await c.tap(135, 356);
await sleep(1150);
let first = await ev(`JSON.stringify((()=>{const i=__LW.items.find(i=>i.first); if(!i) return null; const b=__LW.debug.bands(i)[0]; return {y:i.y,h:i.h,w:i.w,x:i.x,band:b,time:__LW.time};})())`);
first = JSON.parse(first);
out.firstItem = first;
const byTop = first.y + 5;
await swipe(first.band.x - 12, first.band.x + first.band.w + 14, byTop, 6);
await sleep(60);
out.firstTopSwipe = JSON.parse(await ev(`JSON.stringify({score:__LW.score,combo:__LW.combo,stats:__LW.stats,items:__LW.items.length,state:__LW.state})`));
await c.screenshot('docs/qa_shots/19_first_item_top_skew.png');

// 2) 差异化行为实测：鱼/鸭水平漂移、猪尾正弦摆动、金边硬菜配置
await ev(`(()=>{__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(40);})()`);
await sleep(60);
const tg = JSON.parse(await ev(`JSON.stringify(Object.fromEntries(Object.entries(__LW.targets).map(([k,v])=>[k,{base:v.base,fall:v.fall,band:v.band,gold:!!v.gold,drift:v.drift||0,sway:!!v.sway}])))`));
out.targets = tg;
const sampleX = async (expr, ms) => {
  const a = JSON.parse(await ev(`JSON.stringify({t:__LW.time, x:${expr}.x, bx:${expr}.baseX})`));
  await sleep(ms);
  const b = JSON.parse(await ev(`JSON.stringify({t:__LW.time, x:${expr}.x, bx:${expr}.baseX})`));
  return { dx: +(b.x - a.x).toFixed(2), dt: +(b.t - a.t).toFixed(2), v: +((b.x - a.x) / (b.t - a.t)).toFixed(1), bx: +b.bx.toFixed(1), x: +b.x.toFixed(1) };
};
await ev(`__LW.debug.spawn('fish', 135, {speedMul:0, y:30})`); await sleep(50);
out.fishDrift = await sampleX(`__LW.items[0]`, 400);
await ev(`__LW.debug.clearItems()`);
await ev(`__LW.debug.spawn('duck', 135, {speedMul:0, y:30})`); await sleep(50);
out.duckDrift = await sampleX(`__LW.items[0]`, 400);
await ev(`__LW.debug.clearItems()`);
await ev(`__LW.debug.spawn('tail', 135, {speedMul:0, y:30})`); await sleep(50);
out.tailSway = await sampleX(`__LW.items[0]`, 400);
await ev(`__LW.debug.clearItems()`);
await ev(`__LW.debug.spawn('leg', 135, {speedMul:0, y:30})`); await sleep(50);
out.legDrift = await sampleX(`__LW.items[0]`, 400);

// 3) 落刀带几何（各目标 带高/带宽 与 sprite 高度、可切比例）
out.bandGeometry = JSON.parse(await ev(`JSON.stringify((()=>{const out={}; const th=__LW.config.BAND_THICK, fth=__LW.config.FIRST_BAND_THICK; for(const k of Object.keys(__LW.targets)){const d=__LW.targets[k]; if(k==='sausage') continue; const bw=Math.min(d.w, d.band); out[k]={h:d.h, bandH:th, bandW:+bw.toFixed(1), verticalRatio:+(th/d.h).toFixed(2)};} out._firstLeg={h:32, bandH:fth, bandW:36, verticalRatio:+(fth/32).toFixed(2)}; return out;})())`));

// 4) 香肠提示框坐标（遮挡检查依据）
out.hintRect = {x:62, y:418, w:146, h:18};

fs.writeFileSync('docs/qa_shots/qa_extra.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
console.log('console:', c.consoleMsgs.map(m=>m.type+':'+m.text).join('|') || '(none)', 'exceptions:', c.exceptions.length);
c.close();
