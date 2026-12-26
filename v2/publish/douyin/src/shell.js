/* =====================================================================
 * 《腊味节拍》v2 · 舞台外壳（逻辑 270×480 · CSS 连续缩放 · 指针输入 · rAF 循环）
 * - 只负责：画布适配、输入换算/手势识别、主循环、FPS 统计、切后台事件。
 * - 节奏时钟与判定全部在 game.js + audio.js 中（音频时钟驱动，帧率无关）。
 * - 单指：只跟踪第一个 pointerId，其余指针忽略。
 * ===================================================================== */
(function () {
  'use strict';

  var __DY_READY = dy.deferFeedReady();
  var __DY_READY_DONE = false;

  window.__DY_SCENE = 'feed';
  try {
    if (typeof dy.onLifecycleChange === 'function') {
      dy.onLifecycleChange(function (st) {
        if (st && (st.scene === 'feed' || st.scene === 'detail')) window.__DY_SCENE = st.scene;
      });
    }
  } catch (e) {}

  window.__createV2Shell = function () {
    var W = 270, H = 480; // H：逻辑高度，随竖屏视口自适应（480..800），保证满屏无黑边
    var qs = new URLSearchParams(location.search);
    var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

    var viewport = document.getElementById('viewport');
    var canvas = document.getElementById('stage');
    var rotateHint = document.getElementById('rotate-hint');
    // 2× 后备分辨率：逻辑坐标保持 270×H，后备像素 540×2H，pixelRatio=2 的 HD 素材 1:1 映射
    var PIXEL_SCALE = 2;
    var ctx = canvas.getContext('2d', { alpha: false });
    canvas.width = W * PIXEL_SCALE;
    canvas.height = H * PIXEL_SCALE;
    ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
    ctx.imageSmoothingEnabled = false;

    /* ---------- 指针输入：Pointer Events（回退 touch / mouse），单指 ---------- */
    function createInput(el) {
      var handlers = Object.create(null);
      function on(type, fn) {
        (handlers[type] || (handlers[type] = [])).push(fn);
        return function () { off(type, fn); };
      }
      function off(type, fn) {
        var arr = handlers[type];
        if (!arr) return;
        var i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      }
      function emit(type, ev) {
        var arr = handlers[type];
        if (!arr) return;
        for (var i = 0; i < arr.length; i++) arr[i](ev);
      }
      function toLogical(clientX, clientY) {
        var r = el.getBoundingClientRect();
        return {
          x: clamp((clientX - r.left) * W / (r.width || 1), 0, W),
          y: clamp((clientY - r.top) * H / (r.height || 1), 0, H)
        };
      }
      var active = { id: null, x: 0, y: 0, sx: 0, sy: 0, tPerf: 0, tTs: 0, moved: false };

      function down(clientX, clientY, id, ts) {
        if (active.id !== null) return; // 单指：忽略第二指
        var p = toLogical(clientX, clientY);
        var perf = performance.now();
        active.id = id; active.x = p.x; active.y = p.y;
        active.sx = p.x; active.sy = p.y;
        active.tPerf = perf; active.tTs = ts || perf;
        active.moved = false;
        emit('down', { x: p.x, y: p.y, ts: active.tTs, perf: perf, pointerId: id });
      }
      function move(clientX, clientY, id, ts) {
        if (active.id !== id) return;
        var p = toLogical(clientX, clientY);
        if (!active.moved && Math.hypot(p.x - active.sx, p.y - active.sy) > 2) active.moved = true;
        var dx = p.x - active.x, dy = p.y - active.y;
        active.x = p.x; active.y = p.y;
        emit('move', {
          x: p.x, y: p.y, dx: dx, dy: dy, sx: active.sx, sy: active.sy,
          ts: ts || performance.now(), perf: performance.now(), pointerId: id
        });
      }
      function up(clientX, clientY, id, ts, cancelled) {
        if (active.id !== id) return;
        var p = toLogical(clientX, clientY);
        var dx = p.x - active.sx, dy = p.y - active.sy;
        var dist = Math.hypot(dx, dy);
        var perf = performance.now();
        var dur = perf - active.tPerf;
        var wasMoved = active.moved;
        var downTs = active.tTs;
        active.id = null;
        var ev = {
          x: p.x, y: p.y, sx: active.sx, sy: active.sy, dx: dx, dy: dy, dist: dist,
          dur: dur, wasMoved: wasMoved, ts: ts || downTs, perf: perf,
          pointerId: id, cancelled: !!cancelled
        };
        emit('up', ev);
        if (!cancelled && !wasMoved && dist <= 9 && dur <= 450) emit('tap', ev);
        if (!cancelled && wasMoved) emit('dragend', ev);
      }

      if (window.PointerEvent) {
        el.addEventListener('pointerdown', function (e) {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          if (active.id !== null) return;
          try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          down(e.clientX, e.clientY, e.pointerId, e.timeStamp);
        }, { passive: false });
        el.addEventListener('pointermove', function (e) {
          if (active.id !== e.pointerId) return;
          e.preventDefault();
          move(e.clientX, e.clientY, e.pointerId, e.timeStamp);
        }, { passive: false });
        el.addEventListener('pointerup', function (e) {
          if (active.id !== e.pointerId) return;
          e.preventDefault();
          up(e.clientX, e.clientY, e.pointerId, e.timeStamp, false);
        }, { passive: false });
        el.addEventListener('pointercancel', function (e) {
          if (active.id !== e.pointerId) return;
          up(active.x, active.y, e.pointerId, e.timeStamp, true);
        });
      } else {
        var touchId = null;
        el.addEventListener('touchstart', function (e) {
          e.preventDefault();
          if (touchId !== null || !e.changedTouches[0]) return;
          var t = e.changedTouches[0];
          touchId = t.identifier;
          down(t.clientX, t.clientY, 't' + touchId, e.timeStamp);
        }, { passive: false });
        el.addEventListener('touchmove', function (e) {
          e.preventDefault();
          if (touchId === null) return;
          for (var i = 0; i < e.changedTouches.length; i++) {
            var t = e.changedTouches[i];
            if (t.identifier === touchId) move(t.clientX, t.clientY, touchId, e.timeStamp);
          }
        }, { passive: false });
        var endTouch = function (cancelled) {
          return function (e) {
            if (touchId === null) return;
            for (var i = 0; i < e.changedTouches.length; i++) {
              var t = e.changedTouches[i];
              if (t.identifier === touchId) {
                var id = touchId;
                touchId = null;
                up(t.clientX, t.clientY, 't' + id, e.timeStamp, cancelled);
              }
            }
          };
        };
        el.addEventListener('touchend', endTouch(false), { passive: false });
        el.addEventListener('touchcancel', endTouch(true));
        el.addEventListener('mousedown', function (e) {
          if (e.button !== 0) return;
          e.preventDefault();
          down(e.clientX, e.clientY, 'mouse', e.timeStamp);
        });
        window.addEventListener('mousemove', function (e) { move(e.clientX, e.clientY, 'mouse', e.timeStamp); });
        window.addEventListener('mouseup', function (e) { up(e.clientX, e.clientY, 'mouse', e.timeStamp, false); });
      }

      return { on: on, off: off, emit: emit };
    }

    /* ---------- 舞台适配：真·竖屏满屏 ----------
     * 逻辑宽度固定 270；逻辑高度 H = clamp(round(270 * 视口高/宽), 480, 800)。
     * 竖屏时画布 CSS 尺寸 = 视口可用尺寸（铺满，无黑边）；横屏时显示「请竖屏游玩」遮罩。
     * 判定线/砧板/底部装饰在 game.onResize 里按 H 重新定位。 */
    var currentScale = 1;
    var isLandscape = false;
    function fitStage() {
      var availW = window.innerWidth || 270;
      var availH = window.innerHeight || 480;
      if (!(availW > 0) || !(availH > 0)) return;
      var forced = parseFloat(qs.get('scale'));
      isLandscape = availW > availH * 1.02;
      if (rotateHint) rotateHint.style.display = isLandscape ? 'flex' : 'none';
      var newH;
      if (isLandscape) {
        // 横屏：底层仍按 16:9 contain 缩放（被遮罩盖住），并暂停对局
        newH = 480;
      } else {
        newH = clamp(Math.round(W * availH / availW), 480, 800);
      }
      if (newH !== H) {
        H = newH;
        canvas.height = H * PIXEL_SCALE;
      }
      if (canvas.width !== W * PIXEL_SCALE) canvas.width = W * PIXEL_SCALE;
      ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
      ctx.imageSmoothingEnabled = false;
      shell.H = H;
      shell.logicalH = H;
      shell.landscape = isLandscape;
      var cw, ch;
      if (!isLandscape) {
        // 满屏：CSS 尺寸直接等于可用视口（逻辑高度已按比例取整，拉伸误差 < 0.2%）
        cw = availW; ch = availH;
      } else {
        var fit = Math.min(availW / W, availH / 480);
        cw = W * fit; ch = 480 * fit;
      }
      if (forced > 0) {
        var s2 = Math.min(forced, availW / W, availH / H);
        if (s2 > 0 && !isLandscape) { cw = W * s2; ch = H * s2; }
      }
      currentScale = cw / W;
      canvas.style.width = cw + 'px';
      canvas.style.height = ch + 'px';
      if (game && game.onResize) game.onResize(shell);
    }

    var input = createInput(canvas);
    var game = null;
    var fpsVisible = qs.get('fps') === '1' || qs.get('fps') === 'true';
    var lastTs = 0, started = false;
    var perf = { fps: 60, frameMs: 0, maxFrameMs: 0, frames: 0, slowFrames: 0, t0: 0, windowT: 0, windowN: 0, windowMax: 0 };

    var shell = {
      W: W, H: H, logicalH: H, landscape: false, pixelScale: PIXEL_SCALE,
      canvas: canvas,
      ctx: ctx,
      input: input,
      setGame: function (next) {
        game = next || null;
        if (game && typeof game.init === 'function') game.init(shell);
      },
      getScale: function () { return currentScale; },
      setFpsVisible: function (v) { fpsVisible = !!v; },
      perf: perf,
      start: function () {
        if (started) return;
        started = true;
        fitStage();
        requestAnimationFrame(frame);
      }
    };

    input.on('down', function (e) { if (game && game.onDown) game.onDown(e); });
    input.on('move', function (e) { if (game && game.onMove) game.onMove(e); });
    input.on('up', function (e) { if (game && game.onUp) game.onUp(e); });
    input.on('tap', function (e) { if (game && game.onTap) game.onTap(e); });
    input.on('dragend', function (e) { if (game && game.onDragEnd) game.onDragEnd(e); });

    // 失焦 / 切后台 → 通知游戏自动暂停（不自动恢复）
    function interrupt(reason) {
      if (game && game.onInterrupt) game.onInterrupt(reason);
    }
    window.addEventListener('blur', function () { interrupt('blur'); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) interrupt('hidden');
    });
    window.addEventListener('pagehide', function () { interrupt('pagehide'); });

    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    canvas.addEventListener('dblclick', function (e) { e.preventDefault(); });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });

    function onViewportChange() {
      fitStage();
      if (shell.landscape && game && game.onInterrupt) game.onInterrupt('rotate');
    }
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', function () { setTimeout(onViewportChange, 80); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onViewportChange);
    window.addEventListener('blur', function () {
      if (shell.landscape && game && game.onInterrupt) game.onInterrupt('rotate');
    });

    function drawFps(ctx) {
      if (!fpsVisible) return;
      var text = perf.fps + ' FPS · ' + perf.frameMs + 'ms';
      ctx.save();
      ctx.font = 'bold 9px ui-monospace, Menlo, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      var tw = Math.ceil(ctx.measureText(text).width);
      ctx.fillStyle = 'rgba(10, 6, 4, 0.8)';
      ctx.fillRect(4, 4, tw + 8, 14);
      ctx.fillStyle = perf.fps >= 55 ? '#9ee37d' : (perf.fps >= 40 ? '#ffd166' : '#ff7b6b');
      ctx.fillText(text, 8, 7);
      ctx.restore();
    }

    var lastThrottleTs = 0;
    function frame(ts) {
      requestAnimationFrame(frame);
      if (document.hidden) { lastTs = ts; return; }
      // 暂停/横屏遮罩期间降频渲染（约 11fps，不空转耗电）；续播/对局不受影响
      if (game && game.shouldThrottle && game.shouldThrottle()) {
        if (ts - lastThrottleTs < 90) return;
        lastThrottleTs = ts;
      }
      if (!lastTs) { lastTs = ts; perf.t0 = ts; perf.windowT = ts; }
      var rawDt = (ts - lastTs) / 1000;
      lastTs = ts;
      if (!(rawDt > 0)) rawDt = 0;
      perf.frames++;
      if (rawDt > 0 && rawDt < 0.5) {
        perf.frameMs = Math.round(rawDt * 1000 * 10) / 10;
        if (rawDt * 1000 > perf.windowMax) perf.windowMax = rawDt * 1000;
        if (rawDt > 1 / 40) perf.slowFrames++;
        perf.windowN++;
        if (ts - perf.windowT >= 500) {
          var sec = (ts - perf.windowT) / 1000;
          perf.fps = Math.round(perf.windowN / sec);
          perf.maxFrameMs = Math.round(perf.windowMax * 10) / 10;
          perf.windowT = ts; perf.windowN = 0; perf.windowMax = 0;
        }
      }
      var dt = Math.min(rawDt, 0.1);
      if (game && game.update) game.update(dt, ts);
      ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (game && game.render) game.render(ctx);
      drawFps(ctx);
      if (!__DY_READY_DONE) { __DY_READY_DONE = true; try { __DY_READY(); } catch (e) {} }
    }

    return shell;
  };
})();
