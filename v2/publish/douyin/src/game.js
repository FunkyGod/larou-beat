/* =====================================================================
 * 《腊味节拍》v2 · 完整游戏（阶段3）
 * 竖屏 270×480 · Canvas 2D · WebAudio 时钟驱动 · 单文件离线
 * 实现依据：docs/v2/GDD_v2.md（含 §17 Lead 定稿裁决）+ beatmap_spec.md + INTERFACES.md §6
 *
 * 结构：
 *  1) 常量/工具/存档     2) 谱面归一化与理论满分分析器     3) 游戏状态与输入状态机
 *  4) 判定/计分/灶火/评级  5) 阿椒动画与 VFX/粒子对象池      6) 渲染（标题/对局/暂停/结算）
 *  7) 调试接口 window.__LW2 与 ?debug=1 面板
 * ===================================================================== */
(function () {
  'use strict';

  /* ===================== 1. 常量 / 工具 / 存档 ===================== */
  var W = 270, H = 480, BASE_H = 480;
  var LANES = 3, LANE_W = 90;
  var HUD_H = 32, PLAY_TOP = 98, BOARD_H = 22, BOTTOM_H = 56;
  var HIT_Y = 402, BOARD_BOTTOM = 424, SPAWN_Y = PLAY_TOP;
  var layoutReady = false;
  var spawnBudget = 40;
  function applyLayout(logicalH) {
    H = clamp(Math.round(logicalH || 480), 480, 800);
    HIT_Y = H - BOTTOM_H - BOARD_H;   // 底部操作区 56 + 砧板 22；480 时为 402
    BOARD_BOTTOM = HIT_Y + BOARD_H;
    SPAWN_Y = PLAY_TOP;
  }
  var WIN = { perfect: 50, great: 95, good: 140 };
  var MISS_MS = 150;
  var CUT_MS = 140;            // 长按提前松手阈值
  var FLIP_DIST = 30, FLIP_MAX_MS = 350;
  var HOLD_AUTO_MS = 140;
  var BASE = { perfect: 1000, great: 700, good: 400 };
  var TAIL = { perfect: 600, great: 420, good: 240 };
  var CELL_SCORE = 150;
  var HP_MAX = 100, HP_MISS = -6, HP_TAIL_MISS = -4, HP_PERFECT = 2, HP_GREAT = 1, HP_FIRST_FLOOR = 20;
  var KEY_BEST = 'lw_v2_best', KEY_PLAYED = 'lw_v2_played', KEY_MUTED = 'lw_v2_muted', KEY_CALIB = 'lw_v2_calib';
  var PAD = 'ui-monospace, Menlo, Consolas, "Courier New", monospace';
  var C = {
    ink: '#21192e', wood: '#693344', red: '#df3c35', orange: '#ff7340',
    gold: '#ffb348', goldHi: '#ffe27a', bone: '#fff5db', skin: '#ffc593',
    teal: '#254856', sky: '#254856', green: '#37a68d', mint: '#92e5be',
    dim: '#b8906f', dim2: '#8a6a5a', dark: '#140c0a'
  };
  var ITEM_INFO = {
    leg: { type: 'hold', lane: 0, cn: '腊后腿' },
    ribs: { type: 'chop', lane: 0, cn: '排骨' },
    tail: { type: 'hold', lane: 1, cn: '猪尾' },
    head: { type: 'chop', lane: 1, cn: '猪头' },
    fish: { type: 'chop', lane: 2, cn: '腊鱼' },
    chicken: { type: 'flip', lane: 0, cn: '鸡' },
    duck: { type: 'flip', lane: 1, cn: '鸭' },
    goose: { type: 'flip', lane: 2, cn: '鹅' },
    sausage: { type: 'hold', lane: 2, cn: '香肠串' }
  };
  var ITEM_ORDER = ['leg', 'ribs', 'tail', 'head', 'fish', 'chicken', 'duck', 'goose', 'sausage'];
  var TYPE_DEFAULT_ITEM = {
    chop: ['ribs', 'head', 'fish'],
    hold: ['leg', 'tail', 'sausage'],
    flip: ['chicken', 'duck', 'goose']
  };
  var TYPE_CN = { chop: '切', hold: '串', flip: '翻' };
  var SECTION_NAMES = {
    intro: '开灶', verse: '上桌', build: '熏火', drop_a: '九大碗', drop_b: '上菜',
    breathe: '回气', climax: '终爆', outro: '收尾'
  };
  var SECTION_ORDER = ['intro', 'verse', 'build', 'drop_a', 'drop_b', 'breathe', 'climax', 'outro'];
  var GRADE_SUBTITLE = {
    S: '灶火纯青 · 九大碗开席！', A: '巴适得板 · 年味十足', 'B+': '有模有样 · 再练两把',
    B: '稳稳当当 · 上桌没问题', C: '火候还嫩 · 再来一局'
  };
  var GRADE_COLOR = { S: '#ffe27a', A: '#ffb348', 'B+': '#92e5be', B: '#b5d1d8', C: '#b8906f' };

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function pad6(n) { var s = String(Math.max(0, Math.round(n))); while (s.length < 6) s = '0' + s; return s; }
  function fmtInt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  var qs = new URLSearchParams(location.search);
  var DEBUG = qs.get('debug') === '1' || qs.get('debug') === 'true';
  var A = window.__V2_ASSETS || { images: {}, meta: {}, logs: {} };
  var V2A = window.V2Assets;

  /* ---------- 存档（localStorage 异常静默降级） ---------- */
  var store = {
    best: { score: 0, grade: '', maxCombo: 0, acc: 0 },
    hasBest: false,
    played: false,
    muted: false,
    calib: 0
  };
  function loadStore() {
    try {
      var raw = localStorage.getItem(KEY_BEST);
      if (raw != null && raw !== '') {
        var parsed = JSON.parse(raw);
        if (typeof parsed === 'number') {
          if (isFinite(parsed) && parsed > 0) { store.best = { score: parsed, grade: '', maxCombo: 0, acc: 0 }; store.hasBest = true; }
        } else if (parsed && typeof parsed === 'object' && isFinite(+parsed.score) && +parsed.score > 0) {
          store.best = { score: Math.round(+parsed.score), grade: String(parsed.grade || ''), maxCombo: Math.round(+parsed.maxCombo || 0), acc: Math.round(+parsed.acc || 0) };
          store.hasBest = true;
        }
      }
    } catch (e) { /* 静默降级 */ }
    try { store.played = localStorage.getItem(KEY_PLAYED) === '1'; } catch (e) { store.played = false; }
    try { store.muted = localStorage.getItem(KEY_MUTED) === '1'; } catch (e) { store.muted = false; }
    try {
      var cv = parseInt(localStorage.getItem(KEY_CALIB), 10);
      store.calib = isFinite(cv) ? clamp(Math.round(cv / 10) * 10, -120, 120) : 0;
    } catch (e) { store.calib = 0; }
  }
  function saveBest() {
    try { localStorage.setItem(KEY_BEST, JSON.stringify(store.best)); } catch (e) {}
  }
  function savePlayed() {
    try { localStorage.setItem(KEY_PLAYED, '1'); } catch (e) {}
  }
  function saveMuted() {
    try { localStorage.setItem(KEY_MUTED, store.muted ? '1' : '0'); } catch (e) {}
  }
  function saveCalib() {
    try { localStorage.setItem(KEY_CALIB, String(calibMs)); } catch (e) {}
  }

  /* ===================== 2. 谱面归一化与理论满分分析器 ===================== */
  function defaultSections(bpm, durationMs) {
    var spb = 60000 / bpm;
    var defs = [['intro', 0, 16], ['verse', 16, 32], ['build', 48, 32], ['drop_a', 80, 32],
      ['drop_b', 112, 32], ['breathe', 144, 8], ['climax', 152, 8], ['outro', 160, 20]];
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      var sb = defs[i][1], eb = sb + defs[i][2];
      var sMs = sb * spb, eMs = eb * spb;
      if (defs[i][0] === 'outro' && durationMs > 0 && durationMs > sMs) eMs = durationMs;
      out.push({ id: defs[i][0], name: SECTION_NAMES[defs[i][0]], startMs: sMs, endMs: eMs, startBeat: sb, endBeat: eb });
    }
    return out;
  }

  function makePlaceholderBeatmap(bpm, durationMs) {
    var spb = 60000 / (bpm || 128);
    var beatMs = spb;
    var items = ['ribs', 'ribs', 'head', 'fish'];
    var notes = [];
    var startBeat = 8;
    var endBeat = Math.floor((durationMs || 84375) / beatMs) - 4;
    var pat = ['ribs', 'head', 'fish', 'ribs', 'fish', 'head', 'ribs', 'head', 'fish', 'ribs'];
    var k = 0;
    for (var i = 0; i < 4; i++) {
      notes.push({ t: startBeat + i * 2, beat: startBeat + i * 2, type: 'chop', item: items[i], lane: ITEM_INFO[items[i]].lane, dur: 0 });
    }
    for (var b = 16; b <= endBeat; b++) {
      var it = pat[k % pat.length];
      if (k % 9 === 4) { it = 'sausage'; }
      else if (k % 7 === 3) { it = 'chicken'; }
      var info = ITEM_INFO[it];
      notes.push({ t: b * 1, beat: b, type: info.type, item: it, lane: info.lane, dur: info.type === 'hold' ? 2 : 0 });
      if (info.type === 'hold') b += 2;
      k++;
    }
    return { bpm: bpm || 128, offsetMs: 0, durationMs: durationMs || 84375, sections: defaultSections(bpm || 128, durationMs || 84375), notes: notes.map(function (n) { return { beat: n.beat, type: n.type, item: n.item, lane: n.lane, dur: n.dur }; }), _beatsOnly: true };
  }

  function normalizeBeatmap(raw) {
    raw = raw || {};
    var bpm = +raw.bpm > 0 ? +raw.bpm : 128;
    bpm = clamp(bpm, 60, 240);
    var spbMs = 60000 / bpm;
    var offsetMs;
    if (raw.offsetMs != null) offsetMs = +raw.offsetMs;
    else if (raw.offset != null) {
      var ov = +raw.offset;
      offsetMs = Math.abs(ov) > 10 ? ov : ov * 1000;
    } else offsetMs = 0;
    if (!isFinite(offsetMs)) offsetMs = 0;

    var durationMs = 0;
    if (raw.durationMs != null) durationMs = +raw.durationMs;
    else if (raw.duration != null) { var dv = +raw.duration; durationMs = dv < 1000 ? dv * 1000 : dv; }
    if (!(durationMs > 0)) durationMs = 84375;

    var rawNotes = raw.notes || [];
    var maxT = 0;
    for (var i = 0; i < rawNotes.length; i++) {
      var tn = rawNotes[i].t != null ? +rawNotes[i].t : (rawNotes[i].time != null ? +rawNotes[i].time : 0);
      if (isFinite(tn) && tn > maxT) maxT = tn;
    }
    var msMode;
    if (raw.timeUnit === 'ms') msMode = true;
    else if (raw.timeUnit === 's' || raw.timeUnit === 'sec') msMode = false;
    else if (raw.offsetMs != null || raw.durationMs != null || raw.approachMs != null) msMode = true;
    else if (maxT > 500) msMode = true;
    else if (raw.duration != null && maxT <= raw.duration * 1.5 + 1) msMode = false;
    else msMode = maxT > 300;

    var outNotes = [];
    for (var j = 0; j < rawNotes.length; j++) {
      var rn = rawNotes[j] || {};
      var beatRaw = (rn.beat != null && isFinite(+rn.beat)) ? +rn.beat : null;
      var tMs;
      if (rn.t != null && isFinite(+rn.t)) tMs = msMode ? +rn.t : +rn.t * 1000;
      else if (rn.time != null && isFinite(+rn.time)) tMs = msMode ? +rn.time : +rn.time * 1000;
      else if (rn.at != null && isFinite(+rn.at)) tMs = msMode ? +rn.at : +rn.at * 1000;
      else if (beatRaw != null) tMs = offsetMs + beatRaw * spbMs;
      else continue;
      if (beatRaw != null) {
        var tFromBeat = offsetMs + beatRaw * spbMs;
        if (Math.abs(tFromBeat - tMs) > 15) tMs = tFromBeat;
      }
      // 类型/别名
      var typeRaw = String(rn.type || '').toLowerCase();
      var type = null;
      if (typeRaw === 'chop' || typeRaw === 'tap' || typeRaw === 'cut' || typeRaw === 'slice' || typeRaw === 'click') type = 'chop';
      else if (typeRaw === 'hold' || typeRaw === 'string' || typeRaw === 'press' || typeRaw === 'long' || typeRaw === 'drag') type = 'hold';
      else if (typeRaw === 'flip' || typeRaw === 'swipe' || typeRaw === 'slide' || typeRaw === 'flick') type = 'flip';
      if (!type) {
        var act = String(rn.action || '').toLowerCase();
        if (act === 'cut' || act === 'chop') type = 'chop';
        else if (act === 'skewer' || act === 'hold' || act === 'string') type = 'hold';
        else if (act === 'flip' || act === 'swipe') type = 'flip';
      }
      var itemRaw = String(rn.item || rn.food || rn.kind || '').toLowerCase();
      if (itemRaw.indexOf('item_') === 0) itemRaw = itemRaw.slice(5);
      var item = ITEM_INFO[itemRaw] ? itemRaw : null;
      var laneRaw = rn.lane != null && isFinite(+rn.lane) ? clamp(Math.round(+rn.lane), 0, LANES - 1) : null;
      if (item) {
        type = ITEM_INFO[item].type;
        laneRaw = ITEM_INFO[item].lane;
      } else {
        if (!type) type = 'chop';
        if (laneRaw == null) laneRaw = 0;
        item = TYPE_DEFAULT_ITEM[type][laneRaw] || TYPE_DEFAULT_ITEM[type][0];
        laneRaw = ITEM_INFO[item].lane;
      }
      // 长按 dur：canonical ms；亦兼容拍数 / 秒
      var durMs = 0;
      var durBeats = 0;
      if (type === 'hold') {
        var d = rn.dur != null ? +rn.dur : null;
        if (d == null && rn.hold && typeof rn.hold === 'object' && rn.hold.beats != null) d = +rn.hold.beats;
        if (d == null && rn.holdBeats != null) d = +rn.holdBeats;
        if (d == null) d = 2;
        if (!isFinite(d) || d <= 0) d = 2;
        if (d >= 10) durMs = d;
        else if (d >= 1.4) durMs = d * spbMs;
        else durMs = d * 1000; // 秒制小数值（如 0.9375s）
        if (rn.hold && typeof rn.hold === 'object' && rn.hold.beats != null && d >= 10) {
          // 若 ms 值与 hold.beats 同时给出，以 beats 为准保持拍点
          var hb = +rn.hold.beats;
          if (hb > 0) durMs = hb * spbMs;
        }
        durBeats = durMs / spbMs;
        if (durBeats < 1) durBeats = 1;
      }
      var cells = type === 'hold' ? Math.max(0, Math.ceil(durBeats - 1e-6) - 1) : 0;
      var id = rn.id != null ? String(rn.id) : ('n' + String(j + 1).padStart(3, '0'));
      outNotes.push({
        idx: outNotes.length, id: id, tMs: tMs, beat: beatRaw != null ? beatRaw : (tMs - offsetMs) / spbMs,
        type: type, item: item, lane: laneRaw, dir: rn.dir || 'any',
        durMs: durMs, durBeats: durBeats, cells: cells, endMs: tMs + durMs,
        accent: +rn.accent ? 1 : 0,
        // 运行时状态
        state: 'pending', result: '', headGrade: '', tailGrade: '', deltaHead: 0, tailDelta: 0, cellsDone: 0
      });
    }
    outNotes.sort(function (a, b) { return a.tMs - b.tMs || a.idx - b.idx; });
    for (var q = 0; q < outNotes.length; q++) outNotes[q].idx = q;

    // sections
    var outSections = [];
    var rawSecs = raw.sections;
    if (rawSecs && rawSecs.length) {
      for (var s = 0; s < rawSecs.length; s++) {
        var rs = rawSecs[s] || {};
        var sid = rs.id || null;
        var label = rs.name || rs.label || SECTION_NAMES[sid] || sid || ('段落' + (s + 1));
        if (!sid) {
          for (var oi = 0; oi < SECTION_ORDER.length; oi++) {
            if (label.indexOf(SECTION_NAMES[SECTION_ORDER[oi]]) >= 0) { sid = SECTION_ORDER[oi]; break; }
          }
          if (!sid) sid = 'sec' + s;
        }
        var sb = rs.startBeat != null ? +rs.startBeat : null;
        var eb = rs.endBeat != null ? +rs.endBeat : null;
        var sMs = null, eMs = null;
        if (rs.startMs != null) sMs = +rs.startMs;
        else if (rs.start != null) sMs = (+rs.start) <= 200 ? +rs.start * 1000 : +rs.start;
        if (rs.endMs != null) eMs = +rs.endMs;
        else if (rs.end != null) eMs = (+rs.end) <= 200 ? +rs.end * 1000 : +rs.end;
        if (sb == null && sMs != null) sb = (sMs - offsetMs) / spbMs;
        if (eb == null && rs.beats != null && sb != null) eb = sb + +rs.beats;
        if (sMs == null && sb != null) sMs = offsetMs + sb * spbMs;
        if (eMs == null && eb != null) eMs = offsetMs + eb * spbMs;
        if (sb == null && sMs != null) sb = (sMs - offsetMs) / spbMs;
        if (eb == null && eMs != null) eb = (eMs - offsetMs) / spbMs;
        outSections.push({
          id: sid, name: label,
          startMs: sMs != null ? sMs : 0, endMs: eMs != null ? eMs : durationMs,
          startBeat: sb != null ? sb : 0, endBeat: eb != null ? eb : 0
        });
      }
      outSections.sort(function (a, b) { return a.startMs - b.startMs; });
    } else {
      outSections = defaultSections(bpm, durationMs);
    }

    var chart = {
      bpm: bpm, spbMs: spbMs, offsetMs: offsetMs, durationMs: durationMs,
      sections: outSections, notes: outNotes, timeMode: msMode ? 'ms' : 's',
      rawSectionsCount: rawSecs ? rawSecs.length : 0
    };
    analyzeChart(chart);
    return chart;
  }

  function multFor(combo) {
    if (combo >= 150) return 1.30;
    if (combo >= 100) return 1.20;
    if (combo >= 50) return 1.15;
    if (combo >= 25) return 1.10;
    if (combo >= 10) return 1.05;
    return 1.00;
  }

  /** 理论满分：所有判定事件按天衣无缝且连击不断模拟求和（§8 分析器） */
  function analyzeChart(chart) {
    var spb = chart.spbMs, notes = chart.notes;
    var evs = [];
    var counts = { chop: 0, hold: 0, flip: 0, cells: 0, judgments: 0, comboEvents: 0 };
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      counts[n.type]++;
      evs.push({ t: n.tMs, kind: 'head', base: 1000, combo: true, note: n });
      counts.judgments++;
      counts.comboEvents++;
      if (n.type === 'hold') {
        for (var k = 1; k <= n.cells; k++) {
          evs.push({ t: n.tMs + k * spb, kind: 'cell', base: CELL_SCORE, combo: false, note: n });
          counts.cells++;
          counts.judgments++;
        }
        evs.push({ t: n.endMs, kind: 'tail', base: 600, combo: true, note: n });
        counts.judgments++;
        counts.comboEvents++;
      }
    }
    evs.sort(function (a, b) { return a.t - b.t; });
    var combo = 0, total = 0;
    for (var e = 0; e < evs.length; e++) {
      total += evs[e].base * multFor(combo);
      if (evs[e].combo) combo++;
    }
    var refMax = Math.round(total);
    chart.refMax = refMax;
    chart.thresholds = {
      S: Math.round(refMax * 0.90 / 10) * 10,
      A: Math.round(refMax * 0.78 / 10) * 10,
      Bp: Math.round(refMax * 0.66 / 10) * 10,
      B: Math.round(refMax * 0.50 / 10) * 10
    };
    chart.analysis = {
      notes: notes.length, chop: counts.chop, hold: counts.hold, flip: counts.flip,
      cells: counts.cells, judgments: counts.judgments, comboEvents: counts.comboEvents,
      refMax: refMax, thresholds: chart.thresholds, theoreticalExact: total
    };
    return chart.analysis;
  }

  /* ===================== 3. 运行状态 ===================== */
  var shell = null, ctx = null, audio = null;
  var SPR = {}, VFXS = {}, ASSETS_READY = false;
  var chart = null;
  var state = 'title';           // title | loading | playing | paused | resuming | stoveout | result
  var notes = [];
  var stats = newStats();
  var firstRun = false;
  var clockMode = 'audio';
  var fallbackStart = 0, fallbackFrozenMs = 0;
  var pauseReason = '', pausedAtMs = 0, pauseShownPerf = 0;
  var resumeAtPerf = 0;
  var stoveoutAtPerf = 0, stoveoutSongMs = 0;
  var resultAtPerf = 0, resultObj = null;
  var resultFxFired = 0, resultFxPlan = [];
  var loadingStarted = 0, loadingError = '';
  var calibMs = 0;
  var lastSongMs = 0;
  var loadInfo = { bgm: null, sfx: null, audioReady: false, err: '' };

  // 运行时输入状态
  var activeHold = null;         // {note, pointerId, cellsDone, startedMs, releasedWhilePaused}
  var pendingFlip = null;        // {note, pointerId, x0, y0, downPerf, downSongMs}
  var pointerDownPerf = 0;
  var downPointerId = null;
  var swallowUp = false;

  // 场景/表现状态
  var lastBeatIdx = -999;
  var lastSectionIdx = -1;
  var stamp = { text: '', t0: 0, dur: 0 };
  var boardPulse = 0, boardPulseBeat = 0;
  var lanternSwing = 0, lanternPhase = 0;
  var comboShake = 0, comboBreakAt = -9999;
  var comboPop = 0, comboFlash = 0, goldFlash = 0, screenShake = 0, sectionShock = 0;
  var titleFxTimer = 0, trailTimer = 0, dropConfettiTimer = 0;
  var cvGlowWarm = null, cvGlowGold = null, cvGlowRed = null, cvEdgeGlow = null, cvSweep = null;
  var __trackCv = null;
  var titleFwTimer = 500, uiPressT = -9999, transFlash = 0, petalTimer = 0;
  var CONFETTI_COLORS = ['#ff4d4d', '#ffb348', '#ffe27a', '#37a68d', '#92e5be', '#ff7340', '#b5d1d8', '#fff5db', '#ff6fa5', '#7ad7ff'];
  var LANE_COLORS = ['#ffe27a', '#ffb348', '#92e5be'];
  var dropFlash = 0, dropGlow = 0;
  var hitFlash = [0, 0, 0];
  var lastCheerMs = -99999;
  var lastComboSfx = 0;
  var steamTimer = 0, emberTimer = 0, dropTimer = 0, ambientFxTimer = 0;
  var debugStats = { frameMsAvg: 0 };

  // 阿椒动作
  var chef = { clip: 'idle', t0: 0, dur: 0, loop: false, frozen: false, queuedChop: false, lastMiss: -99999 };
  var CHEF_FRAME_MS = { chop: 50, hold: 120, cheer: 60, miss: 60 };

  // 对象池：粒子 240 / 精灵特效 64 / 飘字 10 / 飘分 8（全部预分配，渲染循环零分配）
  var particles = [], PARTICLE_MAX = 240;
  for (var pi = 0; pi < PARTICLE_MAX; pi++) {
    particles.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, grav: 0, life: 0, max: 1, size: 2, color: '#fff', tag: 0, fade: true });
  }
  var effects = [], EFFECT_MAX = 64;
  for (var ei = 0; ei < EFFECT_MAX; ei++) {
    effects.push({ on: false, kind: '', x: 0, y: 0, t: 0, dur: 0.3, scale: 1, color: '#fff', alpha: 1, loop: false, layer: 1, strip: null, frames: 1, fps: 24, maxR: 30 });
  }
  var pops = [], POP_MAX = 10;
  for (var qi = 0; qi < POP_MAX; qi++) {
    pops.push({ on: false, x: 0, y: 0, text: '', color: '#fff', life: 0, max: 0.45, size: 11, delta: null });
  }
  var floaters = [], FLOAT_MAX = 8;
  for (var fi = 0; fi < FLOAT_MAX; fi++) {
    floaters.push({ on: false, x: 0, y: 0, text: '', life: 0, max: 0.4 });
  }

  function newStats() {
    return {
      score: 0, combo: 0, maxCombo: 0, hp: HP_MAX,
      perfect: 0, great: 0, good: 0, miss: 0, cells: 0, judged: 0, empty: 0,
      stoveOut: false, deltas: []
    };
  }

  /* ===================== 4. 时钟 / 谱面事件 ===================== */
  function nowSongMs() {
    if (clockMode === 'audio' && audio && audio.ctx && audio.buffer) return audio.songTime() * 1000;
    return performance.now() - fallbackStart;
  }
  function tapSongMs(e) {
    var sec;
    if (clockMode === 'audio' && audio && audio.ctx && audio.buffer) {
      sec = audio.songTimeAt(e && e.ts != null ? e.ts : null);
      if (e && e.perf != null && e.ts == null) sec = audio.songTime() - Math.max(0, performance.now() - e.perf) / 1000;
    } else {
      sec = ((e && e.perf != null ? e.perf : performance.now()) - fallbackStart) / 1000;
    }
    return sec * 1000 + calibMs;
  }
  function playDurationMs() {
    if (clockMode === 'audio' && audio && audio.buffer) return audio.buffer.duration * 1000;
    return chart ? (chart.durationMs || 85700) : 85700;
  }
  function isDropScene(secId) {
    return secId === 'drop_a' || secId === 'drop_b' || secId === 'climax';
  }
  function sectionAt(tMs) {
    if (!chart || !chart.sections.length) return null;
    var secs = chart.sections, cur = secs[0];
    for (var i = 0; i < secs.length; i++) {
      if (tMs >= secs[i].startMs - 0.5) cur = secs[i]; else break;
    }
    return cur;
  }

  /* ===================== 5. 输入状态机（所有时间均为歌曲 ms） ===================== */
  function nearestPending(tpMs) {
    var best = null, bestAbs = 1e9;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.state !== 'pending') continue;
      var d = tpMs - n.tMs;
      var ad = Math.abs(d);
      if (ad > WIN.good) continue;
      if (ad < bestAbs - 1e-9) { bestAbs = ad; best = n; }
    }
    return best;
  }

  function pressAt(x, y, tpMs, pointerId, downPerf) {
    if (state !== 'playing') return;
    // 暂停热区（右上 48×48+）与顶部 HUD 条（y<20）不参与判定：不空挥、不判漏、不中断长按
    var cr = controlRects();
    if (inRect(x, y, cr.pause.x, cr.pause.y, cr.pause.w, cr.pause.h)) return;
    if (y < 20) return;
    // 暂停期间/恢复后的长按再抓
    if (activeHold) {
      if (activeHold.releasedWhilePaused) {
        activeHold.releasedWhilePaused = false;
        activeHold.pointerId = pointerId;
        return;
      }
      return;
    }
    if (pendingFlip) return;
    var note = nearestPending(tpMs);
    if (!note) {
      stats.empty++;
      spawnEmptySwing(x, y);
      return;
    }
    var delta = tpMs - note.tMs;
    if (note.type === 'chop') {
      var grade = gradeForDiff(Math.abs(delta));
      if (!grade) { stats.empty++; spawnEmptySwing(x, y); return; }
      hitHead(note, grade, delta, 'chop');
    } else if (note.type === 'hold') {
      var g2 = gradeForDiff(Math.abs(delta));
      if (!g2) { stats.empty++; spawnEmptySwing(x, y); return; }
      hitHead(note, g2, delta, 'hold');
      activeHold = {
        note: note, pointerId: pointerId, cellsDone: 0, startedMs: tpMs,
        releasedWhilePaused: false, downPerf: downPerf
      };
      note.state = 'holding';
      playSfx('hold_start', 0.7);
    } else if (note.type === 'flip') {
      pendingFlip = {
        note: note, pointerId: pointerId, x0: x, y0: y,
        downPerf: downPerf != null ? downPerf : performance.now(), downSongMs: tpMs, expired: false
      };
      // 不立即判定：等移动 ≥30px 且 ≤350ms
    }
  }

  function moveAt(x, y, perfNow, pointerId) {
    if (state !== 'playing' || !pendingFlip) return;
    if (pointerId != null && pendingFlip.pointerId !== pointerId) return;
    if (pendingFlip.expired) return;
    var elapsed = perfNow - pendingFlip.downPerf;
    var dist = Math.hypot(x - pendingFlip.x0, y - pendingFlip.y0);
    if (elapsed > FLIP_MAX_MS) { pendingFlip.expired = true; return; }
    if (dist >= FLIP_DIST) {
      var pf = pendingFlip;
      pendingFlip = null;
      var note = pf.note;
      if (note.state !== 'pending') return;
      var delta = pf.downSongMs - note.tMs;
      var grade = gradeForDiff(Math.abs(delta));
      if (!grade) { stats.empty++; spawnEmptySwing(pf.x0, pf.y0); return; }
      hitHead(note, grade, delta, 'flip');
    }
  }

  function upAt(tpMs, perfNow, pointerId) {
    if (state !== 'playing') return;
    if (pendingFlip) {
      // 未达阈值/超时 → 丢弃，不罚；音符继续下落至自动漏判
      pendingFlip = null;
      return;
    }
    if (activeHold) {
      if (pointerId != null && activeHold.pointerId !== pointerId) return;
      if (activeHold.note.state !== 'holding') { activeHold = null; return; }
      var note = activeHold.note;
      var dr = tpMs - note.endMs;
      finishHold(note, dr, 'up');
      activeHold = null;
    }
  }

  function onDown(e) {
    if (window.__DY_SCENE === 'feed') return; // Feed 场景由平台「进入详情」按钮接管
    var x = e.x, y = e.y;
    var perf = e.perf != null ? e.perf : performance.now();
    uiPressT = perf;
    var cr = controlRects();
    if (state === 'title') {
      if (inRect(x, y, cr.titleMute.x, cr.titleMute.y, cr.titleMute.w, cr.titleMute.h)) { toggleMute(); return; }
      startFromTitle();
      return;
    }
    if (state === 'loading') return;
    if (state === 'result') {
      if (performance.now() - resultAtPerf < 350) return; // 0.35s 防误触
      if (inRect(x, y, cr.resultMute.x, cr.resultMute.y, cr.resultMute.w, cr.resultMute.h)) { toggleMute(); return; }
      if (inRect(x, y, cr.resultBack.x, cr.resultBack.y, cr.resultBack.w, cr.resultBack.h)) { goTitle(); return; }
      restartFromResult();
      return;
    }
    if (state === 'paused') {
      if (inRect(x, y, cr.pauseMute.x, cr.pauseMute.y, cr.pauseMute.w, cr.pauseMute.h)) { toggleMute(); return; }
      if (inRect(x, y, cr.pauseRestart.x, cr.pauseRestart.y, cr.pauseRestart.w, cr.pauseRestart.h)) { restartGame(); return; }
      if (inRect(x, y, cr.calMinus.x, cr.calMinus.y, cr.calMinus.w, cr.calMinus.h)) { adjustCalib(-10); return; }
      if (inRect(x, y, cr.calPlus.x, cr.calPlus.y, cr.calPlus.w, cr.calPlus.h)) { adjustCalib(10); return; }
      resumeGame();
      return;
    }
    if (state === 'resuming' || state === 'stoveout') return;
    if (state !== 'playing') return;

    // 对局中唯一菜单热区：右上暂停（48×48+，计入判定排除区；对局中不提供静音热区）
    if (inRect(x, y, cr.pause.x, cr.pause.y, cr.pause.w, cr.pause.h)) {
      pauseGame(false, 'manual');
      return;
    }
    if (y < 20) return; // 顶部 HUD 条不参与判定
    downPointerId = e.pointerId;
    pointerDownPerf = perf;
    var tp = tapSongMs(e);
    pressAt(x, y, tp, e.pointerId, perf);
  }

  function onMove(e) {
    if (state !== 'playing') return;
    var perf = e.perf != null ? e.perf : performance.now();
    moveAt(e.x, e.y, perf, e.pointerId);
  }

  function onUp(e) {
    var perf = e.perf != null ? e.perf : performance.now();
    if (state === 'paused' || state === 'resuming') {
      if (activeHold) activeHold.releasedWhilePaused = true; // 暂停中松手不判尾，恢复后可继续按住/自动收尾
      if (pendingFlip) pendingFlip = null;
      return;
    }
    if (state !== 'playing') return;
    if (swallowUp && e.pointerId === downPointerId) { swallowUp = false; return; }
    if (!activeHold && !pendingFlip) return;
    if (e.pointerId != null && downPointerId != null && e.pointerId !== downPointerId) return;
    var tp = tapSongMs(e);
    upAt(tp, perf, e.pointerId);
  }

  function onInterrupt(reason) {
    if (state === 'playing') pauseGame(true, reason || 'auto');
  }

  /* ===================== 6. 判定 / 计分 / 灶火 ===================== */
  function gradeForDiff(absMs) {
    if (absMs <= WIN.perfect) return 'perfect';
    if (absMs <= WIN.great) return 'great';
    if (absMs <= WIN.good) return 'good';
    return null;
  }
  function gradeName(g) {
    return g === 'perfect' ? '天衣无缝' : g === 'great' ? '巴适' : g === 'good' ? '要得' : '漏了';
  }
  function gradeColor(g) {
    return g === 'perfect' ? C.goldHi : g === 'great' ? C.gold : g === 'good' ? C.bone : '#ff8a6b';
  }
  function baseFor(grade) { return BASE[grade] || 0; }

  function playSfx(name, vol) {
    if (audio && audio.playSfx) audio.playSfx(name, vol != null ? { vol: vol } : null);
  }
  function toggleMute() {
    store.muted = !store.muted;
    if (audio) audio.setMuted(store.muted);
    saveMuted();
    playSfx('ui_tap', 0.5);
  }
  function playHitSfx(grade, kind) {
    if (kind === 'flip') playSfx('flip', 0.9);
    var nm = grade === 'perfect' ? 'hit_tianyi' : grade === 'great' ? 'hit_bashi' : 'hit_yaode';
    playSfx(nm, kind === 'hold' ? 0.6 : 0.9);
  }
  function playHitSfxSoft(grade) {
    var nm = grade === 'perfect' ? 'hit_tianyi' : grade === 'great' ? 'hit_bashi' : 'hit_yaode';
    playSfx(nm, 0.35);
  }

  function addScore(base) {
    var m = multFor(stats.combo);
    var add = base * m;
    stats.score += add;
    return add;
  }

  function changeHp(delta) {
    stats.hp = Math.min(HP_MAX, stats.hp + delta);
    if (firstRun && stats.hp < HP_FIRST_FLOOR) stats.hp = HP_FIRST_FLOOR;
    if (stats.hp <= 0 && !firstRun) {
      stats.hp = 0;
      triggerStoveOut();
    }
  }

  function pushDelta(delta) {
    stats.deltas.push(Math.round(delta * 10) / 10);
    if (stats.deltas.length > 10) stats.deltas.shift();
  }

  function hitHead(note, grade, delta, kind) {
    if (!note || note.state !== 'pending') return;
    var base = baseFor(grade);
    var add = addScore(base);
    stats.combo++;
    if (stats.combo > stats.maxCombo) stats.maxCombo = stats.combo;
    comboPop = 1;
    stats[grade]++;
    stats.judged++;
    pushDelta(delta);
    note.headGrade = grade;
    note.result = grade;
    note.deltaHead = delta;
    if (note.type === 'hold') {
      note.state = 'holding';
    } else {
      note.state = 'hit';
    }
    // 灶火
    if (grade === 'perfect') changeHp(HP_PERFECT);
    else if (grade === 'great') changeHp(HP_GREAT);
    if (state !== 'playing') return; // 可能因理论上不触发（加血不会熄火）
    // 反馈
    hitFlash[note.lane] = 1;
    boardPulse = 1;
    spawnPop(note.lane, grade, delta);
    spawnHitVfx(note, grade, kind, add);
    playHitSfx(grade, kind);
    // 连击里程碑
    if (stats.combo > 0 && stats.combo % 10 === 0 && stats.combo !== lastComboSfx) {
      lastComboSfx = stats.combo;
      spawnComboFx();
      playSfx('combo', 0.8);
    }
    // 阿椒动作
    var nowMs = nowSongMs();
    if (kind === 'chop' || kind === 'flip') {
      if (grade === 'perfect' && stats.combo >= 10 && (nowMs - lastCheerMs) >= 4 * chart.spbMs) {
        lastCheerMs = nowMs;
        chefCheer(nowMs, false);
      } else {
        chefChop(nowMs, false);
      }
    }
    // 教学首局保底计数等无需额外处理
  }

  function awardCell(note) {
    var add = addScore(CELL_SCORE);
    stats.cells++;
    var x = note.lane * LANE_W + LANE_W / 2;
    spawnGrease(x, HIT_Y - 10 - Math.random() * 60, 3);
    getEffect('glow', x, HIT_Y - 30 - Math.random() * 40, 0.8, { layer: 2, alpha: 0.65, dur: 0.28 });
    spawnStarBurst(x, HIT_Y - 20 - Math.random() * 40, 3, [C.goldHi, '#ffb348', '#fff5db']);
    spawnFloater(x, HIT_Y - 58, '+150');
    playSfx('hold_cell', 0.5);
    return add;
  }

  function finishHold(note, deltaRelEndMs, how) {
    var grade;
    if (deltaRelEndMs < -CUT_MS) {
      // 尾判漏了：提前松手 >140ms
      tailMiss(note, deltaRelEndMs);
      return;
    }
    var abs = Math.abs(deltaRelEndMs);
    grade = gradeForDiff(abs);
    if (!grade) grade = 'good'; // > +140ms（含自动收尾）按要得
    var base = TAIL[grade];
    var add = addScore(base);
    stats.combo++;
    if (stats.combo > stats.maxCombo) stats.maxCombo = stats.combo;
    comboPop = 1;
    stats[grade]++;
    stats.judged++;
    pushDelta(deltaRelEndMs);
    note.tailGrade = grade;
    note.tailDelta = deltaRelEndMs;
    note.state = 'done';
    note.result = grade;
    if (grade === 'perfect') changeHp(HP_PERFECT);
    else if (grade === 'great') changeHp(HP_GREAT);
    if (state !== 'playing') return;
    hitFlash[note.lane] = 1;
    boardPulse = 1;
    spawnPop(note.lane, grade, deltaRelEndMs);
    spawnHitVfx(note, grade, 'hold', add);
    playSfx('hold_end', 0.8);
    playHitSfxSoft(grade);
    var nowMs = nowSongMs();
    if (note.durBeats >= 4) { lastCheerMs = nowMs; chefCheer(nowMs, false); }
    else chefChop(nowMs, false);
  }

  function tailMiss(note, deltaRelEndMs) {
    note.tailGrade = 'miss';
    note.state = 'done';
    note.result = 'miss';
    note.tailDelta = deltaRelEndMs;
    stats.combo = 0;
    comboPop = 0;
    comboBreakAt = nowSongMs();
    comboShake = 1;
    stats.miss++;
    stats.judged++;
    pushDelta(0);
    changeHp(HP_TAIL_MISS);
    if (state !== 'playing') return;
    spawnPop(note.lane, 'miss', null, true);
    spawnSmoke(note.lane * LANE_W + LANE_W / 2, HIT_Y - 16);
    playSfx('miss', 0.85);
    chefMiss(nowSongMs());
  }

  function missNote(note, silentNoSmoke) {
    if (!note || note.state !== 'pending') return;
    note.state = 'missed';
    note.result = 'miss';
    stats.combo = 0;
    comboPop = 0;
    comboBreakAt = nowSongMs();
    comboShake = 1;
    stats.miss++;
    stats.judged++;
    changeHp(HP_MISS);
    if (state !== 'playing') return;
    var y = noteYAt(note, nowSongMs());
    spawnPop(note.lane, 'miss', null, true);
    if (!silentNoSmoke) spawnSmoke(note.lane * LANE_W + LANE_W / 2, clamp(y - 16, PLAY_TOP + 10, HIT_Y - 10));
    playSfx('miss', 0.85);
    chefMiss(nowSongMs());
  }

  function autoMissScan(nowMs) {
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.state !== 'pending') continue;
      // 首局保底：开灶 4 音符到达判定线帧自动天衣
      if (firstRun && i < 4) {
        if (nowMs >= n.tMs) {
          var g = 'perfect';
          hitHead(n, g, 0, 'chop');
          if (state !== 'playing') return;
        }
        continue;
      }
      if (pendingFlip && pendingFlip.note === n) continue; // 等待滑动完成/抬起丢弃
      if (nowMs >= n.tMs + MISS_MS) {
        missNote(n, false);
        if (state !== 'playing') return;
      }
    }
  }

  /* ===================== 7. 局流程 ===================== */
  function resetRound(forceFirstRun) {
    stats = newStats();
    notes = chart.notes.map(function (n) {
      return {
        idx: n.idx, id: n.id, tMs: n.tMs, beat: n.beat, type: n.type, item: n.item, lane: n.lane,
        dir: n.dir, durMs: n.durMs, durBeats: n.durBeats, cells: n.cells, endMs: n.endMs, accent: n.accent,
        state: 'pending', result: '', headGrade: '', tailGrade: '', deltaHead: 0, tailDelta: 0, cellsDone: 0
      };
    });
    activeHold = null; pendingFlip = null; swallowUp = false; downPointerId = null;
    lastBeatIdx = -999; lastSectionIdx = -1;
    stamp.text = ''; stamp.dur = 0;
    boardPulse = 0; boardPulseBeat = 0; lanternPhase = 0; comboShake = 0; comboBreakAt = -9999;
    dropFlash = 0; dropGlow = 0; hitFlash = [0, 0, 0];
    comboPop = 0; comboFlash = 0; goldFlash = 0; screenShake = 0; sectionShock = 0; transFlash = 0; petalTimer = 0;
    lastCheerMs = -99999; lastComboSfx = 0;
    steamTimer = 0; emberTimer = 0; dropTimer = 0; ambientFxTimer = 0; trailTimer = 0; dropConfettiTimer = 0;
    for (var i = 0; i < particles.length; i++) particles[i].on = false;
    for (var j = 0; j < effects.length; j++) effects[j].on = false;
    for (var p = 0; p < pops.length; p++) pops[p].on = false;
    for (var f = 0; f < floaters.length; f++) floaters[f].on = false;
    resultObj = null; resultFxPlan = []; resultFxFired = 0;
    firstRun = forceFirstRun != null ? !!forceFirstRun : !store.played;
    chef = { clip: 'idle', t0: 0, dur: 0, loop: false, frozen: false, queuedChop: false, lastMiss: -99999 };
  }

  function beginPlaying() {
    state = 'playing';
    pauseReason = '';
    lastSongMs = 0;
  }

  function startRoundAudio() {
    transFlash = 1;
    if (clockMode === 'audio' && audio && audio.buffer) {
      audio.play(0).catch(function (err) {
        loadInfo.err = 'play: ' + err;
        useFallbackClock();
      });
    } else {
      fallbackStart = performance.now();
    }
    beginPlaying();
  }

  function startFromTitle() {
    if (state !== 'title') return;
    state = 'loading';
    loadingStarted = performance.now();
    loadingError = '';
    loadInfo.err = '';
    if (!audio.supported()) {
      loadInfo.err = 'WebAudio unsupported';
      useFallbackClock();
      resetRound(!store.played);
      startRoundAudio();
      return;
    }
    // 必须在手势回调栈内同步 unlock
    audio.unlock().then(function () {
      // 应用静音偏好
      audio.setMuted(store.muted);
      var bgmName = A.music ? A.music.name : '';
      var pBgm = audio.load(A.music && A.music.src, bgmName).catch(function (err) {
        loadingError = String(err && err.message ? err.message : err);
        return null;
      });
      var pSfx = audio.loadSfx(A.sfx || {}).catch(function () { return null; });
      return Promise.all([pBgm, pSfx]);
    }).then(function (res) {
      var bgm = res && res[0];
      loadInfo.sfx = res && res[1];
      if (bgm && bgm.duration > 0) {
        clockMode = 'audio';
        loadInfo.audioReady = true;
        loadInfo.bgm = bgm;
        if (chart) {
          if (!chart.durationFromBeatmap) chart.durationMs = Math.round(bgm.duration * 1000);
        }
        resetRound(!store.played);
        startRoundAudio();
      } else {
        // BGM 解码失败：静音回退时钟（记录日志，仍可玩）
        loadInfo.err = loadingError || 'decode failed';
        console.log('[LW2] BGM decode failed, fallback to silent clock: ' + loadInfo.err);
        useFallbackClock();
        resetRound(!store.played);
        startRoundAudio();
      }
    }).catch(function (err) {
      loadInfo.err = String(err && err.message ? err.message : err);
      console.log('[LW2] audio init failed, fallback to silent clock: ' + loadInfo.err + (err && err.stack ? ' | ' + err.stack : ''));
      useFallbackClock();
      resetRound(!store.played);
      startRoundAudio();
    });
  }

  function useFallbackClock() {
    clockMode = 'fallback';
    fallbackStart = performance.now();
    loadInfo.audioReady = false;
  }

  function restartGame() {
    // 结算页/暂停页一键重开：复用已解码 AudioBuffer，从 0 开始
    playSfx('ui_tap', 0.6);
    resetRound(!store.played);
    transFlash = 1;
    goldFlash = 0.55;
    spawnConfetti(70, Math.round(H * 0.32), 18, 3.0);
    spawnConfetti(200, Math.round(H * 0.32), 18, 3.0);
    spawnCoins(135, Math.round(H * 0.5), 6);
    if (clockMode === 'audio' && audio && audio.ctx && audio.buffer) {
      audio.stop();
      audio.play(0).catch(function () { useFallbackClock(); });
    } else {
      fallbackStart = performance.now();
    }
    beginPlaying();
  }

  function restartFromResult() {
    restartGame();
  }

  function goTitle() {
    state = 'title';
    if (audio && audio.ctx) audio.stop();
    activeHold = null; pendingFlip = null;
    playSfx('ui_tap', 0.5);
  }

  function pauseGame(auto, reason) {
    if (state !== 'playing') return;
    var tMs = nowSongMs();
    pausedAtMs = Math.max(0, tMs);
    if (clockMode === 'audio' && audio && audio.buffer) audio.pause();
    else fallbackFrozenMs = pausedAtMs;
    state = 'paused';
    pauseReason = auto ? (reason || 'auto') : 'manual';
    pauseShownPerf = performance.now();
    if (pendingFlip) pendingFlip = null;
  }

  function resumeGame() {
    if (state !== 'paused') return;
    var snap = pausedAtMs;
    state = 'resuming';
    resumeAtPerf = performance.now() + 500; // 0.5s 预备（视觉倒计时脉冲）
    pausedAtMs = snap;
    playSfx('ui_tap', 0.4);
  }

  function finishResume() {
    if (state !== 'resuming') return;
    if (clockMode === 'audio' && audio && audio.buffer) {
      audio.resume().then(function () {
        if (state === 'resuming') beginPlaying();
      }).catch(function () {
        useFallbackClock();
        fallbackStart = performance.now() - pausedAtMs;
        beginPlaying();
      });
    } else {
      fallbackStart = performance.now() - pausedAtMs;
      beginPlaying();
    }
  }

  function adjustCalib(d) {
    calibMs = clamp(calibMs + d, -120, 120);
    saveCalib();
    playSfx('count', 0.6); // 「试拍」木梆反馈
  }

  function triggerStoveOut() {
    if (state !== 'playing') return;
    stats.stoveOut = true;
    stats.hp = 0;
    state = 'stoveout';
    stamp.text = ''; stamp.dur = 0;
    stoveoutAtPerf = performance.now();
    stoveoutSongMs = nowSongMs();
    activeHold = null; pendingFlip = null;
    if (clockMode === 'audio' && audio && audio.buffer) audio.stop();
    playSfx('stove_out', 0.9);
    playSfx('drop_gong', 0.45);
    chefMiss(stoveoutSongMs, true);
    var cx = 135, cy = 220;
    for (var i = 0; i < 14; i++) spawnSmoke(cx + (Math.random() - 0.5) * 180, cy + (Math.random() - 0.5) * 120);
  }

  function gradeForScore(score, stoveOut) {
    if (stoveOut) return 'C';
    var th = chart.thresholds;
    if (score >= th.S) return 'S';
    if (score >= th.A) return 'A';
    if (score >= th.Bp) return 'B+';
    if (score >= th.B) return 'B';
    return 'C';
  }
  function nextTierFor(score) {
    var th = chart.thresholds;
    if (score < th.B) return { grade: 'B', target: th.B };
    if (score < th.Bp) return { grade: 'B+', target: th.Bp };
    if (score < th.A) return { grade: 'A', target: th.A };
    if (score < th.S) return { grade: 'S', target: th.S };
    return null;
  }
  function hpTierLabel(hp) {
    if (hp <= 0) return '熄火';
    if (hp >= 70) return '旺火';
    if (hp >= 40) return '中火';
    return '弱火';
  }

  function finishGame(stoveOut) {
    if (state === 'result') return;
    if (clockMode === 'audio' && audio && audio.buffer) audio.stop();
    state = 'result';
    resultAtPerf = performance.now();
    var score = stats.score;
    var scoreInt = Math.round(score);
    var grade = gradeForScore(score, stoveOut);
    var r = chart.refMax > 0 ? score / chart.refMax : 0;
    var next = nextTierFor(score);
    var diff = 0;
    if (next) diff = Math.max(0, Math.ceil((next.target - score) / 10) * 10);
    var prevBest = store.hasBest ? store.best : null;
    var isNew = scoreInt > 0 && (!prevBest || scoreInt > prevBest.score);
    if (isNew) {
      store.best = { score: scoreInt, grade: grade, maxCombo: stats.maxCombo, acc: Math.round(r * 100) };
      store.hasBest = true;
      saveBest();
    }
    resultObj = {
      score: scoreInt, scoreExact: score, grade: grade, gradeColor: GRADE_COLOR[grade],
      subtitle: stoveOut ? '熄火 · 提前打烊' : GRADE_SUBTITLE[grade],
      subtitle2: stoveOut ? '火候还嫩 · 再来一局' : '',
      maxCombo: stats.maxCombo, perfect: stats.perfect, great: stats.great, good: stats.good, miss: stats.miss,
      acc: Math.round(r * 100), r: r, next: next, diff: diff,
      isNew: isNew, prevBest: prevBest,
      best: store.best, hasBest: store.hasBest,
      hp: Math.max(0, Math.round(stats.hp)), hpTier: hpTierLabel(stats.hp),
      stoveOut: !!stoveOut, firstRun: firstRun, calibMs: calibMs,
      refMax: chart.refMax, thresholds: chart.thresholds,
      cells: stats.cells, empty: stats.empty, judged: stats.judged
    };
    // 首局标记：结算页出现时写入（无论评级/熄火）
    store.played = true;
    savePlayed();
    // 结算演出计划（烟花 + 彩带 + 金雨 + 金币）
    resultFxPlan = [];
    if (!stoveOut) {
      if (grade === 'S' || grade === 'A') {
        resultFxPlan.push({ at: 30, kind: 'confetti' });
        resultFxPlan.push({ at: 90, kind: 'goldrain' });
        var n = grade === 'S' ? 3 : 2;
        var xs = [[70, 120], [200, 100], [135, 80]];
        for (var i = 0; i < n; i++) resultFxPlan.push({ at: 240 + i * 360, kind: 'firework', x: xs[i % 3][0], y: xs[i % 3][1] });
        if (grade === 'S') {
          resultFxPlan.push({ at: 680, kind: 'confetti' });
          resultFxPlan.push({ at: 1120, kind: 'goldrain' });
          resultFxPlan.push({ at: 1200, kind: 'confetti' });
        }
      } else if (grade === 'B+') {
        resultFxPlan.push({ at: 50, kind: 'confetti' });
        resultFxPlan.push({ at: 130, kind: 'coins' });
      } else if (grade === 'B') {
        resultFxPlan.push({ at: 120, kind: 'coins' });
      }
    }
    resultFxFired = 0;
    transFlash = 1;
    // 结算入场即撒彩带（S/A）
    if (!stoveOut && (grade === 'S' || grade === 'A')) {
      spawnConfetti(70, 122, 18, 3.0);
      spawnConfetti(200, 122, 18, 3.0);
      spawnGoldRain(10);
    }
    if (isNew) playSfx('record', 0.7);
    if (!stoveOut && (grade === 'S' || grade === 'A')) { chef.clip = 'cheer'; chef.t0 = resultAtPerf; chef.dur = 360; chef.loop = true; chef.frozen = false; }
    else if (grade === 'C') { chef.clip = 'miss'; chef.t0 = resultAtPerf; chef.dur = 240; chef.loop = false; chef.frozen = true; }
    else { chef.clip = 'idle'; chef.loop = true; chef.frozen = false; }
  }

  /* ===================== 8. 节拍 / 段落 / 场景更新 ===================== */
  function stampTextFor(sec) {
    if (!sec) return '';
    var id = sec.id;
    if (SECTION_NAMES[id]) return SECTION_NAMES[id];
    var nm = sec.name || '';
    if (nm.indexOf('九大碗') >= 0) return '九大碗';
    return nm.slice(0, 4);
  }

  function onBeat(beatIdx, nowMs) {
    var sec = sectionAt(nowMs);
    var secId = sec ? sec.id : '';
    var heavy = (beatIdx % 4 === 0) || isDropScene(secId);
    boardPulse = heavy ? 1 : 0.6;
    boardPulseBeat = beatIdx;
    lanternPhase = Math.floor(beatIdx / 2) % 2;
    // 鼓点冲击环（回气段停）
    if (secId !== 'breathe' && state === 'playing') {
      var sc = isDropScene(secId) ? 1.15 : (heavy ? 1.05 : 0.8);
      for (var l = 0; l < LANES; l++) spawnRing(l * LANE_W + LANE_W / 2, HIT_Y, sc, l === 1);
      if (isDropScene(secId)) {
        for (var l2 = 0; l2 < LANES; l2 += 2) spawnRing(l2 * LANE_W + LANE_W / 2, HIT_Y, 0.7, false);
      }
    }
    // 节拍彩色点缀：drop 段彩带/金币/星粒，其余段轻量星屑
    if (state === 'playing' && secId !== 'breathe') {
      if (isDropScene(secId)) {
        spawnConfetti(135 + (Math.random() - 0.5) * 80, 90 + Math.random() * 40, heavy ? 8 : 4, 2.7);
        if (heavy) {
          spawnCoins(135, 150, 3);
          spawnStarBurst(135, 140, 6, [C.goldHi, '#ff4d4d', '#92e5be']);
          if (secId === 'drop_a' || secId === 'drop_b') spawnGoldRain(heavy ? 3 : 1);
        }
      } else {
        spawnStarBurst(135, 402, heavy ? 4 : 2, [C.goldHi, C.gold, '#fff5db']);
      }
    }
    // 开灶 3-2-1 木梆
    if (secId === 'intro' && (beatIdx === 4 || beatIdx === 5 || beatIdx === 6)) playSfx('count', 0.7);
    if (beatIdx === 0 && secId === 'intro') playSfx('count', 0.35);
    // drop 开碗大锣
    if (sec && sec.startBeat <= beatIdx + 0.01 && beatIdx === 0) { /* noop */ }
    // 卡片：开碗锣在段落切换时处理
  }

  function onEnterSection(sec, nowMs) {
    if (!sec) return;
    var st = stampTextFor(sec);
    stamp = { text: st, t0: nowMs, dur: 600 };
    var cx = 135, cy = Math.round(H * 0.37);
    // 段落切换冲击波 + 彩带/星屑
    sectionShock = 1;
    spawnRingObj(cx, cy, sec.id === 'drop_a' ? 3.0 : 2.3, 'ring');
    getEffect('burst', cx, cy, sec.id === 'drop_a' ? 2.0 : 1.5, { layer: 4, dur: 0.45 });
    getEffect('star', cx, cy, sec.id === 'drop_a' ? 1.8 : 1.3, { layer: 4, dur: 0.45 });
    getEffect('festival_stars', cx, cy - 6, 2.4, { layer: 4, alpha: 0.9, loop: true, dur: 0.9, fps: 16 });
    spawnStarBurst(cx, cy, 10, [C.goldHi, '#fff5db', '#ffb348', '#92e5be']);
    spawnConfetti(cx, cy - 10, 12, 2.8);
    if (sec.id === 'intro') {
      // 开灶
    } else if (sec.id === 'drop_a') {
      dropFlash = 0.85;
      goldFlash = 0.48;
      screenShake = Math.max(screenShake, 0.8);
      playSfx('drop_gong', 1.0);
      spawnFirework(66, 128);
      spawnFirework(204, 148);
      spawnConfetti(70, 110, 24, 3.0);
      spawnConfetti(200, 110, 24, 3.0);
      spawnCoins(135, 160, 10);
      spawnGoldRain(18);
      getEffect('flash', 135, 160, 1.6, { layer: 4, alpha: 0.55, dur: 0.32 });
      getEffect('lightning', 135, 320, 1.3, { layer: 4, alpha: 0.85 });
      getEffect('lightning', 45, 336, 1.05, { layer: 4, alpha: 0.75 });
      spawnSteamBurst();
    } else if (sec.id === 'verse' || sec.id === 'build' || sec.id === 'outro') {
      spawnSteamBurst();
    } else if (sec.id === 'climax') {
      dropFlash = 0.7;
      goldFlash = 0.38;
      spawnRingObj(135, Math.round(H * 0.4), 2.6, 'ring');
      spawnFirework(135, 110);
      spawnConfetti(135, 110, 16, 3.0);
      getEffect('lightning', 135, Math.round(HIT_Y - 70), 1.3, { layer: 4, alpha: 0.85 });
    }
    // 段首阿椒欢呼（空闲时）
    if (state === 'playing' && (sec.id === 'verse' || sec.id === 'build' || sec.id === 'drop_a' || sec.id === 'outro')) {
      if (!activeHold && chef.clip !== 'miss' && chef.clip !== 'hold') {
        var nowP = nowMs;
        if (chef.clip !== 'chop' || nowP - chef.t0 > (chef.dur || 200)) {
          lastCheerMs = nowP;
          chefCheer(nowP, false);
        }
      }
    }
  }

  function updateChef(nowMs) {
    if (state === 'title') return;
    if (state === 'stoveout') { chef.clip = 'miss'; chef.frozen = true; return; }
    if (state === 'result') {
      if (!resultObj) return;
      if (resultObj.grade === 'S' || resultObj.grade === 'A') { chef.clip = 'cheer'; chef.loop = true; chef.frozen = false; }
      else if (resultObj.grade === 'C') { chef.clip = 'miss'; chef.frozen = true; }
      else { chef.clip = 'idle'; chef.loop = true; chef.frozen = false; }
      return;
    }
    if (state !== 'playing') return;
    if (activeHold && activeHold.note && activeHold.note.state === 'holding') {
      if (chef.clip !== 'hold') { chef.clip = 'hold'; chef.t0 = nowMs; }
      chef.loop = true; chef.frozen = false;
      return;
    }
    if (chef.clip === 'hold') { chef.clip = 'idle'; chef.loop = true; }
    if (chef.clip === 'miss' && nowMs < chef.t0 + chef.dur) return;
    if (chef.clip === 'chop' && nowMs < chef.t0 + chef.dur) return;
    if (chef.clip === 'cheer' && nowMs < chef.t0 + chef.dur) return;
    if (chef.queuedChop) {
      chef.queuedChop = false;
      chef.clip = 'chop'; chef.t0 = nowMs; chef.dur = 200; chef.loop = false; chef.frozen = false;
      return;
    }
    chef.clip = 'idle'; chef.loop = true; chef.frozen = false;
  }

  function chefChop(nowMs, force) {
    if (!force && state === 'result') return;
    if (chef.clip === 'miss' && nowMs < chef.t0 + chef.dur && !force) return;
    if (chef.clip === 'chop' && nowMs < chef.t0 + chef.dur) { chef.queuedChop = true; return; }
    if (chef.clip === 'cheer' && nowMs < chef.t0 + chef.dur && !force) { return; }
    chef.clip = 'chop'; chef.t0 = nowMs; chef.dur = 200; chef.loop = false; chef.frozen = false;
  }
  function chefCheer(nowMs, force) {
    if (!force) {
      if (chef.clip === 'miss' && nowMs < chef.t0 + chef.dur) return;
      if (chef.clip === 'chop' && nowMs < chef.t0 + chef.dur) return;
    }
    chef.clip = 'cheer'; chef.t0 = nowMs; chef.dur = 360; chef.loop = false; chef.frozen = false;
  }
  function chefMiss(nowMs, freeze) {
    chef.clip = 'miss'; chef.t0 = nowMs; chef.dur = 240; chef.loop = false; chef.frozen = !!freeze;
  }

  function updatePlay(nowMs, dt) {
    // 段落触发
    var sec = sectionAt(nowMs);
    var secIdx = sec ? chart.sections.indexOf(sec) : -1;
    if (sec && secIdx !== lastSectionIdx) {
      lastSectionIdx = secIdx;
      onEnterSection(sec, nowMs);
      if (state !== 'playing') return;
    }
    var secId = sec ? sec.id : '';
    // 节拍
    var beatF = (nowMs - chart.offsetMs) / chart.spbMs;
    var beatIdx = Math.floor(beatF + 1e-6);
    if (beatIdx > lastBeatIdx && nowMs >= 0) {
      if (lastBeatIdx < -900) lastBeatIdx = beatIdx; // 首帧不补拍
      for (var b = lastBeatIdx + 1; b <= beatIdx && b - lastBeatIdx <= 4; b++) {
        if (b >= 0) onBeat(b, chart.offsetMs + b * chart.spbMs);
      }
      lastBeatIdx = beatIdx;
    }
    // 首局保底 + 自动漏判
    autoMissScan(nowMs);
    if (state !== 'playing') return;
    // 长按持续分 + 自动收尾
    if (activeHold) {
      var hn = activeHold.note;
      if (hn.state === 'holding') {
        while (activeHold.cellsDone < hn.cells && nowMs >= hn.tMs + (activeHold.cellsDone + 1) * chart.spbMs) {
          activeHold.cellsDone++;
          hn.cellsDone = activeHold.cellsDone;
          awardCell(hn);
          if (state !== 'playing') return;
        }
        if (nowMs >= hn.endMs + HOLD_AUTO_MS) {
          finishHold(hn, HOLD_AUTO_MS + 1, 'auto');
          activeHold = null;
          swallowUp = true;
          if (state !== 'playing') return;
        }
      } else {
        activeHold = null;
      }
    }
    // 曲终
    var dur = playDurationMs();
    if (nowMs >= dur - 20) {
      finishGame(false);
      return;
    }
    // 环境粒子/蒸汽
    if (state === 'playing') {
      var fireLvl = stats.hp >= 70 ? 3 : stats.hp >= 40 ? 2 : 1;
      steamTimer -= dt * 1000;
      if (steamTimer <= 0) {
        steamTimer = fireLvl >= 3 ? 340 : fireLvl === 2 ? 500 : 760;
        spawnAmbientSteam(fireLvl);
      }
      // 常驻飘落彩带/花瓣（drop 段更密；回气段稀疏）
      petalTimer -= dt * 1000;
      if (petalTimer <= 0) {
        petalTimer = isDropScene(secId) ? 90 : (secId === 'breathe' ? 260 : 160);
        if (countTag(7) < 70) {
          spawnParticle(Math.random() * W, -6, (Math.random() - 0.5) * 14, 24 + Math.random() * 28, 16, 3.0 + Math.random() * 2.1,
            Math.random() < 0.35 ? 3 : 2, randColor(CONFETTI_COLORS), 7);
        }
      }
      emberTimer -= dt * 1000;
      if (emberTimer <= 0) {
        emberTimer = fireLvl >= 3 ? 160 : 300;
        spawnEmber();
      }
      if (isDropScene(secId)) {
        dropGlow = Math.min(1, dropGlow + dt * 4);
        dropTimer -= dt * 1000;
        if (dropTimer <= 0) {
          dropTimer = secId === 'climax' ? 68 : 84;
          spawnDropParticle();
          if (Math.random() < 0.55) spawnConfetti(Math.random() * W, 92 + Math.random() * 30, 2, 1.5);
          if (Math.random() < 0.22) spawnCoins(Math.random() * W, 330, 1);
          if (Math.random() < 0.35) spawnGoldRain(1);
          if (Math.random() < 0.16) getEffect('rainbow', 30 + Math.random() * 210, 130 + Math.random() * Math.max(40, HIT_Y - 190), 1.0, { layer: 0, alpha: 0.55, loop: true, dur: 0.8, fps: 16 });
          if (Math.random() < 0.2) getEffect('festival_stars', 30 + Math.random() * 210, 104 + Math.random() * Math.max(40, HIT_Y - 150), 1.5, { layer: 4, alpha: 0.8, loop: true, dur: 0.9, fps: 16 });
        }
        if (secId === 'drop_a' || secId === 'drop_b') spawnDropParticle();
      } else {
        dropGlow = Math.max(0, dropGlow - dt * 2);
      }
      if (secId === 'breathe') dropGlow = Math.max(0, dropGlow - dt * 4);
      // 音符拖尾星屑（最近一个下落中的音符）
      trailTimer -= dt * 1000;
      if (trailTimer <= 0) {
        trailTimer = 52;
        for (var ti = 0; ti < notes.length; ti++) {
          var tnote = notes[ti];
          if (tnote.state !== 'pending') continue;
          var tdt = tnote.tMs - nowMs;
          if (tdt < -MISS_MS) continue;
          if (tdt > 2 * chart.spbMs) break;
          var ty = noteYAt(tnote, nowMs);
          var tdims = itemDisplayDims(SPR.items[tnote.item]);
          if (ty > PLAY_TOP + 6 && ty < HIT_Y - 6) {
            spawnParticle(tnote.lane * LANE_W + LANE_W / 2 + (Math.random() - 0.5) * tdims.w * 0.4, ty - tdims.h * 0.5 - Math.random() * 14,
              (Math.random() - 0.5) * 12, -16 - Math.random() * 16, -6, 0.3 + Math.random() * 0.22,
              Math.random() < 0.3 ? 3 : 2, Math.random() < 0.5 ? LANE_COLORS[tnote.lane] : '#fff5db', 10);
          }
          break;
        }
      }
    }
  }

  function updateFx(dt) {
    // 粒子
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) { p.on = false; continue; }
      p.vy += p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < -8 || p.x > W + 8 || p.y > H + 12) p.on = false;
    }
    // 精灵/程序特效
    for (var e = 0; e < effects.length; e++) {
      var fx = effects[e];
      if (!fx.on) continue;
      fx.t += dt;
      if (fx.t >= fx.dur) fx.on = false;
    }
    // 飘字
    for (var q = 0; q < pops.length; q++) {
      var pp = pops[q];
      if (!pp.on) continue;
      pp.life -= dt;
      if (pp.life <= 0) pp.on = false;
    }
    for (var f = 0; f < floaters.length; f++) {
      var fl = floaters[f];
      if (!fl.on) continue;
      fl.life -= dt;
      if (fl.life <= 0) fl.on = false;
    }
    // 衰减
    var k1 = Math.exp(-dt * 10), k2 = Math.exp(-dt * 6);
    for (var l = 0; l < LANES; l++) {
      hitFlash[l] *= k1; if (hitFlash[l] < 0.02) hitFlash[l] = 0;
    }
    boardPulse *= k2; if (boardPulse < 0.02) boardPulse = 0;
    comboShake *= k1; if (comboShake < 0.02) comboShake = 0;
    dropFlash *= Math.exp(-dt * 4.2); if (dropFlash < 0.01) dropFlash = 0;
    comboPop *= Math.exp(-dt * 13); if (comboPop < 0.01) comboPop = 0;
    comboFlash *= Math.exp(-dt * 7); if (comboFlash < 0.01) comboFlash = 0;
    goldFlash *= Math.exp(-dt * 9); if (goldFlash < 0.01) goldFlash = 0;
    screenShake *= Math.exp(-dt * 15); if (screenShake < 0.02) screenShake = 0;
    sectionShock *= Math.exp(-dt * 5.5); if (sectionShock < 0.01) sectionShock = 0;
    transFlash *= Math.exp(-dt * 3.2); if (transFlash < 0.01) transFlash = 0;
  }

  /* ===================== 9. 对象池生成函数 ===================== */
  function spawnParticle(x, y, vx, vy, grav, life, size, color, tag) {
    if (spawnBudget <= 0) return null; // 单帧生成预算（≤40，防掉帧）；池 240 预分配
    spawnBudget--;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (p.on) continue;
      p.on = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.grav = grav || 0;
      p.life = p.max = life; p.size = size || 2; p.color = color; p.tag = tag || 0;
      return p;
    }
    return null;
  }

  function countTag(tag) {
    var n = 0;
    for (var i = 0; i < particles.length; i++) if (particles[i].on && particles[i].tag === tag) n++;
    return n;
  }

  function spawnBurst(x, y, color, count, speed, upBias, lifeMin, lifeMax, size, grav, tag) {
    count = Math.min(count, 40);
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var sp = speed * (0.45 + Math.random() * 0.8);
      var vx = Math.cos(ang) * sp;
      var vy = Math.sin(ang) * sp + (upBias || 0);
      spawnParticle(x + (Math.random() - 0.5) * 8, y + (Math.random() - 0.5) * 4, vx, vy, grav == null ? 220 : grav,
        lifeMin + Math.random() * (lifeMax - lifeMin), size, color, tag);
    }
  }

  /* ---------- 发光贴图（离屏预渲染）与多彩粒子生成 ---------- */
  function makeGlowSprite(size, rgb) {
    var cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    var c = cv.getContext('2d');
    var g2 = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g2.addColorStop(0, 'rgba(' + rgb + ',1)');
    g2.addColorStop(0.3, 'rgba(' + rgb + ',0.62)');
    g2.addColorStop(0.62, 'rgba(' + rgb + ',0.2)');
    g2.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = g2; c.fillRect(0, 0, size, size);
    return cv;
  }
  function makeEdgeGlow() {
    var cv = document.createElement('canvas');
    cv.width = W * 2; cv.height = H * 2;
    var c = cv.getContext('2d');
    c.scale(2, 2);
    var gl = c.createLinearGradient(0, 0, 42, 0);
    gl.addColorStop(0, 'rgba(255,80,40,0.85)'); gl.addColorStop(1, 'rgba(255,80,40,0)');
    c.fillStyle = gl; c.fillRect(0, 0, 42, H);
    var gr = c.createLinearGradient(W, 0, W - 42, 0);
    gr.addColorStop(0, 'rgba(255,190,70,0.85)'); gr.addColorStop(1, 'rgba(255,190,70,0)');
    c.fillStyle = gr; c.fillRect(W - 42, 0, 42, H);
    var gt = c.createLinearGradient(0, 0, 0, 36);
    gt.addColorStop(0, 'rgba(255,120,50,0.7)'); gt.addColorStop(1, 'rgba(255,120,50,0)');
    c.fillStyle = gt; c.fillRect(0, 0, W, 36);
    var gb = c.createLinearGradient(0, H, 0, H - 44);
    gb.addColorStop(0, 'rgba(255,160,60,0.75)'); gb.addColorStop(1, 'rgba(255,160,60,0)');
    c.fillStyle = gb; c.fillRect(0, H - 44, W, 44);
    return cv;
  }
  function buildGlowSprites() {
    if (!cvGlowWarm) {
      // 2× 后备分辨率下使用 256px 预渲染光晕，绘制时按逻辑尺寸缩放保持清晰
      cvGlowWarm = makeGlowSprite(256, '255,170,80');
      cvGlowGold = makeGlowSprite(256, '255,226,122');
      cvGlowRed = makeGlowSprite(256, '255,80,55');
    }
    cvEdgeGlow = makeEdgeGlow();
    if (!cvSweep) {
      cvSweep = document.createElement('canvas');
      cvSweep.width = 64; cvSweep.height = 160;
      var sc = cvSweep.getContext('2d');
      var sg = sc.createLinearGradient(0, 0, 64, 0);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.45, 'rgba(255,248,210,0.85)');
      sg.addColorStop(0.55, 'rgba(255,255,255,0.95)');
      sg.addColorStop(1, 'rgba(255,226,122,0)');
      sc.fillStyle = sg; sc.fillRect(0, 0, 64, 160);
    }
  }
  function drawAdditive(g, img, x, y, w, h, alpha, mode) {
    if (!img || alpha <= 0.01) return;
    g.save();
    g.globalCompositeOperation = mode || 'lighter';
    g.globalAlpha = clamp(alpha, 0, 1);
    g.drawImage(img, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    g.restore();
  }

  function randColor(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function spawnConfetti(x, y, count, spread) {
    if (!(count > 0)) return;
    if (countTag(7) >= 76) return;
    count = Math.min(count, 24);
    for (var i = 0; i < count; i++) {
      var ang = -Math.PI / 2 + (Math.random() - 0.5) * (spread || 2.4);
      var sp = 90 + Math.random() * 190;
      spawnParticle(x + (Math.random() - 0.5) * 16, y + (Math.random() - 0.5) * 10,
        Math.cos(ang) * sp, Math.sin(ang) * sp, 175, 0.85 + Math.random() * 0.8,
        Math.random() < 0.4 ? 3 : 2, randColor(CONFETTI_COLORS), 7);
    }
  }
  function spawnGoldRain(count, fromY) {
    if (countTag(9) >= 80) return;
    count = Math.min(count, 24);
    for (var i = 0; i < count; i++) {
      spawnParticle(Math.random() * W, (fromY == null ? -4 : fromY) + Math.random() * 10,
        (Math.random() - 0.5) * 18, 70 + Math.random() * 100, 26, 1.2 + Math.random() * 0.9,
        Math.random() < 0.35 ? 3 : 2, Math.random() < 0.5 ? '#ffe27a' : (Math.random() < 0.6 ? '#ffb348' : '#fff5db'), 9);
    }
  }
  function spawnCoins(x, y, count) {
    count = Math.min(count || 1, 12);
    for (var i = 0; i < count; i++) {
      var ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.0;
      var sp = 110 + Math.random() * 130;
      spawnParticle(x + (Math.random() - 0.5) * 14, y + (Math.random() - 0.5) * 8,
        Math.cos(ang) * sp, Math.sin(ang) * sp, 260, 0.6 + Math.random() * 0.35,
        3, Math.random() < 0.5 ? '#ffe27a' : '#ffb348', 8);
    }
  }
  function spawnStarBurst(x, y, count, colors) {
    colors = colors || [C.goldHi, '#fff5db', C.gold];
    count = Math.min(count || 6, 20);
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var sp = 100 + Math.random() * 170;
      spawnParticle(x, y, Math.cos(ang) * sp, Math.sin(ang) * sp, 60, 0.32 + Math.random() * 0.3,
        Math.random() < 0.35 ? 3 : 2, randColor(colors), 9);
    }
  }

  function getEffect(kind, x, y, scale, opts) {
    for (var i = 0; i < effects.length; i++) {
      var fx = effects[i];
      if (fx.on) continue;
      opts = opts || {};
      var strip = VFXS[kind] || null;
      fx.on = true; fx.kind = kind; fx.x = x; fx.y = y; fx.t = 0;
      fx.scale = scale || 1; fx.alpha = opts.alpha == null ? 1 : opts.alpha;
      fx.layer = opts.layer == null ? 1 : opts.layer;
      fx.strip = strip; fx.color = opts.color || '#fff';
      fx.loop = opts.loop != null ? opts.loop : (strip ? strip.loop : false);
      fx.frames = strip ? strip.frames : 1; fx.fps = opts.fps != null ? opts.fps : (strip ? strip.fps : 24);
      fx.dur = opts.dur != null ? opts.dur : (strip ? (strip.frames / fx.fps) : 0.3);
      fx.maxR = opts.maxR || 30;
      return fx;
    }
    return null;
  }

  function spawnRingObj(x, y, scale, kind) {
    getEffect(kind || 'ring', x, y, scale, { layer: 0, dur: 0.36 });
  }
  function spawnRing(laneX, y, scale) {
    spawnRingObj(laneX, y, scale, 'ring');
  }

  function spawnHitVfx(note, grade, kind, add) {
    var x = note.lane * LANE_W + LANE_W / 2;
    var gScale = grade === 'perfect' ? 1.3 : grade === 'great' ? 1.05 : 0.85;
    var alpha = grade === 'good' ? 0.8 : 1;
    // 刀光（更亮）+ 屏幕闪光/星芒/爆裂 + 判定闪辉
    getEffect('slash', x, HIT_Y, gScale * 1.05, { alpha: alpha, layer: 2 });
    getEffect('flash', x, HIT_Y, gScale * (grade === 'perfect' ? 1.0 : 0.8), { layer: 2, alpha: alpha * 0.9 });
    getEffect('shine', x, HIT_Y - 4, grade === 'perfect' ? 1.0 : 0.8, { layer: 2, alpha: alpha * (grade === 'good' ? 0.6 : 0.9) });
    if (grade !== 'good') getEffect('star', x, HIT_Y - 8, grade === 'perfect' ? 1.9 : 1.4, { layer: 2, alpha: alpha });
    if (grade === 'perfect') getEffect('burst', x, HIT_Y - 6, 1.15, { layer: 2, alpha: 1 });
    // 天衣闪电（每 5 连 / 重音音符更炫）
    if (grade === 'perfect' && (note.accent || stats.combo % 5 === 0)) {
      getEffect('lightning', x, HIT_Y - 48, 1.0, { layer: 2, alpha: 0.9 });
      goldFlash = Math.max(goldFlash, 0.55);
    }
    // 爆汁（切/长按尾判）
    if (kind !== 'flip') getEffect('juice', x, HIT_Y, gScale, { alpha: alpha, layer: 2 });
    // 多彩粒子：红/橙/金/白（数量按档位递增）
    spawnBurst(x, HIT_Y - 4, '#ff4d4d', grade === 'perfect' ? 7 : grade === 'great' ? 4 : 2, 150, -90, 0.28, 0.56, 2, 280, 1);
    spawnBurst(x, HIT_Y - 4, '#ff7340', grade === 'perfect' ? 8 : grade === 'great' ? 5 : 2, 165, -75, 0.3, 0.56, 2, 260, 1);
    spawnBurst(x, HIT_Y - 4, '#ffe27a', grade === 'perfect' ? 6 : grade === 'great' ? 4 : 2, 115, -85, 0.22, 0.44, 2, 200, 1);
    spawnBurst(x, HIT_Y - 4, '#fff5db', grade === 'perfect' ? 4 : 2, 85, -75, 0.18, 0.34, 2, 180, 1);
    if (grade === 'perfect') {
      spawnStarBurst(x, HIT_Y - 10, 9, [C.goldHi, '#fff5db', C.gold, LANE_COLORS[note.lane]]);
      goldFlash = Math.max(goldFlash, 0.42);
      screenShake = Math.max(screenShake, 0.65);
    } else if (grade === 'great') {
      spawnStarBurst(x, HIT_Y - 10, 5, [C.goldHi, C.gold, LANE_COLORS[note.lane]]);
      screenShake = Math.max(screenShake, 0.25);
    }
    if (kind === 'flip') {
      getEffect('spark', x, HIT_Y - 14, gScale * 1.1, { alpha: alpha, layer: 2 });
      spawnBurst(x, HIT_Y - 12, '#ffb348', 12, 165, -120, 0.28, 0.55, 2, 200, 1);
      spawnBurst(x, HIT_Y - 12, '#fff5db', 6, 120, -95, 0.22, 0.4, 2, 180, 1);
      spawnBurst(x, HIT_Y - 12, '#92e5be', grade === 'perfect' ? 5 : 3, 140, -100, 0.25, 0.45, 2, 190, 1);
      spawnConfetti(x, HIT_Y - 24, grade === 'perfect' ? 6 : 3, 1.8);
    } else if (grade === 'perfect') {
      getEffect('spark', x, HIT_Y, 0.95, { alpha: 0.95, layer: 2, dur: 0.3 });
    }
    if (kind === 'hold') getEffect('glow', x, HIT_Y - 10, 1.25, { layer: 2, alpha: 0.85, dur: 0.3 });
    // 飘分（小型）
    var pts = Math.round(add);
    if (pts > 0) spawnFloater(x, HIT_Y - 70, '+' + pts);
  }

  function spawnSmoke(x, y) {
    var fx = getEffect('smoke', x, y, 1, { layer: 2, dur: 0.42 });
    if (!fx) {
      // 兜底：灰色粒子烟团
      spawnBurst(x, y, '#9a8f90', 6, 45, -35, 0.35, 0.6, 3, -30, 2);
    } else if (!fx.strip) {
      spawnBurst(x, y, '#9a8f90', 6, 45, -35, 0.35, 0.6, 3, -30, 2);
    }
  }

  function spawnGrease(x, y, n) {
    var fx = getEffect('grease', x, y, 0.9, { layer: 2, dur: 0.32 });
    spawnBurst(x, y, '#ff7340', (n || 2) + 2, 80, -60, 0.22, 0.42, 2, 110, 1);
    spawnBurst(x, y, '#ffe27a', 2, 60, -50, 0.2, 0.36, 2, 90, 1);
    if (!fx || !fx.strip) { /* 粒子已足够 */ }
  }

  function spawnEmptySwing(x, y) {
    // 空挥：灰白小刀光/水花，不罚
    var fx = getEffect('slash', clamp(x, 20, 250), clamp(y, PLAY_TOP + 20, BOARD_BOTTOM), 0.55, { alpha: 0.45, layer: 2 });
    if (!fx || !fx.strip) {
      spawnBurst(clamp(x, 20, 250), clamp(y, PLAY_TOP + 20, BOARD_BOTTOM), '#cfd6de', 3, 55, -25, 0.15, 0.28, 2, 120, 1);
    }
  }

  function spawnComboFx() {
    var x = 28, y = 44;
    comboFlash = 1;
    getEffect('spark', x, y, 0.95, { alpha: 0.95, layer: 3, dur: 0.3 });
    getEffect('burst', x, y, 1.15, { layer: 3, dur: 0.34 });
    getEffect('star', x, y, 1.9, { layer: 3, dur: 0.36 });
    getEffect('comboBig', 46, 46, 1.0, { layer: 3, dur: 0.32, alpha: 1 });
    getEffect('glow', x, y, 1.7, { layer: 3, alpha: 0.95, dur: 0.42 });
    spawnBurst(x, y, '#ffe27a', 14, 170, -25, 0.36, 0.72, 3, 120, 6);
    spawnBurst(x, y, '#ff7340', 10, 140, -15, 0.34, 0.66, 2, 110, 6);
    spawnStarBurst(x, y, 8, [C.goldHi, '#fff5db', '#ff7340', '#92e5be']);
    spawnConfetti(x + 12, y, 12, 2.4);
    spawnCoins(x + 12, y + 8, 5);
  }

  function spawnAmbientSteam(fireLvl) {
    var sx = [30, 60, 135, 210, 240][Math.floor(Math.random() * 5)];
    var sy = H - 50 + Math.random() * 18;
    var fx = getEffect('steam', sx, sy, 0.8 + Math.random() * 0.3, { layer: 2, loop: true, dur: 1.6 });
    if (!fx || !fx.strip) {
      spawnParticle(sx, H - 40, (Math.random() - 0.5) * 10, -22 - Math.random() * 14, -4, 1.0 + Math.random() * 0.5, 3, 'rgba(240,230,215,0.35)', 3);
    }
  }
  function spawnEmber() {
    var lx = Math.random() < 0.5 ? 22 + Math.random() * 28 : 220 + Math.random() * 28;
    spawnParticle(lx, H - 18 + Math.random() * 8, (Math.random() - 0.5) * 16, -28 - Math.random() * 26, -6, 0.5 + Math.random() * 0.5, 2, Math.random() < 0.5 ? '#ff7340' : '#ffe27a', 4);
  }
  function spawnDropParticle() {
    if (countTag(5) >= 32) return;
    var x = Math.random() * W;
    var y = HIT_Y - 12 + Math.random() * (H - HIT_Y + 10);
    spawnParticle(x, y, (Math.random() - 0.5) * 16, -20 - Math.random() * 30, -4, 1.1 + Math.random() * 0.9, Math.random() < 0.35 ? 3 : 2,
      Math.random() < 0.35 ? '#ff7340' : (Math.random() < 0.5 ? '#ffe27a' : (Math.random() < 0.6 ? '#ff4d4d' : '#92e5be')), 5);
  }
  function spawnSteamBurst() {
    for (var i = 0; i < 5; i++) {
      var x = 40 + Math.random() * 190;
      getEffect('steam', x, HIT_Y - 5 + Math.random() * 30, 0.9, { layer: 2, loop: true, dur: 1.5 });
    }
  }
  function spawnFirework(x, y) {
    var fx = getEffect('firework', x, y, 1.15, { layer: 4, dur: 0.65 });
    getEffect('flash', x, y, 1.3, { layer: 4, alpha: 0.85, dur: 0.28 });
    getEffect('star', x, y, 1.25, { layer: 4, alpha: 0.95, dur: 0.4 });
    spawnBurst(x, y, '#ffe27a', 16, 145, 0, 0.5, 0.95, 2, 40, 6);
    spawnBurst(x, y, '#ff4d4d', 12, 115, 0, 0.5, 0.95, 2, 40, 6);
    spawnBurst(x, y, '#92e5be', 10, 120, 0, 0.5, 0.95, 2, 40, 6);
    spawnBurst(x, y, '#fff5db', 8, 90, 0, 0.45, 0.85, 2, 30, 6);
    spawnConfetti(x, y + 8, 10, 2.8);
    spawnStarBurst(x, y, 10, [C.goldHi, '#fff5db', '#ff4d4d', '#92e5be']);
    if (!fx || !fx.strip) { /* 粒子已足够 */ }
  }

  function spawnPop(lane, grade, delta, isTail) {
    var text = gradeName(grade);
    var x = lane * LANE_W + LANE_W / 2;
    var col = gradeColor(grade);
    // 同一刀位 0.12s 新字覆盖旧字
    for (var i = 0; i < pops.length; i++) {
      if (pops[i].on && pops[i].x === x && pops[i].life > pops[i].max - 0.12) { pops[i].on = false; }
    }
    for (var j = 0; j < pops.length; j++) {
      var p = pops[j];
      if (p.on) continue;
      p.on = true; p.x = x; p.y = HIT_Y - 56; p.text = text; p.color = col;
      p.life = p.max = 0.45; p.size = grade === 'perfect' ? 13 : grade === 'great' ? 12 : grade === 'good' ? 10 : 10;
      p.grade = grade; p.delta = delta != null && grade !== 'miss' ? Math.round(delta) : null;
      p.isTail = !!isTail;
      return;
    }
  }
  function spawnFloater(x, y, text) {
    for (var i = 0; i < floaters.length; i++) {
      var fl = floaters[i];
      if (fl.on) continue;
      fl.on = true; fl.x = x; fl.y = y; fl.text = text;
      fl.life = fl.max = 0.38;
      return;
    }
  }

  /* ===================== 10. 渲染工具 ===================== */
  function drawText(g, text, x, y, size, color, align, bold) {
    g.font = (bold ? 'bold ' : '') + size + 'px ' + PAD;
    g.textAlign = align || 'left';
    g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
  function drawTextShadow(g, text, x, y, size, color, align, bold, shadow) {
    g.font = (bold ? 'bold ' : '') + size + 'px ' + PAD;
    g.textAlign = align || 'left';
    g.textBaseline = 'middle';
    g.fillStyle = shadow || 'rgba(10,6,8,0.85)';
    g.fillText(text, x + 1, y + 1);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
  function drawPill(g, x, y, w, h, fill, stroke) {
    g.fillStyle = fill || 'rgba(12,8,14,0.78)';
    g.fillRect(Math.round(x), Math.round(y), w, h);
    if (stroke) {
      g.fillStyle = stroke;
      g.fillRect(Math.round(x), Math.round(y), w, 1);
      g.fillRect(Math.round(x), Math.round(y + h - 1), w, 1);
      g.fillRect(Math.round(x), Math.round(y), 1, h);
      g.fillRect(Math.round(x + w - 1), Math.round(y), 1, h);
    }
  }
  function inRect(x, y, rx, ry, rw, rh) {
    return x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
  }
  /** 触控热区规则 T1：逻辑热区 = max(48, ceil(60 / scale))（CSS ≥ 60px 且逻辑 ≥ 48px） */
  function hitSize() {
    var sc = (shell && shell.getScale) ? shell.getScale() : 1;
    if (!(sc > 0.1)) sc = 1;
    return Math.max(48, Math.ceil(60 / sc));
  }
  /** 全部可点控件热区（逻辑坐标；T2 相邻间距 ≥ 8；右上暂停/静音 48×48+；底部按钮 ≥ 48 高） */
  function controlRects() {
    var hs = hitSize();
    var pause = { x: W - hs - 8, y: 6, w: hs, h: hs };
    var titleMute = { x: W - hs - 8, y: 6, w: hs, h: hs };
    var pauseMute = { x: W - hs - 8, y: 6, w: hs, h: hs };
    var calRowY = H - hs - 8;
    var restartH = Math.max(48, hs); // 重新开始热区同样遵守 ≥ hs（60 CSS px）
    var pauseRestart = { x: 35, y: calRowY - 8 - restartH, w: 200, h: restartH };
    var calMinus = { x: 43, y: calRowY, w: hs, h: hs };
    var calValue = { x: Math.round((W - 64) / 2), y: calRowY, w: 64, h: hs };
    var calPlus = { x: W - 43 - hs, y: calRowY, w: hs, h: hs };
    var yb = H - hs - 8;
    var resultMute = { x: W - hs - 8, y: yb, w: hs, h: hs };
    var resultBack = { x: 87, y: yb, w: 96, h: hs };
    var againH = Math.max(52, hs); // 再来一局按钮同样遵守 ≥ hs
    var resultAgain = { x: 43, y: yb - 8 - againH, w: 184, h: againH };
    return {
      hitSize: hs, pause: pause, titleMute: titleMute, pauseMute: pauseMute,
      pauseRestart: pauseRestart, calMinus: calMinus, calValue: calValue, calPlus: calPlus,
      resultMute: resultMute, resultBack: resultBack, resultAgain: resultAgain
    };
  }
  function shouldThrottle() { return state === 'paused' || !!(shell && shell.landscape); }

  function refreshSprites() {
    if (!V2A) return;
    SPR = {
      bgTitle: V2A.spriteAny(['bg_title']),
      bgTitleAnim: V2A.sprite('bg_title_anim'),
      bgStage: V2A.spriteAny(['bg_stage', 'bg_game']),
      bgStageAnim: V2A.sprite('bg_stage_anim'),
      clouds: V2A.sprite('clouds'),
      stars: V2A.sprite('stars'),
      lanternAnim: V2A.sprite('lantern_anim'),
      opMarks: V2A.sprite('op_marks'),
      spread: V2A.sprite('jiudawan_spread'),
      bowls: (function () {
        var names = ['bowl_shaobai', 'bowl_tianshaobai', 'bowl_fenzhengrou', 'bowl_jiasharou', 'bowl_zhouzi', 'bowl_xiangwan', 'bowl_paigu', 'bowl_zhengji', 'bowl_zhengyu'];
        var out = [];
        for (var bi = 0; bi < names.length; bi++) { var bs = V2A.sprite(names[bi]); if (bs) out.push(bs); }
        return out;
      })(),
      board: V2A.sprite('board'),
      logo: V2A.sprite('logo'),
      button: V2A.sprite('button'),
      panel: V2A.sprite('panel'),
      ranks: {
        S: V2A.spriteAny(['rank_s', 'stamp_S', 'ui_grade_S']),
        A: V2A.spriteAny(['rank_a', 'stamp_A', 'ui_grade_A']),
        'B+': V2A.spriteAny(['rank_bplus', 'ui_grade_Bplus']),
        B: V2A.spriteAny(['rank_b', 'stamp_B', 'ui_grade_B']),
        C: V2A.spriteAny(['rank_c', 'stamp_C', 'ui_grade_C'])
      },
      judges: {
        perfect: V2A.spriteAny(['judge_perfect', 'ui_judge_tianyi']),
        great: V2A.spriteAny(['judge_great', 'ui_judge_bashi']),
        good: V2A.spriteAny(['judge_good', 'ui_judge_yaode']),
        miss: V2A.spriteAny(['judge_miss', 'ui_judge_loule'])
      },
      digits: V2A.sprite('digits'),
      actionIcons: V2A.sprite('action_icons'),
      hearth: V2A.sprite('hearth'),
      steamer: V2A.sprite('steamer'),
      lantern: V2A.sprite('lantern'),
      pole: V2A.sprite('pole'),
      basket: V2A.sprite('basket'),
      items: {},
      chef: {}
    };
    var items = ['leg', 'ribs', 'tail', 'head', 'fish', 'chicken', 'duck', 'goose', 'sausage'];
    for (var i = 0; i < items.length; i++) {
      SPR.items[items[i]] = V2A.sprite(items[i]) || V2A.sprite('item_' + items[i]);
    }
    var clips = ['idle', 'chop', 'hold', 'cheer', 'miss', 'flip'];
    for (var c = 0; c < clips.length; c++) SPR.chef[clips[c]] = V2A.sprite('chef_' + clips[c]);
    VFXS = {
      slash: V2A.vfx('slash') || V2A.vfx('vfx_slash'),
      juice: V2A.vfx('juice') || V2A.vfx('vfx_juice'),
      grease: V2A.vfx('grease') || V2A.vfx('vfx_oil'),
      steam: V2A.vfx('steam') || V2A.vfx('vfx_steam'),
      ember: V2A.vfx('ember') || V2A.vfx('vfx_ember'),
      ring: V2A.vfx('ring') || V2A.vfx('vfx_ring'),
      spark: V2A.vfx('spark') || V2A.vfx('vfx_spark'),
      firework: V2A.vfx('firework') || V2A.vfx('vfx_firework'),
      combo: V2A.vfx('combo') || V2A.vfx('vfx_combo'),
      smoke: V2A.vfx('smoke') || V2A.vfx('vfx_miss'),
      flash: V2A.vfx('flash') || V2A.vfx('vfx_flash'),
      confetti: V2A.vfx('confetti') || V2A.vfx('vfx_confetti'),
      star: V2A.vfx('star') || V2A.vfx('vfx_star'),
      burst: V2A.vfx('burst') || V2A.vfx('vfx_burst'),
      glow: V2A.vfx('glow') || V2A.vfx('vfx_glow'),
      coin: V2A.vfx('coin') || V2A.vfx('vfx_coin'),
      trail: V2A.vfx('note_trail') || V2A.vfx('vfx_note_trail') || V2A.vfx('trail') || V2A.vfx('vfx_trail'),
      comboBig: V2A.vfx('combo_big') || V2A.vfx('vfx_combo_big'),
      shine: V2A.vfx('judge_shine') || V2A.vfx('vfx_judge_shine'),
      lightning: V2A.vfx('lightning') || V2A.vfx('vfx_lightning'),
      item_aura: V2A.vfx('item_aura'),
      rainbow: V2A.vfx('rainbow'),
      festival_stars: V2A.vfx('festival_stars'),
      section_lights: V2A.vfx('section_lights')
    };
    ASSETS_READY = V2A.isReady();
    cvSpreadCache = null;
  }

  /* ---------- 程序兜底背景（离屏预渲染一次） ---------- */
  var fallbackBgStage = null, fallbackBgTitle = null;
  function buildFallbackBackgrounds() {
    // 对局背景
    fallbackBgStage = document.createElement('canvas');
    fallbackBgStage.width = W; fallbackBgStage.height = H;
    var g = fallbackBgStage.getContext('2d');
    g.imageSmoothingEnabled = false;
    // 天空/夜色
    var bands = ['#141a2a', '#1a2438', '#1b2c40', '#1d3247', '#254856', '#2a4f5c'];
    for (var y = 0; y < H; y += 8) {
      g.fillStyle = bands[Math.min(bands.length - 1, Math.floor(y / 310 * bands.length))];
      g.fillRect(0, y, W, 8);
    }
    // 月亮
    g.fillStyle = '#ffe27a';
    for (var my = -30; my <= 30; my += 2) {
      var half = Math.floor(Math.sqrt(Math.max(0, 30 * 30 - my * my)));
      g.fillRect(202 - half, 54 + my, half * 2, 2);
    }
    g.fillStyle = '#fff5db';
    for (var my2 = -24; my2 <= -6; my2 += 4) {
      var h2 = Math.floor(Math.sqrt(Math.max(0, 30 * 30 - my2 * my2)));
      g.fillRect(200 - h2, 54 + my2, h2, 3);
    }
    // 屋脊剪影
    g.fillStyle = '#162130';
    g.fillRect(0, 78, W, 22);
    for (var rx = 0; rx < W; rx += 18) {
      var rh = 4 + ((rx * 7) % 7);
      g.fillRect(rx, 78 - rh, 16, rh);
    }
    // 顶部木梁
    g.fillStyle = '#3a1f2a'; g.fillRect(0, 0, W, 6);
    g.fillStyle = '#693344'; g.fillRect(0, 6, W, 2);
    // 灶房后墙
    g.fillStyle = '#2a1620'; g.fillRect(0, 96, W, 306);
    // 挂腊味影子（背景低对比）
    g.fillStyle = 'rgba(105,51,68,0.55)';
    for (var d = 0; d < 7; d++) {
      var dx = 18 + d * 38;
      g.fillRect(dx, 104, 2, 14);
      g.fillRect(dx - 4, 118, 10, 16);
    }
    // 窗花/灶台暖光
    g.fillStyle = 'rgba(255,179,72,0.08)'; g.fillRect(0, 96, W, 306);
    // 底部灶台
    g.fillStyle = '#1a1016'; g.fillRect(0, 424, W, 56);
    g.fillStyle = '#3a1f24'; g.fillRect(0, 424, W, 3);
    g.fillStyle = '#693344';
    for (var bx = 8; bx < W; bx += 34) g.fillRect(bx, 436, 26, 2);
    // 灶口
    g.fillStyle = '#120a0e'; g.fillRect(84, 440, 102, 34);
    g.fillStyle = '#21192e'; g.fillRect(80, 436, 110, 4);
    // 碗碟
    g.fillStyle = '#b5d1d8'; g.fillRect(196, 446, 22, 4); g.fillRect(200, 450, 14, 3);
    g.fillStyle = '#ffc593'; g.fillRect(24, 448, 18, 4); g.fillRect(28, 452, 10, 3);
    // 轨道区分隔线（低对比）
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(90, 98, 1, 304); g.fillRect(180, 98, 1, 304);
    // 星星
    for (var s = 0; s < 22; s++) {
      var sx = (s * 53 + 11) % W, sy = 8 + (s * 31) % 70;
      g.fillStyle = s % 3 ? 'rgba(255,245,219,0.5)' : 'rgba(181,209,216,0.7)';
      g.fillRect(sx, sy, 1, 1);
    }

    // 标题背景
    fallbackBgTitle = document.createElement('canvas');
    fallbackBgTitle.width = W; fallbackBgTitle.height = H;
    var t = fallbackBgTitle.getContext('2d');
    t.imageSmoothingEnabled = false;
    var tb = ['#101828', '#162238', '#1b2c44', '#254856', '#2c4f5a', '#3a2a34', '#3b222c'];
    for (var ty = 0; ty < H; ty += 8) {
      t.fillStyle = tb[Math.min(tb.length - 1, Math.floor(ty / 360 * tb.length))];
      t.fillRect(0, ty, W, 8);
    }
    // 大月轮
    t.fillStyle = 'rgba(255,226,122,0.16)';
    for (var r = 62; r > 0; r -= 2) {
      if (r % 8 === 0) t.fillStyle = 'rgba(255,226,122,0.05)';
    }
    function pixelCircle(cx, cy, rad, color, step) {
      step = step || 2;
      for (var yy = -rad; yy <= rad; yy += step) {
        var hw = Math.floor(Math.sqrt(Math.max(0, rad * rad - yy * yy)));
        t.fillStyle = color;
        t.fillRect(cx - hw, cy + yy, hw * 2, step);
      }
    }
    pixelCircle(135, 92, 78, 'rgba(255,226,122,0.10)', 3);
    pixelCircle(135, 92, 62, 'rgba(255,226,122,0.16)', 2);
    pixelCircle(135, 92, 50, '#f2d67a', 2);
    pixelCircle(135, 92, 44, '#ffe9a8', 2);
    // 山城屋脊
    t.fillStyle = '#162130';
    for (var ro = 0; ro < 6; ro++) {
      var rx2 = ro * 46 - 10, ry = 250 + (ro % 2) * 12;
      t.fillRect(rx2, ry, 52, 70);
      t.fillStyle = '#0f1824'; t.fillRect(rx2 + 4, ry - 10, 6, 10); t.fillRect(rx2 + 40, ry - 10, 6, 10);
      t.fillStyle = '#162130';
    }
    // 屋檐
    t.fillStyle = '#3a1f2a'; t.fillRect(0, 300, W, 10);
    t.fillStyle = '#693344'; t.fillRect(0, 310, W, 4);
    // 木台
    t.fillStyle = '#2a151c'; t.fillRect(0, 350, W, 130);
    t.fillStyle = '#3a1f24'; t.fillRect(0, 350, W, 4);
    for (var px = 0; px < W; px += 30) {
      t.fillStyle = '#241219'; t.fillRect(px, 360, 2, 120);
    }
    t.fillStyle = '#ff7340'; t.fillRect(0, 350, W, 1);
    // 灯笼
    function lantern(cx, cy) {
      t.fillStyle = '#2a1710'; t.fillRect(cx - 1, 0, 2, cy - 12);
      t.fillStyle = '#df3c35'; t.fillRect(cx - 11, cy - 12, 22, 24);
      t.fillStyle = '#ff7340'; t.fillRect(cx - 13, cy - 6, 26, 12);
      t.fillStyle = '#ffe27a'; t.fillRect(cx - 9, cy - 14, 18, 3); t.fillRect(cx - 9, cy + 12, 18, 3);
      t.fillStyle = '#ffb348'; t.fillRect(cx - 1, cy + 15, 2, 10);
      t.fillStyle = '#ffe27a'; t.fillRect(cx - 4, cy - 4, 8, 8);
    }
    lantern(26, 48); lantern(244, 48);
    // 星星
    for (var s2 = 0; s2 < 26; s2++) {
      var sx2 = (s2 * 47 + 7) % W, sy2 = 4 + (s2 * 29) % 150;
      t.fillStyle = s2 % 3 ? 'rgba(255,245,219,0.55)' : 'rgba(181,209,216,0.75)';
      t.fillRect(sx2, sy2, 1, 1);
    }
    // 底部暗角
    t.fillStyle = 'rgba(10,6,12,0.25)'; t.fillRect(0, 430, W, 50);
  }

  /* ---------- 精灵绘制 ---------- */
  // VFX 逻辑基准尺寸（1× 逻辑像素）：美术素材可能为 2×/4×，按实际 frameW/frameH 归一化绘制
  var VFX_LOGICAL = {
    slash: [96, 64], juice: [64, 64], grease: [48, 48], steam: [48, 64], ember: [48, 48],
    ring: [80, 80], spark: [64, 64], firework: [96, 96], flash: [48, 48], confetti: [64, 64],
    star: [32, 32], burst: [64, 64], glow: [64, 64], coin: [24, 24], lightning: [48, 96],
    note_trail: [32, 32], combo_big: [96, 64], judge_shine: [96, 48], combo: [32, 32], smoke: [48, 48],
    item_aura: [56, 56], rainbow: [64, 64], festival_stars: [48, 48], section_lights: [270, 48]
  };
  function drawStripFrame(g, strip, frame, x, y, scale, alpha, loop) {
    if (!strip) return false;
    var f = frame | 0;
    if (strip.frames > 1) f = ((f % strip.frames) + strip.frames) % strip.frames;
    else f = 0;
    if (alpha != null && alpha < 1) g.globalAlpha = alpha;
    var base = VFX_LOGICAL[strip.name];
    var lw = base ? base[0] : strip.fw, lh = base ? base[1] : strip.fh;
    var kx = lw / strip.fw, ky = lh / strip.fh;
    var sc = scale || 1;
    var ax = strip.anchor[0] * kx * sc, ay = strip.anchor[1] * ky * sc;
    var dw = Math.max(1, Math.round(strip.fw * kx * sc)), dh = Math.max(1, Math.round(strip.fh * ky * sc));
    g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, Math.round(x - ax), Math.round(y - ay), dw, dh);
    if (alpha != null && alpha < 1) g.globalAlpha = 1;
    return true;
  }
  /** 腊味音符逻辑显示尺寸：按素材实际帧宽自适应（2× 素材如 96×96 → 2× 逻辑尺寸，宽度上限 90=轨宽；底边对判定线） */
  function itemDisplayDims(strip) {
    if (!strip) return { w: 48, h: 48, has: false };
    // 按 JSON pixelRatio 还原逻辑尺寸（2× 素材 96×96 → 48×48；1× 素材原尺寸）；上限轨宽 90
    var pr = (strip.meta && strip.meta.pixelRatio) ? strip.meta.pixelRatio : 1;
    var lw = strip.fw / pr, lh = strip.fh / pr;
    var w = Math.min(LANE_W, Math.max(16, Math.round(lw)));
    var h = Math.max(16, Math.round(lh * (w / lw)));
    return { w: w, h: h, has: true };
  }

  /* ---------- 程序兜底素材：9 种腊味 / 刀位标记 / 无素材 HUD ---------- */
  function itemColor(item) {
    switch (item) {
      case 'ribs': return ['#df3c35', '#fff5db', '#a7353e'];
      case 'head': return ['#d97859', '#ffc593', '#693344'];
      case 'fish': return ['#37a68d', '#b5d1d8', '#ffb348'];
      case 'leg': return ['#a7353e', '#ffb348', '#fff5db'];
      case 'tail': return ['#ffc593', '#d97859', '#a7353e'];
      case 'sausage': return ['#df3c35', '#ff7340', '#ffe27a'];
      case 'chicken': return ['#ffb348', '#fff5db', '#df3c35'];
      case 'duck': return ['#a7353e', '#ff7340', '#ffb348'];
      case 'goose': return ['#fff5db', '#b5d1d8', '#ffb348'];
      default: return ['#df3c35', '#fff5db', '#ffb348'];
    }
  }
  function drawItemPlaceholder(g, item, cx, bottomY, alpha) {
    var x0 = Math.round(cx - 18), y0 = Math.round(bottomY - 36);
    var pal = itemColor(item);
    if (alpha != null) g.globalAlpha = alpha;
    // 墨线底
    g.fillStyle = '#21192e';
    g.fillRect(x0 + 2, y0, 32, 36);
    g.fillRect(x0, y0 + 2, 36, 32);
    g.fillStyle = pal[0]; g.fillRect(x0 + 2, y0 + 2, 32, 32);
    g.fillStyle = pal[1];
    if (item === 'ribs' || item === 'head' || item === 'fish') {
      g.fillRect(x0 + 6, y0 + 8, 24, 5);
      g.fillStyle = pal[2]; g.fillRect(x0 + 6, y0 + 20, 24, 4);
    } else if (item === 'sausage' || item === 'leg' || item === 'tail') {
      g.fillStyle = pal[1]; g.fillRect(x0 + 8, y0 + 5, 4, 26);
      g.fillStyle = pal[2]; g.fillRect(x0 + 20, y0 + 5, 4, 26);
    } else {
      // 整禽
      g.fillRect(x0 + 7, y0 + 6, 8, 8);
      g.fillStyle = pal[2]; g.fillRect(x0 + 10, y0 + 2, 4, 4);
      g.fillRect(x0 + 21, y0 + 24, 6, 4);
    }
    g.fillStyle = pal[2]; g.fillRect(x0 + 14, y0 + 16, 8, 3);
    if (alpha != null) g.globalAlpha = 1;
  }

  /** 在 48×48 精灵框上叠画操作标记（底部中心 cx, bottomY） */
  function drawOpMarker(g, type, cx, bottomY, blink, w, h) {
    w = w || 48; h = h || 48;
    var x0 = Math.round(cx - w / 2), y0 = Math.round(bottomY - h);
    // 优先使用美术 op_marks（3 帧：切/串/翻，逻辑 48×48，2× 素材），缺失时程序叠画兜底
    var om = SPR.opMarks;
    if (om && om.frames >= 3) {
      var oidx = type === 'chop' ? 0 : type === 'hold' ? 1 : 2;
      g.save();
      g.globalAlpha = type === 'flip' ? (0.72 + 0.28 * blink) : 1;
      g.drawImage(om.img, oidx * om.fw, 0, om.fw, om.fh, x0, y0, w, h);
      g.restore();
      return;
    }
    var ms = Math.max(1, Math.round(w / 48)); // 48→1；90→2（整数倍，保持像素锐利）
    if (type === 'chop') {
      // 白色刀印角标（右上）
      g.fillStyle = '#21192e';
      g.fillRect(x0 + w - 16 * ms, y0 + 2 * ms, 13 * ms, 4 * ms);
      g.fillRect(x0 + w - 19 * ms, y0 + 6 * ms, 4 * ms, 13 * ms);
      g.fillStyle = '#fff5db';
      g.fillRect(x0 + w - 13 * ms, y0 + 4 * ms, 8 * ms, 2 * ms);
      g.fillRect(x0 + w - 15 * ms, y0 + 6 * ms, 2 * ms, 8 * ms);
      g.fillRect(x0 + w - 19 * ms, y0 + 9 * ms, 3 * ms, 3 * ms);
    } else if (type === 'hold') {
      // 橙色油绳圈
      var t = 2 * ms;
      g.fillStyle = '#21192e';
      g.fillRect(x0 - 1, y0 + 1 * ms, w + 2, t + 2 * ms); g.fillRect(x0 - 1, y0 + h - t, w + 2, t + 2 * ms);
      g.fillStyle = '#ff7340';
      g.fillRect(x0 + 2 * ms, y0 + 2 * ms, w - 4 * ms, t); g.fillRect(x0 + 2 * ms, y0 + h - 2 * ms - t, w - 4 * ms, t);
      g.fillRect(x0 + 2 * ms, y0 + 2 * ms, t, h - 4 * ms); g.fillRect(x0 + w - 2 * ms - t, y0 + 2 * ms, t, h - 4 * ms);
      g.fillStyle = '#ffe27a';
      g.fillRect(x0 + 2 * ms, y0 + 2 * ms, 6 * ms, t); g.fillRect(x0 + w - 2 * ms - 6 * ms, y0 + h - 2 * ms - t, 6 * ms, t);
      // 底边绳结
      g.fillStyle = '#ff7340'; g.fillRect(x0 + Math.round(w / 2) - 3 * ms, y0 + h - 3 * ms, 6 * ms, 3 * ms);
      g.fillStyle = '#21192e'; g.fillRect(x0 + Math.round(w / 2) - 1 * ms, y0 + h - 2 * ms, 2 * ms, 2 * ms);
    } else if (type === 'flip') {
      // 金色火苗纹角标（左上）
      g.fillStyle = '#21192e'; g.fillRect(x0 + 3 * ms, y0 + 2 * ms, 12 * ms, 14 * ms);
      g.fillStyle = '#ffb348'; g.fillRect(x0 + 6 * ms, y0 + 5 * ms, 6 * ms, 8 * ms); g.fillRect(x0 + 4 * ms, y0 + 9 * ms, 10 * ms, 5 * ms);
      g.fillStyle = '#ffe27a'; g.fillRect(x0 + 8 * ms, y0 + 7 * ms, 3 * ms, 5 * ms);
      // 左右闪烁箭头（音符上方）
      var onL = blink >= 0 ? blink : 0;
      var onR = 1 - onL;
      var ay = y0 - 10 * ms;
      g.globalAlpha = 0.35 + onL * 0.65;
      g.fillStyle = '#21192e';
      g.fillRect(x0 + 3 * ms, ay, 3 * ms, 9 * ms); g.fillRect(x0 + 6 * ms, ay + 2 * ms, 2 * ms, 5 * ms); g.fillRect(x0 + 1 * ms, ay + 2 * ms, 2 * ms, 5 * ms);
      g.fillStyle = '#ffe27a';
      g.fillRect(x0 + 4 * ms, ay + 1 * ms, 2 * ms, 7 * ms); g.fillRect(x0 + 6 * ms, ay + 3 * ms, 2 * ms, 3 * ms); g.fillRect(x0 + 2 * ms, ay + 3 * ms, 2 * ms, 3 * ms);
      g.fillStyle = '#ffb348'; g.fillRect(x0 + 8 * ms, ay + 4 * ms, 4 * ms, 2 * ms);
      g.globalAlpha = 0.35 + onR * 0.65;
      g.fillStyle = '#21192e';
      g.fillRect(x0 + w - 6 * ms, ay, 3 * ms, 9 * ms); g.fillRect(x0 + w - 8 * ms, ay + 2 * ms, 2 * ms, 5 * ms); g.fillRect(x0 + w - 3 * ms, ay + 2 * ms, 2 * ms, 5 * ms);
      g.fillStyle = '#ffe27a';
      g.fillRect(x0 + w - 6 * ms, ay + 1 * ms, 2 * ms, 7 * ms); g.fillRect(x0 + w - 8 * ms, ay + 3 * ms, 2 * ms, 3 * ms); g.fillRect(x0 + w - 4 * ms, ay + 3 * ms, 2 * ms, 3 * ms);
      g.fillStyle = '#ffb348'; g.fillRect(x0 + w - 12 * ms, ay + 4 * ms, 4 * ms, 2 * ms);
      g.globalAlpha = 1;
    }
  }

  function drawNoteSprite(g, note, cx, bottomY, alpha, dims) {
    var strip = SPR.items[note.item];
    if (strip) {
      dims = dims || itemDisplayDims(strip);
      if (alpha != null) g.globalAlpha = alpha;
      g.drawImage(strip.img, 0, 0, strip.fw, strip.fh, Math.round(cx - dims.w / 2), Math.round(bottomY - dims.h), dims.w, dims.h);
      if (alpha != null) g.globalAlpha = 1;
    } else {
      drawItemPlaceholder(g, note.item, cx, bottomY, alpha);
    }
  }

  function chefFrameAt(clip, nowMs, t0, dur, loop) {
    var strip = SPR.chef[clip] || SPR.chef.idle;
    var frames = strip ? strip.frames : 4;
    if (clip === 'hold') {
      var fh = Math.floor((nowMs - t0) / 120);
      return ((fh % frames) + frames) % frames;
    }
    var fms = clip === 'chop' ? 50 : clip === 'cheer' ? 60 : clip === 'miss' ? 60 : 80;
    var total = dur || frames * fms;
    var f = Math.floor((nowMs - t0) / (total / frames));
    if (!isFinite(f)) f = 0;
    if (loop) return ((f % frames) + frames) % frames;
    return clamp(f, 0, frames - 1);
  }

  function drawChef(g, x, y, nowMs, overrideClip) {
    var clip = overrideClip || chef.clip;
    var strip = SPR.chef[clip] || SPR.chef.idle;
    var frame;
    if (clip === 'idle' && (state === 'title' || state === 'result')) {
      var bpm = chart ? chart.bpm : 128;
      var bp = (performance.now() / (60000 / bpm)) % 2 / 2;
      frame = strip ? Math.min(strip.frames - 1, Math.floor(bp * strip.frames)) : 0;
    } else {
      frame = chefFrameAt(clip, nowMs, chef.t0, chef.dur, clip === 'hold' || (clip === 'cheer' && state === 'result'));
    }
    if (strip) {
      var f = frame % strip.frames;
      g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, x, y, 96, 88);
    } else {
      drawChefFallback(g, x + 48, y + 44, nowMs, clip);
    }
  }
  function drawChefFallback(g, cx, cy, nowMs, clip) {
    // 96×88 区域内的占位像素阿椒
    var bob = clip === 'idle' ? Math.round(Math.sin(nowMs / 260) * 2) : 0;
    var x = Math.round(cx), y = Math.round(cy + bob);
    g.fillStyle = '#1b0c08'; g.fillRect(x - 22, y + 30, 44, 8);
    g.fillStyle = '#f7e6c4'; g.fillRect(x - 16, y + 4, 32, 24);
    g.fillStyle = '#2a1710'; g.fillRect(x - 20, y - 6, 40, 12);
    g.fillStyle = '#df3c35'; g.fillRect(x - 20, y + 5, 40, 5);
    g.fillStyle = '#fff5db'; g.fillRect(x - 20, y - 10, 40, 5);
    g.fillStyle = '#2a1710'; g.fillRect(x - 10, y + 14, 5, 5); g.fillRect(x + 5, y + 14, 5, 5);
    g.fillStyle = '#df3c35'; g.fillRect(x - 4, y + 22, 8, 3);
    g.fillStyle = '#f5f0e6'; g.fillRect(x - 20, y + 28, 40, 16);
    g.fillStyle = '#df3c35'; g.fillRect(x - 20, y + 28, 40, 4);
    if (clip === 'chop' || clip === 'flip') {
      g.fillStyle = '#b5d1d8'; g.fillRect(x + 18, y + 2, 6, 26);
      g.fillStyle = '#fff5db'; g.fillRect(x + 18, y - 8, 6, 12);
    }
  }

  /* ===================== 11. 渲染：标题 ===================== */
  function drawCloudShape(g, x, y, w, h, alpha) {
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,255,255,' + alpha + ')';
    g.fillRect(Math.round(x + w * 0.14), Math.round(y), Math.round(w * 0.42), Math.round(h * 0.5));
    g.fillRect(Math.round(x), Math.round(y + h * 0.35), Math.round(w * 0.72), Math.round(h * 0.45));
    g.fillRect(Math.round(x + w * 0.36), Math.round(y + h * 0.28), Math.round(w * 0.64), Math.round(h * 0.52));
    g.restore();
  }
  /** 循环条带层（背景动画 / 云 / 星）：可选 screen 叠加与水平循环滚动 */
  function drawLoopStrip(g, strip, nowMs, x, y, w, h, alpha, screen, speedX) {
    if (!strip) return false;
    var f = strip.frames > 1 ? Math.floor(nowMs / 1000 * strip.fps) % strip.frames : 0;
    g.save();
    if (screen) g.globalCompositeOperation = 'lighter';
    g.globalAlpha = alpha == null ? 1 : alpha;
    if (speedX) {
      var off = (((nowMs * speedX) % w) + w) % w;
      g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, Math.round(x + off - w), Math.round(y), w, h);
      g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, Math.round(x + off), Math.round(y), w, h);
    } else {
      g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, Math.round(x), Math.round(y), w, h);
    }
    g.restore();
    return true;
  }
  /** 绘制满屏动态/静态背景（按帧循环；自动铺满动态高度 H） */
  function drawBackdrop(g, animStrip, staticStrip, fallback, nowMs, screen) {
    if (animStrip) {
      var f = animStrip.frames > 1 ? Math.floor(nowMs / 1000 * animStrip.fps) % animStrip.frames : 0;
      g.save();
      if (screen) g.globalCompositeOperation = 'lighter';
      g.drawImage(animStrip.img, f * animStrip.fw, 0, animStrip.fw, animStrip.fh, 0, 0, W, H);
      g.restore();
      return;
    }
    if (staticStrip) { g.drawImage(staticStrip.img, 0, 0, W, H); return; }
    if (fallback) { g.drawImage(fallback, 0, 0, W, H); return; }
    g.fillStyle = '#1a1016'; g.fillRect(0, 0, W, H);
  }

  /** 对局/结算背景：按 顶栏 0–98 / 轨道 98–402 / 底部 402–480 三段切片映射到动态高度，
   *  保证顶部舞台与底部操作区原比例，轨道区随高度拉伸（480 时与原图 1:1 相同）。 */
  function drawStageBackdrop(g, animStrip, staticStrip, fallback, nowMs) {
    var img = null, sx = 0, fw = 270, fh = 480;
    if (animStrip) {
      var f = animStrip.frames > 1 ? Math.floor(nowMs / 1000 * animStrip.fps) % animStrip.frames : 0;
      img = animStrip.img; fw = animStrip.fw; fh = animStrip.fh; sx = f * fw;
    } else if (staticStrip) {
      img = staticStrip.img; fw = staticStrip.fw; fh = staticStrip.fh;
    }
    if (!img) {
      if (fallback) g.drawImage(fallback, 0, 0, W, H);
      else { g.fillStyle = '#1a1016'; g.fillRect(0, 0, W, H); }
      return;
    }
    if (H === 480 && fh === 480) { g.drawImage(img, sx, 0, fw, fh, 0, 0, W, H); return; }
    // 素材可能为 2×（540×960）：源坐标按 fw/270、fh/480 归一化，再按 顶98 / 轨98–402 / 底402–480 三段映射
    var kx = fw / 270, ky = fh / 480;
    var sy0 = 98 * ky, sy1 = 402 * ky, sy2 = 480 * ky;
    g.drawImage(img, sx, 0, fw, sy0, 0, 0, W, 98);
    g.drawImage(img, sx, sy0, fw, sy1 - sy0, 0, 98, W, HIT_Y - 98);
    g.drawImage(img, sx, sy1, fw, sy2 - sy1, 0, HIT_Y, W, H - HIT_Y);
  }

  function drawTitleClouds(g, perfNow) {
    var extra = H - BASE_H;
    for (var i = 0; i < 3; i++) {
      var yy = 118 + i * 34;
      var y = Math.round(yy + extra * (yy / BASE_H));
      var w = 84 - i * 14;
      var x = ((perfNow * (0.009 + i * 0.003) + i * 130) % (W + 160)) - 90;
      drawCloudShape(g, x, y, w, 22, 0.07 + 0.02 * i);
    }
  }

  function renderTitle(g) {
    var perfNow = performance.now();
    var bpm = chart ? chart.bpm : 128;
    var beatMs = 60000 / bpm;
    var bp = (perfNow % beatMs) / beatMs;
    var beatPulse = Math.pow(1 - bp, 2);
    var extra = H - BASE_H;
    var TY = function (y) { return Math.round(y + extra * (y / BASE_H)); };
    var press = Math.max(0, 1 - (perfNow - uiPressT) / 150);
    var cr = controlRects();

    // 全幅主视觉动态背景（bg_title_anim 自带阿椒大立绘/月轮/灯笼/腊味架；不再叠 drawChef）
    drawBackdrop(g, SPR.bgTitleAnim, SPR.bgTitle, fallbackBgTitle, perfNow, false);
    // 星点/云层轻叠（低透明度，不遮主视觉）
    if (!drawLoopStrip(g, SPR.stars, perfNow, 0, 0, W, Math.min(88, Math.round(64 * H / BASE_H)), 0.5, true, 0)) { /* 背景自带星点 */ }
    if (!drawLoopStrip(g, SPR.clouds, perfNow, 0, TY(92), W, 44, 0.34, true, 2.2)) drawTitleClouds(g, perfNow);
    drawEffectsLayer(g, 4, perfNow);
    drawParticlesByTag(g, [6, 7, 9]);

    // 顶部 Logo 区暖光 + 按钮呼吸光
    var logoX = 56, logoY = TY(2);
    var logoW = Math.max(108, Math.min(160, cr.titleMute.x - 8 - logoX));
    var logoH = Math.round(logoW * 64 / 210);
    drawAdditive(g, cvGlowWarm, logoX - 38, logoY - 26, logoW + 76, logoH + 52, 0.20 + beatPulse * 0.10);
    var by = TY(381);
    drawAdditive(g, cvGlowWarm, 22, by - 20, 226, 124, 0.12 + beatPulse * 0.16 + press * 0.15);

    // Logo（顶部约 60px 内，避开脸部与右上静音热区；金粉扫光）
    if (SPR.logo) {
      g.drawImage(SPR.logo.img, 0, 0, SPR.logo.fw, SPR.logo.fh, logoX, logoY, logoW, logoH);
      g.save();
      g.globalCompositeOperation = 'lighter';
      if (cvSweep) {
        var swx = logoX + (((perfNow / 2300) % 1) * (logoW + 60)) - 40;
        g.globalAlpha = 0.62;
        var swW = 34, swX0 = Math.round(swx), xL = Math.max(swX0, logoX), xR = Math.min(swX0 + swW, logoX + logoW);
        if (xR > xL) {
          var sx0 = (xL - swX0) * cvSweep.width / swW, sw = (xR - xL) * cvSweep.width / swW;
          var sy0 = 8 * cvSweep.height / (logoH + 16), sh = logoH * cvSweep.height / (logoH + 16);
          g.drawImage(cvSweep, sx0, sy0, sw, sh, xL, logoY, xR - xL, logoH);
        }
      }
      g.restore();
    } else {
      drawTextShadow(g, '腊味节拍', 128, logoY + 26, 28, C.goldHi, 'center', true, '#21192e');
      drawText(g, '腊味节拍', 128, logoY + 24, 28, C.goldHi, 'center', true);
    }

    // 三操作速览卡（底部可读区 y≈320，微浮动；文案精简，不遮主视觉）
    var cards = [
      { type: 'chop', col: '#fff5db', title: '点 · 切', sub: '轻点一下' },
      { type: 'hold', col: '#ff7340', title: '按住 · 串', sub: '按住别松' },
      { type: 'flip', col: '#ffe27a', title: '滑 · 翻', sub: '滑一下' }
    ];
    for (var ci = 0; window.__DY_SCENE !== 'feed' && ci < 3; ci++) {
      var cx0 = 4 + ci * 88;
      var cy0 = TY(320) + Math.round(Math.sin(perfNow / 640 + ci * 1.8) * 1.5);
      drawPill(g, cx0, cy0, 86, 36, 'rgba(14,10,20,0.86)', cards[ci].col);
      var iconDrawn = false;
      if (SPR.actionIcons && SPR.actionIcons.frames >= 3) {
        var ai = SPR.actionIcons;
        g.drawImage(ai.img, ci * ai.fw, 0, ai.fw, ai.fh, cx0 + 5, cy0 + 8, 20, 20);
        iconDrawn = true;
      }
      if (!iconDrawn) {
        var ix = cx0 + 8, iy = cy0 + 10;
        g.fillStyle = cards[ci].col;
        if (ci === 0) { g.fillRect(ix + 2, iy, 12, 3); g.fillRect(ix + 9, iy - 4, 3, 18); }
        else if (ci === 1) { g.fillRect(ix, iy, 16, 3); g.fillRect(ix, iy + 12, 16, 3); g.fillRect(ix, iy, 3, 15); g.fillRect(ix + 13, iy, 3, 15); }
        else { g.fillRect(ix, iy + 6, 12, 3); g.fillRect(ix + 11, iy + 1, 3, 13); }
      }
      drawTextShadow(g, cards[ci].title, cx0 + 29, cy0 + 12, 11, cards[ci].col, 'left', true, '#21192e');
      drawText(g, cards[ci].sub, cx0 + 29, cy0 + 25, 9, '#ffe8c8', 'left', false);
    }

    // 本机最高胶囊（y≈360，微闪）
    var by0 = TY(360);
    var shimmer = 0.12 + 0.14 * Math.abs(Math.sin(perfNow / 520));
    drawAdditive(g, cvGlowGold, 20, by0 - 20, 230, 56, shimmer);
    var bestText = store.hasBest
      ? ('本机最高 ' + fmtInt(store.best.score) + (store.best.grade ? ' · 评级 ' + store.best.grade : ''))
      : '首次开灶 · 欢迎来尝鲜';
    if (window.__DY_SCENE !== 'feed') {
      drawPill(g, 40, by0, 190, 19, 'rgba(10,7,14,0.88)', 'rgba(255,226,122,0.55)');
      drawTextShadow(g, bestText, W / 2, by0 + 10, 11, store.hasBest ? C.goldHi : '#ffe8c8', 'center', true, '#21192e');
    }

    // 开灶按钮（y≈381..437，呼吸光 + 按下缩放）—— Feed 场景不画自绘按钮
    if (window.__DY_SCENE !== 'feed') {
    var bScale = 1 + beatPulse * 0.018 - press * 0.05;
    g.save();
    g.translate(135, by + 28);
    g.scale(bScale, bScale);
    if (SPR.button) {
      var btn = SPR.button;
      var bf = (state === 'loading' || press > 0.4) ? 1 : 0;
      if (btn.frames > 1) g.drawImage(btn.img, Math.min(bf, btn.frames - 1) * btn.fw, 0, btn.fw, btn.fh, -92, -28, 184, 56);
      else g.drawImage(btn.img, 0, 0, btn.fw, btn.fh, -92, -28, 184, 56);
    } else {
      drawPill(g, -92, -28, 184, 56, 'rgba(120,28,30,0.95)', C.goldHi);
      g.fillStyle = C.gold; g.fillRect(-90, -26, 180, 2); g.fillRect(-90, 24, 180, 2);
    }
    if (state === 'loading') {
      drawTextShadow(g, '灶火预热中…', 0, -1, 15, C.bone, 'center', true, '#5a1414');
      var dots = 1 + (Math.floor(perfNow / 250) % 3);
      for (var di = 0; di < 3; di++) {
        g.fillStyle = di < dots ? C.goldHi : 'rgba(255,226,122,0.3)';
        g.fillRect(-23 + di * 16, 16, 10, 2);
      }
    } else {
      drawTextShadow(g, '开 灶 ！', 0, 0, 19, C.goldHi, 'center', true, '#5a1414');
    }
    g.restore();
    }

    if (window.__DY_SCENE === 'feed') {
      // 抖音 Feed 首屏：底部留深色区，让平台「进入详情」按钮完整清晰可见
      g.fillStyle = '#000000';
      g.fillRect(0, TY(366), W, H - TY(366));
    } else {
      // 底部两行提示（深色底衬，9px 辅助说明；不遮主视觉）
      var aY = TY(440), bY = TY(458);
      drawPill(g, 5, aY, 260, 16, 'rgba(10,7,14,0.86)', 'rgba(255,226,122,0.35)');
      if (loadInfo.err) {
        drawTextShadow(g, '! ' + loadInfo.err.slice(0, 34), W / 2, aY + 8, 9, '#ff9a8c', 'center', true, '#21192e');
      } else {
        drawTextShadow(g, '轻点任意处开始 · 建议开声音 · 蓝牙延迟可暂停校准', W / 2, aY + 8, 9, '#ffe8c8', 'center', true, '#21192e');
      }
      drawPill(g, 5, bY, 260, 16, 'rgba(10,7,14,0.86)', 'rgba(255,226,122,0.22)');
      var bText = !store.played
        ? '首局保底：4 拍天衣 · 灶火下限 20 · 不熄火'
        : '—— 阿椒的灶房交响 —— · ' + bpm + ' BPM · 离线单文件';
      drawTextShadow(g, bText, W / 2, bY + 8, 9, !store.played ? '#c8f5e2' : '#ffe8c8', 'center', false, '#21192e');
      drawMuteButton(g, cr.titleMute);
    }

    if (DEBUG) renderDebugPanel(g, perfNow);
  }

  function drawMuteButton(g, rect) {
    var muted = store.muted;
    var box = Math.min(32, rect.w - 8, rect.h - 8);
    var bx = Math.round(rect.x + (rect.w - box) / 2), by = Math.round(rect.y + (rect.h - box) / 2);
    drawPill(g, bx, by, box, box, 'rgba(14,10,18,0.86)', muted ? '#ff8a6b' : '#ffd76a');
    var cx = Math.round(bx + box / 2), cy = Math.round(by + box / 2);
    var ix = cx - 9, iy = cy - 8;
    g.fillStyle = muted ? '#ff8a6b' : '#fff5db';
    g.fillRect(ix + 1, iy + 5, 4, 6);
    g.fillRect(ix + 5, iy + 3, 3, 10);
    g.fillRect(ix + 8, iy + 1, 2, 14);
    if (muted) {
      g.fillStyle = '#ff5a4a';
      g.fillRect(ix + 12, iy + 3, 2, 2); g.fillRect(ix + 14, iy + 5, 2, 2); g.fillRect(ix + 16, iy + 7, 2, 2);
      g.fillRect(ix + 12, iy + 11, 2, 2); g.fillRect(ix + 14, iy + 9, 2, 2);
      g.fillRect(ix + 12, iy + 7, 4, 2);
    } else {
      g.fillStyle = '#ffe27a';
      g.fillRect(ix + 11, iy + 5, 2, 6);
      g.fillRect(ix + 14, iy + 3, 2, 10);
    }
  }

  /* ===================== 12. 渲染：对局 ===================== */
  function noteYAt(note, nowMs) {
    var approach = 2 * chart.spbMs;
    var prog = 1 - (note.tMs - nowMs) / approach;
    return SPAWN_Y + prog * (HIT_Y - SPAWN_Y);
  }

  var cvSpreadCache = null;
  function buildSpreadCache() {
    if (cvSpreadCache || !SPR.spread) return;
    var cv = document.createElement('canvas');
    cv.width = 540; cv.height = 360;
    var c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.scale(2, 2);
    // 暖光 + 拼盘 + 上下金线合成一张缓存图（每帧一次 drawImage，降低 drop 段开销）
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = 0.30;
    c.drawImage(cvGlowWarm, 10, -20, 250, 220);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.drawImage(SPR.spread.img, 0, 0, SPR.spread.fw, SPR.spread.fh, 0, 0, 270, 180);
    c.fillStyle = 'rgba(255,226,122,0.6)';
    c.fillRect(0, 0, 270, 1); c.fillRect(0, 179, 270, 1);
    cvSpreadCache = cv;
  }

  /** 九大碗拼盘展示透明度：drop_a 淡入 → drop_b 保持 → 回气段淡出 → 其余 0 */
  function dropSpreadAlpha(nowMs) {
    if (!chart) return 0;
    var sec = sectionAt(nowMs);
    if (!sec) return 0;
    if (sec.id === 'drop_a') return clamp((nowMs - sec.startMs) / 420, 0, 1);
    if (sec.id === 'drop_b') return 1;
    if (sec.id === 'breathe') return clamp(1 - (nowMs - sec.startMs) / 520, 0, 1);
    return 0;
  }

  function renderPlayfield(g, nowMs, opts) {
    opts = opts || {};
    var frozen = !!opts.frozen;
    // 背景（优先 bg_stage_anim 动态背景，三段切片铺满动态高度 H；缺失回退静态/程序）
    drawStageBackdrop(g, SPR.bgStageAnim, SPR.bgStage, fallbackBgStage, nowMs);

    var sec = sectionAt(nowMs);
    var secId = sec ? sec.id : '';
    var drop = isDropScene(secId);

    // 闪烁星点层（stars 循环条带，叠加）
    if (!drawLoopStrip(g, SPR.stars, nowMs, 0, 0, W, 64, 0.9, true, 0)) {
      // 程序兜底星空
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (var si = 0; si < 16; si++) {
        var sx = (si * 47 + 13) % W;
        var sy = 6 + ((si * 29) % 74);
        var tw = 0.2 + 0.8 * Math.abs(Math.sin(nowMs / 380 + si * 1.7));
        g.globalAlpha = tw * 0.85;
        g.fillStyle = si % 3 === 0 ? '#fff064' : (si % 3 === 1 ? '#aee7ff' : '#ffffff');
        var ss = si % 4 === 0 ? 2 : 1;
        g.fillRect(sx, sy, ss, ss);
      }
      g.restore();
    }

    // 节拍相位（用于全屏律动）
    var beatPos0 = (nowMs - chart.offsetMs) / chart.spbMs;
    var beatPulseNow = 1 - ((((beatPos0 % 1) + 1) % 1));
    beatPulseNow = beatPulseNow * beatPulseNow;
    // 轨道区压暗大幅减轻（明亮画风）+ 段落叠色
    var dimA = secId === 'intro' ? 0.10 : secId === 'breathe' ? 0.14 : 0.12;
    g.fillStyle = 'rgba(10,7,14,' + dimA + ')';
    g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP);
    if (secId === 'intro') { g.fillStyle = 'rgba(20,30,55,0.07)'; g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP); }
    else if (secId === 'build') { g.fillStyle = 'rgba(255,115,64,0.06)'; g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP); }
    else if (secId === 'breathe') { g.fillStyle = 'rgba(12,18,30,0.08)'; g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP); }
    else if (drop) {
      g.fillStyle = 'rgba(255,90,50,' + (0.04 + dropGlow * 0.05) + ')';
      g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP);
    }
    // 彩色进度暖底光（随拍脉冲叠加）
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,190,110,' + (0.03 + 0.06 * boardPulse) + ')';
    g.fillRect(0, PLAY_TOP, W, HIT_Y - PLAY_TOP);
    g.restore();

    // 轨道分隔线（低对比）
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(90, PLAY_TOP, 1, HIT_Y - PLAY_TOP);
    g.fillRect(180, PLAY_TOP, 1, HIT_Y - PLAY_TOP);

    // 背景环境蒸汽（在音符之下）
    drawEffectsLayer(g, 0, nowMs);
    // 粒子（背景蒸汽/火星等 tag 3/4/5 画在音符下）
    drawParticlesByTag(g, [3, 4, 5]);
    // 段落彩灯带（section_lights 8 帧与 8 段落一一对应；按当前段落取帧，切段时闪亮扫光）
    if (VFXS.section_lights) {
      var sls = VFXS.section_lights;
      var secList = chart ? chart.sections : [];
      var secIdxNow = sec ? secList.indexOf(sec) : 0;
      if (secIdxNow < 0) secIdxNow = 0;
      var slf = secIdxNow % sls.frames;
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.30 + 0.14 * boardPulse + sectionShock * 0.55;
      g.drawImage(sls.img, slf * sls.fw, 0, sls.fw, sls.fh, 0, PLAY_TOP - 4, W, 48);
      g.restore();
    }
    // 飘云层（clouds 循环条带 + 缓慢水平漂移；缺失回退程序云）
    if (!drawLoopStrip(g, SPR.clouds, nowMs, 0, 100, W, 48, 0.62, true, 3.6)) {
      for (var cdi = 0; cdi < 2; cdi++) {
        var cw2 = 76 - cdi * 20;
        var cxx = ((nowMs * 0.006 + cdi * 170) % (W + 130)) - 65;
        drawCloudShape(g, cxx, 112 + cdi * 46, cw2, 20, 0.05 + cdi * 0.015);
      }
    }
    // 轨道边缘流光（沿屏幕两侧向上流动的光斑）
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.32 + 0.18 * boardPulse;
    for (var gi = 0; gi < 3; gi++) {
      var gy2 = ((nowMs * 0.05 + gi * (H / 3)) % (H + 90)) - 45;
      g.drawImage(cvGlowGold, -26, Math.round(gy2), 52, 90);
      g.drawImage(cvGlowGold, W - 26, Math.round(H - gy2), 52, 90);
    }
    g.restore();
    // 九大碗 drop 段：轨道区中上部淡入展示 jiudawan_spread（逻辑 270×180，半透明置于音符之下，不遮判定线）
    var spAlpha = dropSpreadAlpha(nowMs);
    if (spAlpha > 0.01 && SPR.spread && secId !== 'breathe') {
      var trackH = HIT_Y - PLAY_TOP;
      var sy = Math.round(PLAY_TOP + (trackH - 180) / 2);
      buildSpreadCache();
      g.save();
      g.globalAlpha = 0.50 * spAlpha;
      g.drawImage(cvSpreadCache, 0, sy, 270, 180);
      g.globalAlpha = 1;
      g.restore();
    }
    // 轨道底部刀位柔光（叠加，每拍/命中更强）
    for (var lg = 0; lg < LANES; lg++) {
      drawAdditive(g, lg === 1 ? cvGlowWarm : cvGlowGold, lg * LANE_W + LANE_W / 2 - 54, HIT_Y - 36, 108, 72,
        0.10 + 0.22 * boardPulse + hitFlash[lg] * 0.28);
    }

    // 顶部舞台：灯笼 + 阿椒 + 竹竿
    if (SPR.pole) {
      var pole = SPR.pole;
      g.drawImage(pole.img, 0, 0, pole.fw, pole.fh, 15, 2, 240, 16);
    }
    drawLanterns(g, nowMs, drop);

    // ---- 音符区（离屏轨道层，替代容器不支持的 clip） ----
    var __trackMainG = g;
    if (!__trackCv) { __trackCv = document.createElement('canvas'); __trackCv.width = W * 2; __trackCv.height = H * 2; }
    if (__trackCv.width !== W * 2 || __trackCv.height !== H * 2) { __trackCv.width = W * 2; __trackCv.height = H * 2; }
    var __trackCtx = __trackCv.getContext('2d');
    __trackCtx.setTransform(2, 0, 0, 2, 0, 0);
    __trackCtx.imageSmoothingEnabled = false;
    __trackCtx.clearRect(0, 0, W, H);
    g = __trackCtx;

    // 长按体（油带）先画（在音符精灵之下）
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.type !== 'hold') continue;
      if (n.state === 'pending') {
        var yHead = noteYAt(n, nowMs);
        var bandLen = (n.durMs / (2 * chart.spbMs)) * (HIT_Y - SPAWN_Y);
        var top = yHead - bandLen;
        drawHoldBand(g, n.lane * LANE_W + LANE_W / 2, top, yHead, nowMs, 0.72, false);
      } else if (n.state === 'holding') {
        var approachMs = 2 * chart.spbMs;
        var yTail = HIT_Y - ((n.endMs - nowMs) / approachMs) * (HIT_Y - SPAWN_Y); // 尾部当前 y
        yTail = Math.max(PLAY_TOP, Math.min(HIT_Y, yTail));
        drawHoldBand(g, n.lane * LANE_W + LANE_W / 2, yTail, HIT_Y, nowMs, 0.95, true);
      }
    }

    // 音符（按时间顺序；只画可见的）
    var approach = 2 * chart.spbMs;
    for (var j = 0; j < notes.length; j++) {
      var note = notes[j];
      if (note.state !== 'pending' && note.state !== 'holding') continue;
      if (note.state === 'holding') continue; // 头判中：头部固定在判定线（下方单独画）
      var dt = note.tMs - nowMs;
      if (dt > approach + 40) break;
      if (dt < -MISS_MS - 80) continue;
      var y = noteYAt(note, nowMs);
      var cx = note.lane * LANE_W + LANE_W / 2;
      var age = approach - dt;
      var alpha = clamp(age / 100, 0.15, 1);
      var sc = 0.6 + 0.4 * clamp(age / 110, 0, 1);
      if (Math.abs(dt) < 70) {
        alpha = 1;
      }
      // 自适应显示尺寸：素材帧宽 96（2×）→ 逻辑显示 90×90（≤轨宽 90）；1× 48 → 48×48；底边对齐 y
      var istrip = SPR.items[note.item];
      var dims = itemDisplayDims(istrip);
      var nw = dims.w, nh = dims.h;
      g.save();
      if (sc < 1) {
        g.translate(cx, Math.round(y));
        g.scale(sc, sc);
        g.translate(-cx, -Math.round(y));
      }
      // 拖尾光（叠加发光；优先 item_aura / note_trail 精灵条带，叠加程序光晕）
      g.save();
      g.globalCompositeOperation = 'lighter';
      if (VFXS.item_aura) {
        var au = VFXS.item_aura;
        // 九帧索引固定对应九味（leg,ribs,tail,head,fish,chicken,duck,goose,sausage），不逐帧换色相
        var af = ITEM_ORDER.indexOf(note.item);
        if (af < 0) af = 0;
        af = af % au.frames;
        var asz = 64; // 逻辑 64×64（2× 后备下 128px，柔和包围 48×48 音符）
        g.globalAlpha = (0.52 + 0.12 * Math.sin(nowMs / 160 + note.idx)) * alpha;
        g.drawImage(au.img, af * au.fw, 0, au.fw, au.fh, Math.round(cx - asz / 2), Math.round(y - nh / 2 - asz / 2), asz, asz);
      }
      g.globalAlpha = 0.24 * alpha;
      g.drawImage(note.lane === 1 ? cvGlowWarm : cvGlowGold, Math.round(cx - nw * 0.55), Math.round(y - nh * 1.1), Math.round(nw * 1.1), Math.round(nh * 1.1));
      if (VFXS.trail) {
        var tr = VFXS.trail;
        var trf = Math.floor(nowMs / (1000 / tr.fps) + note.idx * 0.7) % tr.frames;
        g.globalAlpha = 0.72 * alpha;
        g.drawImage(tr.img, trf * tr.fw, 0, tr.fw, tr.fh, Math.round(cx - 16), Math.round(y - nh - 30), 32, 32);
      }
      g.restore();
      drawNoteSprite(g, note, cx, y, alpha, dims);
      drawOpMarker(g, note.type, cx, y, blinkPhase(nowMs), nw, nh);
      g.restore();
      // 命中前 70ms 白闪
      if (Math.abs(dt) < 70) {
        g.globalAlpha = 0.5 * (1 - Math.abs(dt) / 70);
        g.fillStyle = '#fff5db';
        g.fillRect(cx - 22, HIT_Y - 3, 44, 5);
        g.globalAlpha = 1;
      }
    }
    // 正在长按的头部（固定在判定线）
    if (activeHold && activeHold.note) {
      var hn = activeHold.note;
      var hx = hn.lane * LANE_W + LANE_W / 2;
      var hd = itemDisplayDims(SPR.items[hn.item]);
      drawNoteSprite(g, hn, hx, HIT_Y, 1, hd);
      drawOpMarker(g, 'hold', hx, HIT_Y, blinkPhase(nowMs), hd.w, hd.h);
    }
    // 引导光圈（下一音符临近判定线）
    drawCue(g, nowMs);
    g = __trackMainG;
    g.drawImage(__trackCv, 0, Math.round(PLAY_TOP * 2), W * 2, Math.round((HIT_Y - PLAY_TOP) * 2), 0, PLAY_TOP, W, HIT_Y - PLAY_TOP);
    // 刀位命中白闪（在判定线上）+ 轨道光柱
    for (var l = 0; l < LANES; l++) {
      if (hitFlash[l] > 0.03) {
        g.globalAlpha = Math.min(0.9, hitFlash[l] * 1.1);
        g.fillStyle = '#fff5db';
        g.fillRect(l * LANE_W + 12, HIT_Y - 6, LANE_W - 24, 11);
        g.globalAlpha = 1;
      }
    }
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (var lb = 0; lb < LANES; lb++) {
      if (hitFlash[lb] > 0.03) {
        g.fillStyle = 'rgba(255,235,170,' + (hitFlash[lb] * 0.22) + ')';
        g.fillRect(lb * LANE_W, PLAY_TOP, LANE_W, HIT_Y - PLAY_TOP);
      }
    }
    g.restore();

    // 阿椒（顶部舞台；位于音符之上？音符裁剪从 y=98 开始，阿椒底部 96 不重叠）
    drawChef(g, 87, 8, nowMs);

    // 判定线 / 砧板 y 402..424
    drawBoard(g, nowMs, drop);

    // 命中/环境特效（层 1-2，在砧板与音符之上）
    drawEffectsLayer(g, 2, nowMs);
    // 粒子（命中/烟/烟花/彩带/金币/金雨/拖尾星屑）
    drawParticlesByTag(g, [1, 2, 7, 8, 9, 10]);
    // 层 4：开碗/终爆烟花、闪电、段落冲击爆闪
    drawEffectsLayer(g, 4, nowMs);

    // 判定飘字
    drawPops(g, nowMs);
    drawFloaters(g);

    // 镜头微震（天衣 1px / drop 开碗 2px）
    // （在外部 render 中通过 translate 处理，这里略）

    // 段落印章 / 3-2-1 倒数 / 教学提示
    drawStamp(g, nowMs);
    drawCountdown(g, nowMs);
    drawTutorial(g, nowMs);

    // 底部操作区装饰（灶台/蒸笼/竹箕/火苗）
    drawBottomArea(g, nowMs, frozen);

    // 整体提亮叠加暖光（随拍轻微起伏）+ 天衣金屏闪 + 转场闪白
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,170,90,' + (0.032 + 0.05 * beatPulseNow) + ')';
    g.fillRect(0, 0, W, H);
    if (goldFlash > 0.01) {
      g.fillStyle = 'rgba(255,220,120,' + (goldFlash * 0.28) + ')';
      g.fillRect(0, 0, W, H);
    }
    if (dropFlash > 0.01) {
      g.fillStyle = 'rgba(255,190,110,' + (dropFlash * 0.14) + ')';
      g.fillRect(0, 0, W, H);
    }
    if (transFlash > 0.01) {
      g.fillStyle = 'rgba(255,246,225,' + (transFlash * 0.72) + ')';
      g.fillRect(0, 0, W, H);
    }
    g.restore();
    if (goldFlash > 0.02) drawAdditive(g, cvGlowGold, -35, 70, 340, 340, goldFlash * 0.34);
    // 段落叠色：drop 红金律动边缘光（随拍脉冲）
    if (drop) {
      g.fillStyle = 'rgba(255,90,50,' + (0.03 + dropGlow * 0.04 + beatPulseNow * 0.03) + ')';
      g.fillRect(0, 0, W, H);
      drawAdditive(g, cvEdgeGlow, 0, 0, W, H, 0.30 + 0.28 * beatPulseNow + dropGlow * 0.14, 'lighter');
    } else {
      drawAdditive(g, cvEdgeGlow, 0, 0, W, H, 0.06 + 0.10 * beatPulseNow, 'lighter');
    }
    if (stats.hp > 0 && stats.hp < 40) {
      g.fillStyle = 'rgba(10,6,12,0.10)'; g.fillRect(0, 0, W, H);
    }
    // 段落切换冲击波光晕 + 横向彩光扫过
    if (sectionShock > 0.02) {
      drawAdditive(g, cvGlowWarm, 135 - 150, Math.round(H * 0.37) - 150, 300, 300, sectionShock * 0.34);
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(255,242,200,' + (sectionShock * 0.40) + ')';
      g.fillRect(0, Math.round(H * 0.37) - 2, W, 4);
      g.fillRect(0, HIT_Y - 3, W, 3);
      g.restore();
    }
    if (secId === 'intro') {
      g.fillStyle = 'rgba(14,20,40,0.05)'; g.fillRect(0, 0, W, H);
    }

    // 顶部进度条 y 96..98
    drawProgress(g, nowMs);

    // HUD
    drawHud(g, nowMs);
  }

  function blinkPhase(nowMs) {
    return (Math.floor(nowMs / 140) % 2) === 0 ? 1 : 0;
  }

  function drawHoldBand(g, cx, yTop, yBottom, nowMs, alpha, active) {
    var top = Math.round(Math.max(PLAY_TOP, yTop));
    var bot = Math.round(Math.min(HIT_Y, yBottom));
    if (bot <= top) return;
    var x = Math.round(cx - 12);
    g.globalAlpha = alpha;
    g.fillStyle = '#a7353e';
    g.fillRect(x, top, 24, bot - top);
    g.fillStyle = '#ff7340';
    g.fillRect(x + 2, top, 20, bot - top);
    g.fillStyle = '#ffb348';
    g.fillRect(x + 5, top, 4, bot - top);
    g.fillStyle = '#ffe27a';
    // 流动油光条纹（按拍相位移动）
    var off = Math.floor((nowMs / 22) % 12);
    for (var yy = top + off; yy < bot; yy += 12) {
      g.fillRect(x + 10, yy, 3, 5);
    }
    g.fillStyle = '#693344';
    g.fillRect(x, top, 2, bot - top); g.fillRect(x + 22, top, 2, bot - top);
    // 尾部收束标记
    if (bot - top > 3) {
      g.fillStyle = '#21192e'; g.fillRect(x - 3, top - 2, 30, 6);
      g.fillStyle = '#ffe27a'; g.fillRect(x - 1, top - 1, 26, 4);
      g.fillStyle = '#fff5db'; g.fillRect(x + 9, top, 6, 2);
      if (active) {
        g.fillStyle = Math.floor(nowMs / 120) % 2 ? '#fff5db' : '#ffb348';
        g.fillRect(x - 1, top + 4, 3, 3); g.fillRect(x + 22, top + 4, 3, 3);
      }
    }
    g.globalAlpha = 1;
  }

  function drawCue(g, nowMs) {
    // 找最近的未判定音符
    var next = null, nextDt = 1e9;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.state !== 'pending') continue;
      if (pendingFlip && pendingFlip.note === n) continue;
      var dt = n.tMs - nowMs;
      if (dt < nextDt) { next = n; nextDt = dt; }
    }
    if (!next) return;
    if (nextDt > 2 * chart.spbMs || nextDt < -WIN.good) return;
    var cx = next.lane * LANE_W + LANE_W / 2;
    var pulse = 0.5 + 0.5 * Math.sin(nowMs / 90);
    var ndims = itemDisplayDims(SPR.items[next.item]);
    var R = Math.max(14, Math.round(ndims.w * 0.30));
    g.save();
    g.lineWidth = 2;
    if (next.type === 'chop') {
      g.strokeStyle = 'rgba(255,245,219,' + (0.45 + pulse * 0.4) + ')';
      g.beginPath(); g.arc(cx, HIT_Y, R + pulse * 3, 0, Math.PI * 2); g.stroke();
    } else if (next.type === 'hold') {
      g.strokeStyle = 'rgba(255,115,64,' + (0.5 + pulse * 0.4) + ')';
      g.beginPath(); g.arc(cx, HIT_Y, R + pulse * 3, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(cx, HIT_Y, R + 7 + pulse * 3, 0, Math.PI * 2); g.stroke();
    } else {
      g.strokeStyle = 'rgba(255,226,122,' + (0.5 + pulse * 0.4) + ')';
      g.beginPath(); g.arc(cx, HIT_Y, R + 2 + pulse * 4, Math.PI * 0.1, Math.PI * 0.9); g.stroke();
      g.beginPath(); g.arc(cx, HIT_Y, R + 2 + pulse * 4, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
    }
    g.restore();
  }

  function drawTutorial(g, nowMs) {
    // 最近的未判定音符，落线前 1.2 拍显示操作提示；首局显示手势图标
    var next = null, nextDt = 1e9;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.state !== 'pending') continue;
      if (pendingFlip && pendingFlip.note === n) continue;
      var dt = n.tMs - nowMs;
      if (dt < nextDt) { next = n; nextDt = dt; }
    }
    if (!next) return;
    if (nextDt > 1.25 * chart.spbMs || nextDt < -WIN.good) return;
    var text = next.type === 'chop' ? '切！点一下' : next.type === 'hold' ? '按住别松！· 串' : '滑一下！· 翻面';
    var col = next.type === 'chop' ? '#fff5db' : next.type === 'hold' ? '#ff9a5c' : '#ffe27a';
    var cx = clamp(next.lane * LANE_W + LANE_W / 2, 62, 208);
    var w = text.length * 11 + 20;
    var y = HIT_Y - 80;
    g.globalAlpha = 0.96;
    drawPill(g, cx - w / 2, y, w, 24, 'rgba(12,8,16,0.88)', col);
    drawTextShadow(g, text, cx, y + 12.5, 11, col, 'center', true, '#21192e');
    g.globalAlpha = 1;
    // 首局手势图标（优先美术 hand_tap/hold/swipe，缺失时程序绘制）
    if (firstRun && nextDt < 1.1 * chart.spbMs) {
      var hx = next.lane * LANE_W + LANE_W / 2;
      var hy = HIT_Y - 28;
      var pulse = 0.5 + 0.5 * Math.sin(nowMs / 130);
      var handName = next.type === 'chop' ? 'hand_tap' : next.type === 'hold' ? 'hand_hold' : 'hand_swipe';
      var handStrip = V2A ? V2A.sprite(handName) : null;
      if (handStrip) {
        g.save();
        g.globalAlpha = 0.72 + pulse * 0.28;
        g.drawImage(handStrip.img, 0, 0, handStrip.fw, handStrip.fh, Math.round(hx - 20), Math.round(HIT_Y - 62 + pulse * 4), 40, 40);
        g.restore();
        g.globalAlpha = 1;
        return;
      }
      g.save();
      g.fillStyle = '#ffc593';
      g.strokeStyle = '#21192e';
      g.lineWidth = 1;
      if (next.type === 'chop') {
        // 手指 + 波纹
        g.fillRect(hx - 4, hy - 10, 8, 16);
        g.fillRect(hx - 7, hy + 2, 14, 4);
        g.globalAlpha = 0.5 + pulse * 0.4;
        g.strokeStyle = '#fff5db'; g.lineWidth = 2;
        g.beginPath(); g.arc(hx, HIT_Y, 10 + pulse * 10, 0, Math.PI * 2); g.stroke();
      } else if (next.type === 'hold') {
        g.fillRect(hx - 4, hy - 10, 8, 16);
        g.fillRect(hx - 7, hy + 2, 14, 4);
        g.globalAlpha = 0.5 + pulse * 0.4;
        g.strokeStyle = '#ff7340'; g.lineWidth = 2;
        g.beginPath(); g.arc(hx, HIT_Y, 16 + pulse * 6, 0, Math.PI * 2); g.stroke();
      } else {
        // 手指 + 左右箭头
        g.fillRect(hx - 4, hy - 6, 8, 14);
        g.globalAlpha = 0.6 + pulse * 0.4;
        g.fillStyle = '#ffe27a';
        g.fillRect(hx - 26, hy + 8, 10, 3); g.fillRect(hx - 30, hy + 5, 3, 9);
        g.fillRect(hx + 16, hy + 8, 10, 3); g.fillRect(hx + 27, hy + 5, 3, 9);
      }
      g.restore();
      g.globalAlpha = 1;
    }
  }

  function drawCountdown(g, nowMs) {
    var beatF = (nowMs - chart.offsetMs) / chart.spbMs;
    if (beatF < 4 || beatF >= 8) return;
    var b = Math.floor(beatF);
    var frac = beatF - b;
    var label = b === 4 ? '3' : b === 5 ? '2' : b === 6 ? '1' : '开灶！';
    var isGo = b === 7;
    var scale = 1 + (1 - Math.min(1, frac * 3)) * 0.35;
    var alpha = frac > 0.72 ? (1 - (frac - 0.72) / 0.28) : 1;
    var ccy = Math.round(H * 0.40);
    g.save();
    g.globalAlpha = clamp(alpha, 0, 1);
    g.translate(135, ccy);
    g.scale(scale, scale);
    drawTextShadow(g, label, 0, 0, isGo ? 26 : 44, isGo ? C.goldHi : C.bone, 'center', true, '#21192e');
    g.restore();
    if (isGo) {
      drawTextShadow(g, '跟着鼓点 · 准备开切', 135, ccy + 44, 10, '#ffe27a', 'center', true, '#21192e');
    }
  }

  function drawBoard(g, nowMs, drop) {
    var beatF = (nowMs - chart.offsetMs) / chart.spbMs;
    var heavy = drop || (Math.floor(beatF) % 4 === 0);
    var pulse = boardPulse * (heavy ? 1 : 0.7);
    var scale = 1 + pulse * 0.06;
    var bcy = HIT_Y + BOARD_H / 2;
    g.save();
    g.translate(135, bcy);
    g.scale(scale, 1);
    g.translate(-135, -bcy);
    if (SPR.board) {
      var b = SPR.board;
      g.drawImage(b.img, 0, 0, b.fw, b.fh, 0, HIT_Y, W, BOARD_H);
    } else {
      // 程序砧板
      g.fillStyle = '#3a1f24'; g.fillRect(0, HIT_Y, W, BOARD_H);
      g.fillStyle = '#693344'; g.fillRect(0, HIT_Y, W, 4);
      g.fillStyle = '#a7353e'; g.fillRect(0, HIT_Y + 4, W, 2);
      g.fillStyle = '#241219';
      for (var x = 8; x < W; x += 42) g.fillRect(x, HIT_Y + 9, 26, 1);
      g.fillStyle = '#ffb348';
      g.fillRect(0, HIT_Y, W, 1);
      // 三个刀位木墩
      for (var l = 0; l < LANES; l++) {
        var cx = l * LANE_W + LANE_W / 2;
        g.fillStyle = '#2a151c'; g.fillRect(cx - 20, HIT_Y + 8, 40, 11);
        g.fillStyle = '#4a2730'; g.fillRect(cx - 18, HIT_Y + 9, 36, 8);
        g.fillStyle = '#693344'; g.fillRect(cx - 16, HIT_Y + 10, 32, 2);
      }
    }
    // 刀位脉冲高光
    g.globalAlpha = 0.35 + pulse * 0.55;
    g.fillStyle = drop ? '#ffe27a' : '#ffb348';
    for (var l2 = 0; l2 < LANES; l2++) {
      var cx2 = l2 * LANE_W + LANE_W / 2;
      g.fillRect(cx2 - 24, HIT_Y, 48, 2);
    }
    g.globalAlpha = 1;
    g.restore();
    // 砧板 / 刀位发光（叠加混合，每拍与命中更亮）
    for (var lg2 = 0; lg2 < LANES; lg2++) {
      var glx = lg2 * LANE_W + LANE_W / 2;
      var ga = 0.14 + boardPulse * 0.38 + hitFlash[lg2] * 0.55;
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = clamp(ga, 0, 1);
      g.drawImage(lg2 === 1 ? cvGlowWarm : cvGlowGold, glx - 46, HIT_Y - 28, 92, 56);
      g.restore();
    }
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,230,150,' + (0.10 + 0.42 * pulse + (drop ? 0.14 : 0)) + ')';
    g.fillRect(0, HIT_Y - 1, W, 2);
    g.fillRect(0, HIT_Y + 14, W, 1);
    g.restore();
  }

  function drawLanterns(g, nowMs, drop) {
    var beatF = (nowMs - chart.offsetMs) / chart.spbMs;
    var swing = Math.sin((Math.floor(beatF / 2) % 2 === 0 ? 0 : 1) * Math.PI) * 2;
    swing = (Math.floor(beatF / 2) % 2 === 0) ? -2 : 2;
    var bright = drop ? (0.82 + 0.18 * Math.pow(1 - ((((beatF % 1) + 1) % 1)), 2)) : 0.93;
    var lan = SPR.lanternAnim;
    if (lan) {
      // lantern_anim：4 帧循环摆动 + 轻摆位移；锚点 [12,1] 挂点
      var lf = lan.frames > 1 ? Math.floor(nowMs / 1000 * lan.fps) % lan.frames : 0;
      var lsw = Math.sin(nowMs / 650) * 2.2 + swing * 0.6;
      // 锚点按素材实际帧尺寸归一化到 24×32 逻辑灯笼（2× 素材 anchor[24,2] → 逻辑 [12,1]）
      var lkx = 24 / lan.fw, lky = 32 / lan.fh;
      var lax = lan.anchor[0] * lkx, lay = lan.anchor[1] * lky;
      g.save();
      g.globalAlpha = bright;
      g.drawImage(lan.img, lf * lan.fw, 0, lan.fw, lan.fh, Math.round(20 - lax + lsw), Math.round(20 - lay), 24, 32);
      g.drawImage(lan.img, lf * lan.fw, 0, lan.fw, lan.fh, Math.round(250 - lax - lsw), Math.round(20 - lay), 24, 32);
      g.restore();
      if (drop) {
        drawAdditive(g, cvGlowRed, 2, 12, 44, 48, 0.35 + 0.25 * bright, 'lighter');
        drawAdditive(g, cvGlowRed, 224, 12, 44, 48, 0.35 + 0.25 * bright, 'lighter');
      }
      return;
    }
    for (var side = 0; side < 2; side++) {
      var lx = side === 0 ? 4 : 232;
      var ox = swing; // 摆动
      var strip = SPR.lantern;
      if (strip) {
        var f = strip.frames > 1 ? Math.min(strip.frames - 1, Math.abs(swing) > 1 ? 1 : 0) : 0;
        g.globalAlpha = bright;
        g.drawImage(strip.img, f * strip.fw, 0, strip.fw, strip.fh, lx + ox, 16, 34, 56);
        g.globalAlpha = 1;
      } else {
        // 程序灯笼
        g.fillStyle = '#2a1710'; g.fillRect(lx + 16 + ox, 0, 2, 20);
        g.fillStyle = '#df3c35'; g.fillRect(lx + 7 + ox, 20, 20, 22);
        g.fillStyle = '#ff7340'; g.fillRect(lx + 5 + ox, 26, 24, 10);
        g.fillStyle = '#ffe27a'; g.fillRect(lx + 9 + ox, 18, 16, 3); g.fillRect(lx + 9 + ox, 41, 16, 3);
        g.fillStyle = '#ffb348'; g.fillRect(lx + 16 + ox, 44, 2, 9);
        g.globalAlpha = bright;
        g.fillStyle = '#ffe27a'; g.fillRect(lx + 13 + ox, 26, 8, 10);
        g.globalAlpha = 1;
      }
    }
  }

  function drawBottomArea(g, nowMs, frozen) {
    // 底部操作区 H-56..H（480 时 424..480）：纯装饰，无关键信息
    var dy = H - BASE_H;
    var stripH = SPR.hearth;
    if (stripH) {
      g.drawImage(stripH.img, 0, 0, stripH.fw, stripH.fh, 2, 432 + dy, 80, 48);
    } else {
      g.fillStyle = '#1a0c10'; g.fillRect(0, 424 + dy, W, 56);
      g.fillStyle = '#3a1f24'; g.fillRect(0, 424 + dy, W, 3);
      // 灶口
      g.fillStyle = '#120a0e'; g.fillRect(84, 436 + dy, 102, 40);
      g.fillStyle = '#241219'; g.fillRect(80, 432 + dy, 110, 5);
      g.fillStyle = '#ffb348'; g.fillRect(80, 432 + dy, 110, 1);
    }
    // 蒸笼
    if (SPR.steamer) {
      g.drawImage(SPR.steamer.img, 0, 0, SPR.steamer.fw, SPR.steamer.fh, 198, 430 + dy, 56, 48);
    } else {
      g.fillStyle = '#693344'; g.fillRect(200, 440 + dy, 50, 26);
      g.fillStyle = '#a7353e'; g.fillRect(202, 442 + dy, 46, 4); g.fillRect(202, 452 + dy, 46, 2); g.fillRect(202, 462 + dy, 46, 2);
      g.fillStyle = '#ffb348'; g.fillRect(198, 466 + dy, 54, 3);
    }
    // 竹箕
    if (SPR.basket) {
      g.drawImage(SPR.basket.img, 0, 0, SPR.basket.fw, SPR.basket.fh, 72, 442 + dy, 72, 36);
    } else {
      g.fillStyle = '#a98a55'; g.fillRect(78, 450 + dy, 62, 18);
      g.fillStyle = '#c9a86a'; g.fillRect(80, 452 + dy, 58, 4);
      g.fillStyle = '#6b5632'; g.fillRect(80, 462 + dy, 58, 2);
    }
    // 灶口火苗（档位驱动：旺 3 簇 / 中 2 / 弱 1；熄火熄灭）
    if (!frozen && stats.hp > 0) {
      var lvl = stats.hp >= 70 ? 3 : stats.hp >= 40 ? 2 : 1;
      var fps = lvl === 3 ? 8 : lvl === 2 ? 6 : 4;
      var f = Math.floor(nowMs / (1000 / fps)) % 3;
      var fx0 = 135;
      var baseY = 480 + dy;
      for (var k = 0; k < lvl; k++) {
        var ox = (k - (lvl - 1) / 2) * 20;
        var h = 14 + ((f + k) % 3) * 4 + (lvl === 3 ? 6 : 0);
        var fx = Math.round(fx0 + ox);
        g.fillStyle = '#df3c35'; g.fillRect(fx - 6, baseY - 10 - h, 12, h);
        g.fillStyle = '#ff7340'; g.fillRect(fx - 4, baseY - 8 - h, 8, h - 2);
        g.fillStyle = '#ffe27a'; g.fillRect(fx - 2, baseY - 6 - h, 4, Math.max(2, h - 8));
      }
    } else if (stats.hp <= 0 || state === 'stoveout') {
      // 烟
      g.fillStyle = 'rgba(160,150,150,0.25)'; g.fillRect(120, 452 + dy, 30, 6);
    }
    // 装饰文字
    g.globalAlpha = 0.75;
    drawTextShadow(g, '切', 10, 440 + dy, 9, '#ffd76a', 'left', true, '#21192e');
    drawTextShadow(g, '串', 124, 440 + dy, 9, '#ff9a6a', 'left', true, '#21192e');
    drawTextShadow(g, '翻', 238, 440 + dy, 9, '#ffe27a', 'left', true, '#21192e');
    g.globalAlpha = 1;
  }

  function drawProgress(g, nowMs) {
    var dur = playDurationMs();
    var prog = clamp(nowMs / dur, 0, 1);
    g.fillStyle = '#120a0e'; g.fillRect(0, 96, W, 3);
    g.fillStyle = C.gold; g.fillRect(0, 96, Math.round(W * prog), 2);
    // 段落刻度
    if (chart && chart.sections) {
      g.fillStyle = '#ffe27a';
      for (var i = 0; i < chart.sections.length; i++) {
        var sx = Math.round(W * clamp(chart.sections[i].startMs / dur, 0, 1));
        g.fillRect(clamp(sx, 0, W - 1), 96, 1, 3);
      }
    }
    g.fillStyle = 'rgba(255,226,122,0.9)';
    g.fillRect(clamp(Math.round(W * prog) - 1, 0, W - 2), 95, 3, 4);
  }

  function drawStamp(g, nowMs) {
    if (!stamp.text) return;
    var age = nowMs - stamp.t0;
    if (age < 0 || age > stamp.dur) return;
    var k = age / stamp.dur;
    var alpha = k < 0.15 ? k / 0.15 : (k > 0.65 ? (1 - k) / 0.35 : 1);
    var scale = 1 + (1 - Math.min(1, age / 180)) * 0.35;
    g.save();
    g.globalAlpha = clamp(alpha, 0, 1) * 0.92;
    g.translate(135, Math.round(H * 0.33));
    g.scale(scale, scale);
    // 底衬横条
    g.fillStyle = 'rgba(16,10,14,0.72)';
    g.fillRect(-74, -19, 148, 38);
    g.fillStyle = C.red; g.fillRect(-74, -19, 148, 2); g.fillRect(-74, 17, 148, 2);
    g.fillStyle = C.goldHi; g.fillRect(-74, -17, 148, 1); g.fillRect(-74, 19, 148, 1);
    drawTextShadow(g, stamp.text, 0, 0, 22, C.goldHi, 'center', true, '#5a1414');
    g.restore();
    g.globalAlpha = 1;
  }

  function drawPops(g, nowMs) {
    for (var i = 0; i < pops.length; i++) {
      var p = pops[i];
      if (!p.on) continue;
      var k = 1 - p.life / p.max;
      var y = Math.round(p.y - k * 12);
      var alpha = clamp(p.life / 0.14, 0, 1);
      var scale = 1 + (1 - Math.min(1, (1 - p.life / p.max) * 5)) * 0.28;
      // 判定字光晕（叠加）
      drawAdditive(g, p.grade === 'miss' ? cvGlowRed : cvGlowGold, p.x - 42 * scale, y - 17, 84 * scale, 34 * scale, alpha * (p.grade === 'perfect' ? 0.65 : 0.45));
      g.save();
      g.globalAlpha = alpha;
      var sx = p.grade === 'miss' && (Math.floor(nowMs / 30) % 2) ? -1 : 0;
      g.translate(Math.round(p.x) + sx, y);
      g.scale(scale, scale);
      var jstrip = SPR.judges ? SPR.judges[p.grade] : null;
      if (jstrip) {
        // 美术判定字条（逻辑 112×32；2× 素材按 pixelRatio 归一化）；按 0.72 缩放以适配 90px 轨道宽
        var jpr = (jstrip.meta && jstrip.meta.pixelRatio) ? jstrip.meta.pixelRatio : 1;
        var jsc = p.grade === 'perfect' ? 0.86 : 0.8;
        var jw = (jstrip.fw / jpr) * jsc, jh = (jstrip.fh / jpr) * jsc;
        g.drawImage(jstrip.img, 0, 0, jstrip.fw, jstrip.fh, -Math.round(jw / 2), -Math.round(jh / 2), Math.round(jw), Math.round(jh));
        if (p.delta != null) drawTextShadow(g, (p.delta >= 0 ? '+' : '') + p.delta + 'ms', 0, Math.round(jh / 2) + 4, 8, '#ffe8c8', 'center', false, '#21192e');
      } else {
        if (p.grade === 'miss') drawTextShadow(g, '漏了', 0, 0, 11, '#ff8a6b', 'center', true, '#21192e');
        else if (p.grade === 'perfect') drawTextShadow(g, '天衣无缝', 0, 0, 12, C.goldHi, 'center', true, '#5a1414');
        else if (p.grade === 'great') drawTextShadow(g, '巴适', 0, 0, 12, C.gold, 'center', true, '#21192e');
        else drawTextShadow(g, '要得', 0, 0, 10, C.bone, 'center', true, '#21192e');
        if (p.delta != null) drawTextShadow(g, (p.delta >= 0 ? '+' : '') + p.delta + 'ms', 0, 13, 8, '#ffe8c8', 'center', false, '#21192e');
      }
      g.restore();
      g.globalAlpha = 1;
    }
  }

  function drawFloaters(g) {
    for (var i = 0; i < floaters.length; i++) {
      var f = floaters[i];
      if (!f.on) continue;
      var k = 1 - f.life / f.max;
      g.globalAlpha = clamp(f.life / 0.15, 0, 1);
      drawTextShadow(g, f.text, Math.round(f.x - 22), Math.round(f.y - k * 10), 10, '#d8ffe8', 'left', true, '#21192e');
      g.globalAlpha = 1;
    }
  }

  function drawParticlesByTag(g, tags) {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (!p.on) continue;
      if (tags && tags.indexOf(p.tag) < 0) continue;
      g.globalAlpha = Math.max(0, Math.min(1, p.life / 0.2));
      g.fillStyle = p.color;
      g.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    }
    g.globalAlpha = 1;
  }

  function drawEffectsLayer(g, layer, nowMs) {
    for (var i = 0; i < effects.length; i++) {
      var fx = effects[i];
      if (!fx.on || fx.layer !== layer) continue;
      if (fx.strip) {
        var frame, alpha = fx.alpha;
        if (fx.loop) {
          frame = Math.floor(fx.t * fx.fps) % fx.frames;
          if (fx.t > fx.dur - 0.4 && fx.kind === 'steam') alpha *= clamp((fx.dur - fx.t) / 0.4, 0, 1);
        } else {
          frame = Math.floor(fx.t * fx.fps);
          if (frame >= fx.frames) { fx.on = false; continue; }
          if (fx.kind === 'slash' || fx.kind === 'juice' || fx.kind === 'spark' || fx.kind === 'firework') {
            alpha *= clamp(1 - fx.t / fx.dur, 0, 1.2);
          }
        }
        var additive = (fx.kind === 'flash' || fx.kind === 'glow' || fx.kind === 'star' || fx.kind === 'burst' || fx.kind === 'spark' || fx.kind === 'firework' || fx.kind === 'slash' || fx.kind === 'shine' || fx.kind === 'lightning' || fx.kind === 'comboBig' || fx.kind === 'rainbow' || fx.kind === 'festival_stars' || fx.kind === 'section_lights' || fx.kind === 'item_aura');
        if (additive) g.globalCompositeOperation = 'lighter';
        drawStripFrame(g, fx.strip, frame, fx.x, fx.y, fx.scale, clamp(alpha, 0, 1));
        if (additive) g.globalCompositeOperation = 'source-over';
      } else {
        // 程序兜底绘制
        drawProceduralFx(g, fx, nowMs);
      }
    }
    g.globalAlpha = 1;
  }

  function drawProceduralFx(g, fx, nowMs) {
    var k = clamp(fx.t / fx.dur, 0, 1);
    var x = fx.x, y = fx.y;
    g.save();
    g.globalAlpha = fx.alpha * clamp(1 - k, 0, 1);
    if (fx.kind === 'ring') {
      var rad = Math.round(8 + k * fx.maxR);
      g.strokeStyle = '#ffb348'; g.lineWidth = 2;
      g.strokeRect(x - rad, y - rad * 0.5, rad * 2, rad * 1.0);
      g.globalAlpha *= 0.6;
      g.strokeStyle = '#ffe27a';
      g.strokeRect(x - Math.round(rad * 0.6), y - Math.round(rad * 0.3), Math.round(rad * 1.2), Math.round(rad * 0.6));
    } else if (fx.kind === 'slash') {
      var r = 14 + k * 26 * fx.scale;
      g.strokeStyle = '#fff5db'; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, r, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
      g.strokeStyle = '#ffe27a'; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, r + 4, Math.PI * 0.2, Math.PI * 0.8); g.stroke();
    } else if (fx.kind === 'spark') {
      var r2 = 6 + k * 20;
      g.fillStyle = '#ffe27a';
      for (var a = 0; a < 6; a++) {
        var ang = a * Math.PI / 3 + k;
        g.fillRect(Math.round(x + Math.cos(ang) * r2), Math.round(y + Math.sin(ang) * r2), 2, 2);
      }
    } else if (fx.kind === 'steam') {
      g.globalAlpha = fx.alpha * 0.28 * (1 - k);
      g.fillStyle = '#f5ead8';
      g.fillRect(Math.round(x - 6), Math.round(y - k * 26), 12, 8);
      g.fillRect(Math.round(x - 3), Math.round(y - k * 26 - 5), 6, 6);
    } else if (fx.kind === 'ember') {
      g.fillStyle = '#ffb348';
      g.fillRect(Math.round(x), Math.round(y - k * 24), 2, 2);
    } else if (fx.kind === 'grease') {
      g.fillStyle = '#ff7340';
      g.fillRect(Math.round(x - 3 + k * 10), Math.round(y - k * 10), 2, 2);
      g.fillRect(Math.round(x + 2 - k * 8), Math.round(y - k * 14), 2, 2);
    } else if (fx.kind === 'smoke') {
      g.globalAlpha = fx.alpha * 0.5 * (1 - k);
      g.fillStyle = '#9a8f90';
      g.fillRect(Math.round(x - 8 - k * 6), Math.round(y - k * 16), 12, 8);
      g.fillRect(Math.round(x + 2 + k * 6), Math.round(y - k * 22), 8, 6);
    } else if (fx.kind === 'firework') {
      g.fillStyle = '#ffe27a';
      for (var f = 0; f < 10; f++) {
        var ang2 = f * Math.PI * 2 / 10;
        var rr = 6 + k * 34;
        g.fillRect(Math.round(x + Math.cos(ang2) * rr), Math.round(y + Math.sin(ang2) * rr), 2, 2);
      }
    } else if (fx.kind === 'flash') {
      // 程序闪光放射线
      g.globalCompositeOperation = 'lighter';
      var rr = 10 + k * 36 * fx.scale;
      g.strokeStyle = '#fff5db'; g.lineWidth = 3;
      for (var fi2 = 0; fi2 < 8; fi2++) {
        var fa = fi2 * Math.PI / 4 + 0.2;
        var flen = rr * ((fi2 % 2) ? 0.55 : 1);
        g.beginPath();
        g.moveTo(x + Math.cos(fa) * 6, y + Math.sin(fa) * 6);
        g.lineTo(x + Math.cos(fa) * flen, y + Math.sin(fa) * flen);
        g.stroke();
      }
      g.fillStyle = '#ffe27a';
      g.fillRect(Math.round(x - 5), Math.round(y - 5), 10, 10);
    } else if (fx.kind === 'star' || fx.kind === 'combo') {
      // 四角星芒
      g.globalCompositeOperation = 'lighter';
      var rs = 8 + k * 32 * fx.scale;
      g.fillStyle = '#ffe27a';
      g.fillRect(Math.round(x - rs), Math.round(y - 1), Math.round(rs * 2), 3);
      g.fillRect(Math.round(x - 1), Math.round(y - rs), 3, Math.round(rs * 2));
      g.fillStyle = '#fff5db';
      g.fillRect(Math.round(x - 3), Math.round(y - 3), 6, 6);
      g.globalAlpha *= 0.9;
    } else if (fx.kind === 'burst') {
      g.globalCompositeOperation = 'lighter';
      var rb = 6 + k * 38 * fx.scale;
      g.fillStyle = '#ffb348';
      for (var bi = 0; bi < 12; bi++) {
        var ba = bi * Math.PI / 6 + 0.15;
        var br = rb * (0.65 + 0.35 * ((bi % 3) / 2));
        g.fillRect(Math.round(x + Math.cos(ba) * br) - 1, Math.round(y + Math.sin(ba) * br) - 1, 3, 3);
      }
      g.fillStyle = '#fff5db';
      for (var bj = 0; bj < 6; bj++) {
        var ba2 = bj * Math.PI / 3;
        g.fillRect(Math.round(x + Math.cos(ba2) * rb * 0.55), Math.round(y + Math.sin(ba2) * rb * 0.55), 2, 2);
      }
    } else if (fx.kind === 'glow') {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = fx.alpha * (1 - k) * 0.9;
      if (cvGlowGold) g.drawImage(cvGlowGold, Math.round(x - 48 * fx.scale), Math.round(y - 48 * fx.scale), Math.round(96 * fx.scale), Math.round(96 * fx.scale));
    } else if (fx.kind === 'confetti') {
      for (var cf = 0; cf < 14; cf++) {
        var ca = cf * 2.399 + 0.3;
        var cd = k * (28 + cf * 3) * fx.scale;
        g.fillStyle = CONFETTI_COLORS[cf % CONFETTI_COLORS.length];
        g.fillRect(Math.round(x + Math.cos(ca) * cd), Math.round(y + Math.sin(ca) * cd * 0.6 + 34 * k * k + (cf % 5) * 3), (cf % 3 === 0) ? 3 : 2, 2);
      }
    } else if (fx.kind === 'coin') {
      var ccy = y - k * 34;
      var cw2 = Math.max(2, Math.round(8 * Math.abs(Math.cos(k * 9 + 0.4))) + 2);
      g.fillStyle = '#7a4a12'; g.fillRect(Math.round(x - cw2 / 2) - 1, Math.round(ccy) - 5, cw2 + 2, 10);
      g.fillStyle = '#ffe27a'; g.fillRect(Math.round(x - cw2 / 2), Math.round(ccy) - 4, cw2, 8);
      g.fillStyle = '#fff5db'; g.fillRect(Math.round(x - cw2 / 4), Math.round(ccy) - 3, Math.max(1, Math.round(cw2 / 2)), 2);
    } else if (fx.kind === 'trail') {
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = '#ffe27a';
      g.fillRect(Math.round(x) - 1, Math.round(y - k * 18), 3, Math.round(8 + k * 10));
    } else if (fx.kind === 'shine') {
      g.globalCompositeOperation = 'lighter';
      var rsh = 26 + k * 22 * fx.scale;
      g.fillStyle = 'rgba(255,226,122,0.9)';
      g.fillRect(Math.round(x - rsh), Math.round(y - 2), Math.round(rsh * 2), 4);
      g.fillRect(Math.round(x - 2), Math.round(y - rsh * 0.5), 4, Math.round(rsh));
      g.fillStyle = 'rgba(255,245,219,0.95)';
      g.fillRect(Math.round(x - rsh * 0.5), Math.round(y - 1), Math.round(rsh), 2);
    } else if (fx.kind === 'lightning') {
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = '#fff5db'; g.lineWidth = 3;
      g.beginPath();
      var ly = y + 44;
      g.moveTo(x, ly);
      for (var li = 1; li <= 6; li++) {
        g.lineTo(x + ((li % 2) ? 1 : -1) * (5 + (li * 3) % 7), ly - (44 / 6) * li);
      }
      g.stroke();
      g.strokeStyle = '#ffe27a'; g.lineWidth = 1;
      g.stroke();
    } else if (fx.kind === 'comboBig') {
      g.globalCompositeOperation = 'lighter';
      var rc = 16 + k * 34;
      g.strokeStyle = '#ffe27a'; g.lineWidth = 3;
      g.strokeRect(Math.round(x - rc), Math.round(y - rc * 0.5), rc * 2, rc);
      g.fillStyle = '#fff5db';
      for (var ci = 0; ci < 8; ci++) {
        var ca2 = ci * Math.PI / 4;
        g.fillRect(Math.round(x + Math.cos(ca2) * rc), Math.round(y + Math.sin(ca2) * rc * 0.5), 3, 3);
      }
    } else {
      // 未知特效：小水花
      g.fillStyle = fx.color;
      g.fillRect(Math.round(x - 4 + k * 8), Math.round(y - k * 8), 2, 2);
    }
    g.restore();
    g.globalAlpha = 1;
  }

  /* ---------- HUD ---------- */
  function drawHud(g, nowMs) {
    var cr = controlRects();
    var scoreRight = cr.pause.x - 4;
    // 顶部 HUD 半透明深色底衬（亮背景/开碗强光下仍保持 ≥4.5:1 对比度）
    g.fillStyle = 'rgba(14,9,18,0.74)';
    g.fillRect(0, 0, W, HUD_H);
    g.fillStyle = 'rgba(255,226,122,0.48)';
    g.fillRect(0, HUD_H - 1, W, 1);

    // 灶火槽（火苗 + 70×10 槽）
    var hp = clamp(stats.hp, 0, HP_MAX);
    var low = hp <= 30;
    var blink = low ? (0.55 + 0.45 * Math.sin(nowMs / 90)) : 1;
    drawMiniFlame(g, 3, 8, 14, hp, nowMs);
    g.fillStyle = 'rgba(8,5,12,0.9)'; g.fillRect(20, 9, 68, 10);
    g.fillStyle = low ? '#5a1a1a' : '#3a2228';
    g.fillRect(20, 9, 68, 1); g.fillRect(20, 18, 68, 1); g.fillRect(20, 9, 1, 10); g.fillRect(87, 9, 1, 10);
    var fillW = Math.round(66 * hp / HP_MAX);
    if (fillW > 0) {
      g.globalAlpha = low ? blink : 1;
      var gradSeg = hp >= 70 ? '#ffb348' : hp >= 40 ? '#ff7340' : '#df3c35';
      g.fillStyle = gradSeg; g.fillRect(21, 10, fillW, 8);
      g.fillStyle = hp >= 70 ? '#fff064' : '#ffe27a'; g.fillRect(21, 10, fillW, 2);
      g.globalAlpha = 1;
    }
    if (low) { g.strokeStyle = '#ff6b6b'; g.lineWidth = 1; g.strokeRect(19.5, 8.5, 69, 11); }
    drawTextShadow(g, hpTierLabel(hp), 93, 14, 10, low ? '#ff9a8c' : '#ffe8c8', 'left', true, '#21192e');

    // 年味值：小标签 + 6 位数字（12px），右对齐到暂停热区左侧；倍率 10px
    var scoreText = fmtScoreHud(stats.score);
    g.font = 'bold 12px ' + PAD;
    var sw = Math.ceil(g.measureText(scoreText).width);
    g.font = 'bold 9px ' + PAD;
    var lw2 = Math.ceil(g.measureText('年味值').width);
    var blockX = scoreRight - sw;
    g.fillStyle = 'rgba(8,5,12,0.6)';
    g.fillRect(blockX - lw2 - 12, 3, sw + lw2 + 14, 28);
    drawTextShadow(g, '年味值', blockX - 4, 11, 9, '#ffe8c8', 'right', true, '#21192e');
    drawTextShadow(g, scoreText, scoreRight, 11, 12, C.goldHi, 'right', true, '#21192e');
    var m = multFor(stats.combo);
    drawTextShadow(g, '倍率 ×' + m.toFixed(2), scoreRight, 25, 10, m > 1.0 ? '#fff5db' : '#ffe27a', 'right', true, '#21192e');
    g.textAlign = 'left'; g.textBaseline = 'middle';

    // 连击（≥5 显示；大字 20 + 发光描边 + 弹跳；10 连击起 combo_big 大爆炸）
    if (stats.combo >= 5) {
      var shake = comboShake * 3;
      var sx = Math.round((Math.random() - 0.5) * shake);
      var csc = 1 + comboPop * 0.30 + (comboFlash > 0.05 ? comboFlash * 0.14 : 0);
      var label = String(stats.combo);
      var cw = Math.round(label.length * 12.5);
      drawEffectsLayer(g, 3, nowMs);
      g.save();
      g.fillStyle = 'rgba(12,8,14,0.56)';
      g.fillRect(-4, 32, cw + 58, 32);
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.34 + comboPop * 0.30 + comboFlash * 0.45;
      g.drawImage(cvGlowGold, -22, 12, 148, 88);
      g.restore();
      g.translate(6 + sx, 51);
      g.scale(csc, csc);
      g.font = 'bold 20px ' + PAD;
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.lineWidth = 4; g.strokeStyle = comboFlash > 0.15 ? '#fff5db' : '#5a1414';
      g.strokeText(label, 0, 0);
      g.lineWidth = 2; g.strokeStyle = '#ff4d4d';
      g.strokeText(label, 0, 0);
      g.fillStyle = comboFlash > 0.2 ? '#fff5db' : (stats.combo >= 25 ? '#fff064' : C.goldHi);
      g.fillText(label, 0, 0);
      g.font = 'bold 10px ' + PAD;
      g.lineWidth = 3; g.strokeStyle = '#5a1414'; g.strokeText('连', cw + 3, 6);
      g.fillStyle = '#ffe27a'; g.fillText('连', cw + 3, 6);
      g.font = 'bold 10px ' + PAD;
      g.lineWidth = 3; g.strokeStyle = '#4a1212'; g.strokeText('×' + multFor(stats.combo).toFixed(2), cw + 3, -13);
      g.fillStyle = stats.combo >= 10 ? '#fff5db' : '#ffe27a';
      g.fillText('×' + multFor(stats.combo).toFixed(2), cw + 3, -13);
      g.restore();
      drawParticlesByTag(g, [6]);
    } else if (comboShake > 0.05 && nowMs - comboBreakAt < 450) {
      var sh = (Math.floor(nowMs / 40) % 2) ? -2 : 2;
      drawTextShadow(g, '断连', 6 + sh, 46, 11, '#ff8a6b', 'left', true, '#21192e');
    }

    // 暂停按钮：视觉 30×30 居中于 48×48+ 热区（对局中唯一菜单热区）
    var pcx = cr.pause.x + cr.pause.w / 2, pcy = cr.pause.y + cr.pause.h / 2;
    var pbox = 30;
    drawPill(g, Math.round(pcx - pbox / 2), Math.round(pcy - pbox / 2), pbox, pbox, 'rgba(14,9,18,0.84)', 'rgba(255,226,122,0.8)');
    g.fillStyle = '#fff5db';
    g.fillRect(Math.round(pcx - 6), Math.round(pcy - 8), 4, 16);
    g.fillRect(Math.round(pcx + 2), Math.round(pcy - 8), 4, 16);

    if (DEBUG) renderDebugPanel(g, nowMs);
  }
  function fmtScoreHud(score) {
    var n = Math.round(score);
    var s = String(n);
    while (s.length < 6) s = '0' + s;
    if (s.length > 6) return s;
    return s;
  }
  function drawMiniFlame(g, x, y, size, hp, nowMs) {
    if (hp <= 0) {
      g.fillStyle = '#5a4a48'; g.fillRect(x + 4, y + 6, 4, 6);
      return;
    }
    var lvl = hp >= 70 ? 3 : hp >= 40 ? 2 : 1;
    var f = Math.floor(nowMs / (lvl === 3 ? 110 : lvl === 2 ? 150 : 210)) % 3;
    g.fillStyle = '#df3c35';
    g.fillRect(x + 2, y + 4 - f, 8, size - 4 + f);
    g.fillStyle = '#ff7340';
    g.fillRect(x + 4, y + 6 - f, 4, size - 6 + f);
    if (lvl >= 2) {
      g.fillStyle = '#ffe27a';
      g.fillRect(x + 5, y + size - 5, 2, 3);
    }
    if (lvl === 3) {
      g.fillStyle = '#ffb348';
      g.fillRect(x + 1, y + 7, 2, 4); g.fillRect(x + 9, y + 7, 2, 4);
    }
  }

  /* ---------- 暂停 / 恢复 / 熄火 / 结算 ---------- */
  function renderPaused(g, resuming) {
    var nowP = performance.now();
    var pf = resuming ? 1 : clamp((nowP - pauseShownPerf) / 160, 0, 1);
    g.fillStyle = resuming ? 'rgba(8,5,12,' + (0.72 * pf) + ')' : 'rgba(8,5,12,' + (0.80 * pf) + ')';
    g.fillRect(0, 0, W, H);
    if (resuming) {
      var left = Math.max(0, resumeAtPerf - nowP);
      var pulse = 0.5 + 0.5 * Math.sin(nowP / 90);
      g.strokeStyle = 'rgba(255,226,122,' + (0.4 + pulse * 0.5) + ')';
      g.lineWidth = 2;
      g.beginPath(); g.arc(135, 236, 26 + pulse * 6, 0, Math.PI * 2); g.stroke();
      drawTextShadow(g, '预备…', 135, 236, 18, C.goldHi, 'center', true, '#21192e');
      drawTextShadow(g, (left / 1000).toFixed(1) + 's', 135, 264, 10, '#ffe8c8', 'center', true, '#21192e');
      return;
    }
    var cr = controlRects();
    // 面板 74..338
    if (SPR.panel) {
      var p = SPR.panel;
      g.drawImage(p.img, 0, 0, p.fw, p.fh, 16, 74, 238, 264);
    } else {
      drawPill(g, 16, 74, 238, 264, 'rgba(26,16,22,0.94)', C.gold);
    }
    drawTextShadow(g, '歇口气', 135, 106, 22, C.goldHi, 'center', true, '#5a1414');
    drawTextShadow(g, '年味值 ' + fmtInt(stats.score), 135, 136, 11, C.bone, 'center', true, '#21192e');
    drawTextShadow(g, '最高连击 ' + stats.maxCombo + ' · 灶火 ' + hpTierLabel(stats.hp), 135, 153, 10, '#ffe8c8', 'center', true, '#21192e');
    var blink = 0.6 + 0.4 * Math.sin(nowP / 240);
    g.globalAlpha = blink;
    drawTextShadow(g, '轻点任意处继续', 135, 188, 14, C.bone, 'center', true, '#21192e');
    g.globalAlpha = 1;
    drawTextShadow(g, pauseReason === 'manual' ? '手动暂停' : '切后台 / 失焦自动暂停', 135, 208, 9, '#e8d2b8', 'center', false, '#21192e');
    var sec = sectionAt(pausedAtMs);
    drawTextShadow(g, '段落：' + (sec ? stampTextFor(sec) : '开灶') + ' · 已进行 ' + (pausedAtMs / 1000).toFixed(0) + 's', 135, 225, 10, '#ffe8c8', 'center', false, '#21192e');
    drawTextShadow(g, '蓝牙耳机有延迟？', 135, 252, 9, '#ffe8c8', 'center', false, '#21192e');
    drawTextShadow(g, '可用下方 − / + 手感校准（每次 10ms）', 135, 267, 9, '#ffe8c8', 'center', false, '#21192e');
    drawTextShadow(g, '切 = 轻点 · 串 = 按住 · 翻 = 滑一下', 135, 294, 10, '#ffe27a', 'center', true, '#21192e');

    // 重新开始（200×48，≥8 间距）
    var rr = cr.pauseRestart;
    drawAdditive(g, cvGlowWarm, rr.x + rr.w / 2 - 118, rr.y - 22, 236, 94, 0.15 + 0.05 * Math.sin(nowP / 400));
    drawPill(g, rr.x, rr.y, rr.w, rr.h, 'rgba(60,24,26,0.95)', '#ffb06a');
    drawTextShadow(g, '↻ 重新开始', rr.x + rr.w / 2, rr.y + rr.h / 2 + 1, 14, '#fff0e6', 'center', true, '#3a0e12');

    // 手感校准行：[− 48/51/60] [数值 64×48] [+ 48/51/60]
    var cm = cr.calMinus, cp = cr.calPlus, cvv = cr.calValue;
    drawCalBtn(g, cm, '−');
    drawCalBtn(g, cp, '+');
    drawPill(g, cvv.x, cvv.y + 4, cvv.w, cvv.h - 8, 'rgba(12,8,16,0.88)', 'rgba(255,226,122,0.55)');
    drawTextShadow(g, '校准', cvv.x + cvv.w / 2, cvv.y + 15, 9, '#ffe8c8', 'center', false, '#21192e');
    drawTextShadow(g, (calibMs > 0 ? '+' : '') + calibMs + 'ms', cvv.x + cvv.w / 2, cvv.y + cvv.h / 2 + 8, 13, C.goldHi, 'center', true, '#21192e');

    drawMuteButton(g, cr.pauseMute);
    if (DEBUG) renderDebugPanel(g, nowP);
  }
  function drawCalBtn(g, rect, label) {
    var bw = 48, bh = 48;
    var bx = Math.round(rect.x + (rect.w - bw) / 2), by = Math.round(rect.y + (rect.h - bh) / 2);
    drawPill(g, bx, by, bw, bh, 'rgba(18,12,20,0.95)', '#ffd76a');
    drawTextShadow(g, label, bx + bw / 2, by + bh / 2 + 1, 22, C.goldHi, 'center', true, '#21192e');
  }

  function renderStoveOut(g, nowP) {
    var t = nowP - stoveoutAtPerf;
    drawAdditive(g, cvGlowRed, 135 - 100, H - 128, 200, 110, Math.max(0, 0.8 - t / 620), 'lighter');
    var dark = clamp(t / 900, 0, 1) * 0.55;
    g.fillStyle = 'rgba(8,5,10,' + dark + ')';
    g.fillRect(0, 0, W, H);
    drawEffectsLayer(g, 2, stoveoutSongMs);
    drawEffectsLayer(g, 4, stoveoutSongMs);
    drawParticlesByTag(g, [1, 2, 7, 10]);
    var yc = Math.round(Math.max(190, H / 2 - 52));
    g.globalAlpha = clamp(1 - t / 1400, 0.2, 1);
    drawAdditive(g, cvGlowRed, 135 - 80, yc - 34, 160, 70, 0.35 * clamp(1 - t / 1200, 0, 1) + 0.1, 'lighter');
    drawTextShadow(g, '熄火', 135, yc, 34, '#ff8a6b', 'center', true, '#21192e');
    drawTextShadow(g, '提前打烊', 135, yc + 40, 16, '#ffe0d4', 'center', true, '#21192e');
    drawTextShadow(g, '灶火熄灭 · 剩余音符作废', 135, yc + 66, 10, '#ffe8c8', 'center', true, '#21192e');
    g.globalAlpha = 1;
  }

  function splitSubtitle(sub) {
    var txt = String(sub || '').trim();
    var parts = txt.split('·');
    if (parts.length >= 2) {
      var a = parts[0].trim(), b = parts.slice(1).join('·').trim();
      if (a && b) return [a, b];
    }
    if (txt.length > 6) {
      var half = Math.ceil(txt.length / 2);
      return [txt.slice(0, half), txt.slice(half)];
    }
    return [txt, ''];
  }

  function renderResult(g) {
    var nowP = performance.now();
    var r = resultObj;
    if (!r) { g.fillStyle = '#140c0a'; g.fillRect(0, 0, W, H); return; }
    var cr = controlRects();
    // 背景：动态/静态 bg_stage 三段切片铺满动态高度 + 压暗
    drawStageBackdrop(g, SPR.bgStageAnim, SPR.bgStage, fallbackBgStage, nowP);
    if (!drawLoopStrip(g, SPR.stars, nowP, 0, 0, W, 64, 0.75, true, 0)) { /* 可选星点 */ }
    g.fillStyle = r.grade === 'S' || r.grade === 'A' ? 'rgba(24,12,10,0.44)' : 'rgba(14,10,16,0.52)';
    g.fillRect(0, 0, W, H);
    if (transFlash > 0.01) {
      g.save(); g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(255,242,214,' + (transFlash * 0.62) + ')';
      g.fillRect(0, 0, W, H);
      g.restore();
    }
    // 明亮氛围：S/A 金红暖光 + 边缘光
    if (r.grade === 'S' || r.grade === 'A') {
      drawAdditive(g, cvGlowWarm, -30, -40, 210, 210, 0.38 + 0.10 * Math.sin(nowP / 260));
      drawAdditive(g, cvGlowGold, 160, -10, 150, 150, 0.36);
      drawAdditive(g, cvEdgeGlow, 0, 0, W, H, 0.22 + 0.10 * Math.sin(nowP / 300), 'lighter');
      g.save(); g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(255,190,100,0.06)'; g.fillRect(0, 0, W, H);
      g.restore();
    } else {
      drawAdditive(g, cvGlowWarm, 15, 30, 240, 150, 0.12);
    }
    // 顶部：阿椒 + 评级印章
    if (r.grade === 'S' || r.grade === 'A') drawChef(g, 8, 4, nowP, 'cheer');
    else if (r.grade === 'C') drawChef(g, 8, 4, nowP, 'miss');
    else drawChef(g, 8, 4, nowP, 'idle');

    var rAge = nowP - resultAtPerf;
    var rankPop = 1 + Math.max(0, 1 - rAge / 340) * 0.55;
    drawAdditive(g, cvGlowGold, 198 - 22, 6 - 22, 104, 104, 0.34 + 0.16 * Math.sin(nowP / 240));
    var rank = SPR.ranks[r.grade];
    g.save();
    g.translate(228, 36);
    g.scale(rankPop, rankPop);
    if (rank) {
      g.drawImage(rank.img, 0, 0, rank.fw, rank.fh, -30, -30, 60, 60);
    } else {
      var col = GRADE_COLOR[r.grade];
      drawPill(g, -28, -28, 56, 54, 'rgba(20,12,16,0.9)', col);
      g.strokeStyle = col; g.lineWidth = 2; g.strokeRect(-22.5, -22.5, 45, 43);
      drawTextShadow(g, r.grade, 0, 1, r.grade === 'B+' ? 22 : 28, col, 'center', true, '#21192e');
    }
    g.restore();
    if (r.grade === 'S' || r.grade === 'A') {
      var rk = clamp(rAge / 700, 0, 1);
      if (rk < 1) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = (1 - rk) * 0.8;
        g.strokeStyle = GRADE_COLOR[r.grade]; g.lineWidth = 2;
        var rr = 24 + rk * 46;
        g.strokeRect(228 - rr, 36 - rr * 0.82, rr * 2, rr * 1.64);
        g.restore();
      }
    }
    // 标题区胶囊 + 评级标题 + 两行副标题（10px）
    drawPill(g, 104, 6, 94, 68, 'rgba(12,8,14,0.62)', 'rgba(255,226,122,0.45)');
    drawTextShadow(g, r.stoveOut ? '打烊' : '收工！', 151, 21, 16, C.goldHi, 'center', true, '#5a1414');
    var subLines = splitSubtitle(r.subtitle);
    var subCol = r.grade === 'C' ? '#ffc0b4' : C.bone;
    drawTextShadow(g, subLines[0], 151, 42, 10, subCol, 'center', true, '#21192e');
    if (subLines[1]) drawTextShadow(g, subLines[1], 151, 56, 10, subCol, 'center', true, '#21192e');
    if (r.subtitle2) drawTextShadow(g, r.subtitle2, 151, 68, 8, '#ffe8c8', 'center', false, '#21192e');

    // 结算页九大碗展示：S/A 在信息面板后以低透明度展示大拼盘（不遮挡数字/按钮）
    var showSpread = (r.grade === 'S' || r.grade === 'A') && !r.stoveOut && !!SPR.spread;
    if (showSpread) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.22 + 0.08 * Math.sin(nowP / 320);
      g.drawImage(cvGlowWarm, 10, 110, 250, 200);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 0.78;
      g.drawImage(SPR.spread.img, 0, 0, SPR.spread.fw, SPR.spread.fh, 0, 132, 270, 180);
      g.restore();
    }
    // 信息区深色半透明底板（y 94..326；底部为按钮/页脚/九碗图标留出空间）
    g.fillStyle = showSpread ? 'rgba(12,8,14,0.58)' : 'rgba(12,8,14,0.52)';
    g.fillRect(0, 94, W, 232);
    g.fillStyle = 'rgba(255,226,122,0.4)'; g.fillRect(0, 94, W, 1);
    // S/A 含拼盘背景时，为关键信息再加深色小底衬（拼盘只在四周/间隙作氛围展示，不干扰读数）
    if (showSpread) {
      g.fillStyle = 'rgba(10,7,14,0.52)';
      g.fillRect(8, 132, 254, 44);       // 年味值 / 本机最高 / 下一档
      g.fillStyle = 'rgba(255,226,122,0.32)';
      g.fillRect(8, 132, 254, 1); g.fillRect(8, 176, 254, 1);
      drawPill(g, 12, 172, 246, 102, 'rgba(10,7,14,0.62)', 'rgba(255,226,122,0.35)'); // 统计 2×3 行
      drawPill(g, 52, 304, 166, 15, 'rgba(10,7,14,0.5)', null); // 评分行
    }

    // 年味值（滚动累加）
    var rollP = clamp(rAge / 780, 0, 1);
    var rollE = 1 - Math.pow(1 - rollP, 3);
    var shownScore = Math.round(r.score * rollE);
    drawTextShadow(g, '年味值', W / 2, 103, 10, '#ffe8c8', 'center', true, '#21192e');
    drawAdditive(g, cvGlowGold, W / 2 - 84, 100, 168, 48, 0.18 + 0.12 * Math.sin(nowP / 260));
    drawTextShadow(g, fmtInt(shownScore), W / 2, 121, 21, C.goldHi, 'center', true, '#5a1414');
    // 本机最高 + 新纪录
    var bestLine = r.hasBest ? ('本机最高 ' + fmtInt(r.best.score)) : '首次开灶';
    drawTextShadow(g, bestLine, W / 2 - (r.isNew ? 32 : 0), 141, 10, '#ffe8c8', 'center', true, '#21192e');
    if (r.isNew) {
      var bl = 0.55 + 0.45 * Math.sin(nowP / 160);
      g.globalAlpha = bl;
      drawTextShadow(g, '新纪录！', W / 2 + 50, 141, 10, C.goldHi, 'center', true, '#5a1414');
      g.globalAlpha = 1;
    }
    // 离下一档（10px）
    if (r.next) {
      var nt = '再拿 ' + fmtInt(r.diff) + ' 年味值 → 升 ' + r.next.grade;
      if (r.stoveOut) nt = '再拿 ' + fmtInt(r.diff) + ' → ' + r.next.grade + '（先别熄火）';
      drawTextShadow(g, nt, W / 2, 156, 10, C.gold, 'center', true, '#21192e');
    } else {
      drawTextShadow(g, r.stoveOut ? '原本可达 S 线 · 下次别熄火！' : '已达最高评级 S · 开启九大碗烟花！', W / 2, 156, 10, C.goldHi, 'center', true, '#21192e');
    }
    // 分隔线
    g.fillStyle = 'rgba(255,179,72,0.6)'; g.fillRect(20, 167, 230, 1);

    // 统计 2 列 × 3 行（标签 10px / 数值 12px）
    var rows = [
      ['最高连击', String(r.maxCombo), '天衣无缝', String(r.perfect)],
      ['巴适', String(r.great), '要得', String(r.good)],
      ['漏了', String(r.miss), '达成率', r.acc + '%']
    ];
    for (var i = 0; i < 3; i++) {
      var y = 184 + i * 22;
      drawTextShadow(g, rows[i][0], 26, y, 10, '#ffe8c8', 'left', false, '#21192e');
      drawTextShadow(g, rows[i][1], 130, y, 12, i === 2 && r.miss > 0 ? '#ffb0a4' : C.bone, 'right', true, '#21192e');
      drawTextShadow(g, rows[i][2], 148, y, 10, '#ffe8c8', 'left', false, '#21192e');
      drawTextShadow(g, rows[i][3], 244, y, 12, i === 2 ? C.goldHi : C.bone, 'right', true, '#21192e');
    }
    // 灶火终值
    var hpCol = r.stoveOut ? '#ff9a8c' : r.hp >= 70 ? C.goldHi : r.hp >= 40 ? C.gold : '#ffc0b4';
    var hpLine = r.stoveOut ? '灶火 0 · 熄火 · 提前打烊' : ('灶火 ' + r.hp + '（' + r.hpTier + '） · 无熄火');
    drawTextShadow(g, hpLine, W / 2, 250, 10, hpCol, 'center', true, '#21192e');
    if (r.firstRun) drawTextShadow(g, '首局保底已生效 · 下一局起正常判定', W / 2, 265, 9, '#c8f5e2', 'center', false, '#21192e');
    drawTextShadow(g, '评分 ' + fmtInt(r.score) + ' / 理论满分 ' + fmtInt(r.refMax), W / 2, 312, 9, '#ffe8c8', 'center', false, '#21192e');

    // 结算装饰/烟花层 + 彩带/金币/金雨粒子
    drawEffectsLayer(g, 4, nowP);
    drawParticlesByTag(g, [6, 7, 8, 9, 10]);

    // 九大碗小图标行（9 碗，按可用空隙自适应尺寸）+ 满屏延伸页脚
    var gapTop = 330, gapBot = cr.resultAgain.y - 8;
    var gapH = gapBot - gapTop;
    var rowBottom = gapTop;
    if (SPR.bowls && SPR.bowls.length >= 9 && gapH >= 22) {
      var bowlSz = gapH >= 84 ? 30 : Math.min(28, gapH - 4);
      var gapX = Math.max(1, Math.floor((W - 12 - bowlSz * SPR.bowls.length) / (SPR.bowls.length - 1)));
      var totalW = bowlSz * SPR.bowls.length + gapX * (SPR.bowls.length - 1);
      var bx0 = Math.round((W - totalW) / 2);
      var bowlY = gapTop + 2;
      drawAdditive(g, cvGlowGold, bx0 - 16, bowlY - 8, totalW + 32, bowlSz + 16, 0.20 + 0.08 * Math.sin(nowP / 340));
      for (var bi = 0; bi < SPR.bowls.length; bi++) {
        var bs = SPR.bowls[bi];
        g.drawImage(bs.img, 0, 0, bs.fw, bs.fh, bx0 + bi * (bowlSz + gapX), bowlY + (bi % 2 ? 1 : 0), bowlSz, bowlSz);
      }
      rowBottom = bowlY + bowlSz;
    }
    var footerTop = rowBottom + (rowBottom > gapTop ? 6 : 0);
    if (gapBot - footerTop >= 26) {
      var mid = Math.round((footerTop + gapBot) / 2);
      drawAdditive(g, cvEdgeGlow, 0, mid - 40, W, 80, 0.22 + 0.10 * Math.sin(nowP / 280), 'lighter');
      drawTextShadow(g, '九大碗开席 · 阿椒的灶房交响', W / 2, mid - 8, 11, C.goldHi, 'center', true, '#5a1414');
      drawTextShadow(g, '轻点任意处 · 再来一局', W / 2, mid + 10, 9, '#ffe8c8', 'center', false, '#21192e');
    }

    // 防误触（0.35s）与按钮
    var guardLeft = Math.max(0, 350 - (nowP - resultAtPerf));
    var press = Math.max(0, 1 - (nowP - uiPressT) / 150);
    drawResultButton(g, cr.resultAgain.x, cr.resultAgain.y, cr.resultAgain.w, cr.resultAgain.h, guardLeft > 0, press, guardLeft);

    // 底部行：回到标题（96×48+）+ 静音（48×48+）
    var br = cr.resultBack;
    drawPill(g, br.x, br.y + Math.round((br.h - 34) / 2), br.w, 34, 'rgba(12,8,16,0.72)', 'rgba(255,226,122,0.55)');
    drawTextShadow(g, '回到标题', br.x + br.w / 2, br.y + br.h / 2 + 1, 11, '#ffe8c8', 'center', true, '#21192e');
    drawMuteButton(g, cr.resultMute);

    if (DEBUG) renderDebugPanel(g, nowP);
  }

  function drawResultButton(g, x, y, w, h, dim, press, guardLeft) {
    drawAdditive(g, cvGlowWarm, x + w / 2 - 112, y - 28, 224, 110, dim ? 0.08 : 0.26 + 0.08 * Math.sin(performance.now() / 220));
    g.save();
    g.translate(x + w / 2, y + h / 2);
    var sc = 1 + 0.012 * Math.sin(performance.now() / 300) - (press || 0) * 0.05;
    g.scale(sc, sc);
    g.translate(-(x + w / 2), -(y + h / 2));
    g.globalAlpha = dim ? 0.55 : 1;
    if (SPR.button) {
      var b = SPR.button;
      var f = dim ? 1 : 0;
      if (b.frames > 1) g.drawImage(b.img, f * b.fw, 0, b.fw, b.fh, x, y, w, h);
      else g.drawImage(b.img, 0, 0, b.fw, b.fh, x, y, w, h);
    } else {
      drawPill(g, x, y, w, h, 'rgba(130,30,28,0.95)', C.goldHi);
      g.fillStyle = C.gold; g.fillRect(x + 2, y + 2, w - 4, 2); g.fillRect(x + 2, y + h - 4, w - 4, 2);
    }
    drawTextShadow(g, '再 来 一 局', x + w / 2, y + h / 2 + 1, 17, C.goldHi, 'center', true, '#5a1414');
    g.globalAlpha = 1;
    g.restore();
    if (dim && guardLeft > 0) {
      // 0.35s 防误触进度条
      var pr = clamp(1 - guardLeft / 350, 0, 1);
      g.fillStyle = 'rgba(12,8,16,0.6)';
      g.fillRect(x + 10, y + h - 5, w - 20, 3);
      g.fillStyle = '#ffe27a';
      g.fillRect(x + 10, y + h - 5, Math.round((w - 20) * pr), 3);
    }
  }

  function renderDebugPanel(g, nowMs) {
    var lines = [];
    var fps = shell ? shell.perf.fps : 0;
    lines.push('t=' + (nowMs / 1000).toFixed(2) + 's b=' + ((nowMs - (chart ? chart.offsetMs : 0)) / (chart ? chart.spbMs : 1)).toFixed(1) + ' ' + fps + 'fps');
    lines.push('dja ' + (chart ? chart.refMax : '?') + ' R=' + (resultObj ? resultObj.acc : (chart && chart.refMax ? Math.round(stats.score / chart.refMax * 1000) / 10 : 0)) + '%');
    lines.push('score ' + Math.round(stats.score) + ' combo ' + stats.combo + ' hp ' + Math.round(stats.hp));
    lines.push('P' + stats.perfect + ' G' + stats.great + ' O' + stats.good + ' M' + stats.miss + ' cell' + stats.cells + ' emp' + stats.empty);
    lines.push('Δ ' + stats.deltas.slice(-5).map(function (v) { return (v > 0 ? '+' : '') + v; }).join(' '));
    if (chart) lines.push('sec ' + (sectionAt(nowMs) || {}).id + ' notes ' + chart.notes.length + ' calib ' + calibMs);
    var h = lines.length * 9 + 8;
    g.fillStyle = 'rgba(8,6,12,0.78)'; g.fillRect(3, PLAY_TOP + 2, 196, h);
    g.strokeStyle = 'rgba(255,226,122,0.35)'; g.lineWidth = 1; g.strokeRect(3.5, PLAY_TOP + 2.5, 195, h - 1);
    for (var i = 0; i < lines.length; i++) {
      drawText(g, lines[i], 7, PLAY_TOP + 10 + i * 9, 7, i === 0 ? C.goldHi : '#c9e6d8', 'left', false);
    }
  }

  /* ===================== 13. 主 update / render ===================== */
  function update(dt, ts) {
    var perfNow = performance.now();
    if (state !== 'paused') spawnBudget = 40; // 单帧粒子生成预算（≤40）
    if (state === 'title') {
      updateFx(dt);
      titleFxTimer -= dt * 1000;
      if (titleFxTimer <= 0) {
        titleFxTimer = 165;
        if (countTag(7) < 40) {
          spawnParticle(Math.random() * W, -4, (Math.random() - 0.5) * 16, 24 + Math.random() * 26, 10, 3.4 + Math.random() * 1.6,
            Math.random() < 0.4 ? 3 : 2, randColor(CONFETTI_COLORS), 7);
        }
        if (Math.random() < 0.6 && countTag(9) < 16) {
          spawnParticle(Math.random() * W, 40 + Math.random() * Math.max(40, H - 80), (Math.random() - 0.5) * 10, -8 - Math.random() * 10, 0, 1.3 + Math.random() * 0.9,
            2, Math.random() < 0.5 ? '#ffe27a' : '#fff5db', 9);
        }
      }
      titleFwTimer -= dt * 1000;
      if (titleFwTimer <= 0) {
        titleFwTimer = 1200 + Math.random() * 900;
        spawnFirework(36 + Math.random() * 198, 40 + Math.random() * 86);
      }
      if (Math.random() < 0.018) getEffect('festival_stars', 30 + Math.random() * 210, 30 + Math.random() * Math.max(60, H - 120), 1.6, { layer: 4, alpha: 0.85, loop: true, dur: 1.0, fps: 16 });
      if (Math.random() < 0.006) getEffect('rainbow', 40 + Math.random() * 190, 90 + Math.random() * Math.max(80, H * 0.35), 1.3, { layer: 0, alpha: 0.55, loop: true, dur: 1.2, fps: 16 });
      return;
    }
    if (state === 'loading') {
      updateFx(dt);
      return;
    }
    if (state === 'paused') {
      return; // 冻结所有计时（含特效、长按、统计）
    }
    if (state === 'resuming') {
      if (perfNow >= resumeAtPerf) finishResume();
      return;
    }
    if (state === 'stoveout') {
      updateFx(dt);
      if (perfNow - stoveoutAtPerf >= 1200) finishGame(true);
      return;
    }
    if (state === 'result') {
      updateFx(dt);
      var rt = perfNow - resultAtPerf;
      while (resultFxFired < resultFxPlan.length && rt >= resultFxPlan[resultFxFired].at) {
        var fxp = resultFxPlan[resultFxFired++];
        if (fxp.kind === 'firework') { spawnFirework(fxp.x, Math.round(fxp.y + (H - BASE_H) * 0.16)); playSfx('firework', 0.65); }
        else if (fxp.kind === 'confetti') { spawnConfetti(64, Math.round(H * 0.24), 22, 3.0); spawnConfetti(206, Math.round(H * 0.22), 22, 3.0); }
        else if (fxp.kind === 'goldrain') { spawnGoldRain(20); }
        else if (fxp.kind === 'coins') { spawnCoins(135, Math.round(H * 0.62), 8); }
      }
      // 结算页持续金雨/彩带氛围（S/A）
      if (resultObj && (resultObj.grade === 'S' || resultObj.grade === 'A') && !resultObj.stoveOut) {
        if (countTag(9) < 22 && Math.random() < 0.12) spawnGoldRain(2);
        if (countTag(7) < 20 && Math.random() < 0.08) spawnConfetti(Math.random() * W, 70, 2, 2.4);
      }
      return;
    }
    if (state === 'playing') {
      var nowMs = nowSongMs();
      if (nowMs >= 0) lastSongMs = nowMs;
      updatePlay(nowMs, dt);
      updateFx(dt);
      updateChef(state === 'playing' ? nowMs : lastSongMs);
    }
  }

  function render(g) {
    g.imageSmoothingEnabled = false;
    g.globalAlpha = 1;
    if (state === 'title' || state === 'loading') {
      renderTitle(g);
      return;
    }
    if (state === 'result') {
      renderResult(g);
      return;
    }
    var nowMs = state === 'stoveout' ? stoveoutSongMs : (state === 'paused' || state === 'resuming') ? pausedAtMs : nowSongMs();
    if (nowMs < 0) nowMs = 0;
    // 熄火：画面轻微 2px 下沉 + 压暗
    var sink = state === 'stoveout' ? Math.min(2, (performance.now() - stoveoutAtPerf) / 300 * 2) : 0;
    var shx = 0, shy = 0;
    if (state === 'playing' && screenShake > 0.02) {
      shx = Math.round((Math.random() - 0.5) * 2.6 * screenShake);
      shy = Math.round((Math.random() - 0.5) * 2.6 * screenShake);
    }
    g.save();
    g.translate(shx, Math.round(sink) + shy);
    renderPlayfield(g, nowMs, { frozen: state === 'stoveout' });
    g.restore();
    // 熄火后压暗（renderPlayfield 画完整场景，这里叠暗 + 熄火文字）
    if (state === 'stoveout') {
      renderStoveOut(g, performance.now());
    } else if (state === 'paused' || state === 'resuming') {
      renderPaused(g, state === 'resuming');
    }
  }

  /* ===================== 14. 初始化 / 调试接口 ===================== */
  function onResize(sh) {
    var nh = sh.H || sh.logicalH || 480;
    if (nh === H && layoutReady) return;
    applyLayout(nh);
    layoutReady = true;
    buildFallbackBackgrounds();
    buildGlowSprites();
    if (ctx) ctx.imageSmoothingEnabled = false;
  }

  function init(sh) {
    shell = sh;
    ctx = sh.ctx;
    applyLayout(sh.H || 480);
    layoutReady = true;
    loadStore();
    calibMs = store.calib || 0;
    audio = new window.V2Audio();
    audio.setMuted(store.muted);
    loadStoreAfterAudio();
    // 谱面（build 内联；缺失时用内置占位谱）
    var rawChart = A.beatmap;
    var placeholder = false;
    if (!rawChart || !rawChart.notes || !rawChart.notes.length) {
      rawChart = makePlaceholderBeatmap(128, 85700);
      placeholder = true;
      console.log('[LW2] no beatmap embedded, using placeholder chart');
    }
    chart = normalizeBeatmap(rawChart);
    chart.placeholder = placeholder;
    // 优先使用谱面时长；若音频时长不同，运行时再更新
    if (rawChart && (rawChart.durationMs != null || rawChart.duration != null)) chart.durationFromBeatmap = true;
    buildFallbackBackgrounds();
    buildGlowSprites();
    refreshSprites();
    if (V2A) {
      V2A.ready(function () {
        refreshSprites();
        if (DEBUG) console.log('[LW2] assets ready; missing=' + V2A.expectedMissing().join(','));
      });
    }
    // 输入事件由 shell 通过 game.onDown / onMove / onUp 转发（勿重复订阅）
    window.addEventListener('keydown', function (e) {
      var k = e.key.toLowerCase();
      if (k === 'f') { sh.setFpsVisible(!sh._fpsOn); sh._fpsOn = !sh._fpsOn; }
      if (k === 'p' && state === 'playing') pauseGame(false, 'manual');
      else if (k === 'p' && state === 'paused') resumeGame();
    });
    installDebugApi();
  }
  function loadStoreAfterAudio() {
    if (audio) audio.setMuted(store.muted);
  }

  function installDebugApi() {
    var api = {
      get state() { return state; },
      get score() { return Math.round(stats.score); },
      get scoreExact() { return stats.score; },
      get combo() { return stats.combo; },
      get maxCombo() { return stats.maxCombo; },
      get hp() { return Math.round(stats.hp * 100) / 100; },
      get time() { return (state === 'paused' || state === 'resuming' || state === 'stoveout' ? pausedAtMs || stoveoutSongMs : nowSongMs()) / 1000; },
      get timeMs() { return state === 'paused' || state === 'resuming' ? pausedAtMs : state === 'stoveout' ? stoveoutSongMs : nowSongMs(); },
      get judge() {
        return { perfect: stats.perfect, great: stats.great, good: stats.good, miss: stats.miss,
          tianyi: stats.perfect, bashi: stats.great, yaode: stats.good, loule: stats.miss,
          cells: stats.cells, empty: stats.empty, judged: stats.judged };
      },
      get lastDeltas() { return stats.deltas.slice(); },
      get grade() { return resultObj ? resultObj.grade : ''; },
      get best() { return store.hasBest ? { score: store.best.score, grade: store.best.grade, maxCombo: store.best.maxCombo, acc: store.best.acc } : null; },
      get audioReady() { return !!loadInfo.audioReady; },
      get audio() { return audio ? audio.debug() : null; },
      get clockMode() { return clockMode; },
      get durationMs() { return playDurationMs(); },
      get refMax() { return chart ? chart.refMax : 0; },
      get thresholds() { return chart ? chart.thresholds : null; },
      get bpm() { return chart ? chart.bpm : 128; },
      get section() { var s = sectionAt(this.timeMs); return s ? { id: s.id, name: s.name, startMs: s.startMs, endMs: s.endMs } : null; },
      get beat() { return chart ? (this.timeMs - chart.offsetMs) / chart.spbMs : 0; },
      get multiplier() { return multFor(stats.combo); },
      get firstRun() { return firstRun; },
      get played() { return store.played; },
      get stoveOut() { return !!stats.stoveOut; },
      get muted() { return store.muted; },
      get calibMs() { return calibMs; },
      get hold() { return activeHold && activeHold.note ? { index: activeHold.note.idx, cellsDone: activeHold.cellsDone, cells: activeHold.note.cells, endMs: activeHold.note.endMs, state: activeHold.note.state } : null; },
      get pendingFlip() { return pendingFlip && pendingFlip.note ? { index: pendingFlip.note.idx, expired: !!pendingFlip.expired } : null; },
      get result() { return resultObj; },
      get perf() { return shell ? shell.perf : null; },
      get scale() { return shell ? shell.getScale() : 1; },
      get spreadAlpha() { return dropSpreadAlpha(this.timeMs); },
      get layout() { return { W: W, H: H, baseH: BASE_H, hitY: HIT_Y, boardBottom: BOARD_BOTTOM, bottomH: BOTTOM_H, scale: shell ? shell.getScale() : 1, pixelRatio: (shell && shell.pixelScale) || 1, backingW: shell ? shell.canvas.width : W, backingH: shell ? shell.canvas.height : H, landscape: !!(shell && shell.landscape), controls: controlRects() }; },
      get chartInfo() { return chart ? { bpm: chart.bpm, offsetMs: chart.offsetMs, durationMs: chart.durationMs, spbMs: chart.spbMs, timeMode: chart.timeMode, sections: chart.sections, analysis: chart.analysis, placeholder: !!chart.placeholder } : null; },
      get assets() {
        return {
          music: A.music ? { name: A.music.name, fallback: !!A.music.fallback, bytes: A.music.bytes } : null,
          beatmap: !!(A.beatmap && A.beatmap.notes),
          imageCount: Object.keys(A.images || {}).length,
          metaCount: Object.keys(A.meta || {}).length,
          sfxCount: Object.keys(A.sfx || {}).length,
          missing: V2A ? V2A.expectedMissing() : [],
          loadInfo: { err: loadInfo.err, sfx: loadInfo.sfx ? { loaded: loadInfo.sfx.loaded, missing: loadInfo.sfx.missing, failed: loadInfo.sfx.failed } : null }
        };
      },
      getState: function () {
        var sec = sectionAt(this.timeMs);
        return {
          state: state, time: this.time, timeMs: this.timeMs, durationMs: this.durationMs,
          score: this.score, scoreExact: stats.score, combo: stats.combo, maxCombo: stats.maxCombo,
          hp: this.hp, multiplier: this.multiplier, beat: this.beat,
          judge: this.judge, lastDeltas: this.lastDeltas,
          grade: this.grade, best: this.best, audioReady: this.audioReady, clockMode: clockMode,
          section: sec ? { id: sec.id, name: sec.name } : null,
          firstRun: firstRun, played: store.played, stoveOut: !!stats.stoveOut,
          muted: store.muted, calibMs: calibMs,
          hold: this.hold, pendingFlip: this.pendingFlip,
          notesCount: notes.length, judgedCount: stats.judged,
          result: resultObj, refMax: this.refMax, thresholds: this.thresholds,
          chart: this.chartInfo, audio: this.audio, perf: this.perf, scale: this.scale, layout: this.layout,
          spreadAlpha: dropSpreadAlpha(this.timeMs),
          assets: this.assets, pauseReason: pauseReason, errLog: loadInfo.err ? [loadInfo.err] : []
        };
      },
      notes: function () {
        return notes.map(function (n) {
          return { i: n.idx, id: n.id, t: n.tMs, beat: n.beat, type: n.type, item: n.item, lane: n.lane, end: n.endMs, cells: n.cells, state: n.state, result: n.result, headGrade: n.headGrade, tailGrade: n.tailGrade, deltaHead: n.deltaHead, tailDelta: n.tailDelta };
        });
      },
      nextCue: function () {
        var nowMs = state === 'paused' || state === 'resuming' ? pausedAtMs : state === 'stoveout' ? stoveoutSongMs : nowSongMs();
        for (var i = 0; i < notes.length; i++) {
          var n = notes[i];
          if (n.state === 'pending') return { index: n.idx, t: n.tMs, lane: n.lane, type: n.type, item: n.item, dt: n.tMs - nowMs };
        }
        return null;
      },
      pendingList: function () {
        var out = [];
        for (var i = 0; i < notes.length; i++) if (notes[i].state === 'pending') out.push({ index: notes[i].idx, t: notes[i].tMs, lane: notes[i].lane, type: notes[i].type, item: notes[i].item, durMs: notes[i].durMs, cells: notes[i].cells, endMs: notes[i].endMs });
        return out;
      },
      setCalib: function (ms) { calibMs = clamp(+ms || 0, -120, 120); },
      debugSetHp: function (v) { stats.hp = clamp(+v || 0, 0, HP_MAX); },
      debugSetScore: function (v) { stats.score = Math.max(0, +v || 0); },
      debugFinish: function () { finishGame(false); },
      debugGradeFor: function (score, stoveOut) { return gradeForScore(+score || 0, !!stoveOut); },
      debugNextTier: function (score) { return nextTierFor(+score || 0); },
      debugWin: function () { return { win: WIN, missMs: MISS_MS, cutMs: CUT_MS, flipDist: FLIP_DIST, flipMaxMs: FLIP_MAX_MS, holdAutoMs: HOLD_AUTO_MS, base: BASE, tail: TAIL, cell: CELL_SCORE }; },
      /* ---- 测试专用：不经过 DOM/真实时钟，直接走同一状态机（仍用相同的判定函数） ---- */
      debugSeek: function (ms, opts) {
        opts = opts || {};
        if (!chart) return false;
        resetRound(opts.firstRun != null ? !!opts.firstRun : false);
        for (var i = 0; i < notes.length; i++) {
          if (notes[i].tMs < ms - 80) notes[i].state = 'skipped';
        }
        var seekSec = sectionAt(ms);
        if (seekSec) lastSectionIdx = chart.sections.indexOf(seekSec);
        state = 'playing';
        pauseReason = '';
        if (clockMode === 'audio' && audio && audio.ctx && audio.buffer) {
          audio.stop();
          audio.play(Math.max(0, ms) / 1000).catch(function () { useFallbackClock(); fallbackStart = performance.now() - ms; });
        } else {
          clockMode = 'fallback';
          fallbackStart = performance.now() - ms;
        }
        return true;
      },
      debugPressNote: function (index, deltaMs, opts) {
        opts = opts || {};
        var n = notes[index];
        if (!n || n.state !== 'pending') return { ok: false, reason: n ? n.state : 'no-note' };
        var tp = n.tMs + (+deltaMs || 0) - calibMs;
        // 走真实 pressAt（使用 tp 作为歌曲时间）
        pressAt(135, 300, tp + calibMs, 7001, performance.now());
        if (opts.swipe) {
          moveAt(135 + (opts.swipeDist != null ? +opts.swipeDist : 40), 300, performance.now() + (opts.swipeMs != null ? +opts.swipeMs : 80), 7001);
        }
        if (opts.up && activeHold && activeHold.note === n) {
          upAt(n.endMs + (+opts.releaseDeltaMs || 0), performance.now() + 100, 7001);
        } else if (opts.tapUp) {
          upAt(tp + calibMs, performance.now() + 30, 7001);
        }
        return { ok: true, state: n.state, result: n.result, headGrade: n.headGrade, tailGrade: n.tailGrade, deltaHead: n.deltaHead, tailDelta: n.tailDelta };
      },
      debugUpAt: function (deltaFromEndMs) {
        if (!activeHold || !activeHold.note) return { ok: false };
        var n = activeHold.note;
        upAt(n.endMs + (+deltaFromEndMs || 0), performance.now() + 100, activeHold.pointerId);
        return { ok: true, state: n.state, tailGrade: n.tailGrade, tailDelta: n.tailDelta };
      },
      debugReleaseNow: function () {
        if (!activeHold || !activeHold.note) return { ok: false };
        upAt(nowSongMs() + calibMs, performance.now(), activeHold.pointerId);
        return { ok: true };
      },
      clearStorage: function () {
        try { localStorage.removeItem(KEY_BEST); localStorage.removeItem(KEY_PLAYED); localStorage.removeItem(KEY_MUTED); localStorage.removeItem(KEY_CALIB); } catch (e) {}
        store.best = { score: 0, grade: '', maxCombo: 0, acc: 0 }; store.hasBest = false; store.played = false; store.muted = false; store.calib = 0; calibMs = 0;
        loadStoreAfterAudio();
      }
    };
    window.__LW2 = api;
    window.__V2_DEBUG = api; // 兼容阶段1测试命名
  }

  window.addEventListener('load', function () {
    var sh = window.__createV2Shell();
    sh.setGame({
      init: init, update: update, render: render, onResize: onResize, shouldThrottle: shouldThrottle,
      onDown: onDown, onMove: onMove, onUp: onUp, onInterrupt: onInterrupt
    });
    window.__V2_SHELL = sh;
    sh.start();
  });
})();
