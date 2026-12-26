// 用法: node tests/selftest.mjs  （需本机 Chrome + python build.py 已生成 dist/index.html）
import { launch, TEMP } from './cdp.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const url = pathToFileURL(path.resolve('dist/index.html')).href;
const c = await launch(url, {port:9460, width:540, height:960});
const ev = c.evaluate;
const sleep = c.sleep;
let pass=0, fail=0;
function check(name, cond, extra){
  if(cond){ pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra!==undefined?JSON.stringify(extra):''); }
}
async function fresh(){
  await ev(`(()=>{ __LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(2); return __LW.state; })()`);
  await sleep(80);
}
async function spawn(type, cx, opts){
  const oo = Object.assign({speedMul:0}, opts||{});
  if (opts && opts.speedMul) oo.speedMul = opts.speedMul;
  return await ev(`(()=>{ const o=${JSON.stringify(oo)}; const it=__LW.debug.spawn('${type}', ${cx}, o); return {type:it.type,x:it.x,y:it.y,w:it.w,h:it.h,bands:__LW.debug.bands(it),item: {first:it.first,guarantee:!!it.guarantee,sections:it.sections?it.sections.slice():null}}; })()`);
}
async function snap(){
  return await ev(`({state:__LW.state,time:__LW.time,score:__LW.score,fire:__LW.fire,combo:__LW.combo,stats:__LW.stats,items:__LW.items.map(i=>({type:i.type,x:i.x,y:i.y,w:i.w,h:i.h,alive:i.alive,first:i.first,sections:i.sections?i.sections.slice():null,remaining:i.remaining,chainExempt:i.chainExempt})),paused:__LW.paused,result:__LW.result})`);
}
async function swipe(x1,y,x2,steps=6,dy=0){
  const pts=[]; for(let i=0;i<=steps;i++){ pts.push([x1+(x2-x1)*i/steps, y+dy*i/steps]); }
  await c.stroke(pts, 10);
}

// T1 config v1.1
const cfg = await ev(`({fs:__LW.config.FIRE_START, fd:__LW.config.FIRE_DECAY, fc:__LW.config.FIRE_CUT, fsa:__LW.config.FIRE_SAUSAGE, fsk:__LW.config.FIRE_SKEW, fm:__LW.config.FIRE_MISS, r:__LW.config.RATINGS.map(x=>[x.grade,x.min]), dur:__LW.config.DURATION})`);
check('T1 v1.1 CFG', cfg.fs===8 && cfg.fd===0.035 && cfg.fc===0.55 && cfg.fsa===0.3 && cfg.fsk===-0.5 && cfg.fm===-0.7 && cfg.r[0][1]===4500 && cfg.r[1][1]===2800 && cfg.r[2][1]===1000 && cfg.dur===90, cfg);

// T2 正刀
await fresh();
let it = await spawn('leg',135,{y:80});
let br = it.bands[0];
let before = await snap();
await swipe(br.x-10, br.y+br.h/2, br.x+br.w+12, 6);
let after = await snap();
check('T2 正刀 leg +20 & combo1', after.score-before.score===20 && after.combo===1 && after.items.length===0, {ds:after.score-before.score, combo:after.combo, items:after.items.length});
check('T2 正刀 灶火 +0.55', Math.abs((after.fire-before.fire)-0.55) < 0.03, {df:after.fire-before.fire});
check('T2 正刀率统计', after.stats.good===1 && after.stats.skew===0 && after.stats.miss===0, after.stats);

// T3 歪刀
it = await spawn('ribs',135,{y:80});
let yTop = it.y + 2;
before = await snap();
await swipe(it.x-8, yTop, it.x+it.w+12, 6);
await sleep(60);
after = await snap();
check('T3 歪刀 +10, combo清零, 目标消失', after.score-before.score===10 && after.combo===0 && after.items.length===0 && after.stats.skew===1, {ds:after.score-before.score, combo:after.combo, items:after.items, stats:after.stats});
check('T3 歪刀 灶火 -0.5', Math.abs((after.fire-before.fire)+0.5) < 0.05, {df:after.fire-before.fire});
await sleep(150);
let after2 = await snap();
check('T3 歪刀后不再追加漏切', after2.stats.miss===0 && after2.stats.skew===1, after2.stats);

// T4 漏切
await fresh();
it = await spawn('leg',100,{y:80});
before = await snap();
await ev(`(()=>{const i=__LW.items[0]; i.y=__LW.config.FLOOR_Y - i.h + 1;})()`);
await sleep(500);
after = await snap();
check('T4 漏切 -0.7 & miss=1 & 目标消失', after.stats.miss===1 && after.items.length===0 && Math.abs((after.fire-before.fire)+0.7) < 0.08, {df:after.fire-before.fire, stats:after.stats, items:after.items});
// combo reset on miss
await fresh();
it = await spawn('leg',135,{y:80});
await swipe(it.bands[0].x-10, it.bands[0].y+5, it.bands[0].x+it.bands[0].w+12, 5);
it = await spawn('leg',60,{y:80});
await ev(`(()=>{const i=__LW.items.find(i=>i.x<100); i.y=__LW.config.FLOOR_Y - i.h + 1;})()`);
await sleep(500);
after = await snap();
check('T4b 漏切断连', after.combo===0 && after.stats.maxCombo===1 && after.stats.good===1 && after.stats.miss===1, after.stats);

// T5 首串香肠保底串切（v2 修复：megaBand 覆盖整串 24×60，任一位置碰到即切完全部 5 节 → 串切 ×5）
await fresh();
await ev(`__LW.debug.setTime(12); __LW.debug.setFire(4);`);
it = await spawn('sausage',135,{y:60, guarantee:true});
let mega = it.bands[0]; // debug.bands 对保底串首先暴露 megaBand
check('T5a 保底串 debug.bands 暴露 megaBand 24×60', mega && mega.w===24 && mega.h===60 && Math.abs(mega.y-it.y)<0.01, {mega, itemY:it.y, bandCount:it.bands.length});
before = await snap();
// 故意从最顶部第 0 节位置划过（旧版只切 1 节）
await swipe(it.x-10, it.y+6, it.x+it.w+12, 6);
await sleep(80);
after = await snap();
check('T5 首串香肠保底任意位置一划切完5节 串切×5', after.stats.maxChain===5 && after.stats.combo===5 && after.stats.good===5 && after.stats.cuts===5 && after.result===null && after.items.length===0, {stats:after.stats, combo:after.combo, items:after.items});
check('T5 串切 +50 与合并得分 102 (10+10+10+10+12+50)', after.score-before.score===102, {ds:after.score-before.score});
check('T5 串切灶火 +3.5 (5×0.30 + 5连+1 + 串切+1)', Math.abs((after.fire-before.fire)-3.5) < 0.08, {df:after.fire-before.fire});
// 底部/节间空隙同样保底
await fresh();
await ev(`__LW.debug.setTime(12); __LW.debug.clearItems();`);
it = await spawn('sausage',135,{y:60, guarantee:true});
before = await snap();
await swipe(it.x-10, it.y+it.h-2, it.x+it.w+12, 6);
await sleep(80);
after = await snap();
check('T5b 底部第4节位置一划同样切完5节串切', after.stats.good===5 && after.stats.maxChain===5 && after.score-before.score===102 && after.items.length===0, {stats:after.stats, ds:after.score-before.score});

// T6 香肠同刀仅1节 落出 → 漏切 -0.7
await fresh();
await ev(`__LW.debug.setTime(12)`);
it = await spawn('sausage',135,{y:80});
br = it.bands[1]; // sec1 band
before = await snap();
await swipe(it.x-10, br.y+br.h/2, it.x+it.w+12, 6);
await sleep(60);
after = await snap();
check('T6 香肠单节 +10 combo1', after.score-before.score===10 && after.combo===1 && after.stats.maxChain===1 && after.items.length===1, {ds:after.score-before.score, combo:after.combo, items:after.items, stats:after.stats});
before = after;
await ev(`(()=>{const i=__LW.items[0]; i.y=__LW.config.FLOOR_Y - i.h + 1;})()`);
await sleep(550);
after = await snap();
check('T6b 香肠1-2节余料落出仅一次漏切 -0.7', after.stats.miss===1 && after.stats.skew===0 && after.items.length===0 && Math.abs((after.fire-before.fire)+0.7) < 0.06, {df:after.fire-before.fire, stats:after.stats});

// T7 香肠歪刀 → 立即消失
await fresh();
await ev(`__LW.debug.setTime(12)`);
it = await spawn('sausage',135,{y:80});
before = await snap();
await swipe(it.x-10, it.y+12, it.x+it.w+12, 6);
await sleep(60);
after = await snap();
check('T7 香肠歪刀 -0.5 目标消失 且不加漏切', Math.abs((after.fire-before.fire)+0.5)<0.05 && after.score-before.score===5 && after.items.length===0 && after.stats.skew===1 && after.stats.miss===0, {df:after.fire-before.fire, ds:after.score-before.score, items:after.items, stats:after.stats});
// T7b 香肠切掉中段后，再划过已切空的中空区域不判歪刀（外框仅按剩余节）
await fresh();
await ev(`__LW.debug.setTime(12)`);
it = await spawn('sausage',135,{y:80});
br = it.bands[2];
before = await snap();
await swipe(br.x-4, br.y+br.h/2, br.x+br.w+8, 5); // 斜/平划过第2节带
await sleep(60);
let midCut = await snap();
await swipe(it.x-10, it.y+30, it.x+it.w+12, 6); // 空掉的中段 y+24..36
await sleep(60);
after = await snap();
check('T7b 香肠已切空中段不判歪刀', midCut.stats.good===1 && after.stats.skew===0 && after.stats.good===1 && after.score===midCut.score && after.items.length===1 && after.items[0].remaining===4, {mid:midCut.stats, after:after.stats, items:after.items});

// T8 暂停/恢复/失焦自动暂停
await fresh();
await sleep(350);
let s1 = await snap();
await c.tap(248, 22);
await sleep(120);
let s2 = await snap();
check('T8 暂停按钮', s2.paused===true, {paused:s2.paused});
await sleep(450);
let s3 = await snap();
check('T8 暂停时时间冻结', s3.time===s2.time && s3.state==='play', {t2:s2.time,t3:s3.time});
await c.screenshot(TEMP+'/lw_paused.png');
await c.tap(135, 238);
await sleep(80);
let s4 = await snap();
check('T8 点击继续恢复', s4.paused===false, {paused:s4.paused});
await sleep(350);
let s5 = await snap();
check('T8 恢复后时间继续走', s5.time > s4.time, {t4:s4.time,t5:s5.time});
await ev(`window.dispatchEvent(new Event('blur'))`);
await sleep(100);
let s6 = await snap();
let reason = await ev(`document.querySelector('canvas') && window.__LW.paused ? 'paused' : 'no'`);
check('T8b 失焦自动暂停', s6.paused===true, {paused:s6.paused});
await sleep(300);
let s7 = await snap();
check('T8b 自动暂停时间冻结且不自动恢复', s7.time===s6.time && s7.paused===true, {t6:s6.time,t7:s7.time});
await c.tap(135, 238);
await sleep(120);
let s8 = await snap();
check('T8c 点击继续恢复(2)', s8.paused===false, {paused:s8.paused});

// T9 连击/一刀流
await fresh();
await ev(`__LW.debug.setTime(5)`);
for(let i=0;i<20;i++) await ev(`__LW.debug.spawn('leg',135,{y:80})`);
await swipe(117-12, 80+66+16, 117+36+12, 7);
await sleep(80);
after = await snap();
check('T9 20连击触发一刀流', after.combo===20 && after.stats.flowUntil>after.time && after.stats.maxCombo===20 && after.items.length===0, {combo:after.combo, flowUntil:after.stats.flowUntil, time:after.time, items:after.items.length});
let fireFull = after.fire;
check('T9 20连 → 灶火上限10', Math.abs(after.fire-10)<0.05, {fire:after.fire});
let scoreBeforeFlow = after.score;
it = await spawn('leg',135,{y:80});
br = it.bands[0];
let beforeFlow = await snap();
await swipe(br.x-10, br.y+5, br.x+br.w+12, 5);
await sleep(60);
after = await snap();
// combo 21: mult = 1+0.2*floor(21/5)=1.8; flow 1.5 → 20*1.8*1.5 = 54
check('T9b 一刀流得分×1.5 (54)', after.score-beforeFlow.score===54, {ds:after.score-beforeFlow.score, flowUntil:after.stats.flowUntil, time:after.time});

// T10 冲刺 ×1.25
await fresh();
await ev(`__LW.debug.setTime(78.5)`);
await sleep(80);
it = await spawn('leg',135,{y:80});
br = it.bands[0];
before = await snap();
await swipe(br.x-10, br.y+5, br.x+br.w+12, 5);
await sleep(60);
after = await snap();
check('T10 78s 冲刺 ×1.25 (25)', after.score-before.score===25 && after.stats.sprint===true, {ds:after.score-before.score, sprint:after.stats.sprint});

// T11 计时结束 → 结算
await fresh();
it = await spawn('leg',135,{y:80});
br = it.bands[0];
await swipe(br.x-10, br.y+5, br.x+br.w+12, 5);
await sleep(60);
await ev(`__LW.debug.setTime(89.65)`);
await sleep(900);
after = await snap();
check('T11 90s 结算', after.state==='result' && after.result && after.result.score===20 && after.result.grade==='C' && /还差 980 分/.test(after.result.gapText) && after.result.isNew===true && after.result.best===20 && after.result.icons.join(',')==='leg' && after.result.maxCombo===1 && after.result.accuracy===100, after.result);
await c.sleep(100);
await c.screenshot(TEMP+'/lw_result.png');

// T12 结算页 1 次点击重开
await c.tap(135, 350);
await sleep(150);
after = await snap();
check('T12 再来一刀 1 次点击重开', after.state==='play' && after.score===0 && after.time<1 && after.combo===0, {state:after.state,score:after.score,time:after.time});

// T13 评分阈值 & 熄火
await fresh();
await ev(`__LW.debug.setScore(1500); __LW.debug.end(false);`);
await sleep(80);
let r = await snap();
check('T13 B档 1500 / gap A 1300', r.state==='result' && r.result.grade==='B' && r.result.gradeName==='腊味熟手' && /还差 1300 分/.test(r.result.gapText) && /A/.test(r.result.gapText), r.result);
await ev(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.setScore(3000); __LW.debug.end(false);`);
await sleep(80);
r = await snap();
check('T13b A档 3000 / gap S 1500', r.result.grade==='A' && /还差 1500 分/.test(r.result.gapText), r.result);
await ev(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.setScore(4500); __LW.debug.end(false);`);
await sleep(80);
r = await snap();
check('T13c S档 4500 已封刀', r.result.grade==='S' && r.result.gradeName==='川味一刀' && /已封刀/.test(r.result.gapText), r.result);
// 熄火：C级 + 熄火打烊双显示
await ev(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.setScore(1200); __LW.debug.setFire(0.005);`);
await sleep(220);
r = await snap();
check('T13d 熄火 → C学徒 + 熄火打烊 + gap', r.state==='result' && r.result.extinguished===true && r.result.grade==='C' && r.result.gradeName==='学徒' && /分数离 A 档/.test(r.result.gapText) && /还差 1600 分/.test(r.result.gapText) && r.result.accuracy===null, r.result);
await c.sleep(100);
await c.screenshot(TEMP+'/lw_result_extinguish.png');
// 高分熄火：不再显示跨档「离下一档」
await ev(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.setScore(5000); __LW.debug.setFire(0.005);`);
await sleep(220);
r = await snap();
check('T13e 5000分熄火：强制C且 gap 不显示跨档', r.state==='result' && r.result.extinguished===true && r.result.grade==='C' && /分数已达 A 档线/.test(r.result.gapText) && !/离 S 档/.test(r.result.gapText), r.result);

// T14 HUD 区不产生刀光/不切
await fresh();
it = await spawn('leg',135,{y:10}); // y=76 band center; keep item near top
br = it.bands[0];
before = await snap();
await swipe(20, 40, 250, 8); // 起手在 HUD 区 y=40
await sleep(80);
after = await snap();
check('T14 起手 HUD 不切', after.score===before.score && after.combo===0 && after.items.length===1 && after.stats.good===0, {ds:after.score-before.score, items:after.items.length});

// T15 单指/多指不崩 & 第一件真实流程
// 第一件保底 leg 流程：新开一局，等待首件出现
await ev(`__LW.debug.start()`);
await sleep(1350);
let firstSnap = await snap();
check('T15 首件 leg 保底出现', firstSnap.items.length===1 && firstSnap.items[0].type==='leg' && firstSnap.items[0].first===true, firstSnap.items);
let firstItem = (await ev(`(()=>{const i=__LW.items[0]; return {x:i.x,y:i.y,w:i.w,h:i.h,bands:__LW.debug.bands(i)};})()`));
await swipe(firstItem.bands[0].x-8, firstItem.bands[0].y+5, firstItem.bands[0].x+firstItem.bands[0].w+10, 6);
await sleep(100);
let firstAfter = await snap();
check('T15b 首件正刀成功', firstAfter.score===20 && firstAfter.combo===1, {score:firstAfter.score, combo:firstAfter.combo});
// T16 首件落刀带加宽（宽度×1.6 全宽 + 高度 16px）
await ev(`__LW.debug.start(); __LW.debug.skipSpawns(); __LW.debug.clearItems(); __LW.debug.setTime(1.2);`);
let firstMeta = await ev(`(()=>{const i=__LW.debug.spawn('leg',135,{first:true}); return {h:i.band.h,w:i.band.w,thick:i.band.h,bands:__LW.debug.bands(i)};})()`);
check('T16 首件腊后腿落刀带 全宽×16px 高', firstMeta.w===36 && firstMeta.h===16, firstMeta);

console.log('\nSUMMARY pass='+pass+' fail='+fail);
console.log('console logs:', c.consoleMsgs.map(m=>m.type+':'+m.text).join(' | ') || '(none)');
console.log('exceptions:', c.exceptions.length, c.exceptions.map(e=>e.text).join(' | '));
c.close();
process.exit(fail?1:0);
