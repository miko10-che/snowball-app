// 音（音のファイルは使わず、ブラウザの Web Audio という機能でその場で音を作る）
//   Safari / Chrome どちらでも音欠けしないよう、ユーザー操作時の自動ロック解除・
//   suspended/interrupted からの確実な復帰・開始時刻の安全マージンを備えている。
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var noiseBuf = null;
  var enabled = true;
  var roll = null; // 転がる音（鳴らしっぱなしにして大きさだけ変える）
  var rollWant = false; // resume 完了後に転がり音を開始するための予約フラグ

  try {
    enabled = localStorage.getItem('snow-sound') !== 'off';
  } catch (e) {}

  function ensureContext() {
    if (!ctx) {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
      master = ctx.createGain();
      master.gain.setValueAtTime(enabled ? 0.85 : 0, ctx.currentTime);
      master.connect(ctx.destination);
      // ザーッという音の元（白色雑音）を2秒分作っておく
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }

  // Safari の音声ロックを確実に解除する（ユーザー操作イベント内で呼ぶ）
  function unlock() {
    var a = ensureContext();
    if (!a) return null;
    try {
      if (master) {
        master.gain.setValueAtTime(enabled ? 0.85 : 0, a.currentTime);
      }
      if (a.state !== 'running' && typeof a.resume === 'function') {
        var p = a.resume();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
      // 無音の1サンプルを再生して Safari のハードウェア出力を確実に起動する
      var silent = a.createBuffer(1, 1, 22050);
      var s = a.createBufferSource();
      s.buffer = silent;
      s.connect(a.destination);
      s.start(0);
      s.onended = function () {
        try {
          s.disconnect();
        } catch (e) {}
      };
    } catch (e) {}
    return a;
  }

  // 画面上のどの操作でも AudioContext を確実に起こしておく
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (ev) {
    window.addEventListener(
      ev,
      function () {
        if (enabled) unlock();
      },
      { passive: true }
    );
  });

  // AudioContext が running になってから確実に発音するラッパー
  function withRunning(fn) {
    if (!enabled) return;
    var a = ensureContext();
    if (!a) return;
    if (a.state === 'running') {
      fn(a);
      return;
    }
    try {
      var p = a.resume();
      if (p && typeof p.then === 'function') {
        p.then(function () {
          if (enabled && a.state === 'running') fn(a);
        }).catch(function () {});
      }
    } catch (e) {}
  }

  // 高さが決まった音（ピッ・ポンなど）
  function tone(freq, dur, opts) {
    opts = opts || {};
    withRunning(function (a) {
      // Safari の過去時刻スキップを防ぐため 10ms の安全マージンを必ず入れる
      var t = a.currentTime + 0.01 + (opts.delay || 0);
      var vol = Math.max(0.001, opts.vol || 0.25);
      var osc = a.createOscillator();
      var g = a.createGain();
      osc.type = opts.type || 'sine';
      osc.frequency.setValueAtTime(freq, t);
      if (opts.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g);
      g.connect(master);
      osc.onended = function () {
        try {
          osc.disconnect();
          g.disconnect();
        } catch (e) {}
      };
      osc.start(t);
      osc.stop(t + dur + 0.04);
    });
  }

  // ザッ・シュッなどの雑音
  function hiss(dur, opts) {
    opts = opts || {};
    withRunning(function (a) {
      var t = a.currentTime + 0.01 + (opts.delay || 0);
      var vol = Math.max(0.001, opts.vol || 0.3);
      var src = a.createBufferSource();
      src.buffer = noiseBuf;
      var f = a.createBiquadFilter();
      f.type = opts.filter || 'bandpass';
      f.frequency.setValueAtTime(opts.freq || 1500, t);
      if (opts.to) f.frequency.exponentialRampToValueAtTime(Math.max(40, opts.to), t + dur);
      var g = a.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f);
      f.connect(g);
      g.connect(master);
      src.onended = function () {
        try {
          src.disconnect();
          f.disconnect();
          g.disconnect();
        } catch (e) {}
      };
      src.start(t, Math.random() * 0.8);
      src.stop(t + dur + 0.04);
    });
  }

  function startRollNode(a) {
    if (!rollWant || roll || !enabled) return;
    var src = a.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    var f = a.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(300, a.currentTime);
    var g = a.createGain();
    g.gain.setValueAtTime(0, a.currentTime);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(a.currentTime + 0.01);
    roll = { src: src, f: f, g: g };
  }

  function stopRollNode() {
    rollWant = false;
    if (!roll || !ctx) return;
    var r = roll;
    roll = null;
    try {
      var now = ctx.currentTime;
      r.g.gain.cancelScheduledValues(now);
      r.g.gain.setTargetAtTime(0, now, 0.05);
      r.src.onended = function () {
        try {
          r.src.disconnect();
          r.f.disconnect();
          r.g.disconnect();
        } catch (e) {}
      };
      r.src.stop(now + 0.35);
    } catch (e) {}
  }

  var api = {
    unlock: unlock,
    isOn: function () {
      return enabled;
    },
    toggle: function () {
      enabled = !enabled;
      try {
        localStorage.setItem('snow-sound', enabled ? 'on' : 'off');
      } catch (e) {}
      var a = ensureContext();
      if (a && master) {
        if (enabled) {
          unlock();
          master.gain.setValueAtTime(0.85, a.currentTime);
          // ON に切り替えたことがすぐ分かる軽い確認音
          tone(784, 0.1, { type: 'triangle', vol: 0.18 });
        } else {
          stopRollNode();
          master.gain.setValueAtTime(0, a.currentTime);
        }
      }
      return enabled;
    },
    count: function () {
      tone(660, 0.18, { type: 'triangle', vol: 0.3 });
    },
    go: function () {
      tone(990, 0.45, { type: 'triangle', vol: 0.3 });
    },
    // 雪玉を投げる → 当たる
    toss: function () {
      hiss(0.18, { freq: 900, to: 2500, vol: 0.14 });
    },
    hit: function () {
      hiss(0.12, { filter: 'lowpass', freq: 900, vol: 0.5 });
      tone(180, 0.12, { to: 90, vol: 0.26 });
    },
    // スコップで削る
    scrape: function () {
      hiss(0.16, { filter: 'highpass', freq: 2500, vol: 0.28 });
      tone(420, 0.08, { type: 'square', vol: 0.06, to: 300 });
    },
    // 転がる音: level は 0〜1（雪だるまの大きさ、0のときは無音）
    rollStart: function () {
      rollWant = true;
      withRunning(startRollNode);
    },
    rollLevel: function (level) {
      if (!enabled || !roll || !ctx || ctx.state !== 'running') return;
      var now = ctx.currentTime;
      if (level <= 0.001) {
        roll.g.gain.setTargetAtTime(0, now, 0.06);
        return;
      }
      roll.g.gain.setTargetAtTime(0.06 + level * 0.25, now, 0.08);
      roll.f.frequency.setTargetAtTime(420 - level * 260, now, 0.08);
    },
    rollStop: stopRollNode,
    goal: function () {
      [523, 659, 784, 1047].forEach(function (f, i) {
        tone(f, 0.35, { type: 'triangle', vol: 0.24, delay: i * 0.11 });
      });
    },
    paid: function () {
      [784, 988, 1175, 1568].forEach(function (f, i) {
        tone(f, 0.5, { vol: 0.2, delay: i * 0.08 });
      });
    },
    lose: function () {
      [392, 370, 349, 262].forEach(function (f, i) {
        tone(f, i === 3 ? 0.8 : 0.3, { type: 'triangle', vol: 0.22, delay: i * 0.28 });
      });
    },
  };

  root.Sound = api;
})(window);
