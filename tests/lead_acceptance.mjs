// Lead 独立验收（不依赖 tests/v2_full.mjs 的断言逻辑）：真实加载 v2/dist/index.html
// 覆盖：满屏竖屏/横屏提示/音频与谱面加载/首局保底与灶火下限/全屏任意处判定/判定窗口/
//       长按（正常、尾漏、超尾自动要得）/翻面（左滑、点按不触发、慢拖不触发）/暂停恢复/熄火强制 C
import path from 'node:path';
import fs from 'node:fs';
import { launch, DIST, SHOTS, sleep, waitState } from './v2_harness.mjs';

const out = [];
const rec = (name, ok, detail) => { out.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) }); console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? ' — ' + detail : ''}`); };
const url = 'file:///' + DIST.replace(/\\/g, '/');

/* ---------- 1) 满屏竖屏 + 加载 ---------- */
for (const [w, h, port] of [[360, 780, 9531], [390, 844, 9532], [412, 915, 9533], [270, 480, 9534]]) {
  const p = await launch(url, { width: w, height: h, port });
  await sleep(600);
  const r = await p.rect();
  const info = await p.evaluate('JSON.stringify({sh:document.scrollingElement.scrollHeight,sw:document.scrollingElement.scrollWidth,ih:innerHeight,iw:innerWidth,ir:getComputedStyle(document.getElementById("stage")).imageRendering})');
  const i = JSON.parse(info);
  rec(`满屏竖屏 ${w}x${h}`, Math.abs(r.x) < 1 && Math.abs(r.y) < 1 && Math.abs(r.w - w) < 1 && Math.abs(r.h - h) < 1 && i.sh <= i.ih + 1 && i.sw <= i.iw + 1, `rect=${r.w.toFixed(1)}x${r.h.toFixed(1)} scroll=${i.sw}x${i.sh} pixelated=${i.ir}`);
  if (w === 360) {
    const s = await p.state();
    rec('标题态加载（67+ 图 / 无缺失）', s && s.state === 'title' && s.assets.imageCount >= 67 && s.assets.missing.length === 0, `state=${s && s.state} imgs=${s.assets.imageCount} missing=${JSON.stringify(s.assets.missing)}`);
  }
  await p.close();
}

/* ---------- 2) 横屏提示 ---------- */
{
  const p = await launch(url, { width: 844, height: 390, port: 9535 });
  await sleep(600);
  const info = await p.evaluate('(()=>{const e=document.getElementById("rotate-hint"); if(!e) return "no-el"; const cs=getComputedStyle(e); return cs.display+":"+cs.visibility+":"+cs.opacity;})()');
  rec('横屏显示「请竖屏游玩」遮罩', /flex|block/.test(info) && !/none/.test(info), info);
  await p.screenshot(path.join(SHOTS, 'lead_acc_landscape.png'));
  await p.close();
}

/* ---------- 3) 首局：不操作 16s（自动天衣 4 + 灶火下限 20 不熄火） ---------- */
{
  const p = await launch(url, { width: 360, height: 780, port: 9536 });
  await sleep(700);
  await p.tapLogical(135, 330);
  await waitState(p, 'playing', 5000);
  await sleep(16000);
  const s = await p.state();
  const played = await p.evaluate('localStorage.getItem("lw_v2_played")');
  rec('首局不操作：前 4 音符自动天衣', s.firstRun === true && s.judge.tianyi === 4 && s.judge.perfect === 4 && s.judge.miss > 0, `firstRun=${s.firstRun} perfect=${s.judge.perfect} miss=${s.judge.miss}`);
  rec('首局灶火下限 20 不熄火', s.state === 'playing' && s.hp === 20 && s.stoveOut === false, `state=${s.state} hp=${s.hp}`);
  rec('首局进行中未写 lw_v2_played', played === null, `lw_v2_played=${played}`);
  await p.screenshot(path.join(SHOTS, 'lead_acc_firstrun_idle.png'));
  await p.close();
}

/* ---------- 4) 第二局：手势/判定窗口/长按/翻面/暂停（脚本化真实指针） ---------- */
{
  const p = await launch(url, { width: 360, height: 780, port: 9537 });
  await p.evaluate('localStorage.setItem("lw_v2_played","1")');
  await p.send('Page.reload'); await sleep(900);
  await p.tapLogical(135, 330);
  await waitState(p, 'playing', 5000);
  await sleep(300);
  {
    const s0 = await p.state();
    rec('对局加载：谱面 157 / refMax 192525 / 阈值 / 音频 84.375s / 15 SFX', s0.notesCount === 157 && s0.refMax === 192525 && s0.thresholds.S === 173270 && s0.thresholds.A === 150170 && s0.thresholds.Bp === 127070 && s0.thresholds.B === 96260 && s0.audio && Math.abs(s0.audio.duration - 84.375) < 0.01 && s0.audio.sfxLoaded === 15 && s0.assets.missing.length === 0, `notes=${s0.notesCount} refMax=${s0.refMax} dur=${s0.audio && s0.audio.duration} sfx=${s0.audio && s0.audio.sfxLoaded} decodeMs=${s0.audio && s0.audio.decodeMs}`);
  }
  const notes = await p.evaluate('window.__LW2.notes()');
  const snap = async () => p.state();

  const waitCue = async (idx, targetDt) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) {
      const c = await p.evaluate('window.__LW2.nextCue()');
      if (!c) { await sleep(5); continue; }
      if (c.index > idx) return false;
      if (c.index === idx) {
        if (c.dt <= targetDt + 4) return true;
        await sleep(Math.min(12, Math.max(1, c.dt - targetDt - 4)));
      }
      await sleep(1);
    }
    return false;
  };
  const press = async (x, y) => { await p.mouseDown(x, y); await sleep(14); await p.mouseUp(x, y); };
  const swipe = async (x, y, dx, dy, holdMs) => {
    const a = p.toClient(x, y), b = p.toClient(x + dx, y + dy);
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    if (holdMs) await sleep(holdMs);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y, button: 'left', buttons: 1 });
    await sleep(12);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  };
  const holdTo = async (idx, endOffset) => {
    const n = notes[idx];
    while (true) {
      const st = await snap();
      if (st.state !== 'playing') break;
      if (st.time * 1000 >= n.end + endOffset) break;
      await sleep(4);
    }
    await p.mouseUp(135, 300);
    await sleep(40);
  };

  // idx0..2：同一种判定，三个完全不同的落点（左轨音符点在右上方 / 底部 / 中间）
  await waitCue(0, 0); await press(250, 120);
  await waitCue(1, 0); await press(15, 430);
  await waitCue(2, 0); await press(135, 300);
  await sleep(120);
  let s = await snap();
  rec('全屏任意处判定（同音符不同落点均天衣）', s.judge.perfect === 3 && s.judge.empty === 0, `perfect=${s.judge.perfect} great=${s.judge.great} good=${s.judge.good} empty=${s.judge.empty} deltas=${JSON.stringify(s.lastDeltas.map(d => Math.round(d)))}`);

  // idx3..6：按实际 Δ 校验判定分档（Δ 由调度延迟决定，但分档必须与 |Δ| 严格一致）
  const gradeOf = (d) => { const a = Math.abs(d); return a <= 50 ? 'perfect' : a <= 95 ? 'great' : a <= 140 ? 'good' : 'miss'; };
  const winCases = [[3, 75], [4, -105], [5, -105], [6, 0]];
  let prevJ = { perfect: 3, great: 0, good: 0, miss: 0 };
  let winOk = true, winDetail = [];
  for (const [idx, target] of winCases) {
    await waitCue(idx, target); await press(135, 300); await sleep(80);
    const st = await snap(); const d = st.lastDeltas[st.lastDeltas.length - 1];
    const g = gradeOf(d); const okG = st.judge[g] === prevJ[g] + 1 && ['perfect','great','good'].includes(g) && (st.judge.perfect + st.judge.great + st.judge.good) === (prevJ.perfect + prevJ.great + prevJ.good + 1);
    if (!okG) winOk = false;
    winDetail.push(`#${idx} Δ=${d.toFixed(1)}→${g}${okG ? '' : '!!'}`);
    prevJ = { perfect: st.judge.perfect, great: st.judge.great, good: st.judge.good, miss: st.judge.miss };
  }
  rec('判定窗口：|Δ|≤50 天衣 / ≤95 巴适 / ≤140 要得（逐次按实际 Δ 核对分档）', winOk && winDetail.some(x => /→great/.test(x)) && winDetail.some(x => /→good/.test(x)) && winDetail.some(x => /→perfect/.test(x)), winDetail.join('  '));

  // idx7..15 正常点击（保持连击，验证倍率上升）
  for (let k = 7; k <= 15; k++) { await waitCue(k, 0); await press(135, 300); await sleep(20); }
  await sleep(60);
  let s15 = await snap();
  rec('连击倍率随连击上升', s15.combo >= 14 && s15.multiplier >= 1.05, `combo=${s15.combo} mult=${s15.multiplier}`);

  // idx16 首个长按（香肠串 2 拍）：正常按到尾
  await waitCue(16, 0); await p.mouseDown(135, 300); await sleep(10);
  await sleep(700);
  await p.screenshot(path.join(SHOTS, 'lead_acc_hold.png'));
  while (true) { const st = await snap(); if (st.time * 1000 >= notes[16].end - 12) break; await sleep(4); }
  await p.mouseUp(135, 300); await sleep(80);
  let s16 = await snap();
  const n16 = (await p.evaluate('window.__LW2.notes()'))[16];
  rec('长按：头判/持续分/尾判', n16.headGrade === 'perfect' && n16.tailGrade === 'perfect' && s16.judge.cells >= 1, `head=${n16.headGrade} tail=${n16.tailGrade} cells=${s16.judge.cells}`);

  // idx17,18 正常
  await waitCue(17, 0); await press(135, 300); await sleep(30);
  await waitCue(18, 0); await press(135, 300); await sleep(30);

  // idx19 flip chicken：向左滑 55px → 命中
  await waitCue(19, -10); await swipe(135, 300, -55, 0, 0); await sleep(90);
  let s19 = await snap();
  const n19 = (await p.evaluate('window.__LW2.notes()'))[19];
  rec('翻面：左滑命中', n19.result === 'perfect' || n19.result === 'great' || n19.result === 'good', `result=${n19.result} delta=${n19.deltaHead.toFixed(1)} combo=${s19.combo}`);

  // idx20 正常
  await waitCue(20, 0); await press(135, 300); await sleep(30);

  // idx21 flip duck：短点不触发 → 之后自动漏了
  await waitCue(21, 0); await press(135, 300);
  await sleep(260);
  const n21a = (await p.evaluate('window.__LW2.notes()'))[21];
  rec('翻面：点按不触发判定', n21a.state !== 'hit' && n21a.result !== 'perfect' && n21a.result !== 'great' && n21a.result !== 'good', `state=${n21a.state} result=${n21a.result}`);

  // idx22,23 正常
  await waitCue(22, 0); await press(135, 300); await sleep(30);
  await waitCue(23, 0); await press(135, 300); await sleep(30);

  // idx24 flip goose：慢拖 420ms 再移动 → 忽略 → 之后自动漏了
  await waitCue(24, -20); await swipe(135, 300, 55, 0, 420);
  await sleep(280);
  const n24 = (await p.evaluate('window.__LW2.notes()'))[24];
  rec('翻面：慢拖（>350ms）忽略不判', n24.state !== 'hit', `state=${n24.state} result=${n24.result}`);

  // idx25,26,27 正常
  for (let k = 25; k <= 27; k++) { await waitCue(k, 0); await press(135, 300); await sleep(25); }

  // idx28 hold tail：尾前 450ms 松手 → 尾漏（-4）
  await waitCue(28, 0); await p.mouseDown(135, 300); await sleep(10);
  while (true) { const st = await snap(); if (st.time * 1000 >= notes[28].t + 420) break; await sleep(4); }
  await p.mouseUp(135, 300); await sleep(60);
  const n28 = (await p.evaluate('window.__LW2.notes()'))[28];
  rec('长按：提前松手→尾漏', n28.headGrade === 'perfect' && n28.tailGrade === 'miss', `head=${n28.headGrade} tail=${n28.tailGrade}`);

  // idx29 正常
  await waitCue(29, 0); await press(135, 300); await sleep(30);

  // idx30 hold leg：超过尾 +140ms 不松 → 自动按「要得」收尾
  await waitCue(30, 0); await p.mouseDown(135, 300); await sleep(10);
  await holdTo(30, 250);
  const n30 = (await p.evaluate('window.__LW2.notes()'))[30];
  rec('长按：按住超过尾+140ms→自动要得收尾', n30.headGrade === 'perfect' && n30.tailGrade === 'good', `head=${n30.headGrade} tail=${n30.tailGrade}`);

  // idx31 正常
  await waitCue(31, 0); await press(135, 300); await sleep(40);

  // 由 notes() 实际结果独立推算判定统计，与 state.judge 对照
  {
    const ns = await p.evaluate('window.__LW2.notes()');
    fs.writeFileSync('/tmp/lead_notes_dump.json', JSON.stringify(ns));
    const exp = { perfect: 0, great: 0, good: 0, miss: 0, cells: 0 };
    for (const n of ns) {
      const head = (n.type === 'hold') ? n.headGrade : n.result;
      if (head === 'perfect' || head === 'great' || head === 'good' || head === 'miss') exp[head]++;
      if (n.type === 'hold' && (n.tailGrade === 'perfect' || n.tailGrade === 'great' || n.tailGrade === 'good' || n.tailGrade === 'miss')) exp[n.tailGrade]++;
    }
    s = await snap(); const j = s.judge;
    const match = j.perfect === exp.perfect && j.great === exp.great && j.good === exp.good && j.miss === exp.miss && j.judged === (exp.perfect + exp.great + exp.good + exp.miss);
    const specOk = ns[19].result !== 'miss' && ns[21].result === 'miss' && ns[24].result === 'miss' && ns[16].tailGrade === 'perfect' && ns[28].tailGrade === 'miss' && ns[30].tailGrade === 'good';
    rec('判定统计与逐音符结果一致 + 长按/翻面各分支结果正确', match && specOk, `judge=${JSON.stringify(j)} expected=${JSON.stringify(exp)} #19flip=${ns[19].result} #21tap=${ns[21].result} #24slowdrag=${ns[24].result} #16tail=${ns[16].tailGrade} #28tail=${ns[28].tailGrade} #30tail=${ns[30].tailGrade} combo=${s.combo} hp=${s.hp} score=${s.score}`);
  }
  await p.screenshot(path.join(SHOTS, 'lead_acc_mid.png'));

  // 暂停 / 恢复
  await p.tapLogical(254, 31); await sleep(250);
  let sp = await snap();
  const tPause = sp.time;
  await sleep(900);
  const sp2 = await snap();
  rec('暂停：状态 paused 且计时冻结', sp.state === 'paused' && Math.abs(sp2.time - tPause) < 0.01, `state=${sp.state} t1=${tPause.toFixed(2)} t2=${sp2.time.toFixed(2)}`);
  await p.screenshot(path.join(SHOTS, 'lead_acc_paused.png'));
  await p.tapLogical(135, 300); await sleep(900);
  const sr = await snap();
  rec('恢复：继续计时', (sr.state === 'playing' || sr.state === 'resuming') && sr.time >= tPause, `state=${sr.state} t=${sr.time.toFixed(2)}`);

  const errs = p.consoleMsgs.filter(m => m.type === 'error' || m.type === 'log:error').map(m => m.text);
  rec('对局全程 console 0 error / 0 exception', errs.length === 0 && p.exceptions.length === 0, `errors=${errs.length} exc=${p.exceptions.length} fps=${sr.perf && sr.perf.fps}`);
  await p.close();
}

/* ---------- 5) 熄火：第二局完全不操作（应 17 次漏 → 熄火 → 强制 C） ---------- */
{
  const p = await launch(url, { width: 360, height: 780, port: 9538 });
  await p.evaluate('localStorage.setItem("lw_v2_played","1")');
  await p.send('Page.reload'); await sleep(900);
  await p.tapLogical(135, 330);
  await waitState(p, 'playing', 5000);
  let s = null; const t0 = Date.now(); let sawStove = false;
  while (Date.now() - t0 < 26000) {
    s = await p.state();
    if (s.state === 'stoveout') { sawStove = true; await p.screenshot(path.join(SHOTS, 'lead_acc_stoveout.png')); }
    if (s.state === 'result') break;
    await sleep(120);
  }
  await sleep(400);
  s = await p.state();
  const r = s.result || {};
  rec('熄火：漏 17 次归零 → 熄火结算（强制 C）', s.state === 'result' && s.stoveOut === true && s.grade === 'C' && s.hp === 0 && s.judge.miss === 17, `state=${s.state} stoveOut=${s.stoveOut} grade=${s.grade} hp=${s.hp} miss=${s.judge.miss} sawStoveState=${sawStove} resultKeys=${Object.keys(r).slice(0, 12).join(',')}`);
  await p.screenshot(path.join(SHOTS, 'lead_acc_result_stoveout.png'));
  rec('熄火对局 console 0 error / 0 exception', p.consoleMsgs.filter(m => m.type === 'error' || m.type === 'log:error').length === 0 && p.exceptions.length === 0, `errors=${p.consoleMsgs.filter(m => m.type === 'error').length} exc=${p.exceptions.length}`);
  await p.close();
}

const pass = out.filter(x => x.ok).length;
console.log(`\n== Lead 独立验收汇总：${pass}/${out.length} PASS ==`);
for (const x of out) if (!x.ok) console.log('  FAIL: ' + x.name + ' — ' + x.detail);
fs.writeFileSync(path.join(SHOTS, 'lead_acceptance_report.json'), JSON.stringify({ when: new Date().toISOString(), distSize: fs.statSync(DIST).size, pass, total: out.length, results: out }, null, 2));
process.exit(pass === out.length ? 0 : 1);
