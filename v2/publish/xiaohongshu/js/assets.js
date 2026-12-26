
/* =====================================================================
 * 《腊味节拍》v2 · 素材访问层（sprites / vfx 条带 + 同名 JSON 元数据）
 * 构建脚本把 assets/v2/sprites 与 assets/v2/vfx 下全部 .png/.json
 * 内联到 window.__V2_ASSETS.{images,meta}；本层负责解码与帧描述符。
 * 任何缺失素材返回 null，由 game.js 程序绘制兜底。
 * ===================================================================== */
(function () {
  'use strict';
  var A = window.__V2_ASSETS || {};
  A.images = A.images || {};
  A.meta = A.meta || {};
  var imgs = Object.create(null);
  var missing = [];
  var pending = [];
  var done = false;

  Object.keys(A.images).forEach(function (key) {
    var im = new Image();
    var p = new Promise(function (resolve) {
      im.onload = function () { imgs[key] = im; resolve(true); };
      im.onerror = function () { missing.push(key); resolve(false); };
    });
    im.src = A.images[key];
    pending.push(p);
  });

  function ready(cb) {
    Promise.all(pending).then(function () {
      done = true;
      if (cb) cb();
    });
  }

  function getImage(key) {
    var im = imgs[key];
    return im && im.complete && im.naturalWidth > 0 ? im : null;
  }

  function getMeta(key) {
    return A.meta[key] || null;
  }

  function strip(folder, name) {
    var key = folder + '/' + name + '.png';
    var img = getImage(key);
    if (!img) return null;
    var m = getMeta(folder + '/' + name + '.json') || {};
    var iw = img.naturalWidth, ih = img.naturalHeight;
    var fw = m.frameW > 0 ? m.frameW : iw;
    var frames = m.frames > 0 ? m.frames : Math.max(1, Math.floor(iw / fw));
    if (fw > iw) fw = iw;
    var fh = m.frameH > 0 ? m.frameH : ih;
    frames = Math.max(1, Math.min(frames, Math.floor(iw / fw) || 1));
    var fps = m.fps > 0 ? m.fps : 12;
    var loop = m.loop !== false;
    var anchor = (m.anchor && m.anchor.length >= 2) ? m.anchor : [fw / 2, fh / 2];
    return {
      key: key, img: img, frames: frames, fw: fw, fh: fh, fps: fps, loop: loop,
      anchor: anchor, meta: m, name: name
    };
  }

  function sprite(name) {
    var s = strip('sprites', name);
    if (!s && name === 'bg_stage') s = strip('sprites', 'bg_game');
    if (!s && name === 'bg_game') s = strip('sprites', 'bg_stage');
    return s;
  }
  function vfx(name) { return strip('vfx', name); }
  function spriteAny(names) {
    for (var i = 0; i < names.length; i++) {
      var s = sprite(names[i]);
      if (s) return s;
    }
    return null;
  }
  function hasSprite(name) { return !!sprite(name); }
  function missingList() { return missing.slice(); }
  function expectedMissing() {
    // 画布会用程序兜底的关键素材，仅用于调试面板/测试汇报
    var need = ['bg_title', 'bg_stage', 'board', 'logo', 'button', 'panel',
      'rank_s', 'rank_a', 'rank_bplus', 'rank_b', 'rank_c',
      'judge_perfect', 'judge_great', 'judge_good', 'judge_miss', 'digits', 'action_icons',
      'hearth', 'steamer', 'lantern', 'pole', 'basket',
      'leg', 'ribs', 'tail', 'head', 'fish', 'chicken', 'duck', 'goose', 'sausage',
      'chef_idle', 'chef_chop', 'chef_hold', 'chef_cheer', 'chef_miss',
      'vfx:slash', 'vfx:juice', 'vfx:grease', 'vfx:steam', 'vfx:ember', 'vfx:ring', 'vfx:spark', 'vfx:firework'];
    var out = [];
    for (var i = 0; i < need.length; i++) {
      var found = name => !!(name.indexOf('vfx:') === 0 ? vfx(name.slice(4)) : sprite(name));
      if (!found(need[i])) out.push(need[i]);
    }
    return out;
  }

  window.V2Assets = {
    ready: ready,
    isReady: function () { return done; },
    img: getImage,
    sprite: sprite,
    spriteAny: spriteAny,
    hasSprite: hasSprite,
    vfx: vfx,
    meta: getMeta,
    missing: missingList,
    expectedMissing: expectedMissing,
    raw: A
  };
})();

