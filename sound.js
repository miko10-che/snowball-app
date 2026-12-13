// 音（音のファイルは使わず、ブラウザの Web Audio という機能でその場で音を作る）
//   macOS Safari / iPhone Safari / PWA のすべてで確実に鳴り続けるよう、以下を実装：
//   1. iOS AudioSession ('playback') 対応（マナーモードでも効果音が鳴るようにする）
//   2. click / touchend / pointerup / keydown の正規ユーザー操作で確実にロック解除
//   3. バックグラウンド復帰後に AudioContext が固まる（currentTime が進まない）現象を自動検知＆再生成
//   4. 発音時刻の安全マージンとノード自動解放で連続再生の音欠けを防止
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var noiseBuf = null;
  var enabled = true;
  var roll = null; // 転がる音（鳴らしっぱなしにして大きさだけ変える）
  var rollWant = false;
  var lastKnownTime = -1;
  var lastTimeCheckedAt = 0;

  try {
    enabled = localStorage.getItem('snow-sound') !== 'off';
  } catch (e) {}

  // iOS 17+ Safari / PWA: サイレントスイッチONでも効果音が鳴るよう playback セッションを指定
  function configureAudioSession() {
    try {
      if (navigator && navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch (e) {}
  }

  function applyMasterGain(a) {
    if (!a || !master) return;
    var val = enabled ? 0.85 : 0;
    try {
      var now = a.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(val, now);
      master.gain.value = val;
    } catch (e) {
      try {
        master.gain.value = val;
      } catch (e2) {}
    }
  }

  function destroyContext() {
    stopRollNode();
    if (ctx) {
      try {
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
          var p = ctx.close();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } catch (e) {}
    }
    ctx = null;
    master = null;
    noiseBuf = null;
    lastKnownTime = -1;
    lastTimeCheckedAt = 0;
  }

  function ensureContext() {
    configureAudioSession();
    // すでに閉じた AudioContext や、running のまま時計が固まったゾンビ AudioContext を作り直す
    if (ctx) {
      if (ctx.state === 'closed') {
        destroyContext();
      } else if (ctx.state === 'running') {
        var wallNow = Date.now();
        if (lastTimeCheckedAt > 0 && wallNow - lastTimeCheckedAt > 1200) {
          if (ctx.currentTime === lastKnownTime) {
            destroyContext();
          }
        }
        if (ctx) {
          lastKnownTime = ctx.currentTime;
          lastTimeCheckedAt = wallNow;
        }
      }
    }
    if (!ctx) {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
      master = ctx.createGain();
      master.gain.value = enabled ? 0.85 : 0;
      master.connect(ctx.destination);
      // ザーッという音の元（白色雑音）を2秒分作っておく
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      lastKnownTime = ctx.currentTime;
      lastTimeCheckedAt = Date.now();
    }
    return ctx;
  }

  // 正規のユーザー操作イベント内で呼んで Safari の音声ロックを確実に解除する
  function unlock() {
    var a = ensureContext();
    if (!a) return null;
    try {
      applyMasterGain(a);
      if (a.state !== 'running' && typeof a.resume === 'function') {
        var p = a.resume();
        if (p && typeof p.then === 'function') {
          p.then(function () {
            applyMasterGain(a);
            if (rollWant && !roll && enabled) startRollNode(a);
          }).catch(function () {});
        }
      }
      // AudioContext と同じサンプルレートの極小無音バッファを再生してハードウェア出力を起動
      var silent = a.createBuffer(1, 1, a.sampleRate);
      var s = a.createBufferSource();
      s.buffer = silent;
      s.connect(a.destination);
      s.onended = function () {
        try {
          s.disconnect();
        } catch (e) {}
      };
      s.start(0);
    } catch (e) {}
    return a;
  }

  // Safari / iOS で確実に User Activation として認められるイベント群でロック解除＆復帰を維持
  ['click', 'touchend', 'pointerup', 'keydown'].forEach(function (ev) {
    window.addEventListener(
      ev,
      function () {
        if (enabled) unlock();
      },
      { passive: true, capture: true }
    );
  });

  // タブ切り替えや iPhone PWA のバックグラウンド復帰時に音声状態を自動チェック・復帰
  function onForeground() {
    if (!enabled || !ctx) return;
    if (ctx.state === 'closed') {
      destroyContext();
      return;
    }
    if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
      var p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) onForeground();
  });
  window.addEventListener('pageshow', onForeground);
  window.addEventListener('focus', onForeground);

  // AudioContext が running かつ時計が動いている状態で確実に発音するラッパー
  function withRunning(fn) {
    if (!enabled) return;
    var a = ensureContext();
    if (!a) return;
    applyMasterGain(a);
    if (a.state === 'running') {
      // ハードウェア起動直後（currentTime === 0）だけ極短ディレイで空振りを防ぐ
      if (a.currentTime === 0) {
        setTimeout(function () {
          if (enabled && ctx === a && a.state === 'running') fn(a);
        }, 40);
        return;
      }
      fn(a);
      return;
    }
    try {
      var p = a.resume();
      if (p && typeof p.then === 'function') {
        p.then(function () {
          if (enabled && ctx === a && a.state === 'running') {
            applyMasterGain(a);
            fn(a);
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }

  // 高さが決まった音（ピッ・ポンなど）
  function tone(freq, dur, opts) {
    opts = opts || {};
    withRunning(function (a) {
      // Safari の過去時刻スキップを防ぐため 20ms の安全マージンを入れる
      var t = a.currentTime + 0.02 + (opts.delay || 0);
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
      osc.stop(t + dur + 0.05);
    });
  }

  // ザッ・シュッなどの雑音
  function hiss(dur, opts) {
    opts = opts || {};
    withRunning(function (a) {
      var t = a.currentTime + 0.02 + (opts.delay || 0);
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
      // WebKit でより安定した第3引数（再生時間指定）で再生
      src.start(t, Math.random() * 0.8, dur + 0.06);
    });
  }

  function startRollNode(a) {
    if (!rollWant || roll || !enabled || !a || !master || !noiseBuf) return;
    try {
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
      src.start(a.currentTime + 0.02);
      roll = { src: src, f: f, g: g };
    } catch (e) {}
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
      if (enabled) {
        unlock();
        tone(784, 0.1, { type: 'triangle', vol: 0.18 });
      } else {
        stopRollNode();
        if (ctx) applyMasterGain(ctx);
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
      if (!enabled || !ctx || ctx.state !== 'running') return;
      if (rollWant && !roll) startRollNode(ctx);
      if (!roll) return;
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
