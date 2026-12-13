// 複利の雪だるま — 冬季オリンピック競技場・物理運動アニメーション（Canvas描画）
//   計算はしない。calc.js の月ごとの並び（rows）を受け取り、
//   期末払い（毎月：利息が連続で付く → 月の終わりに積立て/返済）のルールと
//   物理・運動エンジン（斜面接地・滑りなし自転・質量弾性・放物弾道・バネ追従走行・感情判定）を
//   100%一致させて毎フレーム描画する。
(function (root) {
  'use strict';

  var COUNT_STEP = 0.78; // カウントダウン 3・2・1・スタート の1ステップ（秒）
  var THROW_GAP = 0.36; // 投げる・削るモーションの最短間隔（秒）
  var FLIGHT = 0.34; // 投げた雪玉が届くまでの時間（秒）
  var SCOOP_HIT_DELAY = 0.04; // 走りの下構えから雪に刃が入る（中段すくい上げヒット）までの時間（秒）
  var SCOOP_MID_END = 0.11; // 中段すくい上げから上振り抜きへ移る時刻（秒）
  var SCOOP_DUR = 0.20; // 下構え→中段すくい上げ→上振り抜き完了までの時間（秒）
  var THROW_HOLD = 0.28; // 最終投球後にリアクションへ移るまでの余韻（秒）
  var GRAVITY = 720; // 雪玉・雪片・ジャンプの重力加速度（px/s²）
  // ゴール感情スプライトシートごとの物理リタイミング設定（地球重力テンポ）
  var REACTION_META = {
    plus_happy_sheet: { cols: 8, frames: 32, fps: 8 }, // 地上から約0.5秒リズムでゆったり跳ねる
    plus_sad_sheet: { cols: 8, frames: 62, fps: 9 }, // 接地固定・涙＆ため息フル演技
    minus_happy_sheet: { cols: 8, frames: 28, fps: 15 }, // 地上ガッツポーズ1.33秒＋重力0.53秒ジャンプ着地
    minus_sad_sheet: { cols: 8, frames: 62, fps: 9 }, // 接地固定・スコップにもたれてため息フル演技
  };

  // 透過PNGの余白補正（実測: 各キャラの足裏は画像高さの 95.1%、雪玉の実直径は 90.2%）
  var FOOT_RATIO = 0.951;
  var SNOWBALL_TRIM = 0.902;

  // 読み込み対象の画像一覧
  var IMAGE_FILES = {
    bg_stadium: 'images/bg_stadium.jpg',
    snowball: 'images/snowball.png',
    pillar_start: 'images/pillar_start.png',
    pillar_goal: 'images/pillar_goal.png',
    plus_stand: 'images/plus_stand.png',
    plus_run1: 'images/plus_run1.png',
    plus_run2: 'images/plus_run2.png',
    plus_run3: 'images/plus_run3.png',
    plus_run4: 'images/plus_run4.png',
    plus_run_sheet: 'images/plus_run_sheet.png',
    plus_windup: 'images/plus_windup.png',
    plus_throw: 'images/plus_throw.png',
    plus_happy: 'images/plus_happy.png',
    plus_happy_sheet: 'images/plus_happy_sheet.png',
    plus_sad: 'images/plus_sad.png',
    plus_sad_sheet: 'images/plus_sad_sheet.png',
    minus_stand: 'images/minus_stand.png',
    minus_run1: 'images/minus_run1.png',
    minus_run2: 'images/minus_run2.png',
    minus_run3: 'images/minus_run3.png',
    minus_run4: 'images/minus_run4.png',
    minus_run_sheet: 'images/minus_run_sheet.png',
    minus_scoop: 'images/minus_scoop.png',
    minus_scoop_mid: 'images/minus_scoop_mid.png',
    minus_scoop_up: 'images/minus_scoop_up.png',
    minus_sweat: 'images/minus_sweat.png',
    minus_happy: 'images/minus_happy.png',
    minus_happy_sheet: 'images/minus_happy_sheet.png',
    minus_sad: 'images/minus_sad.png',
    minus_sad_sheet: 'images/minus_sad_sheet.png',
  };

  var IMG = {};
  Object.keys(IMAGE_FILES).forEach(function (name) {
    var img = new Image();
    img.onload = function () {
      IMG[name] = img;
    };
    img.src = IMAGE_FILES[name] + '?v=15';
  });

  var s = null;
  var raf = 0;

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function lerp(a, b, k) {
    return a + (b - a) * k;
  }

  // ---------- 始める・止める ----------

  // opts: side ('plus'|'minus'), rows, months, growing, happy (boolean),
  //       money (fn), onMonth (fn), onEnd (fn), idle (boolean)
  function play(canvas, opts) {
    stop();
    var rows = opts.rows;
    var maxB = 0;
    rows.forEach(function (r) {
      maxB = Math.max(maxB, r.balance);
    });
    var last = rows[rows.length - 1];
    var initialBalance = rows[0].balance;
    // 積立て側で期間が短いとき（1〜数か月）に、小さな雪玉1個で巨大雪だるまにならないよう
    // 「最大サイズ(rMax)に対応する基準金額 scaleRef」を物理面積ベースで算出する。
    // （毎月の積立て1回分が小さな雪玉サイズ≒半径rMax/6前後になり、36回分以上で堂々の最大サイズへ）
    var monthlyRef = opts.side === 'plus' && rows.length > 1 ? rows[1].deposit || 0 : 0;
    var scaleRef = opts.side === 'plus' ? Math.max(maxB, monthlyRef * 36) : maxB;

    s = {
      canvas: canvas,
      ctx: canvas.getContext('2d'),
      opts: opts,
      rows: rows,
      side: opts.side,
      idle: !!opts.idle,
      growing: !!opts.growing,
      happy: opts.happy !== false,
      n: opts.months,
      maxB: maxB,
      scaleRef: scaleRef,
      duration: clamp(5 + (opts.months / 12) * 0.35, 6, 20),
      paidOff: opts.side === 'minus' && last.month > 0 && last.balance === 0 ? last.month : null,

      // 時間・進行状態
      begin: null,
      now: 0,
      p: 0,
      t: 0,
      count: -1,
      ended: null, // 'goal' | 'paid'
      endedAt: 0,
      reactionAt: 0, // 最後の投球・削りアクションが終わって喜ぶ/悲しむ演出に入る時刻
      reactionStarted: false,
      paidShatteredAt: null,

      // 雪だるまの物理状態（位置・自転角・物理質量・弾性バネ変形）
      ballX: 0,
      ballGx: null,
      ballGy: null,
      ballVx: 0,
      angle: 0,
      simBalance: initialBalance, // 画面上の物理的な雪だるまの質量（金額換算、0のときは雪だるま無し）
      appliedDeposits: 0, // 着弾済みの積立て累計
      appliedPayments: 0, // 削り済みの返済累計
      ballSquash: 0, // 弾性変形（正＝横膨らみ、負＝縦縮み）
      ballSquashV: 0,
      trail: [], // 斜面に残る転がり跡の点列

      // キャラクターの走行物理状態（バネ追従・歩幅連動・着地伸縮・喜びジャンプ）
      rx: 0,
      rvx: 0,
      stridePhase: 0,
      lastStepIndex: 0,
      lean: 0,
      bodySquash: 0,
      bodySquashV: 0,
      jumpY: 0,
      jumpVy: 0,
      runnerInited: false,

      // リアルタイム感情エンジン
      emotion: 'ready', // 'ready' | 'cheerful' | 'excited' | 'effort' | 'nervous' | 'panic' | 'happy' | 'sad'
      emotionIntensity: 0.5,
      emotionTimer: 0,

      // 月次イベントとアクション（期末払い準拠）
      hudMonth: 0,
      lastTriggeredMonth: 0, // 投球または削りトリガーを発火済みの最新月
      pendingAmount: 0,
      lastThrow: -10,
      scoopHits: [], // { hitAt, amount, finalPaid } — 下から上へすくい上げて雪に当たる予約
      scoopArcs: [], // 下から上へ削り上げた軌跡アーク
      shots: [],
      chips: [],
      dust: [],
      sparkles: [],
      confetti: [],
      drops: [],
      flakes: makeFlakes(),
    };

    resize();
    initPositions();
    opts.onMonth(rows[0]);
    raf = requestAnimationFrame(frame);
  }

  // Home 画面用: 冬季オリンピック会場で2人のキャラと雪だるまが待っている演出
  function idle(canvas) {
    play(canvas, {
      side: 'plus',
      idle: true,
      happy: true,
      rows: [{ month: 0, balance: 1, deposit: 0, totalDeposit: 0, totalInterest: 0 }],
      months: 1,
      money: String,
      onMonth: function () {},
      onEnd: function () {},
    });
  }

  function stop() {
    if (s && window.Sound) window.Sound.rollStop();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    s = null;
  }

  function resize() {
    if (!s) return;
    var dpr = window.devicePixelRatio || 1;
    var w = s.canvas.clientWidth;
    var h = s.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    s.canvas.width = Math.round(w * dpr);
    s.canvas.height = Math.round(h * dpr);
    s.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.w = w;
    s.h = h;
    if (!s.idle && s.p <= 0) {
      initPositions();
    }
  }

  window.addEventListener('resize', resize);

  // ---------- 坂道・コース幾何（左が高く、右へ向かって下る物理的な坂道） ----------

  function groundY(x) {
    var w = Math.max(1, s.w);
    var u = clamp(x / w, 0, 1);
    var curve = 1.24 * u - 0.24 * u * u;
    return s.h * (0.62 + 0.16 * curve);
  }

  function groundSlope(x) {
    var w = Math.max(1, s.w);
    var u = clamp(x / w, 0, 1);
    var dCurve = 1.24 - 0.48 * u;
    return (s.h * 0.16 * dCurve) / w;
  }

  function groundAngle(x) {
    return Math.atan(groundSlope(x));
  }

  function laneY(x) {
    return groundY(x) + s.h * 0.12;
  }

  function runnerHeight() {
    return clamp(s.h * 0.29, 76, 126);
  }

  // 残高が 0 のときは雪だるま無し（半径 0）。面積が金額に比例（半径は平方根に比例）
  // 積立てで期間が短いときは scaleRef（最低36回分基準）を使うため、1回の雪玉で巨大化しない！
  function radiusOf(balance) {
    if (balance <= 0.0001 || s.scaleRef <= 0) return 0;
    var rMax = Math.min(s.h * 0.175, s.w * 0.09);
    var r = rMax * Math.sqrt(balance / s.scaleRef);
    return clamp(r, 4.5, rMax);
  }

  function sizes() {
    var rMax = Math.min(s.h * 0.175, s.w * 0.09);
    var rMin = Math.max(6, rMax * 0.095);
    var r0 = radiusOf(s.rows[0].balance);
    var rLast = radiusOf(s.rows[s.rows.length - 1].balance);
    var startGate = Math.max(r0 * 2 + 56, rMax * 1.25 + 62, s.w * 0.21);
    var goalGate = s.w - Math.max(rMax * 1.15 + 24, s.w * 0.11);
    // 雪だるまのスタート位置: 初期雪だるまがある場合、右端（x0 + r0）が startGate と厳密に揃う！
    // 初期評価額 0円（r0 === 0）のときはスタートポール位置から走り出し、1か月目の終わりに誕生する。
    var x0 = startGate - r0;
    var endX = Math.min(s.w - Math.max(rLast, 16) - 12, goalGate + Math.max(18, rLast * 0.35));
    return {
      rMax: rMax,
      rMin: rMin,
      r0: r0,
      startGate: startGate,
      goalGate: goalGate,
      x0: x0,
      endX: endX,
    };
  }

  function initPositions() {
    if (!s || !s.w || !s.h || s.idle) return;
    var z = sizes();
    var r0 = z.r0;
    s.ballX = z.x0;
    if (r0 > 0) {
      var a0 = groundAngle(z.x0);
      s.ballGx = z.x0 - Math.sin(a0) * r0;
      s.ballGy = groundY(s.ballGx);
    } else {
      s.ballGx = null;
      s.ballGy = null;
    }
    s.trail = [];
    // キャラはスタート時点で雪だるま（またはスタートポール）のすぐ後ろに接地して構える
    var startOffset = r0 > 0 ? Math.max(46, r0 + 36) : 34;
    s.rx = clamp(z.x0 - startOffset, 36, s.w - 46);
    s.rvx = 0;
    s.lean = groundAngle(s.rx);
    s.runnerInited = true;
  }

  function courseCurve(p) {
    p = clamp(p, 0, 1);
    var accelEnd = 0.08;
    if (p < accelEnd) {
      var u = p / accelEnd;
      var slopeAtEnd = 1 / (1 - accelEnd * 0.5);
      return 0.5 * slopeAtEnd * accelEnd * u * u;
    }
    var k = 1 / (1 - accelEnd * 0.5);
    return k * (p - accelEnd * 0.5);
  }

  // 時刻 t（月単位）までに連続的に発生した利息の累計（期末払いの直前までの利息を滑らかに計算）
  function continuousInterestAt(t) {
    var rows = s.rows;
    var i = Math.floor(t);
    if (i >= rows.length - 1) return rows[rows.length - 1].totalInterest || 0;
    var f = t - i;
    return lerp(rows[i].totalInterest || 0, rows[i + 1].totalInterest || 0, f);
  }

  function exactRowAt(t) {
    var rows = s.rows;
    var i = Math.floor(t);
    if (i >= rows.length - 1) return rows[rows.length - 1];
    var f = t - i;
    var a = rows[i];
    var b = rows[i + 1];
    return {
      month: t,
      balance: lerp(a.balance, b.balance, f),
      totalDeposit: lerp(a.totalDeposit || 0, b.totalDeposit || 0, f),
      totalInterest: lerp(a.totalInterest || 0, b.totalInterest || 0, f),
      totalPaid: lerp(a.totalPaid || 0, b.totalPaid || 0, f),
    };
  }

  function currentBall() {
    var r = radiusOf(s.simBalance);
    if (s.paidShatteredAt !== null) {
      r *= clamp(1 - (s.now - s.paidShatteredAt) / 0.34, 0, 1);
    }
    var cx = s.ballX;
    var alpha = groundAngle(cx);
    if (r <= 0.5) {
      return { x: cx, y: groundY(cx), gx: cx, gy: groundY(cx), r: 0, alpha: alpha };
    }
    var gx = cx - Math.sin(alpha) * r;
    var gy = groundY(gx);
    var bx = gx + Math.sin(alpha) * r;
    var by = gy - Math.cos(alpha) * r;
    return { x: bx, y: by, gx: gx, gy: gy, r: r, alpha: alpha };
  }

  // dtAhead 秒後の着弾地点を物理予測（まだ雪だるまが無い場合でも誕生予定サイズの位置を狙う）
  function predictBallTarget(dtAhead, hitAmount) {
    var z = sizes();
    var futureRollTime = s.now + dtAhead - COUNT_STEP * 4;
    var fp = futureRollTime <= 0 ? 0 : Math.min(1, futureRollTime / s.duration);
    if (s.paidOff !== null) {
      fp = Math.min(fp, s.paidOff / s.n);
    }
    var cx = lerp(z.x0, z.endX, courseCurve(fp));
    var expectedBal = Math.max(
      s.rows[0].balance + s.appliedDeposits + hitAmount + continuousInterestAt(fp * s.n),
      hitAmount
    );
    var r = radiusOf(expectedBal);
    var alpha = groundAngle(cx);
    var gx = cx - Math.sin(alpha) * r;
    var gy = groundY(gx);
    return { x: gx + Math.sin(alpha) * r, y: gy - Math.cos(alpha) * r, r: r };
  }

  function handPos() {
    var ch = runnerHeight();
    var y = laneY(s.rx) + s.jumpY;
    return { x: s.rx + ch * 0.18, y: y - ch * 0.5 };
  }

  // スコップが雪だるまに物理的に届く距離にいるか判定（置いていかれたら空振りしない！）
  function canReachBall() {
    var b = currentBall();
    if (b.r <= 0.5) return false;
    var ih = runnerHeight();
    var gap = b.x - b.r - s.rx;
    return gap <= ih * 0.72;
  }

  // ---------- 1コマごとの更新（物理・運動・感情ループ） ----------

  function frame(ms) {
    if (!s) return;
    if (s.begin === null) s.begin = ms;
    var prev = s.now;
    s.now = (ms - s.begin) / 1000;
    var dt = Math.min(0.05, Math.max(0.0001, s.now - prev));

    if (!s.ended && !s.idle) {
      var ci = Math.floor(s.now / COUNT_STEP);
      if (ci !== s.count && ci <= 3) {
        s.count = ci;
        sound(ci < 3 ? 'count' : 'go');
        if (ci === 3) sound('rollStart');
      }
      var rollTime = s.now - COUNT_STEP * 4;
      s.p = rollTime <= 0 ? 0 : Math.min(1, rollTime / s.duration);
      s.t = s.p * s.n;

      var reachedPaid = s.paidOff !== null && s.t >= s.paidOff;
      var reachedGoal = !reachedPaid && s.p >= 1;
      if (reachedPaid) {
        s.t = s.paidOff;
        s.p = s.paidOff / s.n;
      }

      // 必ず月末の投球／削りアクションを先に処理してからゴール終了処理へ！
      monthEvents(reachedPaid || reachedGoal, reachedPaid);

      if (reachedPaid) {
        finish('paid');
      } else if (reachedGoal) {
        finish('goal');
      }
    }

    if (!s.idle) {
      stepPhysics(dt);
      // ゴール後の最終アクション（投球・下から上への削り）が完了した瞬間に喜び／悲しみ演出を開始！
      if (s.ended && !s.reactionStarted && s.now >= s.reactionAt && s.shots.length === 0 && s.scoopHits.length === 0) {
        startReaction();
      }
      updateEmotion(dt);
      if (!s.ended && s.p > 0 && window.Sound) {
        var rNow = radiusOf(s.simBalance);
        window.Sound.rollLevel(rNow > 0 ? rNow / sizes().rMax : 0);
      }
    }

    stepParticles(dt);
    draw();

    // ゴール後も感情アニメーションをループさせ続ける（画面遷移時に stop() で停止）
    raf = requestAnimationFrame(frame);
  }

  // 期末払い準拠の月次イベント処理
  function monthEvents(isFinalFrame, isPaidOffFrame) {
    var maxMonthIndex = s.rows.length - 1;

    // 1. スコアボード（HUD）の更新：月末に到達したら表示（借金の最終月は削りが当たった瞬間に更新）
    var reachedM = Math.min(Math.floor(s.t), maxMonthIndex);
    if (reachedM > s.hudMonth && !(s.side === 'minus' && isFinalFrame)) {
      s.hudMonth = reachedM;
      s.opts.onMonth(s.rows[reachedM]);
    }

    // 2. アクション発火タイミング
    //    ・積立て側: 雪玉が月末 t=m にちょうど着弾するよう FLIGHT 秒前から先読みして投球！
    //    ・借金側: 月末 t=m に到達した瞬間に下から上へスコップで削る！
    var triggerT = s.t;
    if (s.side === 'plus' && !isFinalFrame) {
      var leadMonths = (FLIGHT / Math.max(1, s.duration)) * s.n;
      triggerT = Math.min(s.n, s.t + Math.min(0.45, leadMonths));
    }
    var trigM = isFinalFrame ? maxMonthIndex : Math.min(Math.floor(triggerT), maxMonthIndex);

    if (trigM > s.lastTriggeredMonth) {
      for (var k = s.lastTriggeredMonth + 1; k <= trigM; k++) {
        s.pendingAmount += s.side === 'plus' ? s.rows[k].deposit : s.rows[k].payment;
      }
      s.lastTriggeredMonth = trigM;
    }

    // 投球・削りの実行（最終フレームなら間隔に関係なく必ず1回実行して辻褄を合わせる！）
    if (s.pendingAmount > 0 && (s.now - s.lastThrow >= THROW_GAP || isFinalFrame)) {
      triggerAction(s.pendingAmount, isFinalFrame, isPaidOffFrame);
      s.pendingAmount = 0;
    }
  }

  function triggerAction(amount, isFinal, isPaidOff) {
    s.lastThrow = s.now;
    var h = handPos();

    if (s.side === 'plus') {
      // 重力下の放物運動: FLIGHT秒後の雪だるま位置（0円からの誕生位置含む）へ命中する初速を逆算！
      var flightTime = isFinal ? 0.26 : FLIGHT;
      var target = predictBallTarget(flightTime, amount);
      var aimX = target.x - target.r * 0.28;
      var aimY = target.y - target.r * 0.08;
      var vx = (aimX - h.x) / flightTime;
      var vy = (aimY - h.y - 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
      s.shots.push({
        born: s.now,
        age: 0,
        flight: flightTime,
        x: h.x,
        y: h.y,
        vx: vx,
        vy: vy,
        amount: amount,
        spin: Math.random() * 6,
        spinV: 11 + Math.random() * 5,
      });
      s.bodySquashV += 1.6;
      sound('toss');
    } else {
      // 借金側: 走りの下構えから一瞬だけ腰を沈め（0〜0.04s）、
      //         すぐ下から上へキレ良くすくい上げて雪だるまを削る！（返済額 > 0 の月はゴールまで毎回削る）
      s.bodySquashV -= 1.4; // 下へ沈み込むタメ
      s.scoopHits.push({
        hitAt: s.now + SCOOP_HIT_DELAY,
        amount: amount,
        isFinal: !!isFinal,
        isPaidOff: !!isPaidOff,
      });
    }
  }

  // スコップが下から上へ雪だるまを削った瞬間の物理処理
  function executeScoopHit(hit) {
    var b = currentBall();
    s.appliedPayments += hit.amount;
    s.simBalance = Math.max(0, s.rows[0].balance - s.appliedPayments + continuousInterestAt(s.t));

    var impact = clamp(0.9 + (hit.amount / Math.max(1, s.maxB)) * 6.0, 0.75, 2.3);
    s.ballSquashV -= impact * 1.15;
    s.bodySquashV += 1.9; // 下から上へグイッと伸び上がる勢い！

    // 下から上へすくい上げる白い削りアーク軌跡
    if (b.r > 2) {
      s.scoopArcs.push({
        x: b.x - b.r * 0.22,
        y: b.y + b.r * 0.08,
        r: Math.max(24, b.r * 0.92),
        born: s.now,
        dur: 0.16,
      });
    }

    // 雪のかけらを雪だるまの「下側」から「上・後ろ斜め上」へ豪快に跳ね上げる！
    var chipCount = hit.isPaidOff ? 46 : Math.round(clamp(10 + impact * 5, 10, 22));
    for (var i = 0; i < chipCount; i++) {
      var ang = hit.isPaidOff
        ? Math.random() * Math.PI * 2
        : -Math.PI * (0.48 + Math.random() * 0.36); // 上〜左斜め上へすくい上げ！
      var spd = hit.isPaidOff ? 80 + Math.random() * 200 : 120 + Math.random() * 165;
      s.chips.push({
        x: b.x - b.r * (0.55 + Math.random() * 0.25),
        y: b.y + b.r * (0.25 + Math.random() * 0.35),
        vx: Math.cos(ang) * spd + s.ballVx * 0.2,
        vy: Math.sin(ang) * spd - (hit.isPaidOff ? 85 : 55),
        life: 0.78 + Math.random() * 0.42,
        maxLife: 1.2,
        size: 2.4 + Math.random() * 3.8,
      });
    }

    if (hit.isFinal) {
      var lastIdx = s.rows.length - 1;
      s.hudMonth = lastIdx;
      s.opts.onMonth(s.rows[lastIdx]);
    }
    if (hit.isPaidOff) {
      s.paidShatteredAt = s.now;
      s.simBalance = 0;
    }
    sound('scrape');
  }

  function sound(name) {
    if (window.Sound && window.Sound[name]) window.Sound[name]();
  }

  // ---------- 裏側の物理・運動計算エンジン ----------

  function stepPhysics(dt) {
    var z = sizes();

    // 1. 雪だるまの並進位置と速度
    var prevBallX = s.ballX;
    s.ballX = lerp(z.x0, z.endX, courseCurve(s.p));
    s.ballVx = (s.ballX - prevBallX) / dt;

    // 2. 予約された「下から上へのスコップ削りヒット」を実行
    s.scoopHits = s.scoopHits.filter(function (hit) {
      if (s.now < hit.hitAt) return true;
      executeScoopHit(hit);
      return false;
    });

    // 3. 雪だるまの物理質量（面積）の連続更新（期末払い厳密準拠！）
    //    ・利息分だけが月中に連続変化する
    //    ・積立て分は着弾した瞬間（appliedDeposits）、返済分は削った瞬間（appliedPayments）にだけ反映される！
    var targetMass;
    if (s.side === 'plus') {
      targetMass = Math.max(0, s.rows[0].balance + s.appliedDeposits + continuousInterestAt(s.t));
    } else {
      targetMass = Math.max(0, s.rows[0].balance - s.appliedPayments + continuousInterestAt(s.t));
    }
    if (s.ended && s.shots.length === 0 && s.scoopHits.length === 0) {
      targetMass = s.rows[s.rows.length - 1].balance;
    }

    // 0円状態（雪だるま無し）はぴったり 0 のまま保持し、誕生・増減時は滑らかに追従
    if (targetMass <= 0.0001 && s.simBalance <= 0.0001) {
      s.simBalance = 0;
    } else {
      var massRate = s.ended ? 16 : 9.0;
      s.simBalance += (targetMass - s.simBalance) * Math.min(1, dt * massRate);
      if (targetMass <= 0.0001 && s.simBalance < s.maxB * 0.002) {
        s.simBalance = 0;
      }
    }

    // 4. 雪だるまの弾性バネ振動（体積保存のポヨン変形）
    var ballSpringA = -175 * s.ballSquash - 15 * s.ballSquashV;
    s.ballSquashV += ballSpringA * dt;
    s.ballSquash += s.ballSquashV * dt;

    // 5. 斜面上の滑りなし自転角計算（雪だるまが存在するときだけ回転＆轍を記録）
    var b = currentBall();
    if (b.r > 0.5 && s.p > 0 && !s.ended) {
      if (s.ballGx !== null) {
        var dgx = b.gx - s.ballGx;
        var dgy = b.gy - s.ballGy;
        var ds = Math.hypot(dgx, dgy) * (dgx >= 0 ? 1 : -1);
        s.angle += ds / Math.max(b.r, 5);
      }
      if (s.trail.length === 0 || Math.hypot(b.gx - s.trail[s.trail.length - 1].x, b.gy - s.trail[s.trail.length - 1].y) > 5) {
        s.trail.push({ x: b.gx, y: b.gy, r: b.r });
      }
      s.ballGx = b.gx;
      s.ballGy = b.gy;
    } else if (b.r <= 0.5) {
      s.ballGx = null;
      s.ballGy = null;
    }

    // 6. 投げた雪玉の重力放物運動と着弾判定
    s.shots = s.shots.filter(function (sh) {
      sh.age += dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.vy += GRAVITY * dt;
      sh.spin += sh.spinV * dt;

      var dist = b.r > 0.5 ? Math.hypot(sh.x - b.x, sh.y - b.y) : 9999;
      var hit = sh.age >= sh.flight || (b.r > 0.5 && sh.age > sh.flight * 0.5 && dist <= b.r + 8);
      if (!hit) return true;

      // 着弾！0円状態からの初誕生か、既存雪だるまへの合体か
      var wasEmpty = s.simBalance <= 0.0001;
      s.appliedDeposits += sh.amount;
      s.simBalance = Math.max(0, s.rows[0].balance + s.appliedDeposits + continuousInterestAt(s.t));
      var pulse = wasEmpty ? 2.4 : clamp(0.85 + (sh.amount / Math.max(1, s.maxB)) * 7.5, 0.75, 2.3);
      s.ballSquashV += pulse * 1.25;

      // 着弾地点で雪しぶき（初誕生時は少し華やかにボフッと舞う）
      var nb = currentBall();
      var sparkCount = wasEmpty ? 14 : 8;
      for (var i = 0; i < sparkCount; i++) {
        var a = Math.random() * Math.PI * 2;
        var spd = (wasEmpty ? 60 : 45) + Math.random() * 80;
        s.chips.push({
          x: wasEmpty ? nb.x : nb.x - nb.r * 0.45,
          y: nb.y - nb.r * 0.08,
          vx: Math.cos(a) * spd + s.ballVx * 0.25,
          vy: Math.sin(a) * spd - 45,
          life: 0.45 + Math.random() * 0.22,
          maxLife: 0.67,
          size: 2.2 + Math.random() * 2.8,
        });
      }
      if (s.ended) {
        var lastIdx = s.rows.length - 1;
        s.hudMonth = lastIdx;
        s.opts.onMonth(s.rows[lastIdx]);
      }
      sound('hit');
      return false;
    });

    // 7. キャラクターの走行物理（バネ-ダンパー追従＋歩幅連動キネマティクス）
    if (!s.runnerInited) initPositions();
    var ih = runnerHeight();
    var idealOffset = b.r > 0.5 ? Math.max(46, b.r * 0.78 + 38) : 34;
    var targetRx = b.x - idealOffset;
    if (s.ended && s.ended === 'paid') {
      targetRx = s.rx + s.rvx * 0.1;
    }
    targetRx = clamp(targetRx, 36, s.w - 46);

    if (s.p <= 0 && !s.ended) {
      s.rx = targetRx;
      s.rvx = 0;
      s.lean = lerp(s.lean, groundAngle(s.rx) + 0.04, dt * 8);
    } else if (s.ended) {
      s.rvx *= Math.pow(0.03, dt);
      s.rx = clamp(s.rx + s.rvx * dt, 36, s.w - 46);

      // ゴール直後の最終削り・最終投球アクション中はその姿勢を保ち、完了後に喜び／悲しみ姿勢へ
      if (!s.reactionStarted) {
        var sinceAct = s.now - s.lastThrow;
        var scoopLean = s.side === 'minus' ? (sinceAct < SCOOP_HIT_DELAY ? 0.14 : -0.06) : 0.06;
        s.lean = lerp(s.lean, scoopLean, dt * 14);
        s.jumpY = 0;
        s.jumpVy = 0;
      } else {
        s.lean = lerp(s.lean, s.happy ? 0 : 0.05, dt * 8);
        if (s.happy) {
          if (s.jumpY >= 0 && s.jumpVy >= 0) {
            var et = s.now - s.reactionAt;
            if (et < 3.0) {
              s.jumpVy = -245;
              s.bodySquashV += 2.2;
            } else {
              s.jumpY = 0;
              s.jumpVy = 0;
            }
          } else {
            s.jumpVy += GRAVITY * 1.15 * dt;
            s.jumpY += s.jumpVy * dt;
            if (s.jumpY >= 0) {
              s.jumpY = 0;
              s.jumpVy = 0;
              s.bodySquashV -= 2.6;
              spawnFootDust(s.rx, laneY(s.rx), 4);
            }
          }
        } else {
          s.jumpY = 0;
          s.jumpVy = 0;
        }
      }
    } else {
      var springK = 30;
      var damping = 10.5;
      var ax = springK * (targetRx - s.rx) - damping * s.rvx;
      ax = clamp(ax, -520, 680);
      s.rvx += ax * dt;
      s.rx = clamp(s.rx + s.rvx * dt, 36, s.w - 46);

      var strideLen = ih * (s.growing ? 0.34 : 0.42);
      var moveDist = Math.max(0, s.rvx * dt);
      var minCadence = s.growing ? 7.8 : 3.2;
      var phaseDelta = Math.max((moveDist / Math.max(18, strideLen)) * Math.PI, minCadence * dt);
      s.stridePhase += phaseDelta;

      var stepIndex = Math.floor(s.stridePhase / Math.PI);
      if (stepIndex > s.lastStepIndex) {
        s.lastStepIndex = stepIndex;
        s.bodySquashV -= 1.05;
        spawnFootDust(s.rx, laneY(s.rx), s.emotion === 'excited' || s.emotion === 'panic' ? 4 : 2);
      }

      var slopeA = groundAngle(s.rx);
      var speedLean = clamp(s.rvx / 230, 0, 1.1) * 0.14;
      var panicLean = s.emotion === 'panic' ? 0.08 : 0;
      // スコップすくい上げ中（下→上）は体の前傾→上向き起こしを連動させる！
      var sinceScoop = s.now - s.lastThrow;
      var actionLean = 0;
      if (s.side === 'minus' && sinceScoop >= 0 && sinceScoop < SCOOP_DUR) {
        actionLean = sinceScoop < SCOOP_HIT_DELAY ? 0.12 : -0.10;
      }
      s.lean = lerp(s.lean, slopeA + speedLean + panicLean + actionLean, Math.min(1, dt * 12));
    }

    var bodySpringA = -190 * s.bodySquash - 18 * s.bodySquashV;
    s.bodySquashV += bodySpringA * dt;
    s.bodySquash += s.bodySquashV * dt;
  }

  function spawnFootDust(x, y, count) {
    for (var i = 0; i < count; i++) {
      s.dust.push({
        x: x - 8 + (Math.random() - 0.5) * 14,
        y: y - 2 - Math.random() * 3,
        vx: -38 - Math.random() * 52,
        vy: -22 - Math.random() * 32,
        r: 2.2 + Math.random() * 3.2,
        life: 0.38 + Math.random() * 0.24,
        maxLife: 0.62,
      });
    }
  }

  // ---------- リアルタイム感情エンジン ----------

  function updateEmotion(dt) {
    s.emotionTimer += dt;
    if (s.ended && s.reactionStarted) {
      s.emotion = s.happy ? 'happy' : 'sad';
      s.emotionIntensity = 1;
      return;
    }
    if (s.p <= 0) {
      s.emotion = 'ready';
      s.emotionIntensity = 0.7;
      return;
    }

    var row = exactRowAt(s.t);
    var firstBal = s.rows[0].balance;

    if (s.side === 'plus') {
      var principal = firstBal + (row.totalDeposit || 0);
      var interest = row.totalInterest || 0;
      if (principal > 0 && row.balance < principal - 1) {
        s.emotion = 'nervous';
        s.emotionIntensity = clamp(((principal - row.balance) / Math.max(1, principal)) * 2.5, 0.4, 1);
      } else if (principal > 0 && interest > principal * 0.16) {
        s.emotion = 'excited';
        s.emotionIntensity = clamp(interest / Math.max(1, principal), 0.5, 1);
      } else {
        s.emotion = 'cheerful';
        s.emotionIntensity = 0.65;
      }
    } else {
      if (s.growing && s.p > 0.08) {
        s.emotion = 'panic';
        s.emotionIntensity = clamp(0.4 + s.p * 0.8, 0.5, 1);
      } else if (firstBal > 0 && row.balance <= firstBal * 0.32 && s.p > 0.15) {
        s.emotion = 'excited';
        s.emotionIntensity = clamp(1 - row.balance / Math.max(1, firstBal * 0.35), 0.6, 1);
      } else if (firstBal > 0 && s.p > 0.45 && row.balance > firstBal * 0.72) {
        s.emotion = 'nervous';
        s.emotionIntensity = 0.7;
      } else {
        s.emotion = 'effort';
        s.emotionIntensity = 0.75;
      }
    }

    if ((s.emotion === 'excited' || s.emotion === 'happy') && Math.random() < dt * (s.emotion === 'happy' ? 12 : 7)) {
      var ih = runnerHeight();
      s.sparkles.push({
        x: s.rx + (Math.random() - 0.5) * ih * 0.9,
        y: laneY(s.rx) - ih * (0.4 + Math.random() * 0.7),
        vy: -20 - Math.random() * 25,
        size: 4 + Math.random() * 5,
        color: s.side === 'plus' ? '#ffd230' : '#ff9b26',
        life: 0.75 + Math.random() * 0.35,
        maxLife: 1.1,
      });
    }
  }

  // ゴール到達時の終了処理（直前の投球・スコップ削りが完了するまでアクションを見せ切る！）
  function finish(kind) {
    s.ended = kind;
    s.endedAt = s.now;
    sound('rollStop');

    // 借金の最終削りまたは積立ての最終投球が進行中なら、それが終わる時刻まで待ってからリアクション開始！
    var hold = 0;
    if (s.side === 'minus' && (s.scoopHits.length > 0 || s.now - s.lastThrow < SCOOP_DUR)) {
      hold = Math.max(0.04, s.lastThrow + SCOOP_DUR + 0.04 - s.now);
    } else if (s.side === 'plus' && (s.shots.length > 0 || s.now - s.lastThrow < THROW_HOLD)) {
      var shotRemain = 0;
      s.shots.forEach(function (sh) {
        shotRemain = Math.max(shotRemain, sh.flight - sh.age);
      });
      hold = Math.max(shotRemain + 0.14, s.lastThrow + THROW_HOLD - s.now, 0.05);
    }
    s.reactionAt = s.now + hold;

    if (hold <= 0.01) {
      startReaction();
    }
  }

  // 最終アクション完遂後の喜び／悲しみリアクション開始
  function startReaction() {
    if (s.reactionStarted) return;
    s.reactionStarted = true;
    s.reactionAt = s.now;

    var lastIdx = s.rows.length - 1;
    s.hudMonth = lastIdx;
    s.opts.onMonth(s.rows[lastIdx]);
    s.simBalance = s.rows[lastIdx].balance;

    var y = laneY(s.rx);
    if (s.happy) {
      var palette = ['#ff4d5a', '#ffd026', '#21a6ff', '#1bd17c', '#ffffff', '#ff8bd1'];
      for (var c = 0; c < 72; c++) {
        s.confetti.push({
          x: s.rx + (Math.random() - 0.5) * 210,
          y: y - runnerHeight() * (0.5 + Math.random() * 1.15),
          vx: (Math.random() - 0.5) * 240,
          vy: -140 - Math.random() * 200,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 11,
          w: 6 + Math.random() * 6,
          h: 4 + Math.random() * 4,
          color: palette[c % palette.length],
          life: 3.8,
        });
      }
    } else {
      for (var d = 0; d < 18; d++) {
        s.drops.push({
          x: s.rx + (Math.random() - 0.5) * 56,
          y: y - runnerHeight() * 1.02 - Math.random() * 26,
          vy: 42 + Math.random() * 46,
          life: 2.8 + Math.random() * 1.2,
        });
      }
    }

    sound(s.ended === 'paid' ? 'paid' : s.happy ? 'goal' : 'lose');
    s.opts.onEnd(s.ended, s.rows[lastIdx]);
  }

  function stepParticles(dt) {
    s.scoopArcs = s.scoopArcs.filter(function (arc) {
      return s.now - arc.born < arc.dur;
    });

    s.chips.forEach(function (c) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.vy += GRAVITY * 0.55 * dt;
      var gy = laneY(c.x) + 4;
      if (c.y > gy && c.vy > 0) {
        c.y = gy;
        c.vy *= -0.32;
        c.vx *= 0.68;
      }
      c.life -= dt;
    });
    s.chips = s.chips.filter(function (c) {
      return c.life > 0;
    });

    s.dust.forEach(function (d) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 65 * dt;
      d.vx *= Math.pow(0.35, dt);
      d.r += dt * 4.2;
      d.life -= dt;
    });
    s.dust = s.dust.filter(function (d) {
      return d.life > 0;
    });

    s.sparkles.forEach(function (sp) {
      sp.y += sp.vy * dt;
      sp.life -= dt;
    });
    s.sparkles = s.sparkles.filter(function (sp) {
      return sp.life > 0;
    });

    s.confetti.forEach(function (cf) {
      cf.x += cf.vx * dt;
      cf.y += cf.vy * dt;
      cf.vx *= Math.pow(0.45, dt);
      cf.vy += 240 * dt;
      cf.rot += cf.vr * dt;
      cf.life -= dt;
    });
    s.confetti = s.confetti.filter(function (cf) {
      return cf.life > 0;
    });

    s.drops.forEach(function (dr) {
      dr.y += dr.vy * dt;
      dr.life -= dt;
    });
    s.drops = s.drops.filter(function (dr) {
      return dr.life > 0;
    });

    s.flakes.forEach(function (f) {
      f.y += f.v * dt;
      f.x += Math.sin(s.now * 1.1 + f.phase) * 0.015 * dt + 0.008 * dt;
      if (f.y > 1) {
        f.y = 0;
        f.x = Math.random();
      }
      if (f.x < 0) f.x += 1;
      if (f.x > 1) f.x -= 1;
    });
  }

  function makeFlakes() {
    var list = [];
    for (var i = 0; i < 48; i++) {
      list.push({
        x: Math.random(),
        y: Math.random(),
        v: 0.04 + Math.random() * 0.07,
        r: 1.2 + Math.random() * 2.2,
        phase: Math.random() * 6,
      });
    }
    return list;
  }

  // ---------- 描画 ----------

  var COLORS = { plus: '#0f9d68', minus: '#e34a3b' };
  var FONT = '"M PLUS Rounded 1c", "Zen Kaku Gothic New", -apple-system, "Hiragino Sans", sans-serif';

  function draw() {
    var c = s.ctx;
    var w = s.w;
    var h = s.h;
    if (!w || !h) return;
    var accent = COLORS[s.side];
    c.clearRect(0, 0, w, h);

    // 1. 冬季オリンピック競技場の背景イラスト（左高→右低の下り坂）
    if (IMG.bg_stadium) {
      drawCover(IMG.bg_stadium, w, h);
    } else {
      drawFallbackSky(w, h);
    }

    if (s.idle) {
      drawHomeShowcase(w, h);
      drawFlakes(w, h);
      return;
    }

    var z = sizes();
    var b = currentBall();

    // 2. コース上のスタートライン・ゴールライン
    drawCourseLine(z.startGate, '#0f9d68');
    drawCourseLine(z.goalGate, '#e34a3b');

    // 3. 雪だるまの転がった跡（雪だるまが存在した区間のみ描画）
    if (s.trail.length > 1) {
      c.save();
      c.strokeStyle = 'rgba(130, 176, 218, 0.42)';
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (var ti = 1; ti < s.trail.length; ti++) {
        var t0 = s.trail[ti - 1];
        var t1 = s.trail[ti];
        c.lineWidth = Math.max(4, t1.r * 0.34);
        c.beginPath();
        c.moveTo(t0.x, t0.y);
        c.lineTo(t1.x, t1.y);
        c.stroke();
      }
      c.restore();
    }

    // 4. スタート柱・ゴール柱（奥側に幅広の柱を1本ずつ。縦書きSTART/GOAL表示・旗なし）
    drawPillar(z.startGate, 'start');
    drawPillar(z.goalGate, 'goal');

    // 5. 雪だるま（残高 0 のときは描画しない）
    drawBall(b, accent);

    // 6. 下から上へスコップで削り上げた軌跡アーク
    s.scoopArcs.forEach(function (arc) {
      var k = clamp((s.now - arc.born) / arc.dur, 0, 1);
      c.save();
      c.globalAlpha = (1 - k) * 0.85;
      c.strokeStyle = '#ffffff';
      c.lineWidth = 6 * (1 - k * 0.5);
      c.lineCap = 'round';
      // 雪だるまの左下（約 125°）から左上（約 225°）へ下から上へすくい上げる弧！
      var aStart = Math.PI * (0.72 + k * 0.22);
      var aEnd = Math.PI * (0.88 + k * 0.44);
      c.beginPath();
      c.arc(arc.x, arc.y, arc.r, aStart, aEnd, false);
      c.stroke();
      c.restore();
    });

    // 7. 投げた雪玉（重力放物線・投げた雪玉のサイズも実際の積立て額の面積と一致させる）
    s.shots.forEach(function (sh) {
      var sr = clamp(radiusOf(sh.amount), 6.5, 13);
      if (IMG.snowball) {
        var drawR = sr / SNOWBALL_TRIM;
        c.save();
        c.translate(sh.x, sh.y);
        c.rotate(sh.spin);
        c.drawImage(IMG.snowball, -drawR, -drawR, drawR * 2, drawR * 2);
        c.restore();
      } else {
        c.fillStyle = '#ffffff';
        c.strokeStyle = '#4a6b90';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(sh.x, sh.y, 7, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
    });

    // 8. 足元の粉雪パーティクル
    s.dust.forEach(function (d) {
      c.fillStyle = 'rgba(255, 255, 255, ' + clamp(d.life / d.maxLife, 0, 0.85).toFixed(3) + ')';
      c.beginPath();
      c.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      c.fill();
    });

    // 9. 走るキャラクター
    drawRunner();

    // 10. キラキラ星パーティクル
    s.sparkles.forEach(function (sp) {
      c.save();
      c.globalAlpha = clamp(sp.life / sp.maxLife, 0, 1);
      drawFourPointStar(c, sp.x, sp.y, sp.size, sp.color);
      c.restore();
    });

    // 11. 雪のかけら
    c.fillStyle = '#ffffff';
    c.strokeStyle = 'rgba(130, 175, 215, 0.7)';
    c.lineWidth = 1;
    s.chips.forEach(function (ch) {
      c.globalAlpha = clamp(ch.life / (ch.maxLife || 0.85), 0, 1);
      c.beginPath();
      c.arc(ch.x, ch.y, ch.size, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    });
    c.globalAlpha = 1;

    // 13. ゴール演出（紙吹雪・悲しみのしずく）
    s.confetti.forEach(function (cf) {
      c.save();
      c.globalAlpha = clamp(cf.life / 1.2, 0, 1);
      c.translate(cf.x, cf.y);
      c.rotate(cf.rot);
      c.fillStyle = cf.color;
      c.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
      c.restore();
    });

    s.drops.forEach(function (dr) {
      c.save();
      c.globalAlpha = clamp(dr.life / 1.5, 0, 0.85);
      c.fillStyle = '#5ca9e6';
      c.beginPath();
      c.moveTo(dr.x, dr.y - 6);
      c.quadraticCurveTo(dr.x + 5, dr.y + 1, dr.x, dr.y + 5);
      c.quadraticCurveTo(dr.x - 5, dr.y + 1, dr.x, dr.y - 6);
      c.fill();
      c.restore();
    });

    // 14. 降る雪
    drawFlakes(w, h);

    // 15. カウントダウン・終了メッセージ
    drawCountdown();
    drawEndText(accent);
  }

  // 背景画像(bg_stadium.jpg)のフェンス下端（雪コースの奥端）のキャンバスY座標を実測曲線から算出
  function fenceBaseY(canvasX) {
    var img = IMG.bg_stadium;
    if (!img || !img.width || !img.height) {
      var u0 = clamp(canvasX / Math.max(1, s.w), 0, 1);
      return s.h * (0.50 + 0.10 * u0);
    }
    var k = Math.max(s.w / img.width, s.h / img.height);
    var iw = img.width * k;
    var ih = img.height * k;
    var ox = (s.w - iw) / 2;
    var oy = (s.h - ih) * 0.62;
    var imgU = clamp((canvasX - ox) / iw, 0, 1);
    var imgV = 0.506 + 0.345 * imgU - 0.228 * imgU * imgU;
    return oy + imgV * ih + 3;
  }

  // 1点透視図法で「奥の柱の足元 → コース上の通過点(courseX, groundY) → 画面下端」を一直線に計算
  function perspectiveGate(courseX) {
    var vpX = s.w * 0.5;
    var vpY = -s.h * 0.25;
    var cy = groundY(courseX);
    var denom = Math.max(1, cy - vpY);
    var approxFarY = fenceBaseY(courseX);
    var tFar = (approxFarY - vpY) / denom;
    var farX = vpX + (courseX - vpX) * tFar;
    var farY = fenceBaseY(farX);
    // フェンス高さに再収束させて柱の台座がフェンス手前の雪面にピッタリ乗るようにする
    tFar = (farY - vpY) / denom;
    farX = vpX + (courseX - vpX) * tFar;
    var tNear = (s.h - vpY) / denom;
    var nearX = vpX + (courseX - vpX) * tNear;
    return {
      farX: farX,
      farY: farY,
      nearX: nearX,
      nearY: s.h,
    };
  }

  // 遠近感付きコース横断ライン（奥ほど細く、手前に来るほど太く広がる透視点線）
  function drawCourseLine(x, color) {
    var c = s.ctx;
    var g = perspectiveGate(x);
    var segments = 10;
    c.save();
    c.strokeStyle = color;
    c.lineCap = 'butt';
    for (var i = 0; i < segments; i++) {
      // 手前ほど間隔と長さが少しずつ広がる遠近配分
      var u0 = Math.pow(i / segments, 1.18);
      var u1 = Math.pow((i + 0.58) / segments, 1.18);
      var x0 = lerp(g.farX, g.nearX, u0);
      var y0 = lerp(g.farY, g.nearY, u0);
      var x1 = lerp(g.farX, g.nearX, u1);
      var y1 = lerp(g.farY, g.nearY, u1);
      var mid = (u0 + u1) * 0.5;
      c.globalAlpha = lerp(0.24, 0.38, mid);
      c.lineWidth = lerp(3.2, 7.6, mid);
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
    }
    c.restore();
  }

  function drawHomeShowcase(w, h) {
    var c = s.ctx;
    var baseY = h * 0.88;
    var r = Math.min(h * 0.19, w * 0.085);
    var cx = w * 0.5;

    c.fillStyle = 'rgba(65, 112, 170, 0.24)';
    c.beginPath();
    c.ellipse(cx, baseY + 1, r * 0.92, r * 0.22, 0, 0, Math.PI * 2);
    c.fill();

    if (IMG.snowball) {
      var drawR = r / SNOWBALL_TRIM;
      c.save();
      c.translate(cx, baseY - r);
      c.drawImage(IMG.snowball, -drawR, -drawR, drawR * 2, drawR * 2);
      c.restore();
    }

    var ch = clamp(h * 0.56, 92, 140);
    var lx = cx - Math.min(w * 0.26, r + ch * 0.95);
    var rx = cx + Math.min(w * 0.26, r + ch * 0.95);
    var breathL = Math.sin(s.now * 2.2) * 0.015;
    var breathR = Math.sin(s.now * 2.2 + 1.4) * 0.015;

    if (IMG.plus_stand) {
      drawGroundedStanding(IMG.plus_stand, lx, baseY, ch, breathL);
    }
    if (IMG.minus_stand) {
      drawGroundedStanding(IMG.minus_stand, rx, baseY, ch, breathR);
    }
  }

  function drawGroundedStanding(img, x, footY, ih, breath) {
    var c = s.ctx;
    var iw = (img.width / img.height) * ih;
    c.fillStyle = 'rgba(65, 112, 170, 0.22)';
    c.beginPath();
    c.ellipse(x, footY + 1, ih * 0.25, 6, 0, 0, Math.PI * 2);
    c.fill();

    c.save();
    c.translate(x, footY);
    c.scale(1 - breath * 0.4, 1 + breath);
    c.drawImage(img, -iw / 2, -ih * FOOT_RATIO, iw, ih);
    c.restore();
  }

  function drawFlakes(w, h) {
    var c = s.ctx;
    c.fillStyle = 'rgba(255, 255, 255, 0.9)';
    s.flakes.forEach(function (f) {
      c.beginPath();
      c.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
      c.fill();
    });
  }

  function drawCover(img, w, h) {
    var k = Math.max(w / img.width, h / img.height);
    var iw = img.width * k;
    var ih = img.height * k;
    s.ctx.drawImage(img, (w - iw) / 2, (h - ih) * 0.62, iw, ih);
  }

  function drawFallbackSky(w, h) {
    var c = s.ctx;
    var sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#5bb5f0');
    sky.addColorStop(0.55, '#d6eeff');
    sky.addColorStop(1, '#ffffff');
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
  }

  function drawBall(b, accent) {
    if (b.r <= 0.5) return;
    var c = s.ctx;

    c.save();
    c.translate(b.gx, b.gy + 1);
    c.rotate(b.alpha);
    c.fillStyle = 'rgba(65, 112, 170, 0.25)';
    c.beginPath();
    c.ellipse(0, 0, b.r * 0.88, Math.max(3, b.r * 0.22), 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    var sx = 1 + clamp(s.ballSquash * 0.085, -0.14, 0.16);
    var sy = 1 / sx;

    if (IMG.snowball) {
      var drawR = b.r / SNOWBALL_TRIM;
      c.save();
      c.translate(b.x, b.y);
      c.rotate(b.alpha);
      c.scale(sx, sy);
      c.rotate(s.angle - b.alpha);
      c.drawImage(IMG.snowball, -drawR, -drawR, drawR * 2, drawR * 2);
      c.restore();
      if (s.growing) {
        c.save();
        c.translate(b.x, b.y);
        c.rotate(b.alpha);
        c.scale(sx, sy);
        c.fillStyle = 'rgba(227, 74, 59, ' + (redness() * 0.45).toFixed(3) + ')';
        c.beginPath();
        c.arc(0, 0, b.r * 0.96, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      return;
    }

    var g = c.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.1, b.x, b.y, b.r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#cfe4f5');
    c.fillStyle = g;
    c.strokeStyle = accent;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }

  function redness() {
    var b0 = s.rows[0].balance;
    if (s.maxB <= b0) return 0;
    return clamp((exactRowAt(s.t).balance - b0) / (s.maxB - b0), 0, 1);
  }

  // スタート・ゴールの幅広競技用柱（奥のフェンス手前に1本のみ、遠近法サイズ・縦書き START / GOAL）
  function drawPillar(courseX, kind) {
    var c = s.ctx;
    var g = perspectiveGate(courseX);
    var x = g.farX;
    var baseY = g.farY;
    var height = clamp(s.h * 0.34, 102, 146);
    var img = IMG['pillar_' + kind];

    // 足元の接地影（奥側フェンス沿いの雪面に接地）
    c.save();
    c.fillStyle = 'rgba(55, 98, 152, 0.24)';
    c.beginPath();
    c.ellipse(x, baseY + 1, Math.max(14, height * 0.15), 4.5, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    if (img && img.height > 0) {
      var drawW = (img.width / img.height) * height;
      c.drawImage(img, x - drawW / 2, baseY - height * 0.99, drawW, height);
      return;
    }

    // 画像読み込み前のフォールバック柱（縦書き START / GOAL）
    var pw = Math.max(26, Math.round(height * 0.19));
    var rx = x - pw / 2;
    var ry = baseY - height;
    var col = kind === 'goal' ? '#e34a3b' : '#0f9d68';
    c.save();
    c.fillStyle = col;
    c.strokeStyle = '#1b355c';
    c.lineWidth = 3;
    c.beginPath();
    c.roundRect ? c.roundRect(rx, ry, pw, height, 6) : c.rect(rx, ry, pw, height);
    c.fill();
    c.stroke();
    var letters = (kind === 'goal' ? 'GOAL' : 'START').split('');
    c.fillStyle = '#ffffff';
    c.font = '900 ' + Math.round(pw * 0.62) + 'px ' + FONT;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    var step = (height - 28) / letters.length;
    for (var i = 0; i < letters.length; i++) {
      c.fillText(letters[i], x, ry + 14 + step * (i + 0.5));
    }
    c.restore();
  }

  // キャラクターのコマ送り選択（下→中→上のスコップすくい上げ＆最終アクション完遂後のリアクション）
  function pickRunnerSprite() {
    var isPlus = s.side === 'plus';

    // 最終アクションが終わってリアクション開始後のみ喜び／悲しみへ切り替え
    if (s.ended && s.reactionStarted) {
      var rKey = isPlus
        ? s.happy
          ? 'plus_happy_sheet'
          : 'plus_sad_sheet'
        : s.happy
          ? 'minus_happy_sheet'
          : 'minus_sad_sheet';
      var rSheet = IMG[rKey];
      var rMeta = REACTION_META[rKey];
      if (rSheet && rSheet.width > 0 && rMeta) {
        var rIdx = Math.floor(Math.max(0, s.now - s.reactionAt) * rMeta.fps) % rMeta.frames;
        return {
          sheet: rSheet,
          key: rKey,
          cols: rMeta.cols,
          cell: Math.round(rSheet.width / rMeta.cols),
          index: rIdx,
          isReaction: true,
        };
      }
      if (isPlus) {
        return s.happy ? IMG.plus_happy || IMG.plus_stand : IMG.plus_sad || IMG.plus_stand;
      }
      return s.happy ? IMG.minus_happy || IMG.minus_stand : IMG.minus_sad || IMG.minus_sweat || IMG.minus_stand;
    }

    if (s.p <= 0 && !s.ended) {
      return isPlus ? IMG.plus_stand || IMG.plus_run1 : IMG.minus_stand || IMG.minus_run1;
    }

    var sinceThrow = s.now - s.lastThrow;
    if (isPlus) {
      if (sinceThrow >= 0 && sinceThrow < 0.11) return IMG.plus_windup || IMG.plus_run1;
      if (sinceThrow >= 0 && sinceThrow < 0.28) return IMG.plus_throw || IMG.plus_run2;
      if (IMG.plus_run_sheet && IMG.plus_run_sheet.height > 0) {
        var pCount = Math.max(1, Math.round(IMG.plus_run_sheet.width / IMG.plus_run_sheet.height));
        var pNorm = (((s.stridePhase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
        return {
          sheet: IMG.plus_run_sheet,
          cols: pCount,
          cell: IMG.plus_run_sheet.height,
          index: Math.floor(pNorm * pCount) % pCount,
          isReaction: false,
        };
      }
      var plusFrames = [IMG.plus_run1, IMG.plus_run2, IMG.plus_run3, IMG.plus_run4].filter(Boolean);
      if (plusFrames.length > 0) {
        var idxP = Math.floor((s.stridePhase / (Math.PI * 0.5)) % plusFrames.length);
        return plusFrames[idxP];
      }
      return IMG.plus_stand;
    }

    // マイナス側：走りの「下向き構え」からそのまま「下→中→上」へスパッと一気にすくい上げ！
    //   0.00〜0.04s: 低く差し込む（minus_scoop）
    //   0.04〜0.11s: 中段へ力強くすくい上げ（minus_scoop_mid）
    //   0.11〜0.20s: 頭上へ高く振り抜く（minus_scoop_up）
    if (sinceThrow >= 0 && sinceThrow < SCOOP_DUR) {
      if (sinceThrow < SCOOP_HIT_DELAY) return IMG.minus_scoop || IMG.minus_run1;
      if (sinceThrow < SCOOP_MID_END) return IMG.minus_scoop_mid || IMG.minus_scoop_up || IMG.minus_scoop || IMG.minus_run1;
      return IMG.minus_scoop_up || IMG.minus_scoop_mid || IMG.minus_scoop || IMG.minus_run1;
    }
    // 返済が追いつかないときも静止画で滑らず、24コマの滑らかな下向きスコップ全力疾走＋汗＆青ざめ演出で追いかける！
    if (IMG.minus_run_sheet && IMG.minus_run_sheet.height > 0) {
      var mCount = Math.max(1, Math.round(IMG.minus_run_sheet.width / IMG.minus_run_sheet.height));
      var mNorm = (((s.stridePhase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
      return {
        sheet: IMG.minus_run_sheet,
        cols: mCount,
        cell: IMG.minus_run_sheet.height,
        index: Math.floor(mNorm * mCount) % mCount,
        isReaction: false,
      };
    }
    var minusFrames = [IMG.minus_run1, IMG.minus_run2, IMG.minus_run3, IMG.minus_run4].filter(Boolean);
    if (minusFrames.length > 0) {
      var idxM = Math.floor((s.stridePhase / (Math.PI * 0.5)) % minusFrames.length);
      return minusFrames[idxM];
    }
    return IMG.minus_stand;
  }

  function drawRunner() {
    var c = s.ctx;
    var x = s.rx;
    var ground = laneY(x);
    var ih = runnerHeight();
    var sprite = pickRunnerSprite();
    var isSheet = sprite && sprite.sheet;
    var isReactionSheet = isSheet && sprite.isReaction;

    var liftY = 0;
    var panicShakeX = 0;
    var sadBreath = 0;
    if (s.ended && s.reactionStarted) {
      // 動画由来のゴール感情シートは本物のジャンプ・うなだれが入っているため人工上下動を無効化
      if (!isReactionSheet) {
        liftY = s.jumpY;
        if (!s.happy) {
          sadBreath = Math.sin((s.now - s.reactionAt) * 2.4) * 0.028;
        }
      }
    } else if (s.p > 0 && !s.ended) {
      if (!isSheet) {
        var speedFactor = clamp(Math.abs(s.rvx) / 95, 0.25, 1);
        liftY = -Math.pow(Math.abs(Math.sin(s.stridePhase)), 1.6) * 3.5 * speedFactor;
      }
      if (s.emotion === 'panic') {
        panicShakeX = Math.sin(s.now * 38) * 1.4;
      }
    } else if (!s.ended) {
      sadBreath = Math.sin(s.now * 4.5) * 0.016;
    }

    // 接地影（地面に固定。ジャンプ中のコマでは影も自然に小さく薄くする）
    var shadowScale = clamp(1 + liftY / 58, 0.48, 1);
    if (isReactionSheet && sprite.key === 'minus_happy_sheet' && sprite.index >= 20) {
      var jumpK = Math.sin(((sprite.index - 20) / 7) * Math.PI);
      shadowScale = clamp(1 - jumpK * 0.38, 0.55, 1);
    } else if (isReactionSheet && sprite.key === 'plus_happy_sheet') {
      var hopK = Math.sin(((sprite.index % 4) / 3) * Math.PI);
      shadowScale = clamp(1 - hopK * 0.16, 0.78, 1);
    }
    c.save();
    c.translate(x, ground + 1);
    c.rotate(groundAngle(x));
    c.fillStyle = 'rgba(65, 112, 170, ' + (0.24 * shadowScale).toFixed(3) + ')';
    c.beginPath();
    c.ellipse(0, 0, ih * 0.25 * shadowScale, 5.5 * shadowScale, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    var sy = isReactionSheet ? 1 : 1 + clamp(s.bodySquash * 0.055, -0.09, 0.1) + sadBreath;
    var sx = 1 / sy;

    if (isSheet) {
      var sh = sprite.sheet;
      var cell = sprite.cell;
      var col = sprite.index % sprite.cols;
      var row = Math.floor(sprite.index / sprite.cols);
      // 喜びジャンプシートはジャンプ高さ分だけ余白が多いため描画枠を少し大きめに調整して身長を揃える
      var drawH = isReactionSheet && s.happy ? ih * 1.15 : ih;
      c.save();
      c.translate(x + panicShakeX, ground + liftY);
      c.rotate(isReactionSheet ? 0 : s.lean);
      c.scale(sx, sy);
      c.drawImage(sh, col * cell, row * cell, cell, cell, -drawH / 2, -drawH * FOOT_RATIO, drawH, drawH);
      c.restore();
    } else if (sprite) {
      var iw = (sprite.width / sprite.height) * ih;
      c.save();
      c.translate(x + panicShakeX, ground + liftY);
      c.rotate(s.lean);
      c.scale(sx, sy);
      c.drawImage(sprite, -iw / 2, -ih * FOOT_RATIO, iw, ih);
      c.restore();
    }

    drawEmotionOverlay(x + panicShakeX, ground + liftY, ih);
  }

  // ---------- 感情表現オーバーレイ ----------

  function drawEmotionOverlay(x, footY, ih) {
    var c = s.ctx;
    var headY = footY - ih * 0.88;
    var em = s.emotion;

    if (em === 'panic') {
      drawGloomLines(c, x - ih * 0.08, headY + ih * 0.06, ih * 0.22);
      drawSweatDrops(c, x, headY + ih * 0.12, 3);
      drawExclamationBadge(c, x + ih * 0.28, headY - 6, '!!', '#e34a3b');
    } else if (em === 'nervous') {
      drawSweatDrops(c, x + ih * 0.18, headY + ih * 0.1, 1);
      drawExclamationBadge(c, x + ih * 0.26, headY - 4, '', '#3b9be8', true);
    } else if (em === 'sad') {
      drawGloomLines(c, x, headY + ih * 0.05, ih * 0.22);
    } else if (em === 'excited') {
      var pulse = 1 + Math.sin(s.now * 10) * 0.14;
      drawFourPointStar(c, x - ih * 0.28, headY - 4, 7 * pulse, '#ffd026');
      drawFourPointStar(c, x + ih * 0.3, headY + 4, 6 * pulse, '#fff4a3');
      if (s.side === 'plus') {
        drawMusicNote(c, x + ih * 0.26, headY - 14 + Math.sin(s.now * 7) * 4, '#ff6ba9');
      } else {
        drawFlameIcon(c, x + ih * 0.26, headY - 12 + Math.sin(s.now * 11) * 2.5);
      }
    } else if (em === 'cheerful') {
      var bobN = Math.sin(s.now * 5.2) * 3.5;
      drawMusicNote(c, x + ih * 0.26, headY - 10 + bobN, '#0f9d68');
      drawFourPointStar(c, x - ih * 0.26, headY + 2, 4.5, '#ffd026');
    } else if (em === 'effort') {
      if (s.now - s.lastThrow < SCOOP_DUR) {
        drawEffortSparks(c, x + ih * 0.28, headY - 4, '#ff8d24');
      }
    } else if (em === 'happy') {
      var p1 = 1 + Math.sin(s.now * 9) * 0.18;
      drawFourPointStar(c, x - ih * 0.34, headY - 6, 8.5 * p1, '#ffd026');
      drawFourPointStar(c, x + ih * 0.34, headY - 10, 7.5 * p1, '#ff6ba9');
      drawFourPointStar(c, x, headY - 22, 9 * p1, '#fff399');
    } else if (em === 'ready' && s.count >= 2) {
      drawEffortSparks(c, x + ih * 0.26, headY - 6, '#f6b923');
    }
  }

  function drawFourPointStar(c, x, y, r, color) {
    c.save();
    c.translate(x, y);
    c.fillStyle = color;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.4;
    c.beginPath();
    for (var i = 0; i < 8; i++) {
      var ang = (i * Math.PI) / 4;
      var rad = i % 2 === 0 ? r : r * 0.34;
      var px = Math.cos(ang) * rad;
      var py = Math.sin(ang) * rad;
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }

  function drawMusicNote(c, x, y, color) {
    c.save();
    c.translate(x, y);
    c.fillStyle = color;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 2.6;
    c.lineJoin = 'round';
    c.beginPath();
    c.ellipse(-3, 5, 4.5, 3.3, -0.35, 0, Math.PI * 2);
    c.stroke();
    c.fill();
    c.beginPath();
    c.moveTo(0.8, 4);
    c.lineTo(0.8, -8);
    c.quadraticCurveTo(8, -6, 6, 0);
    c.lineWidth = 2.4;
    c.strokeStyle = '#ffffff';
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 1.9;
    c.stroke();
    c.restore();
  }

  function drawFlameIcon(c, x, y) {
    c.save();
    c.translate(x, y);
    c.fillStyle = '#ff5226';
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(0, -10);
    c.quadraticCurveTo(8, -2, 6, 5);
    c.quadraticCurveTo(0, 10, -6, 5);
    c.quadraticCurveTo(-8, -2, 0, -10);
    c.fill();
    c.stroke();
    c.fillStyle = '#ffd538';
    c.beginPath();
    c.moveTo(0, -4);
    c.quadraticCurveTo(4, 1, 3, 5);
    c.quadraticCurveTo(0, 7.5, -3, 5);
    c.quadraticCurveTo(-4, 1, 0, -4);
    c.fill();
    c.restore();
  }

  function drawEffortSparks(c, x, y, color) {
    c.save();
    c.translate(x, y);
    c.strokeStyle = color;
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    var angles = [-0.9, -0.35, 0.2];
    for (var i = 0; i < angles.length; i++) {
      var a = angles[i];
      c.beginPath();
      c.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
      c.lineTo(Math.cos(a) * 12, Math.sin(a) * 12);
      c.stroke();
    }
    c.restore();
  }

  function drawGloomLines(c, x, y, spanW) {
    c.save();
    c.strokeStyle = 'rgba(56, 98, 165, 0.55)';
    c.lineWidth = 2;
    c.lineCap = 'round';
    for (var i = -2; i <= 2; i++) {
      var lx = x + i * (spanW * 0.22);
      var len = 10 + (Math.abs(i) % 2) * 5;
      c.beginPath();
      c.moveTo(lx, y - 6);
      c.lineTo(lx, y - 6 + len);
      c.stroke();
    }
    c.restore();
  }

  function drawExclamationBadge(c, x, y, text, color, isDrop) {
    c.save();
    c.translate(x, y + Math.sin(s.now * 14) * 2);
    if (isDrop) {
      c.fillStyle = '#5bbcf7';
      c.strokeStyle = '#ffffff';
      c.lineWidth = 1.8;
      c.beginPath();
      c.moveTo(0, -8);
      c.quadraticCurveTo(6.5, 1, 0, 7);
      c.quadraticCurveTo(-6.5, 1, 0, -8);
      c.fill();
      c.stroke();
    } else {
      c.font = '900 16px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 4;
      c.strokeStyle = '#ffffff';
      c.strokeText(text, 0, 0);
      c.fillStyle = color;
      c.fillText(text, 0, 0);
    }
    c.restore();
  }

  function drawSweatDrops(c, x, y, count) {
    c.save();
    c.fillStyle = '#4fb2f5';
    for (var d = 0; d < count; d++) {
      var k = (s.now * 2.1 + d / count) % 1;
      var dx = x - 18 - d * 5 - k * 15;
      var dy = y - 6 + k * 18;
      c.globalAlpha = 1 - k;
      c.beginPath();
      c.moveTo(dx, dy - 5);
      c.quadraticCurveTo(dx + 4, dy, dx, dy + 3.5);
      c.quadraticCurveTo(dx - 4, dy, dx, dy - 5);
      c.fill();
    }
    c.restore();
  }

  function drawCountdown() {
    var rollStart = COUNT_STEP * 4;
    if (s.idle || s.now >= rollStart) return;
    var i = Math.floor(s.now / COUNT_STEP);
    var k = (s.now % COUNT_STEP) / COUNT_STEP;
    var text = ['3', '2', '1', 'START!'][i];
    var c = s.ctx;
    c.save();
    c.globalAlpha = clamp(1 - k * 0.65, 0, 1);
    var size = (i < 3 ? 96 : 62) * (1.25 - k * 0.3);
    c.font = '900 ' + Math.round(Math.min(size, s.h * 0.34)) + 'px ' + FONT;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 10;
    c.lineJoin = 'round';
    c.strokeStyle = '#ffffff';
    c.strokeText(text, s.w / 2, s.h * 0.36);
    c.fillStyle = i === 3 ? '#f6b923' : COLORS[s.side];
    c.fillText(text, s.w / 2, s.h * 0.36);
    c.restore();
  }

  function drawEndText(accent) {
    if (!s.ended || !s.reactionStarted) return;
    var c = s.ctx;
    var k = clamp((s.now - s.reactionAt) / 0.4, 0, 1);
    var scale = lerp(0.8, 1, k);
    var text;
    var fill;
    if (s.side === 'plus') {
      text = s.happy ? 'GOAL!' : '元本マイナス…';
      fill = s.happy ? '#f3a914' : '#536885';
    } else if (s.ended === 'paid') {
      text = '完済！借金 0円！';
      fill = '#f3a914';
    } else if (s.growing) {
      text = '返済が追いつかない…';
      fill = '#e34a3b';
    } else {
      text = '削り切れなかった…';
      fill = '#536885';
    }

    c.save();
    c.globalAlpha = k;
    c.translate(s.w / 2, s.h * 0.26);
    c.scale(scale, scale);
    var px = Math.round(Math.min(44, s.h * 0.13, s.w * 0.085));
    c.font = '900 ' + px + 'px ' + FONT;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 9;
    c.lineJoin = 'round';
    c.strokeStyle = '#ffffff';
    c.strokeText(text, 0, 0);
    c.fillStyle = fill || accent;
    c.fillText(text, 0, 0);
    c.restore();
  }

  root.SnowScene = { play: play, idle: idle, stop: stop };
})(window);
