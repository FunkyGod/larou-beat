/* =====================================================================
 * 《腊味节拍》v2 · 音频模块（WebAudio：BGM 主时钟 + SFX 独立增益 + 合成兜底）
 * 设计要点（详见 docs/v2/tech_v2.md）：
 *  - 唯一主时钟 AudioContext.currentTime；
 *    songTime = ctx.currentTime - startCtxTime - outputLatency(或 baseLatency) - userOffset
 *  - 内嵌 mp3 以 data URI 存于 window.__V2_ASSETS；atob → ArrayBuffer → decodeAudioData。
 *  - 播放：createBufferSource().start(when, offset)；暂停/恢复重建 Source 精确 seek。
 *  - SFX：assets.sfx 中的 mp3 解码后按名播放（独立增益 ≈ BGM -6dB）；
 *    缺失的 SFX 用 WebAudio 振荡器/噪声合成简短替代音，保证不静默。
 *  - 首次用户手势内 unlock()；解码失败由上层回退静音时钟。
 * ===================================================================== */
(function () {
  'use strict';

  var LEAD = 0.07;

  var SFX_EXPECTED = ['hit_tianyi', 'hit_bashi', 'hit_yaode', 'hold_start', 'hold_cell', 'hold_end',
    'flip', 'miss', 'stove_out', 'combo', 'drop_gong', 'count', 'ui_tap', 'firework', 'record'];
  var SFX_ALIASES = {
    hit_perfect: 'hit_tianyi', hit_great: 'hit_bashi', hit_good: 'hit_yaode',
    combo_milestone: 'combo', gong: 'drop_gong', hold_tick: 'hold_cell',
    swipe: 'flip', extinguish: 'stove_out', result_fanfare: 'firework'
  };

  function b64ToArrayBuffer(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function decodeDataUri(src) {
    if (typeof src === 'string' && src.indexOf('data:') === 0) {
      var comma = src.indexOf(',');
      if (comma > 0) {
        var head = src.slice(0, comma);
        var body = src.slice(comma + 1);
        if (head.indexOf(';base64') >= 0) return Promise.resolve(b64ToArrayBuffer(body));
        return Promise.resolve(new TextEncoder().encode(decodeURIComponent(body)).buffer);
      }
    }
    return fetch(src).then(function (r) {
      if (!r.ok) throw new Error('fetch audio failed: ' + r.status);
      return r.arrayBuffer();
    });
  }

  function V2Audio() {
    this.ctx = null;
    this.gain = null;
    this.sfxGain = null;
    this.buffer = null;
    this.source = null;
    this.playing = false;
    this.ended = false;
    this.paused = false;
    this.pausedAt = 0;
    this.startCtxTime = 0;
    this.startOffset = 0;
    this.muted = false;
    this.volume = 0.9;
    this.sfxVolume = 0.5; // -6 dB 相对 BGM
    this.userOffset = 0;
    this.srcName = '';
    this.decodeMs = 0;
    this.lastError = '';
    this.onEnded = null;
    this.onStateChange = null;
    this._token = 0;

    this.sfx = Object.create(null);
    this.sfxMissing = [];
    this.sfxLoadedKeys = [];
    this.sfxFailed = [];
    this.sfxPlayCounts = Object.create(null);
    this.synthCounts = Object.create(null);
    this._noiseBuf = null;
  }

  V2Audio.prototype.supported = function () {
    return !!(window.AudioContext || window.webkitAudioContext);
  };

  V2Audio.prototype._AC = function () {
    return window.AudioContext || window.webkitAudioContext;
  };

  /** 首次用户手势内调用：创建/恢复 AudioContext（iOS 要求必须在手势回调里） */
  V2Audio.prototype.unlock = function () {
    if (!this.supported()) return Promise.reject(new Error('WebAudio not supported'));
    if (!this.ctx) {
      try {
        this.ctx = new (this._AC())({ latencyHint: 'interactive' });
      } catch (e) {
        this.ctx = new (this._AC())();
      }
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : this.volume;
      this.gain.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : this.volume * this.sfxVolume;
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      return this.ctx.resume().catch(function () {});
    }
    return Promise.resolve();
  };

  /** 解码内嵌 BGM（需要 unlock 之后；只解码一次） */
  V2Audio.prototype.load = function (src, name) {
    var self = this;
    if (this.buffer) return Promise.resolve({ ok: true, cached: true, duration: this.buffer.duration });
    if (!src) return Promise.reject(new Error('no audio src'));
    if (!this.ctx) return Promise.reject(new Error('audio not unlocked'));
    var t0 = performance.now();
    return decodeDataUri(src).then(function (ab) {
      return new Promise(function (resolve, reject) {
        var p = self.ctx.decodeAudioData(ab, resolve, reject);
        if (p && p.then) p.then(resolve, reject);
      });
    }).then(function (buf) {
      self.decodeMs = Math.round(performance.now() - t0);
      self.buffer = buf;
      self.srcName = name || '';
      if (!self.buffer) throw new Error('decodeAudioData returned empty');
      return { ok: true, duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels, decodeMs: self.decodeMs };
    }).catch(function (err) {
      self.lastError = String(err && err.message ? err.message : err);
      throw err;
    });
  };

  /** 解码全部嵌入 SFX（单个失败不影响其他），返回加载/缺失清单 */
  V2Audio.prototype.loadSfx = function (sfxMap) {
    var self = this;
    sfxMap = sfxMap || {};
    if (!this.ctx) return Promise.resolve({ loaded: [], missing: SFX_EXPECTED.slice(), decodeMs: 0 });
    var t0 = performance.now();
    this.sfxLoadedKeys = [];
    this.sfxFailed = [];
    var keys = Object.keys(sfxMap);
    return Promise.all(keys.map(function (key) {
      if (self.sfx[key]) { self.sfxLoadedKeys.push(key); return Promise.resolve(); }
      return decodeDataUri(sfxMap[key]).then(function (ab) {
        return new Promise(function (resolve, reject) {
          var p = self.ctx.decodeAudioData(ab, resolve, reject);
          if (p && p.then) p.then(resolve, reject);
        });
      }).then(function (buf) {
        self.sfx[key] = buf;
        self.sfxLoadedKeys.push(key);
      }).catch(function (err) {
        self.sfxFailed.push(key + ':' + (err && err.message ? err.message : err));
      });
    })).then(function () {
      self.sfxMissing = [];
      for (var i = 0; i < SFX_EXPECTED.length; i++) {
        var n = SFX_EXPECTED[i];
        if (!self.sfx[n] && !self._aliasBuffer(n)) self.sfxMissing.push(n);
      }
      return {
        loaded: self.sfxLoadedKeys.slice(), failed: self.sfxFailed.slice(),
        missing: self.sfxMissing.slice(), decodeMs: Math.round(performance.now() - t0)
      };
    });
  };

  V2Audio.prototype._aliasBuffer = function (name) {
    for (var k in SFX_ALIASES) {
      if (SFX_ALIASES[k] === name && this.sfx[k]) return this.sfx[k];
    }
    return null;
  };

  /** 输出延迟补偿（秒）：优先 outputLatency，缺失时回退 baseLatency */
  V2Audio.prototype.latency = function () {
    if (!this.ctx) return 0;
    var l = this.ctx.outputLatency;
    if (!(l > 0)) l = this.ctx.baseLatency || 0;
    if (!(l > 0)) l = 0;
    return Math.min(l, 0.25);
  };

  V2Audio.prototype._schedule = function (offsetSec) {
    var self = this;
    if (!this.ctx || !this.buffer) return;
    this._stopSource();
    var src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    var when = this.ctx.currentTime + LEAD;
    src.start(when, Math.max(0, Math.min(offsetSec, this.buffer.duration - 0.001)));
    this.source = src;
    this.startCtxTime = when - offsetSec;
    this.startOffset = offsetSec;
    this.playing = true;
    this.ended = false;
    this.paused = false;
    var token = this._token;
    src.onended = function () {
      if (token !== self._token) return;
      self.playing = false;
      self.ended = true;
      self.pausedAt = self.buffer.duration;
      if (self.onEnded) self.onEnded();
    };
  };

  V2Audio.prototype._stopSource = function () {
    this._token++;
    if (this.source) {
      try { this.source.onended = null; } catch (e) {}
      try { this.source.stop(); } catch (e) {}
      try { this.source.disconnect(); } catch (e) {}
      this.source = null;
    }
  };

  V2Audio.prototype.play = function (offsetSec) {
    var self = this;
    offsetSec = offsetSec || 0;
    if (!this.ctx || !this.buffer) return Promise.reject(new Error('audio not ready'));
    var go = function () { self._schedule(offsetSec); return true; };
    if (this.ctx.state !== 'running') return this.ctx.resume().then(go).catch(function () { go(); return true; });
    return Promise.resolve(go());
  };

  V2Audio.prototype.pause = function () {
    if (!this.playing) return this.currentOffset();
    var t = this.songTime();
    this._stopSource();
    this.playing = false;
    this.paused = true;
    this.pausedAt = Math.max(0, t);
    if (this.onStateChange) this.onStateChange('paused');
    return this.pausedAt;
  };

  V2Audio.prototype.resume = function () {
    var self = this;
    if (!this.buffer || this.playing) return Promise.resolve();
    var go = function () { self._schedule(self.pausedAt); return true; };
    if (!this.ctx || this.ctx.state !== 'running') return this.ctx.resume().then(go).catch(function () { go(); return true; });
    return Promise.resolve(go());
  };

  V2Audio.prototype.stop = function () {
    this._stopSource();
    this.playing = false;
    this.paused = false;
    this.ended = false;
    this.pausedAt = 0;
  };

  V2Audio.prototype.songTime = function () {
    if (!this.playing) return this.pausedAt;
    var t = this.ctx.currentTime - this.startCtxTime - this.latency() - this.userOffset;
    if (t < 0) t = 0;
    if (this.buffer && t > this.buffer.duration + 0.15) t = this.buffer.duration + 0.15;
    return t;
  };

  V2Audio.prototype.songTimeAt = function (perfMs) {
    var now = performance.now();
    var age = now - (perfMs || now);
    if (!(age >= 0)) age = 0;
    if (age > 300) age = 300;
    return this.songTime() - age / 1000;
  };

  V2Audio.prototype.currentOffset = function () {
    return this.playing ? this.songTime() : this.pausedAt;
  };

  V2Audio.prototype.duration = function () {
    return this.buffer ? this.buffer.duration : 0;
  };

  V2Audio.prototype.setMuted = function (m) {
    this.muted = !!m;
    if (this.gain) this.gain.gain.value = this.muted ? 0 : this.volume;
    if (this.sfxGain) this.sfxGain.gain.value = this.muted ? 0 : this.volume * this.sfxVolume;
  };

  V2Audio.prototype.setVolume = function (v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gain && !this.muted) this.gain.gain.value = this.volume;
    if (this.sfxGain && !this.muted) this.sfxGain.gain.value = this.volume * this.sfxVolume;
  };

  V2Audio.prototype.setUserOffsetMs = function (ms) {
    this.userOffset = (ms || 0) / 1000;
  };

  /* ---------------- SFX：真实 mp3 优先，缺失用合成兜底 ---------------- */
  V2Audio.prototype._noise = function () {
    if (!this._noiseBuf) {
      var len = Math.floor(this.ctx.sampleRate * 0.8);
      var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;
    }
    return this._noiseBuf;
  };

  V2Audio.prototype._tone = function (t0, f0, f1, dur, vol, type) {
    try {
      var ctx = this.ctx;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, f0), t0);
      if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.02, dur));
      osc.connect(g); g.connect(this.sfxGain);
      osc.start(t0); osc.stop(t0 + dur + 0.03);
    } catch (e) {}
  };

  V2Audio.prototype._noiseBurst = function (t0, dur, vol, filterType, freq, q) {
    try {
      var ctx = this.ctx;
      var src = ctx.createBufferSource();
      src.buffer = this._noise();
      var flt = ctx.createBiquadFilter();
      flt.type = filterType || 'highpass';
      flt.frequency.setValueAtTime(freq || 1000, t0);
      if (q) flt.Q.value = q;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.02, dur));
      src.connect(flt); flt.connect(g); g.connect(this.sfxGain);
      src.start(t0, Math.random() * 0.2); src.stop(t0 + dur + 0.03);
    } catch (e) {}
  };

  V2Audio.prototype._synth = function (name) {
    var ctx = this.ctx;
    var t0 = ctx.currentTime + 0.005;
    switch (name) {
      case 'ui_tap': this._tone(t0, 900, 650, 0.05, 0.16, 'triangle'); break;
      case 'count': this._tone(t0, 720, 660, 0.06, 0.2, 'triangle'); this._noiseBurst(t0, 0.02, 0.08, 'highpass', 2000); break;
      case 'hit_tianyi':
        this._noiseBurst(t0, 0.07, 0.26, 'highpass', 2400);
        this._tone(t0, 1568, 2093, 0.09, 0.16, 'triangle'); break;
      case 'hit_bashi':
        this._noiseBurst(t0, 0.07, 0.2, 'highpass', 1500);
        this._tone(t0, 1046, 1318, 0.08, 0.14, 'triangle'); break;
      case 'hit_yaode':
        this._noiseBurst(t0, 0.06, 0.14, 'highpass', 900);
        this._tone(t0, 784, 800, 0.06, 0.11, 'triangle'); break;
      case 'hold_start': this._tone(t0, 220, 440, 0.14, 0.16, 'sawtooth'); this._noiseBurst(t0, 0.06, 0.08, 'bandpass', 600, 2); break;
      case 'hold_cell': this._tone(t0, 880, 990, 0.045, 0.09, 'triangle'); break;
      case 'hold_end':
        this._tone(t0, 1175, 1175, 0.1, 0.16, 'triangle');
        this._tone(t0 + 0.04, 1760, 1760, 0.12, 0.1, 'triangle'); break;
      case 'flip':
        this._noiseBurst(t0, 0.12, 0.2, 'bandpass', 1400, 1.2);
        this._tone(t0, 500, 1100, 0.1, 0.09, 'sawtooth'); break;
      case 'miss':
        this._tone(t0, 180, 90, 0.18, 0.2, 'sine');
        this._noiseBurst(t0, 0.12, 0.1, 'lowpass', 400); break;
      case 'combo':
        this._tone(t0, 1318, 1318, 0.07, 0.13, 'triangle');
        this._tone(t0 + 0.05, 1760, 1760, 0.09, 0.11, 'triangle'); break;
      case 'drop_gong':
        this._tone(t0, 146, 130, 0.7, 0.32, 'sine');
        this._tone(t0, 220, 220, 0.4, 0.09, 'triangle');
        this._noiseBurst(t0, 0.15, 0.16, 'lowpass', 600); break;
      case 'stove_out':
        this._tone(t0, 196, 90, 0.7, 0.22, 'sine');
        this._noiseBurst(t0, 0.7, 0.24, 'lowpass', 500); break;
      case 'firework':
        this._noiseBurst(t0, 0.45, 0.2, 'highpass', 1000);
        this._tone(t0 + 0.05, 880, 1760, 0.25, 0.08, 'triangle'); break;
      case 'record':
        this._tone(t0, 880, 880, 0.25, 0.15, 'triangle');
        this._tone(t0 + 0.06, 1320, 1320, 0.4, 0.11, 'triangle'); break;
      default:
        this._tone(t0, 660, 520, 0.05, 0.1, 'triangle');
    }
  };

  /** 播放音效：真实文件 > 别名文件 > 合成兜底。opts.vol 为额外音量系数 */
  V2Audio.prototype.playSfx = function (name, opts) {
    if (!this.ctx || !this.sfxGain) return false;
    opts = opts || {};
    var vol = opts.vol == null ? 1 : opts.vol;
    this.sfxPlayCounts[name] = (this.sfxPlayCounts[name] || 0) + 1;
    if (this.muted || vol <= 0) return false;
    var buf = this.sfx[name] || this._aliasBuffer(name);
    try {
      if (buf) {
        var src = this.ctx.createBufferSource();
        src.buffer = buf;
        var g = this.ctx.createGain();
        g.gain.value = vol;
        src.connect(g); g.connect(this.sfxGain);
        src.start();
        return true;
      }
      this.synthCounts[name] = (this.synthCounts[name] || 0) + 1;
      this._synth(name);
      return true;
    } catch (e) {
      return false;
    }
  };

  V2Audio.prototype.debug = function () {
    return {
      ctxState: this.ctx ? this.ctx.state : 'none',
      ctxTime: this.ctx ? this.ctx.currentTime : 0,
      startCtxTime: this.startCtxTime,
      startOffset: this.startOffset,
      latency: this.latency(),
      baseLatency: this.ctx ? this.ctx.baseLatency : 0,
      outputLatency: this.ctx ? this.ctx.outputLatency : 0,
      playing: this.playing,
      paused: this.paused,
      ended: this.ended,
      pausedAt: this.pausedAt,
      duration: this.duration(),
      decodeMs: this.decodeMs,
      sampleRate: this.buffer ? this.buffer.sampleRate : 0,
      channels: this.buffer ? this.buffer.numberOfChannels : 0,
      muted: this.muted,
      volume: this.volume,
      sfxLoaded: this.sfxLoadedKeys.length,
      sfxMissing: this.sfxMissing.slice(),
      sfxSynth: Object.assign({}, this.synthCounts),
      sfxPlayed: Object.assign({}, this.sfxPlayCounts)
    };
  };

  window.V2Audio = V2Audio;
  window.V2_SFX_EXPECTED = SFX_EXPECTED;
})();
