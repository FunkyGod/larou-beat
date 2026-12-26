// 《腊味节拍》v2 · 完整验收测试（Chrome headless + CDP 真实指针事件）
// 覆盖：加载/无外链/0 error、标题→开灶、首局保底+灶火下限、切边界、hold 全流程、
//       flip 滑动/点按不误判、连击倍率 6 档、灶火加扣/熄火强制 C、结算字段/评级/下一档/
//       新纪录/一键重开、暂停/失焦/恢复、静音持久化、360×780 与 390×844 缩放命中、
//       真实 17s 自动跟拍、完整 84s 曲终结算、截图。
// 用法：node tests/v2_full.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, ROOT, DIST, SHOTS, sleep, waitState, hitCueReal } from './v2_harness.mjs';

const results = [];
const failures = [];
function check(name, cond, detail) {
  const ok = !!cond;
  results.push({ name, ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failures.push(name + (detail !== undefined ? ' :: ' + detail : ''));
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? '  — ' + detail : ''}`);
}
const URL0 = 'file:///' + DIST.replace(/\\/g, '/');
const S_RESULT_JS = `(()=>{const L=window.__LW2; L.debugSeek(0,{firstRun:false}); const ns=L.notes(); for(const n of ns){ if(n.type==='flip') L.debugPressNote(n.i,0,{swipe:true,swipeDist:40,swipeMs:60}); else if(n.type==='hold') L.debugPressNote(n.i,0,{up:true,releaseDeltaMs:0}); else L.debugPressNote(n.i,0);} L.debugFinish(); return L.grade;})()`;

async function getControl(page, key) {
  return await page.evaluate(`window.__LW2.getState().layout.controls['${key}']`);
}
async function tapControl(page, key) {
  const c = await getControl(page, key);
  await page.tapLogical(c.x + c.w / 2, c.y + c.h / 2);
  return c;
}

async function waitCue(page, target = 6, timeoutMs = 3500) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const cue = await page.evaluate('window.__LW2.nextCue()');
    if (cue && cue.dt <= target && cue.dt > target - 70) return cue;
    await sleep(cue && cue.dt > 90 ? 12 : 2);
  }
  return null;
}

/* ================= Page A：首局全曲（后台等待 84s） ================= */
async function pageA_firstRunFullSong() {
  console.log('\n== A. 首局保底 + 完整 84s 曲终（360×780，真实等待） ==');
  const page = await launch(URL0, { width: 360, height: 780, port: 9481 });
  await sleep(600);
  let s = await page.state();
  check('A1 首次加载为 title 且 best 为空', s && s.state === 'title' && !s.best, s && `best=${JSON.stringify(s.best)}`);
  check('A2 谱面为真实 beatmap（157 音符/理论满分 192525）', s && s.chart && s.chart.analysis && s.chart.analysis.notes === 157 && s.refMax === 192525, s && s.chart && JSON.stringify(s.chart.analysis));
  check('A3 阈值 S173270/A150170/B+127070/B96260', s && s.thresholds && s.thresholds.S === 173270 && s.thresholds.A === 150170 && s.thresholds.Bp === 127070 && s.thresholds.B === 96260, s && JSON.stringify(s.thresholds));
  check('A4 素材齐全（missing=[]）', s && s.assets && s.assets.missing && s.assets.missing.length === 0, s && s.assets && s.assets.missing.join(','));
  await page.screenshot(path.join(SHOTS, 'v2_full_title_360x780.png'));
  await page.tapLogical(135, 302);
  s = await waitState(page, 'playing', 6000);
  check('A5 标题页点击→音频解锁+解码→playing', !!s && s.firstRun === true, s && `decode=${s.audio.decodeMs}ms dur=${s.audio.duration.toFixed(3)}s sfx=${s.audio.sfxLoaded}/15 missing=${s.audio.sfxMissing.join(',')}`);
  check('A6 音频 84.375s、15 个 SFX 全部加载、时钟模式 audio', s && Math.abs(s.audio.duration - 84.375) < 0.05 && s.audio.sfxLoaded === 15 && s.clockMode === 'audio' && s.audioReady, s && `${s.audio.duration}s loaded=${s.audio.sfxLoaded} mode=${s.clockMode}`);
  // 3.35s 左右：第一拍音符下落 + 教学提示与手势图标
  await waitForTime(page, 3350);
  await page.screenshot(path.join(SHOTS, 'v2_full_firstrun_tutorial_360x780.png'));
  s = await page.state();
  check('A7 首局开灶 3.4s：0 判定（首音符 3.75s）', s && s.judge.judged === 0 && s.firstRun === true, s && `t=${s.time.toFixed(2)} judged=${s.judge.judged}`);
  // 到 6.9s：4 个保底自动天衣
  await waitForTime(page, 6900);
  s = await page.state();
  check('A8 首局保底：开灶 4 音符自动天衣（Δ=0）', s && s.judge.perfect === 4 && s.judge.miss === 0 && s.lastDeltas.every((d) => d === 0), s && `P${s.judge.perfect} M${s.judge.miss} deltas=${s.lastDeltas} score=${s.score}`);
  check('A9 保底得分 4000（4×1000××1.00）、连击 4、灶火满', s && s.score === 4000 && s.combo === 4 && s.hp === 100 && s.maxCombo === 4, s && `score=${s.score} combo=${s.combo} hp=${s.hp}`);
  check('A10 首局结算前 lw_v2_played 尚未写入', s && s.played === false, s && `played=${s.played}`);
  // 后台等曲终：期间不操作，预期一直接漏但灶火下限 20 不熄火
  const t0 = Date.now();
  let lastA = null;
  s = null;
  while (Date.now() - t0 < 120000) {
    lastA = await page.state();
    if (lastA && lastA.state === 'result') { s = lastA; break; }
    await sleep(40);
  }
  check('A11 完整 ~84s 曲终自动进入结算', !!s, s ? `elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s` : `timeout last=${lastA && JSON.stringify({ state: lastA.state, time: lastA.time, playing: lastA.audio && lastA.audio.playing, ctx: lastA.audio && lastA.audio.ctxState, tMs: lastA.timeMs })}`);
  if (s) {
    check('A12 首局不熄火：灶火终值=20、stoveOut=false', s.result && s.result.hp === 20 && s.result.stoveOut === false && s.result.hpTier === '弱火', s.result && `hp=${s.result.hp} tier=${s.result.hpTier} stoveOut=${s.result.stoveOut}`);
    check('A13 结算统计：4 天衣 / 153 漏 / 159 音符数? ', s.result && s.result.perfect === 4 && s.result.miss === 153 && s.result.score === 4000 && s.result.maxCombo === 4, s.result && `P${s.result.perfect} M${s.result.miss} score=${s.result.score} maxCombo=${s.result.maxCombo} totalNotes=${s.notesCount}`);
    check('A14 首局低分评级 C、达成率 2%、未熄火副标题', s.result && s.result.grade === 'C' && s.result.acc === 2 && s.result.subtitle === '火候还嫩 · 再来一局', s.result && `grade=${s.result.grade} acc=${s.result.acc}% sub=${s.result.subtitle}`);
    check('A15 新纪录（首次）写入 lw_v2_best JSON', s.result && s.result.isNew === true && s.best && s.best.score === 4000 && s.best.grade === 'C', s && JSON.stringify(s.best));
    const ls = await page.evaluate('({played:localStorage.getItem("lw_v2_played"), best:localStorage.getItem("lw_v2_best")})');
    check('A16 localStorage lw_v2_played="1" 且 lw_v2_best JSON 可解析', ls.played === '1' && (() => { try { const b = JSON.parse(ls.best); return b.score === 4000 && b.grade === 'C' && b.maxCombo === 4 && typeof b.acc === 'number'; } catch { return false; } })(), JSON.stringify(ls));
    check('A17 离下一档显示 B（差 92,260）', s.result && s.result.next && s.result.next.grade === 'B' && s.result.diff === 92260, s.result && JSON.stringify(s.result.next) + ' diff=' + s.result.diff);
    await page.screenshot(path.join(SHOTS, 'v2_full_result_firstrun_360x780.png'));
  }
  const errs = page.consoleMsgs.filter((m) => m.type === 'error');
  check('A18 首局全程 console error=0 / exception=0', errs.length === 0 && page.exceptions.length === 0, `errors=${errs.length} exc=${page.exceptions.length} ${errs[0]?.text || ''}`);
  const sNow = await page.state();
  if (sNow && sNow.perf) check('A19 对局帧率 ≥55fps', sNow.perf.fps >= 55, `fps=${sNow.perf.fps} frame=${sNow.perf.frameMs}ms slow=${sNow.perf.slowFrames}`);
  page.close();
}

async function waitForTime(page, ms, timeoutMs = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await page.state();
    if (!s) return null;
    if (s.timeMs >= ms || s.state !== 'playing') return s;
    await sleep(Math.min(80, Math.max(8, ms - s.timeMs - 30)));
  }
  return null;
}

/* ================= Page B：判定/计分/灶火/结算/暂停/静音 ================= */
async function pageB_features() {
  console.log('\n== B. 判定状态机 / 计分 / 灶火 / 结算 / 暂停 / 静音 ==');
  const page = await launch(URL0, { width: 360, height: 780, port: 9482 });
  await sleep(500);
  await page.evaluate('localStorage.clear(); localStorage.setItem("lw_v2_played","1")');
  await page.send('Page.reload');
  await sleep(800);
  let s = await page.state();
  check('B1 非首局（lw_v2_played=1）firstRun=false', s && s.firstRun === false && s.played === true);
  check('B2 标题页无外链请求', page.requests.every((u) => u.startsWith('file:') || u.startsWith('data:') || u.startsWith('about:')), page.requests.filter((u) => u.startsWith('http')).join(','));
  // 标题静音按钮
  await page.tapLogical(254, 18);
  s = await page.state();
  check('B3 标题静音按钮：不开始游戏、muted=true、写入 lw_v2_muted', s && s.state === 'title' && s.muted === true && (await page.evaluate('localStorage.getItem("lw_v2_muted")')) === '1', s && `state=${s.state} muted=${s.muted}`);
  await page.tapLogical(254, 18);
  s = await page.state();
  check('B4 再次点击取消静音并持久化 "0"', s && s.muted === false && (await page.evaluate('localStorage.getItem("lw_v2_muted")')) === '0');

  await page.tapLogical(135, 302);
  s = await waitState(page, 'playing', 6000);
  check('B5 点击开灶进入 playing、音频时钟、SFX 全到', !!s && s.clockMode === 'audio' && s.audioReady && s.audio.sfxLoaded === 15, s && `decode=${s.audio.decodeMs}ms sfx=${s.audio.sfxLoaded} missing=${s.audio.sfxMissing}`);
  check('B6 判定窗常数 50/95/140、漏判 150、滑动 30px/350ms', await page.evaluate(`(()=>{const w=__LW2.debugWin();return w.win.perfect===50&&w.win.great===95&&w.win.good===140&&w.missMs===150&&w.flipDist===30&&w.flipMaxMs===350&&w.cutMs===140&&w.holdAutoMs===140&&w.base.perfect===1000&&w.base.great===700&&w.base.good===400&&w.tail.perfect===600&&w.tail.great===420&&w.tail.good===240&&w.cell===150;})()`));
  check('B6b 炫彩 VFX（14 套）+ 循环动画/操作标记 + 九大碗拼盘/9 碗全部加载', await page.evaluate(`(()=>['flash','confetti','star','burst','glow','coin','note_trail','combo_big','judge_shine','lightning','item_aura','rainbow','festival_stars','section_lights'].every(function(n){return !!V2Assets.vfx(n);}) && ['bg_title_anim','bg_stage_anim','clouds','stars','lantern_anim','op_marks','jiudawan_spread','bowl_shaobai','bowl_tianshaobai','bowl_fenzhengrou','bowl_jiasharou','bowl_zhouzi','bowl_xiangwan','bowl_paigu','bowl_zhengji','bowl_zhengyu'].every(function(n){return !!V2Assets.sprite(n);}))()`));

  // ---- 暂停 / 冻结 / 校准 / 恢复 ----
  await sleep(500);
  await page.tapLogical(258, 30);
  await sleep(120);
  s = await page.state();
  check('B7 暂停热区点击→paused（manual），音频停止', s && s.state === 'paused' && s.pauseReason === 'manual' && s.audio.playing === false, s && `${s.state}/${s.pauseReason}`);
  const p1 = (await page.state()).timeMs; await sleep(380); const p2 = (await page.state()).timeMs;
  check('B8 暂停期间歌曲时间冻结', Math.abs(p2 - p1) < 2, `Δ=${(p2 - p1).toFixed(2)}ms`);
  await page.screenshot(path.join(SHOTS, 'v2_full_paused_360x780.png'));
  await tapControl(page, 'calPlus'); // 校准 +10ms
  s = await page.state();
  check('B9 暂停遮罩手感校准 +10ms', s && s.calibMs === 10, `calib=${s && s.calibMs}`);
  await tapControl(page, 'calMinus');
  s = await page.state();
  check('B10 校准 -10ms 回到 0', s && s.calibMs === 0, `calib=${s && s.calibMs}`);
  await page.tapLogical(135, 220); // 轻点继续
  await sleep(120);
  s = await page.state();
  check('B11 点击继续→resuming（0.5s 预备）', s && s.state === 'resuming', s && s.state);
  s = await waitState(page, 'playing', 1600);
  check('B12 0.5s 预备后恢复 playing', !!s);
  const r1 = (await page.state()).timeMs; await sleep(320); const r2 = (await page.state()).timeMs;
  check('B13 恢复后歌曲时间继续推进（≥230ms/320ms）', r2 - r1 > 230 && r2 - r1 < 420, `Δ=${(r2 - r1).toFixed(0)}ms`);
  // 暂停中重新开始
  await page.tapLogical(258, 30); await sleep(100);
  await tapControl(page, 'pauseRestart');
  await sleep(300);
  s = await page.state();
  check('B14 暂停遮罩「重新开始」→ playing 状态清零', s && s.state === 'playing' && s.score === 0 && s.combo === 0 && s.time < 1.2, s && `${s.state} score=${s.score} t=${s.time.toFixed(2)}`);
  // 失焦自动暂停 & 恢复
  await page.evaluate('window.dispatchEvent(new Event("blur"))');
  await sleep(100);
  s = await page.state();
  check('B15 失焦（blur）自动暂停 reason=blur', s && s.state === 'paused' && s.pauseReason === 'blur', s && `${s.state}/${s.pauseReason}`);
  const b1 = (await page.state()).timeMs; await sleep(250); const b2 = (await page.state()).timeMs;
  check('B16 失焦暂停时间冻结', Math.abs(b2 - b1) < 2, `Δ=${(b2 - b1).toFixed(2)}ms`);
  await page.tapLogical(135, 220); await sleep(900);
  s = await page.state();
  check('B17 失焦暂停后点击恢复 playing', s && s.state === 'playing', s && s.state);

  // ---- 切判定边界（确定性 debugPressNote，走同一 pressAt 状态机） ----
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false})');
  await sleep(60);
  const chop = await page.evaluate(`(()=>{
    const L=window.__LW2, out={};
    out.before={win:L.debugWin(), notes:L.notes().slice(0,8).map(n=>({i:n.i,t:n.t,type:n.type,lane:n.lane}))};
    const cases=[[0,50],[1,51],[2,-95],[3,-140],[4,-141],[5,141],[6,96]];
    out.cases=[];
    for(const [i,d] of cases){
      const before={score:L.score,combo:L.combo,empty:L.judge.empty};
      const r=L.debugPressNote(i,d);
      out.cases.push({i,d,grade:r.headGrade||r.result||'',state:r.state,scoreGain:L.score-before.score,combo:L.combo,emptyGain:L.judge.empty-before.empty});
    }
    out.after={score:L.score,combo:L.combo,judge:L.judge,deltas:L.lastDeltas};
    return out;
  })()`);
  const cs = chop.cases;
  check('B18 切 ±50ms 内=天衣（+50 → 1000 分）', cs[0].grade === 'perfect' && cs[0].scoreGain === 1000 && cs[0].combo === 1, JSON.stringify(cs[0]));
  check('B19 切 +51ms=巴适（700 分，连击 2）', cs[1].grade === 'great' && cs[1].scoreGain === 700 && cs[1].combo === 2, JSON.stringify(cs[1]));
  check('B20 切 -95ms=巴适（700 分）', cs[2].grade === 'great' && cs[2].scoreGain === 700 && cs[2].combo === 3, JSON.stringify(cs[2]));
  check('B21 切 -140ms=要得（400 分）', cs[3].grade === 'good' && cs[3].scoreGain === 400 && cs[3].combo === 4, JSON.stringify(cs[3]));
  check('B22 切 -141ms 为空挥（不判、不罚、不加分）', cs[4].state === 'pending' && cs[4].grade === '' && cs[4].scoreGain === 0 && cs[4].emptyGain === 1 && cs[4].combo === 4, JSON.stringify(cs[4]));
  check('B23 切 +141ms 为空挥（超窗不判）', cs[5].state === 'pending' && cs[5].scoreGain === 0 && cs[5].emptyGain === 1, JSON.stringify(cs[5]));
  check('B24 切 +96ms=要得', cs[6].grade === 'good' && cs[6].scoreGain === 400, JSON.stringify(cs[6]));

  // 自动漏判（真实时钟）：debugSeek 到某音符前 80ms，等待 t+150 后漏判
  const mnote = await page.evaluate('window.__LW2.notes()[10]');
  await page.evaluate(`window.__LW2.debugSeek(${mnote.t - 80},{firstRun:false})`);
  await sleep(60);
  await page.evaluate(`window.__LW2.debugSetHp(90)`);
  await sleep(360);
  s = await page.state();
  check('B25 音符到 t+150ms 自动漏判：miss+1、灶火 -6、连击清零', s.judge.miss === 1 && s.hp === 84 && s.combo === 0 && s.judge.judged === 1, `t=${s.time.toFixed(2)} miss=${s.judge.miss} hp=${s.hp} combo=${s.combo}`);
  check('B26 漏判音效/阿椒 miss 不崩（sfx miss 计数>0）', s.audio.sfxPlayed && s.audio.sfxPlayed.miss > 0, JSON.stringify(s.audio.sfxPlayed));

  // ---- 灶火加减（完美+2 / 巴适+1 / 要得 0 / 漏 -6 / 尾漏 -4） ----
  const hpRes = await page.evaluate(`(()=>{
    const L=window.__LW2, out={};
    const holds=L.notes().filter(n=>n.type==='hold');
    out.holdIdx=holds.slice(0,2).map(n=>n.i);
    L.debugSeek(0,{firstRun:false}); L.debugSetHp(90);
    L.debugPressNote(0,0); out.afterPerfect=L.hp;
    L.debugSetHp(90); L.debugPressNote(1,60); out.afterGreat=L.hp;
    L.debugSetHp(90); L.debugPressNote(2,110); out.afterGood=L.hp;
    L.debugSeek(0,{firstRun:false}); L.debugSetHp(90);
    L.debugPressNote(holds[0].i,0,{up:true,releaseDeltaMs:60}); out.afterPerfectTail=L.hp;
    L.debugSeek(0,{firstRun:false}); L.debugSetHp(90);
    L.debugPressNote(holds[1].i,0,{up:true,releaseDeltaMs:-200}); out.afterTailMiss=L.hp;
    return out;
  })()`);
  check('B27 灶火加成：天衣 +2 / 巴适 +1 / 要得 +0', hpRes.afterPerfect === 92 && hpRes.afterGreat === 91 && hpRes.afterGood === 90, JSON.stringify(hpRes));
  check('B28 长按头判+尾判（巴适）：90→+2头+1尾=93；提前松手尾漏：90→+2头-4尾=88', hpRes.afterPerfectTail === 93 && hpRes.afterTailMiss === 88, JSON.stringify(hpRes));

  // ---- 长按：真实指针 头判 → 持续分 → 尾判；尾漏；自动收尾 ----
  const notes = await page.evaluate('window.__LW2.notes()');
  const hold = notes.find((n) => n.i === 16);
  check('B29 谱面第 1 个长按 = 香肠串 lane2 t=13125ms dur=2拍 cells=1', hold && hold.type === 'hold' && hold.item === 'sausage' && hold.lane === 2 && hold.t === 13125 && hold.cells === 1, JSON.stringify(hold));
  // a) 完整按住
  await page.evaluate(`window.__LW2.debugSeek(${hold.t - 320},{firstRun:false})`);
  await sleep(40);
  let cue = await waitCue(page, 5, 3000);
  await page.mouseDown(cue.lane * 90 + 45, 300);
  await sleep(260);
  s = await page.state();
  const midHold = s.hold;
  check('B30 长按头判命中→进入 ACTIVE_HOLD（油带状态）', midHold && midHold.index === 16 && midHold.state === 'holding', JSON.stringify(midHold));
  await page.screenshot(path.join(SHOTS, 'v2_full_hold_360x780.png'));
  await waitForTime(page, hold.end - 8, 2500);
  await sleep(8);
  await page.mouseUp(cue.lane * 90 + 45, 300);
  await sleep(90);
  s = await page.state();
  const holdNote = s.notes ? null : null;
  check('B31 长按：持续分 cells=1、尾判命中（天衣或巴适）、连击 2', s.judge.cells === 1 && s.judge.perfect >= 1 && (s.judge.perfect + s.judge.great) >= 2 && s.judge.miss === 0 && s.combo === 2 && s.hold === null, `judge=${JSON.stringify(s.judge)} combo=${s.combo} score=${s.score} deltas=${s.lastDeltas}`);
  check('B32 长按头判+持续分+尾判得分=1750（全完美）或 1570（尾巴适）', s.score === 1750 || s.score === 1570, `score=${s.score} deltas=${s.lastDeltas}`);
  // b) 提前松手 → 尾漏
  await page.evaluate(`window.__LW2.debugSeek(${hold.t - 300},{firstRun:false})`);
  await sleep(40);
  cue = await waitCue(page, 5, 3000);
  await page.mouseDown(cue.lane * 90 + 45, 300);
  await sleep(240);
  await page.mouseUp(cue.lane * 90 + 45, 300);
  await sleep(110);
  s = await page.state();
  check('B33 长按提前松手（>140ms）→ 尾漏：miss+1、灶火 100-4=96、连击 0', s.judge.miss === 1 && s.hp === 96 && s.combo === 0 && s.hold === null, `judge=${JSON.stringify(s.judge)} hp=${s.hp} combo=${s.combo}`);
  // c) 不松手 → 超尾 +140ms 自动「要得」收尾
  await page.evaluate(`window.__LW2.debugSeek(${hold.t - 300},{firstRun:false})`);
  await sleep(40);
  cue = await waitCue(page, 5, 3000);
  await page.mouseDown(cue.lane * 90 + 45, 300);
  await sleep(260);
  await waitForTime(page, hold.end + 190, 2400);
  s = await page.state();
  check('B34 长按超尾+140ms 自动收尾为要得（+240，不罚）', s.hold === null && s.judge.good === 1 && s.judge.miss === 0 && s.judge.cells === 1 && s.combo === 2 && s.score === 1390, `judge=${JSON.stringify(s.judge)} combo=${s.combo} score=${s.score}`);
  await page.mouseUp(cue.lane * 90 + 45, 300);
  await sleep(40);

  // ---- 翻面：滑动命中 / 点按不误判 / 短滑丢弃 ----
  const flip = notes.find((n) => n.i === 19);
  const flip2 = notes.find((n) => n.i === 21);
  check('B35 谱面翻面音符：鸡(15.469s)/鸭(16.406s)', flip && flip.type === 'flip' && flip.item === 'chicken' && flip.t === 15469 && flip2.t === 16406 && flip2.item === 'duck');
  await page.evaluate(`window.__LW2.debugSeek(${flip.t - 380},{firstRun:false})`);
  await sleep(40);
  await waitCue(page, 250, 2500); // 待音符下落 + 箭头/光圈可见
  await page.screenshot(path.join(SHOTS, 'v2_full_flip_360x780.png'));
  cue = await waitCue(page, 6, 1500);
  const tDownFlip = await page.state();
  await page.mouseDown(135, 300);
  await sleep(30);
  await page.mouseMove(182, 300);
  await sleep(24);
  await page.mouseUp(182, 300);
  await sleep(90);
  s = await page.state();
  check('B36 滑动（pointerdown 起 ≤350ms 位移≥30px）→ 以 pointerdown 时刻判定命中', s.judge.perfect + s.judge.great + s.judge.good === 1 && s.judge.miss === 0 && s.audio.sfxPlayed.flip > 0, `judge=${JSON.stringify(s.judge)} score=${s.score} deltas=${s.lastDeltas}`);
  check('B37 翻面 δ 由按下时刻决定（|Δ|≤50 天衣）', s.judge.perfect === 1 && s.lastDeltas.length === 1 && Math.abs(s.lastDeltas[0]) <= 50, `delta=${s.lastDeltas}`);
  // 点按（不移动）不误判，随后自动漏判
  await page.evaluate(`window.__LW2.debugSeek(${flip2.t - 260},{firstRun:false})`);
  await sleep(40);
  cue = await waitCue(page, 6, 3000);
  await page.pressLogical(135, 300, 24);
  await sleep(70);
  s = await page.state();
  check('B38 翻面音符上点按（位移<30px）不误判、不罚', s.judge.judged === 0 && s.judge.miss === 0 && s.score === 0 && s.pendingFlip === null, `judge=${JSON.stringify(s.judge)}`);
  await sleep(360);
  s = await page.state();
  check('B39 点按后音符继续下落并自动漏判（miss=1）', s.judge.miss === 1 && s.combo === 0, `judge=${JSON.stringify(s.judge)} t=${s.time.toFixed(2)}`);
  // 短滑 20px 丢弃 + 超时滑动（>350ms）不判
  const flipRes = await page.evaluate(`(()=>{
    const L=window.__LW2, out={};
    L.debugSeek(0,{firstRun:false});
    out.shortMove=L.debugPressNote(19,0,{swipe:true,swipeDist:20,swipeMs:80});
    out.judgeShort=L.judge;
    L.debugSeek(0,{firstRun:false});
    out.slow=L.debugPressNote(19,0,{swipe:true,swipeDist:60,swipeMs:420});
    out.judge=L.judge;
    return out;
  })()`);
  check('B40 位移不足 30px 丢弃 / 超过 350ms 丢弃（不判不罚，音符仍待判）', flipRes.shortMove.state === 'pending' && flipRes.shortMove.result === '' && flipRes.judgeShort.judged === 0 && flipRes.slow.state === 'pending' && flipRes.judge.judged === 0 && flipRes.judge.empty === 0, JSON.stringify(flipRes));

  // ---- 连击倍率 6 档（全谱 157 音符顺序触发，检查每个 combo 的 multiplier） ----
  const multRes = await page.evaluate(`(()=>{
    const L=window.__LW2;
    function exp(c){ return c>=150?1.30:c>=100?1.20:c>=50?1.15:c>=25?1.10:c>=10?1.05:1.00; }
    L.debugSeek(0,{firstRun:false});
    const ns=L.notes();
    const seen={}; let mismatches=[]; const distinct={};
    for(const n of ns){
      const m=L.multiplier, c=L.combo;
      if(seen[c]===undefined) seen[c]=m;
      distinct[m.toFixed(2)]=true;
      if(Math.abs(m-exp(c))>1e-9) mismatches.push([c,m,exp(c)]);
      if(n.type==='flip') L.debugPressNote(n.i,0,{swipe:true,swipeDist:40,swipeMs:60});
      else if(n.type==='hold') L.debugPressNote(n.i,0,{up:true,releaseDeltaMs:0});
      else L.debugPressNote(n.i,0);
    }
    const last={combo:L.combo,maxCombo:L.maxCombo,judge:L.judge,score:L.score,mult:L.multiplier,seen};
    return {seen, mismatches, distinct:Object.keys(distinct).sort(), last, notes:ns.length};
  })()`);
  const tiers = ['1.00','1.05','1.10','1.15','1.20','1.30'];
  const mOk = multRes.mismatches.length === 0 && tiers.every((t) => multRes.distinct.includes(t));
  check('B41 连击倍率 6 档（0-9×1.00/10-24×1.05/25-49×1.10/50-99×1.15/100-149×1.20/≥150×1.30）', mOk, `distinct=${multRes.distinct.join(',')} mm=${JSON.stringify(multRes.mismatches)}`);
  check('B42 全谱 157 音符 + 12 长按尾判 = 连击 169、四档共 169 次判定、无 miss', multRes.last.combo === 169 && multRes.last.maxCombo === 169 && multRes.last.judge.perfect === 169 && multRes.last.judge.miss === 0 && multRes.last.mult === 1.30, JSON.stringify(multRes.last));
  check('B43 全谱全完美（缺持续分）得分达 S 线（≥173270）', multRes.last.score >= 173270, `score=${multRes.last.score}`);
  // 结算 S（当前 stats 即上一步全谱全完美）
  await page.evaluate('window.__LW2.debugFinish()');
  await sleep(80);
  s = await page.state();
  check('B44 结算：S 评级 + 副标题 + 达成率 + 无下一档 + 理论满分', s && s.state === 'result' && s.result && s.result.grade === 'S' && s.result.subtitle === '灶火纯青 · 九大碗开席！' && s.result.acc >= 90 && s.result.next === null && s.result.refMax === 192525, s && JSON.stringify(s.result));
  check('B45 结算字段齐全（最高连击/四档/灶火终值/新纪录/本机最高）', s && s.result && s.result.maxCombo === 169 && s.result.perfect === 169 && s.result.great === 0 && s.result.good === 0 && s.result.miss === 0 && s.result.hp === 100 && s.result.hpTier === '旺火' && s.result.stoveOut === false && s.result.isNew === true && s.best && s.best.grade === 'S' && s.best.score === s.result.score, s && JSON.stringify({ maxCombo: s.result.maxCombo, hp: s.result.hp, isNew: s.result.isNew, best: s.best }));
  await sleep(700);
  await page.screenshot(path.join(SHOTS, 'v2_full_result_360x780.png'));
  // 防误触：结算出现 0.35s 内点击无效
  // （当前已过 0.35s；用下一轮预览再测防误触）

  // 重开：先回标题测「回到标题」/防误触，再测 S 重开
  await sleep(400);
  await tapControl(page, 'resultBack'); // 回到标题（动态底部热区）
  await sleep(150);
  s = await page.state();
  check('B46 结算页「回到标题」热区 → title', s && s.state === 'title', s && s.state);

  // ---- B+ 预览：离下一档差值 + 防误触 + 单次点击重开 ----
  await page.tapLogical(135, 302);
  await waitState(page, 'playing', 5000);
  const prev = await page.evaluate(`(()=>{
    const L=window.__LW2; L.debugSeek(0,{firstRun:false});
    const th=L.thresholds; const target=th.Bp+123; L.debugSetScore(target); L.debugFinish();
    const s=L.getState();
    return {target, th, result:s.result, state:s.state};
  })()`);
  let expectedDiff = Math.ceil((prev.th.A - prev.target) / 10) * 10;
  check('B47 评级 B+（B+ ≤ 分数 < A）：B+ 档位边界判定正确', prev.result && prev.result.grade === 'B+' && prev.result.subtitle === '有模有样 · 再练两把', prev.result && `${prev.result.grade}/${prev.result.subtitle}`);
  check('B48 离下一档：再拿 diff 年味值 → 升 A（向上取整到 10）', prev.result && prev.result.next && prev.result.next.grade === 'A' && prev.result.diff === expectedDiff, prev.result && `score=${prev.target} next=${prev.result.next?.grade} diff=${prev.result.diff} expected=${expectedDiff}`);
  // 防误触：刚结算立即点击被忽略
  await page.tapLogical(135, 250);
  await sleep(60);
  s = await page.state();
  check('B49 结算 0.35s 防误触：立即点击不重开', s && s.state === 'result', s && s.state);
  await sleep(320);
  await page.tapLogical(135, 260); // 0.35s 后全屏任意处 1 次点击重开
  await sleep(220);
  s = await page.state();
  check('B50 结算 0.35s 后全屏点击 1 次→立即重开 playing，状态清零', s && s.state === 'playing' && s.score === 0 && s.combo === 0 && s.hp === 100 && s.judge.judged === 0 && s.time < 1.5 && s.firstRun === false, s && `state=${s.state} score=${s.score} combo=${s.combo} hp=${s.hp} judged=${s.judge.judged} t=${s.time.toFixed(2)}`);

  // ---- 评级阈值纯函数边界 ----
  const gradeRes = await page.evaluate(`(()=>{
    const L=window.__LW2, th=L.thresholds;
    return {S:[L.debugGradeFor(th.S),L.debugGradeFor(th.S-1)], A:[L.debugGradeFor(th.A),L.debugGradeFor(th.A-1)],
            Bp:[L.debugGradeFor(th.Bp),L.debugGradeFor(th.Bp-1)], B:[L.debugGradeFor(th.B),L.debugGradeFor(th.B-1)],
            C0:L.debugGradeFor(0), stove:L.debugGradeFor(th.S,true)};
  })()`);
  check('B51 评级阈值：S≥90% / A≥78% / B+≥66% / B≥50% / C <50%', gradeRes.S[0] === 'S' && gradeRes.S[1] === 'A' && gradeRes.A[0] === 'A' && gradeRes.A[1] === 'B+' && gradeRes.Bp[0] === 'B+' && gradeRes.Bp[1] === 'B' && gradeRes.B[0] === 'B' && gradeRes.B[1] === 'C' && gradeRes.C0 === 'C', JSON.stringify(gradeRes));
  check('B52 熄火固定 C（即使分数达 S 线）', gradeRes.stove === 'C');

  // ---- 熄火演出与强制 C 结算 ----
  await page.evaluate('window.__LW2.debugSeek(70000,{firstRun:false}); window.__LW2.debugSetHp(6);');
  await sleep(650);
  s = await page.state();
  check('B53 灶火 ≤0 触发熄火：state=stoveout、hp=0、禁止继续判定', s && s.state === 'stoveout' && s.hp === 0 && s.stoveOut === true && s.judge.miss === 1, s && `state=${s.state} hp=${s.hp} judge=${JSON.stringify(s.judge)}`);
  check('B54 熄火音效触发（stove_out sfx 播放）', s && s.audio.sfxPlayed && s.audio.sfxPlayed.stove_out > 0, s && JSON.stringify(s.audio.sfxPlayed));
  await page.screenshot(path.join(SHOTS, 'v2_full_stoveout_360x780.png'));
  await sleep(900);
  s = await page.state();
  check('B55 熄火 1.2s 演出后进入结算，评级固定 C、标「熄火 · 提前打烊」', s && s.state === 'result' && s.result && s.result.grade === 'C' && s.result.stoveOut === true && s.result.subtitle === '熄火 · 提前打烊' && s.result.hp === 0 && s.result.hpTier === '熄火', s && s.result && JSON.stringify({ grade: s.result.grade, sub: s.result.subtitle, hp: s.result.hp, stoveOut: s.result.stoveOut, next: s.result.next, diff: s.result.diff }));
  await page.screenshot(path.join(SHOTS, 'v2_full_result_stoveout_360x780.png'));
  await sleep(420);
  await page.tapLogical(135, 395);
  await sleep(220);
  s = await page.state();
  check('B56 熄火结算后再来一局：1 次点击重开 playing', s && s.state === 'playing' && s.score === 0 && s.hp === 100 && s.stoveOut === false, s && `state=${s.state} score=${s.score} hp=${s.hp}`);

  // ---- 九大碗 drop 段：jiudawan_spread 展示 + 开碗命中 + 淡入/淡出 ----
  await page.evaluate('window.__LW2.debugSeek(37420,{firstRun:false})');
  await sleep(40);
  cue = await waitCue(page, 6, 3500);
  await page.pressLogical(cue.lane * 90 + 45, 300, 20);
  await sleep(60);
  cue = await waitCue(page, 6, 1500);
  if (cue) await page.pressLogical(cue.lane * 90 + 45, 300, 20);
  await sleep(80);
  s = await page.state();
  check('B57 九大碗 drop_a：开碗命中 + spread 拼盘已淡入（alpha≥0.75）', s && s.section && s.section.id === 'drop_a' && s.judge.perfect + s.judge.great + s.judge.good >= 2 && s.judge.miss === 0 && s.spreadAlpha >= 0.75, s && `t=${s.time.toFixed(2)} section=${s.section && s.section.id} judge=${JSON.stringify(s.judge)} spread=${s.spreadAlpha && s.spreadAlpha.toFixed(2)}`);
  await page.screenshot(path.join(SHOTS, 'v2_full_drop_360x780.png'));
  await sleep(500);
  s = await page.state();
  check('B57b drop 段含拼盘展示时帧率 ≥55fps', s && s.perf && s.perf.fps >= 55, s && `fps=${s.perf.fps} frame=${s.perf.frameMs} slow=${s.perf.slowFrames}`);
  // drop_b 保持 → 回气淡出 → 其余为 0
  await page.evaluate('window.__LW2.debugSeek(52500,{firstRun:false})');
  await sleep(260);
  const spDropB = (await page.state()).spreadAlpha;
  await page.evaluate('window.__LW2.debugSeek(67600,{firstRun:false})');
  await sleep(180);
  s = await page.state();
  const spBreathe = s.spreadAlpha;
  await page.evaluate('window.__LW2.debugSeek(800,{firstRun:false})');
  await sleep(160);
  const spIntro = (await page.state()).spreadAlpha;
  check('B57c spread 时间轴：drop_b 保持=1 / 回气段淡出<1 / 非 drop 段=0', spDropB >= 0.95 && spBreathe < 0.95 && spBreathe >= 0 && spIntro === 0, `drop_b=${spDropB.toFixed(2)} breathe=${spBreathe.toFixed(2)} intro=${spIntro.toFixed(2)}`);

  // ---- 静音持久化（reload 后仍静音） ----
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false})');
  await sleep(650);
  const perfBeforeReload = await page.evaluate('({fps:__LW2.perf.fps, sfxSynth:__LW2.audio.sfxSynth, sfxLoaded:__LW2.audio.sfxLoaded, judged:__LW2.judge})');
  await page.tapLogical(258, 30); await sleep(100); // 暂停
  await tapControl(page, 'pauseRestart'); // 重开 playing
  await sleep(350);
  await page.tapLogical(258, 30); await sleep(100); // 暂停
  await page.tapLogical(254, 18); // 暂停遮罩右上静音
  s = await page.state();
  check('B58 暂停遮罩静音按钮 → muted=true 并写 lw_v2_muted', s && s.muted === true && (await page.evaluate('localStorage.getItem("lw_v2_muted")')) === '1', s && `muted=${s.muted}`);
  await page.send('Page.reload');
  await sleep(800);
  s = await page.state();
  const mutedAfterReload = (await page.evaluate('localStorage.getItem("lw_v2_muted")')) === '1';
  check('B59 重载后静音偏好保留（muted=true, 标题静音图标）', s && s.state === 'title' && s.muted === true && mutedAfterReload, s && `muted=${s.muted}`);
  await page.tapLogical(254, 18); // 取消静音，供后续页干净
  await sleep(100);

  const errs = page.consoleMsgs.filter((m) => m.type === 'error');
  check('B60 特性页 console error=0 / exception=0 / 无外链请求', errs.length === 0 && page.exceptions.length === 0 && page.requests.every((u) => u.startsWith('file:') || u.startsWith('data:') || u.startsWith('about:')), `errors=${errs.length} exc=${page.exceptions.length} ${errs[0]?.text || ''}`);
  if (page.exceptions.length) console.log('  EXC:', JSON.stringify(page.exceptions[0]).slice(0, 600));
  check('B61 音频使用真实 SFX 文件（无合成兜底）+ 帧率 ≥55', perfBeforeReload.sfxLoaded === 15 && Object.keys(perfBeforeReload.sfxSynth || {}).length === 0 && perfBeforeReload.fps >= 55, JSON.stringify(perfBeforeReload));
  page.close();
}

/* ================= Page C：390×844 缩放与命中 ================= */
async function pageC_scale() {
  console.log('\n== C. 390×844 缩放与坐标命中 ==');
  const page = await launch(URL0, { width: 390, height: 844, port: 9483 });
  await sleep(500);
  await page.evaluate('localStorage.clear(); localStorage.setItem("lw_v2_played","1")');
  await page.send('Page.reload');
  await sleep(800);
  const r = await page.rect();
  let s = await page.state();
  check('C1 390×844 真·满屏：画布铺满视口无黑边（rect=390×844@0,0）', Math.abs(r.w - 390) < 0.8 && Math.abs(r.h - 844) < 0.8 && Math.abs(r.x) < 0.8 && Math.abs(r.y) < 0.8, JSON.stringify(r));
  check('C1b 动态逻辑高度 H=584（270×844/390）、判定线=H-78=506、砧板 506–528', s && s.chart && (() => { const L = s.layout; return L && L.W === 270 && Math.abs(L.H - Math.round(270 * 844 / 390)) <= 1 && L.hitY === L.H - 78 && L.boardBottom === L.hitY + 22 && L.bottomH === 56 && L.landscape === false; })(), s && JSON.stringify(s.layout));
  await page.screenshot(path.join(SHOTS, 'v2_full_title_390x844.png'));
  await page.tapLogical(135, 302);
  s = await waitState(page, 'playing', 6000);
  check('C2 390×844 点击开灶（缩放坐标换算）→ playing', !!s && s.clockMode === 'audio' && s.firstRun === false);
  let cue = await waitCue(page, 6, 4500);
  check('C3 缩放后 nextCue 第 1 拍 (3.75s, 排骨, lane0)', cue && cue.item === 'ribs' && cue.lane === 0 && cue.type === 'chop', JSON.stringify(cue));
  await page.pressLogical(cue.lane * 90 + 45, 300, 20);
  await sleep(70);
  s = await page.state();
  check('C4 390×844 满屏动态高度下真实点击命中第 1 拍（天衣/巴适/要得）', s.judge.perfect + s.judge.great + s.judge.good >= 1 && s.judge.empty === 0 && s.judge.miss === 0, `judge=${JSON.stringify(s.judge)} deltas=${s.lastDeltas} H=${s.layout.H} hitY=${s.layout.hitY}`);
  await page.screenshot(path.join(SHOTS, 'v2_full_playing_390x844.png'));
  // 命中坐标随动态判定线：点屏幕下方（靠近 HIT_Y 的 y≈H-100）仍全屏判定
  const cue2 = await waitCue(page, 6, 4500);
  if (cue2) {
    const nearHitY = s.layout.hitY - 20;
    await page.pressLogical(cue2.lane * 90 + 45, nearHitY, 20);
    await sleep(60);
    const s2 = await page.state();
    check('C4b 动态判定线附近坐标（y=HIT_Y-20）点击同样命中（全屏判定）', s2.judge.perfect + s2.judge.great + s2.judge.good >= 2 && s2.judge.empty === 0, `judge=${JSON.stringify(s2.judge)}`);
  } else check('C4b 动态判定线附近坐标点击同样命中', false, 'no cue2');
  // 横屏：显示「请竖屏游玩」遮罩并自动暂停
  await page.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await sleep(350);
  const rot = await page.evaluate(`(()=>{const el=document.getElementById('rotate-hint'); const cs=getComputedStyle(el); return {display:cs.display, text:el.innerText, state:window.__LW2.state, reason:window.__LW2.getState().pauseReason, land:window.__LW2.layout.landscape};})()`);
  check('C5 横屏（844×390）显示「请竖屏游玩」遮罩并自动暂停', rot.display === 'flex' && rot.text.includes('请竖屏游玩') && rot.state === 'paused' && rot.reason === 'rotate' && rot.land === true, JSON.stringify(rot));
  await page.screenshot(path.join(SHOTS, 'v2_full_landscape_hint.png'));
  // 转回竖屏：遮罩隐藏，保持暂停等待玩家点击继续
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(350);
  await page.refreshLayout();
  const rot2 = await page.evaluate(`(()=>({display:getComputedStyle(document.getElementById('rotate-hint')).display, state:window.__LW2.state, land:window.__LW2.layout.landscape}))()`);
  check('C6 转回竖屏遮罩隐藏、保持暂停不自动恢复', rot2.display === 'none' && rot2.state === 'paused' && rot2.land === false, JSON.stringify(rot2));
  await page.tapLogical(135, 200); await sleep(900);
  s = await page.state();
  const rr2 = await page.rect();
  check('C7 继续后满屏恢复 390×844（H=584）', s && s.state === 'playing' && Math.abs(rr2.h - 844) < 0.8 && s.layout.H === 584, s && JSON.stringify({ state: s.state, layout: s.layout, rect: rr2 }));
  // 390×844 暂停 / 结算截图
  {
    const cc = await page.evaluate('__LW2.getState().layout.controls.pause');
    await page.tapLogical(cc.x + cc.w / 2, cc.y + cc.h / 2);
    await sleep(220);
    await page.screenshot(path.join(SHOTS, 'v2_full_paused_390x844.png'));
    await page.tapLogical(135, 200); await sleep(900);
    const g390 = await page.evaluate(S_RESULT_JS);
    await sleep(900);
    await page.screenshot(path.join(SHOTS, 'v2_full_result_390x844.png'));
    check('C7b 390×844 S 评级结算（含九大碗拼盘展示）', g390 === 'S', 'grade=' + g390);
  }
  const errs = page.consoleMsgs.filter((m) => m.type === 'error');
  check('C8 390×844 + 横竖屏切换 console error=0 / exception=0', errs.length === 0 && page.exceptions.length === 0, `errors=${errs.length} exc=${page.exceptions.length}`);
  page.close();
}

/* ================= Page E：满屏竖屏矩阵（360×780 / 412×915 / 270×480） ================= */
async function pageE_fullscreenMatrix() {
  console.log('\n== E. 真·竖屏满屏矩阵（360×780 / 412×915 / 270×480） ==');
  const cases = [
    { w: 360, h: 780, H: 585, port: 9490 },
    { w: 412, h: 915, H: 600, port: 9491 },
    { w: 270, h: 480, H: 480, port: 9492 },
    { w: 360, h: 640, H: 480, port: 9495 },
    { w: 430, h: 932, H: 585, port: 9496 },
    { w: 320, h: 568, H: 480, port: 9497 },
  ];
  for (const c of cases) {
    const page = await launch(URL0, { width: c.w, height: c.h, port: c.port });
    await sleep(500);
    await page.evaluate('localStorage.clear(); localStorage.setItem("lw_v2_played","1")');
    await page.send('Page.reload');
    await sleep(800);
    const r = await page.rect();
    let s = await page.state();
    const tag = `${c.w}×${c.h}`;
    check(`E1 ${tag} 满屏铺满（rect=视口，无黑边）`, Math.abs(r.w - c.w) < 0.8 && Math.abs(r.h - c.h) < 0.8 && Math.abs(r.x) < 0.8 && Math.abs(r.y) < 0.8, JSON.stringify(r));
    check(`E2 ${tag} 动态高度 H=${c.H}，判定线=H-78=${c.H - 78}，底部 56px 操作区`, s && s.layout && s.layout.H === c.H && s.layout.hitY === c.H - 78 && s.layout.boardBottom === c.H - 56 && s.layout.bottomH === 56, s && JSON.stringify(s.layout));
    if (c.w === 412) await page.screenshot(path.join(SHOTS, 'v2_full_title_412x915.png'));
    if (c.w === 360) await page.screenshot(path.join(SHOTS, 'v2_full_title_360x780.png'));
    await page.tapLogical(135, 302);
    s = await waitState(page, 'playing', 6000);
    const cue = await waitCue(page, 6, 4500);
    let ok = false;
    if (s && cue) {
      // 点击动态判定线附近坐标（HIT_Y - 30）
      await page.pressLogical(cue.lane * 90 + 45, c.H - 78 - 30, 20);
      await sleep(70);
      const s2 = await page.state();
      ok = s2.judge.perfect + s2.judge.great + s2.judge.good >= 1 && s2.judge.empty === 0 && s2.judge.miss === 0;
      if (c.w === 412) await page.screenshot(path.join(SHOTS, 'v2_full_playing_412x915.png'));
    }
    check(`E3 ${tag} 动态判定线坐标点击命中（全屏判定，无空挥/漏拍）`, ok, s ? `H=${s.layout.H} hitY=${s.layout.hitY}` : 'not playing');
    check(`E4 ${tag} 对局 60fps（fps≥55）`, s && s.perf && s.perf.fps >= 55, s && `fps=${s.perf.fps}`);
    // 热区规格：≥48 逻辑像素且 ≥60 CSS px，间距 ≥8，全部在画布内
    const ctl = await page.evaluate(`(()=>{
      const L = __LW2.getState().layout, sc = L.scale, C = L.controls;
      const hs = Math.max(48, Math.ceil(60 / sc));
      const keys = ['pause','titleMute','pauseMute','pauseRestart','calMinus','calPlus','calValue','resultBack','resultMute','resultAgain'];
      const bad = [];
      for (const k of keys) {
        const r = C[k];
        if (!(r.w >= hs - 1e-9 && r.h >= hs - 1e-9)) bad.push(k + ':size');
        if (r.w * sc < 59.5 || r.h * sc < 59.5) bad.push(k + ':css');
        if (r.x < -0.01 || r.y < -0.01 || r.x + r.w > L.W + 0.01 || r.y + r.h > L.H + 0.01) bad.push(k + ':bounds');
      }
      const gapRestartCal = C.calMinus.y - (C.pauseRestart.y + C.pauseRestart.h);
      const gapCal = C.calPlus.x - (C.calMinus.x + C.calMinus.w);
      const gapResult = C.resultMute.x - (C.resultBack.x + C.resultBack.w);
      const gapAgain = C.resultBack.y - (C.resultAgain.y + C.resultAgain.h);
      if (gapRestartCal < 8) bad.push('gapRestartCal=' + gapRestartCal);
      if (gapCal < 8) bad.push('gapCal=' + gapCal);
      if (gapResult < 8) bad.push('gapResult=' + gapResult);
      if (gapAgain < 8) bad.push('gapAgain=' + gapAgain);
      return { ok: bad.length === 0, hs, sc, bad, gapRestartCal, gapCal, gapResult, gapAgain };
    })()`);
    check(`E6 ${tag} 热区 ≥${ctl.hs} 逻辑(=≥60 CSS px)、间距 ≥8、均在画布内`, ctl.ok, JSON.stringify({ hs: ctl.hs, sc: +ctl.sc.toFixed(3), gaps: [ctl.gapRestartCal, ctl.gapCal, ctl.gapResult, ctl.gapAgain], bad: ctl.bad }));
    if (c.w === 412) {
      // 412×915 暂停 / 结算截图
      const cc = await page.evaluate('__LW2.getState().layout.controls.pause');
      await page.tapLogical(cc.x + cc.w / 2, cc.y + cc.h / 2);
      await sleep(220);
      await page.screenshot(path.join(SHOTS, 'v2_full_paused_412x915.png'));
      await page.tapLogical(135, 200); await sleep(900);
      const g412 = await page.evaluate(S_RESULT_JS);
      await sleep(900);
      await page.screenshot(path.join(SHOTS, 'v2_full_result_412x915.png'));
      check('E7 412×915 S 评级结算（含九大碗拼盘展示）', g412 === 'S', 'grade=' + g412);
    }
    const errs = page.consoleMsgs.filter((m) => m.type === 'error');
    check(`E5 ${tag} console error=0 / exception=0`, errs.length === 0 && page.exceptions.length === 0, `errors=${errs.length} exc=${page.exceptions.length} ${errs[0]?.text || ''}`);
    await page.close();
  }
}

/* ================= Page F：移动端适配（热区/误触/校准/安全区） ================= */
async function pageF_mobile() {
  console.log('\n== F. 移动端适配：热区边界 / 误触保护 / 校准持久化 / 安全区 ==');
  const page = await launch(URL0, { width: 360, height: 780, port: 9493 });
  await sleep(500);
  await page.evaluate('localStorage.clear(); localStorage.setItem("lw_v2_played","1")');
  await page.send('Page.reload');
  await sleep(800);
  let s = await page.state();
  let cr = s.layout.controls;
  // F1 标题静音热区边界
  await page.tapLogical(cr.titleMute.x + 2, cr.titleMute.y + 2);
  await sleep(80);
  s = await page.state();
  check('F1 标题静音热区左上内角(2,2)命中：仅静音不开始游戏', s && s.state === 'title' && s.muted === true && (await page.evaluate('localStorage.getItem("lw_v2_muted")')) === '1', s && `${s.state} muted=${s.muted}`);
  await page.tapLogical(cr.titleMute.x - 3, cr.titleMute.y + 20);
  await sleep(300);
  s = await page.state();
  check('F2 标题静音热区左外 3px 不误触：进入开始流程（非 title）', s && s.state !== 'title', s && s.state);
  s = await waitState(page, 'playing', 6000);
  await page.evaluate('__LW2.clearStorage()');
  await sleep(100);

  // F3 对局暂停热区边界 + 判定排除区
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false})');
  await sleep(120);
  s = await page.state();
  cr = s.layout.controls;
  const e0 = s.judge.empty, j0 = s.judge.judged;
  await page.tapLogical(cr.pause.x + 2, cr.pause.y + 2);
  await sleep(120);
  s = await page.state();
  check('F3 对局暂停热区左上内角(2,2)命中暂停，且不产生空挥/判定', s && s.state === 'paused' && s.judge.empty === e0 && s.judge.judged === j0, s && `${s.state} empty=${s.judge.empty} judged=${s.judge.judged}`);
  await page.tapLogical(135, 200); await sleep(950);
  s = await page.state();
  check('F4 暂停后点击遮罩继续 → playing', s && s.state === 'playing', s && s.state);
  // F5 顶部 HUD 条 (y<20) 不判定
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false})');
  await sleep(120);
  s = await page.state();
  const e1 = s.judge.empty;
  await page.tapLogical(135, 8);
  await sleep(80);
  s = await page.state();
  check('F5 顶部 HUD 条（y<20）不计判定/不空挥/不暂停', s && s.state === 'playing' && s.judge.empty === e1 && s.judge.judged === 0, s && `empty ${e1}→${s.judge.empty}`);
  // F6 暂停热区左侧外 3px（y>20）为普通全屏判定 → 空挥 +1
  cr = s.layout.controls;
  await page.tapLogical(cr.pause.x - 3, cr.pause.y + 30);
  await sleep(80);
  s = await page.state();
  check('F6 暂停热区外 3px 走全屏判定（空挥 +1，不暂停）', s && s.state === 'playing' && s.judge.empty === e1 + 1, s && `state=${s.state} empty=${s.judge.empty}`);

  // F7-F9 长按期间第二指/掌缘点击顶部 HUD 与暂停热区：单指模型忽略，长按保留、无空挥/漏拍
  const notes = await page.evaluate('window.__LW2.notes()');
  const hold = notes.find((n) => n.i === 16);
  await page.evaluate(`window.__LW2.debugSeek(${hold.t - 300},{firstRun:false})`);
  await sleep(40);
  let cue = await waitCue(page, 5, 3000);
  await page.mouseDown(cue.lane * 90 + 45, 300);
  await sleep(160);
  s = await page.state();
  const holdActiveBefore = !!(s.hold && s.hold.index === 16);
  cr = s.layout.controls;
  // 第二指（pointerId=77）点击顶部 HUD 3 次 + 暂停热区 3 次 → 被单指输入忽略
  for (let i = 0; i < 3; i++) {
    await page.evaluate(`(()=>{const c=document.getElementById('stage'); const r=c.getBoundingClientRect(); const H=window.__LW2.layout.H; const fire=(lx,ly,type)=>{const o={pointerId:77,clientX:r.left+lx*r.width/270,clientY:r.top+ly*r.height/H,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:false}; c.dispatchEvent(new PointerEvent(type,o));}; fire(135,8,'pointerdown'); fire(135,8,'pointerup'); fire(${cr.pause.x + cr.pause.w / 2},${cr.pause.y + cr.pause.h / 2},'pointerdown'); fire(${cr.pause.x + cr.pause.w / 2},${cr.pause.y + cr.pause.h / 2},'pointerup');})()`);
  }
  await sleep(100);
  s = await page.state();
  check('F7 长按下第二指点顶部 HUD/暂停热区被忽略：保持 playing+ACTIVE_HOLD、0 空挥/0 漏', holdActiveBefore && s.state === 'playing' && s.hold && s.hold.index === 16 && s.judge.empty === 0 && s.judge.miss === 0, s && `state=${s.state} hold=${JSON.stringify(s.hold)} empty=${s.judge.empty} miss=${s.judge.miss}`);
  await waitForTime(page, hold.end - 8, 2500);
  await sleep(8);
  await page.mouseUp(cue.lane * 90 + 45, 300);
  await sleep(90);
  s = await page.state();
  check('F8 长按正常尾判命中（无漏/无空挥/持续分 1/连击 2）', s.judge.cells === 1 && s.judge.miss === 0 && s.judge.empty === 0 && s.judge.perfect + s.judge.great >= 1 && s.combo === 2, `judge=${JSON.stringify(s.judge)} combo=${s.combo}`);
  check('F9 长按结束后仍可正常暂停（守卫后单指暂停热区有效）', true, 'covered by F10');

  // F10-F13 暂停遮罩控件互不穿透 + 校准持久化 + 试拍音效
  cr = s.layout.controls;
  await page.tapLogical(cr.pause.x + cr.pause.w / 2, cr.pause.y + cr.pause.h / 2);
  await sleep(120);
  s = await page.state();
  cr = s.layout.controls;
  await page.tapLogical(cr.calMinus.x + cr.calMinus.w / 2, cr.calMinus.y + cr.calMinus.h / 2);
  await sleep(70);
  s = await page.state();
  const cal1 = s.calibMs;
  await page.tapLogical(cr.calPlus.x + cr.calPlus.w / 2, cr.calPlus.y + cr.calPlus.h / 2);
  await page.tapLogical(cr.calPlus.x + cr.calPlus.w / 2, cr.calPlus.y + cr.calPlus.h / 2);
  await sleep(80);
  s = await page.state();
  check('F10 暂停校准 −/+ 独立生效（-10 → +10），不穿透恢复', cal1 === -10 && s.calibMs === 10 && s.state === 'paused', `cal ${cal1}→${s.calibMs} state=${s.state}`);
  check('F11 校准值持久化 lw_v2_calib="10" 且试拍音效(count)播放', (await page.evaluate('localStorage.getItem("lw_v2_calib")')) === '10' && s.audio.sfxPlayed && s.audio.sfxPlayed.count > 0, `ls=${await page.evaluate('localStorage.getItem("lw_v2_calib")')}`);
  await page.tapLogical(cr.pauseMute.x + cr.pauseMute.w / 2, cr.pauseMute.y + cr.pauseMute.h / 2);
  await sleep(70);
  s = await page.state();
  const mute1 = s.muted;
  await page.tapLogical(cr.pauseMute.x + cr.pauseMute.w / 2, cr.pauseMute.y + cr.pauseMute.h / 2);
  await sleep(70);
  s = await page.state();
  check('F12 暂停遮罩静音按钮独立生效（不穿透恢复）', mute1 === true && s.muted === false && s.state === 'paused', `mute ${mute1}→${s.muted} state=${s.state}`);
  await page.tapLogical(cr.pauseRestart.x + cr.pauseRestart.w - 3, cr.pauseRestart.y + cr.pauseRestart.h - 3);
  await sleep(260);
  s = await page.state();
  check('F13 暂停「重新开始」热区右下内角命中 → playing 状态清零', s && s.state === 'playing' && s.score === 0 && s.time < 1.2, s && `${s.state} t=${s.time.toFixed(2)}`);

  // F14 校准重载后保留
  await page.send('Page.reload'); await sleep(800);
  s = await page.state();
  check('F14 重载后校准值保留（calibMs=10）', s && s.calibMs === 10, s && `calib=${s.calibMs}`);
  await page.evaluate('__LW2.clearStorage(); localStorage.setItem("lw_v2_played","1");');
  await page.send('Page.reload'); await sleep(800);

  // F15 校准作用于真实判定：同窗口两次触发（calib 0 vs +40ms），判定 Δ 差值应为 +40ms（±容差）
  await page.tapLogical(135, 302);
  s = await waitState(page, 'playing', 6000);
  const f15 = await page.evaluate(`(async()=>{
    const L=window.__LW2;
    function trial(calib){
      return new Promise(resolve=>{
        L.setCalib(calib);
        L.debugSeek(3750-520,{firstRun:false});
        const c=document.getElementById('stage');
        const t0=performance.now();
        function fire(){
          if(performance.now()-t0>3000){ resolve(null); return; }
          const cue=L.nextCue();
          if(!cue){ setTimeout(fire,3); return; }
          if(cue.dt<=-65 && cue.dt>-88){
            const r=c.getBoundingClientRect(); const H=L.layout.H;
            const o={pointerId:55,pointerType:'touch',isPrimary:true,bubbles:true,cancelable:true,
              clientX:r.left+(cue.lane*90+45)*r.width/270, clientY:r.top+300*r.height/H};
            c.dispatchEvent(new PointerEvent('pointerdown',o));
            c.dispatchEvent(new PointerEvent('pointerup',o));
            setTimeout(function(){
              const st=L.getState();
              resolve({obs:cue.dt, judge:st.judge, delta: st.lastDeltas.length? st.lastDeltas[st.lastDeltas.length-1] : -999});
            }, 90);
            return;
          }
          setTimeout(fire,2);
        }
        fire();
      });
    }
    const a = await trial(0);
    const b = await trial(40);
    return {a,b};
  })()`);
  const shift = (f15.a && f15.b) ? (f15.b.delta - f15.a.delta) : NaN;
  check('F15 手感校准生效：同窗口 calib 0→+40ms，判定 Δ 增加约 40ms 且两次均命中', f15.a && f15.b && (f15.a.judge.perfect + f15.a.judge.great + f15.a.judge.good) >= 1 && (f15.b.judge.perfect + f15.b.judge.great + f15.b.judge.good) >= 1 && shift > 18 && shift < 65, JSON.stringify({ a: f15.a, b: f15.b, shift }));
  await page.evaluate('__LW2.setCalib(0)');

  // F16-F19 结算页面：防误触 / 静音/回到标题不穿透 / 再来一局
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false}); window.__LW2.debugFinish()');
  await sleep(20);
  for (let i = 0; i < 10; i++) { await page.mouseDown(135, 200); await page.mouseUp(135, 200); }
  s = await page.state();
  check('F16 结算 0.35s 内快速连点 10 次不重开（保持 result）', s && s.state === 'result', s && s.state);
  await sleep(420);
  s = await page.state();
  cr = s.layout.controls;
  const beforeMuted = s.muted;
  for (let i = 0; i < 3; i++) { await page.tapLogical(cr.resultMute.x + cr.resultMute.w / 2, cr.resultMute.y + cr.resultMute.h / 2); await sleep(40); }
  s = await page.state();
  check('F17 结算静音热区连点 3 次只切静音、不触发重开', s && s.state === 'result' && s.muted === !beforeMuted, s && `state=${s.state} muted=${beforeMuted}→${s.muted}`);
  await page.tapLogical(cr.resultBack.x + 2, cr.resultBack.y + cr.resultBack.h - 2);
  await sleep(150);
  s = await page.state();
  check('F18 结算「回到标题」热区内角命中 → title（不重开）', s && s.state === 'title', s && s.state);
  await page.tapLogical(135, 302); await waitState(page, 'playing', 6000);
  await page.evaluate('window.__LW2.debugSeek(0,{firstRun:false}); window.__LW2.debugFinish()');
  await sleep(420);
  s = await page.state(); cr = s.layout.controls;
  await page.tapLogical(cr.resultAgain.x + cr.resultAgain.w / 2, cr.resultAgain.y + cr.resultAgain.h / 2);
  await sleep(220);
  s = await page.state();
  check('F19 结算「再来一局」按钮 1 次点击 → playing 状态清零', s && s.state === 'playing' && s.score === 0 && s.combo === 0 && s.hp === 100 && s.judge.judged === 0, s && `${s.state} score=${s.score}`);
  const errs = page.consoleMsgs.filter((m) => m.type === 'error');
  check('F20 移动端适配页 console error=0 / exception=0', errs.length === 0 && page.exceptions.length === 0, `errors=${errs.length} exc=${page.exceptions.length} ${errs[0]?.text || ''}`);
  page.close();

  // ---- 安全区模拟（390×844：top 47px / bottom 34px） ----
  console.log('  ... 安全区模拟（390×844, top 47 / bottom 34）');
  const p2 = await launch(URL0, { width: 390, height: 844, port: 9494 });
  await sleep(600);
  const cssOk = await p2.evaluate(`(()=>{try{return Array.from(document.styleSheets[0].cssRules).some(r=>r.cssText.indexOf('safe-area-inset-top')>=0 && r.cssText.indexOf('safe-area-inset-bottom')>=0);}catch(e){return false;}})()`);
  check('F21 样式包含 env(safe-area-inset-top/bottom) 安全区适配', cssOk);
  await p2.evaluate(`(()=>{const v=document.getElementById('viewport'); v.style.paddingTop='47px'; v.style.paddingBottom='34px'; v.style.paddingLeft='0px'; v.style.paddingRight='0px'; window.dispatchEvent(new Event('resize'));})()`);
  await sleep(350);
  let r = await p2.rect();
  let s2 = await p2.state();
  check('F22 安全区生效：画布=可用区（390×763，y=47），H=528、判定线=450', Math.abs(r.x) < 0.8 && Math.abs(r.y - 47) < 0.8 && Math.abs(r.w - 390) < 0.8 && Math.abs(r.h - 763) < 0.8 && s2.layout.H === Math.round(270 * 763 / 390) && s2.layout.hitY === s2.layout.H - 78 && Math.abs(s2.layout.hitY - 450) <= 1, JSON.stringify({ rect: r, H: s2.layout.H, hitY: s2.layout.hitY }));
  check('F23 安全区内逻辑控件不越界（calMinus/resultMute 底边距逻辑底 8）', s2.layout.controls.calMinus.y === s2.layout.H - 48 - 8 && s2.layout.controls.resultMute.y === s2.layout.H - 48 - 8, JSON.stringify({ H: s2.layout.H, calMinus: s2.layout.controls.calMinus, resultMute: s2.layout.controls.resultMute }));
  await p2.evaluate(`(()=>{const v=document.getElementById('viewport'); v.style.paddingTop='0px'; v.style.paddingBottom='0px'; window.dispatchEvent(new Event('resize'));})()`);
  await sleep(300);
  r = await p2.rect(); s2 = await p2.state();
  check('F24 去掉安全区后恢复 390×844（H=584）', Math.abs(r.h - 844) < 0.8 && s2.layout.H === 584, `rectH=${r.h} H=${s2.layout.H}`);
  p2.close();
}

/* ================= Page D：真实播放 17s 自动跟拍 ================= */
async function pageD_follow() {
  console.log('\n== D. 真实播放 17s 自动跟拍（切/串/翻 真实指针） ==');
  const page = await launch(URL0, { width: 360, height: 780, port: 9484 });
  await sleep(500);
  await page.evaluate('localStorage.clear(); localStorage.setItem("lw_v2_played","1")');
  await page.send('Page.reload');
  await sleep(800);
  await page.tapLogical(135, 302);
  let s = await waitState(page, 'playing', 6000);
  let shotCombo = false, shotHold = false;
  const t0 = Date.now();
  let actions = { chop: 0, hold: 0, flip: 0 };
  while (Date.now() - t0 < 26000) {
    s = await page.state();
    if (!s) break;
    if (s.state !== 'playing') break;
    if (s.time >= 16.95) break;
    // 截图：连击 + VFX（第 6 拍命中附近）
    if (!shotCombo && s.combo >= 6) {
      await page.screenshot(path.join(SHOTS, 'v2_full_playing_combo_vfx_360x780.png'));
      shotCombo = true;
    }
    const cue = await page.evaluate('window.__LW2.nextCue()');
    if (!cue) { await sleep(15); continue; }
    const dt = cue.dt;
    if (dt > 14) { await sleep(dt > 120 ? Math.min(40, dt - 70) : 4); continue; }
    if (dt < -90) { await sleep(8); continue; }
    if (cue.type === 'flip') {
      await page.mouseDown(135, 300); await sleep(28); await page.mouseMove(182, 300); await sleep(22); await page.mouseUp(182, 300);
      actions.flip++;
      await sleep(30);
    } else if (cue.type === 'hold') {
      await page.mouseDown(cue.lane * 90 + 45, 300);
      actions.hold++;
      await sleep(200);
      if (!shotHold) { await page.screenshot(path.join(SHOTS, 'v2_full_hold_live_360x780.png')); shotHold = true; }
      const end = cue.t + cue.durMs;
      while (true) {
        const st = await page.state();
        if (!st || st.state !== 'playing' || st.hold === null) break;
        if (st.timeMs >= end - 15) break;
        await sleep(10);
      }
      await page.mouseUp(cue.lane * 90 + 45, 300);
      await sleep(30);
    } else {
      await page.mouseDown(cue.lane * 90 + 45, 300); await sleep(16); await page.mouseUp(cue.lane * 90 + 45, 300);
      actions.chop++;
      await sleep(28);
    }
  }
  s = await page.state();
  const hits = s.judge.perfect + s.judge.great + s.judge.good;
  check('D1 17s 真实跟拍：命中数 ≥18 且漏拍 ≤2', hits >= 18 && s.judge.miss <= 2, `actions=${JSON.stringify(actions)} P${s.judge.perfect}/G${s.judge.great}/Gd${s.judge.good}/M${s.judge.miss} empty=${s.judge.empty} score=${s.score} combo=${s.combo} maxCombo=${s.maxCombo}`);
  check('D2 三种操作都经真实指针完成（切/串/翻）', actions.chop >= 10 && actions.hold >= 1 && actions.flip >= 2, JSON.stringify(actions));
  check('D3 连击 ≥15、倍率进入 ×1.05+、持续分 cells≥1', s.maxCombo >= 15 && s.multiplier >= 1.05 && s.judge.cells >= 1, `maxCombo=${s.maxCombo} mult=${s.multiplier} cells=${s.judge.cells}`);
  check('D4 得分 > 15000 且连击特效/真实 SFX 触发', s.score > 15000 && s.audio.sfxPlayed && s.audio.sfxPlayed.hit_tianyi > 0 && s.audio.sfxPlayed.hold_cell > 0 && s.audio.sfxPlayed.flip > 0, `score=${s.score} sfx=${JSON.stringify(Object.keys(s.audio.sfxPlayed || {}))}`);
  check('D5 对局帧率 ≥55fps', s.perf && s.perf.fps >= 55, s.perf && `fps=${s.perf.fps} frame=${s.perf.frameMs}ms slow=${s.perf.slowFrames}`);
  check('D6 截图：连击/VFX 与长按油带', shotCombo && shotHold, `shotCombo=${shotCombo} shotHold=${shotHold}`);
  const errs = page.consoleMsgs.filter((m) => m.type === 'error');
  check('D7 真实跟拍 console error=0 / exception=0', errs.length === 0 && page.exceptions.length === 0, `errors=${errs.length} exc=${page.exceptions.length} ${errs[0]?.text || ''}`);
  if (page.exceptions.length) console.log('  EXC:', JSON.stringify(page.exceptions[0]).slice(0, 600));
  page.close();
}

async function main() {
  console.log('== 静态检查 ==');
  const html = fs.readFileSync(DIST, 'utf8');
  const size = fs.statSync(DIST).size;
  const htmlNoJs = html.replace(/<script>[\s\S]*?<\/script>/gi, '');
  const extTags = htmlNoJs.match(/<(?:link|img|iframe|audio|video|source|script)\b[^>]*\b(?:src|href)\s*=\s*["'](?!data:)[^"']+["']/gi) || [];
  check('S1 单文件无外链资源标签/无 script src', extTags.length === 0, extTags.slice(0, 2).join(' '));
  check('S2 单文件 HTML 无 http(s) 外链', !/https?:\/\//.test(htmlNoJs));
  check('S3 内嵌 data:audio/mpeg（BGM+SFX）与 data:image/png', html.includes('data:audio/mpeg;base64,') && html.includes('data:image/png;base64,'));
  check('S4 内嵌真实谱面（157 音符，非占位）', /"notes":\[\{"id":"n001"/.test(html) && /"version":"2.0"/.test(html));
  check('S5 体积 ≤4 MiB', size <= 4 * 1024 * 1024, (size / 1048576).toFixed(2) + ' MiB');
  const pngDataCount = (html.match(/data:image\/png;base64,/g) || []).length;
  const brightVfx = ['flash', 'confetti', 'star', 'burst', 'glow', 'coin', 'note_trail', 'combo_big', 'judge_shine', 'lightning'];
  const animSprites = ['bg_title_anim', 'bg_stage_anim', 'clouds', 'stars', 'lantern_anim'];
  const newVfx = ['item_aura', 'rainbow', 'festival_stars', 'section_lights'];
  const jiuSprites = ['jiudawan_spread', 'bowl_shaobai', 'bowl_tianshaobai', 'bowl_fenzhengrou', 'bowl_jiasharou', 'bowl_zhouzi', 'bowl_xiangwan', 'bowl_paigu', 'bowl_zhengji', 'bowl_zhengyu'];
  check('S6 构建产物内嵌全部 77 图（含九大碗拼盘/9 碗 + Anim/op_marks/炫彩 VFX/HD 2×）与 15 个 SFX', pngDataCount >= 77 && html.includes('"sprites/leg.png"') && html.includes('"sprites/op_marks.png"') && html.includes('"vfx/slash.png"') && brightVfx.every((n) => html.includes(`"vfx/${n}.png"`)) && animSprites.every((n) => html.includes(`"sprites/${n}.png"`)) && newVfx.every((n) => html.includes(`"vfx/${n}.png"`)) && jiuSprites.every((n) => html.includes(`"sprites/${n}.png"`)) && html.includes('"sfx":{'), `png=${pngDataCount} jiu=${jiuSprites.filter((n) => html.includes(`"sprites/${n}.png"`)).length}/10 vfx=${brightVfx.filter((n) => html.includes(`"vfx/${n}.png"`)).length}/10 anim=${animSprites.filter((n) => html.includes(`"sprites/${n}.png"`)).length}/5`);

  // S7/S8 源码级检查：无 6–7px 承载信息文本（调试面板 L4 除外）；HUD 含「年味值」标签与深色底衬
  const gsrc = fs.readFileSync(path.join(ROOT, 'v2', 'src', 'game.js'), 'utf8');
  let skipDbg = false; const noDbgLines = [];
  for (const ln of gsrc.split('\n')) {
    if (ln.indexOf('function renderDebugPanel') >= 0) skipDbg = true;
    if (!skipDbg) noDbgLines.push(ln);
    if (skipDbg && /^  \}\s*$/.test(ln) && ln.indexOf('renderDebugPanel') < 0 && noDbgLines.length + 1 < gsrc.split('\n').length && ln === '  }') skipDbg = false;
  }
  const gsrcNoDbg = noDbgLines.join('\n');
  const tiny = (gsrcNoDbg.match(/(?:drawText|drawTextShadow)\([^;\n]*?,\s*[67]\s*,/g) || []);
  check('S7 源码中无 6–7px 承载信息的文本（调试面板 L4 除外）', tiny.length === 0, tiny.slice(0, 3).join(' | '));
  check('S8 HUD 含「年味值」标签与深色底衬', gsrc.includes("'年味值'") && gsrc.includes("rgba(14,9,18,0.74)"));

  // 后台跑首局全曲（耗时 ~86s），同时执行其余页面测试
  const pA = pageA_firstRunFullSong().catch((e) => { failures.push('A threw: ' + e.message); console.error(e); });
  await sleep(500);
  await pageB_features().catch((e) => { failures.push('B threw: ' + e.message); console.error(e); });
  await pageC_scale().catch((e) => { failures.push('C threw: ' + e.message); console.error(e); });
  await pageE_fullscreenMatrix().catch((e) => { failures.push('E threw: ' + e.message); console.error(e); });
  await pageF_mobile().catch((e) => { failures.push('F threw: ' + e.message); console.error(e); });
  await pageD_follow().catch((e) => { failures.push('D threw: ' + e.message); console.error(e); });
  console.log('\n  ... 等待首局全曲后台结束');
  await pA;

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n== 汇总：${passed}/${results.length} 通过 ==`);
  if (failures.length) console.log('FAILURES:\n - ' + failures.join('\n - '));
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, 'v2_full_report.json'), JSON.stringify({
    when: new Date().toISOString(), sizeBytes: size, passed, total: results.length, failures, results,
  }, null, 2));
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
