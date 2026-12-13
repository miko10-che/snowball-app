// 画面の部分: ① Home で選ぶ → ② 数字を入れる → START → ③ アニメーション → 結果
//   計算は calc.js、絵は snow.js、音は sound.js に任せる
(function () {
  'use strict';

  var calc = window.InterestCalc;
  var scene = window.SnowScene;
  var sound = window.Sound;

  function $(id) {
    return document.getElementById(id);
  }

  function yen(value) {
    return Math.round(value).toLocaleString('ja-JP') + '円';
  }

  // 「◯年◯か月」の書き方（結果表示用：0の部分は省く）
  function span(totalMonths) {
    var y = Math.floor(totalMonths / 12);
    var m = totalMonths % 12;
    if (y === 0) return m + 'か月';
    if (m === 0) return y + '年';
    return y + '年' + m + 'か月';
  }

  // HUDのTIME枠用: 年とか月の位置がズレないよう月数欄を2桁固定幅で更新
  function setHudTime(totalMonths) {
    var y = Math.floor(totalMonths / 12);
    var m = totalMonths % 12;
    $('hud-time-y').textContent = String(y);
    $('hud-time-m').textContent = String(m);
  }

  // 欄の文字を数として読む（3桁ごとのカンマ・全角の数字も読める）
  function parseNumber(text) {
    var t = text.normalize('NFKC').replace(/,/g, '').trim();
    return t === '' ? NaN : Number(t);
  }

  // 欄の値（空欄は 0 として読む）
  function valueOf(el) {
    return el.value.trim() === '' ? 0 : parseNumber(el.value);
  }

  // 入力欄を読む。条件に合わなければ欄を赤くして null を返す
  function read(id, check) {
    var el = $(id);
    var value = valueOf(el);
    var ok = Number.isFinite(value) && check(value);
    el.classList.toggle('bad', !ok);
    return ok ? value : null;
  }

  function nonNegative(v) {
    return v >= 0;
  }

  function positive(v) {
    return v > 0;
  }

  function validYears(v) {
    return v >= 0 && v <= calc.MAX_YEARS;
  }

  function startYears(v) {
    return Math.round(v * 12) > 0 && v <= calc.MAX_YEARS;
  }

  function aboveMinus100(v) {
    return v > -100;
  }

  // 利回り・金利: 整数でも小数第1位まで出す（5 → 5.0）。細かい利率は第3位まで
  function formatRate(v) {
    return v.toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 3 });
  }

  function formatYears(v) {
    return v.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
  }

  // ---------- 入力の確認（打っている間は、数字でない文字などを赤くするだけ。結果は出さない） ----------

  var checks = {
    'plus-present': nonNegative,
    'plus-rate': aboveMinus100,
    'plus-monthly': nonNegative,
    'plus-years': validYears,
    'minus-debt': nonNegative,
    'minus-rate': nonNegative,
    'minus-monthly': nonNegative,
    'minus-years': validYears,
  };
  var formats = {
    'plus-rate': formatRate,
    'plus-years': formatYears,
    'minus-rate': formatRate,
    'minus-years': formatYears,
  };

  Object.keys(checks).forEach(function (id) {
    var el = $(id);
    el.addEventListener('input', function () {
      el.dataset.edited = '1';
      read(id, checks[id]);
    });
    var format = formats[id];
    if (format) {
      var defaultPh = el.placeholder;
      // ワンクリック（フォーカス）で即座に空欄にして、すぐ新しい数字を打てるようにする
      el.addEventListener('focus', function () {
        el.dataset.prev = el.value;
        el.dataset.edited = '0';
        el.placeholder = el.value !== '' ? el.value : defaultPh;
        el.value = '';
      });
      // Backspace / Delete を押したときも「空にする編集」とみなす
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' || e.key === 'Delete') {
          el.dataset.edited = '1';
        } else if (e.key === 'Enter') {
          el.blur();
        }
      });
      // 欄を離れたら値を整える（何も打たずに離れたら元の値に戻す）
      el.addEventListener('blur', function () {
        el.placeholder = defaultPh;
        if (el.value.trim() === '') {
          el.value = el.dataset.edited === '1' ? format(0) : el.dataset.prev || format(0);
          read(id, checks[id]);
          return;
        }
        var v = valueOf(el);
        if (!Number.isFinite(v)) {
          read(id, checks[id]);
          return;
        }
        el.value = format(v);
        read(id, checks[id]);
      });
    }
  });

  // 金額の欄はテンキーで入れる
  window.Keypad.attach(Array.prototype.slice.call(document.querySelectorAll('input.amount')));

  // ---------- 画面の切り替え ----------

  var side = null; // 'plus' か 'minus'
  var run = 0;
  var resultAnimRaf = 0;

  function stopResultChara() {
    if (resultAnimRaf) {
      cancelAnimationFrame(resultAnimRaf);
      resultAnimRaf = 0;
    }
  }

  function showScreen(name) {
    $('home').hidden = name !== 'home';
    $('input').hidden = name !== 'input';
    $('stage').hidden = name !== 'stage';
    $('home-button').hidden = name === 'home';
    run++;
    scene.stop();
    stopResultChara();
    if (name === 'home') scene.idle($('home-scene'));
    window.scrollTo(0, 0);
  }

  function choose(picked) {
    side = picked;
    $('plus-panel').hidden = picked !== 'plus';
    $('minus-panel').hidden = picked !== 'minus';
    showScreen('input');
  }

  // 入力を読んで、アニメーションに渡す月ごとの並びを calc.js で作る
  function prepare() {
    if (side === 'plus') {
      var present = read('plus-present', nonNegative);
      var rate = read('plus-rate', aboveMinus100);
      var monthly = read('plus-monthly', nonNegative);
      var years = read('plus-years', startYears);
      if (present === null || rate === null || monthly === null || years === null) return null;
      var plusRows = calc.plusSchedule(rate, years, monthly, present);
      var plusLast = plusRows[plusRows.length - 1];
      var principal = present + plusLast.totalDeposit;
      // 元本がマイナスになっていたら悲しむ、増えていたら（元本以上かつ0より大きければ）喜ぶ
      var plusHappy = plusLast.balance > 0 && plusLast.balance >= principal - 0.5;
      return {
        rows: plusRows,
        months: Math.round(years * 12),
        present: present,
        rate: rate,
        monthly: monthly,
        happy: plusHappy,
      };
    }
    var debt = read('minus-debt', positive);
    var mRate = read('minus-rate', nonNegative);
    var mMonthly = read('minus-monthly', nonNegative);
    var mYears = read('minus-years', startYears);
    if (debt === null || mRate === null || mMonthly === null || mYears === null) return null;
    var debtRows = calc.debtSchedule(debt, mRate, mYears, mMonthly);
    var summary = calc.debtAfter(debt, mRate, mYears, mMonthly);
    // 借金側はゴール前に全ての雪だるまを削れていたら（0円完済なら）喜ぶ、残っていたら悲しむ
    var minusHappy = summary.paidOffMonth !== null;
    return {
      rows: debtRows,
      months: Math.round(mYears * 12),
      debt: debt,
      rate: mRate,
      monthly: mMonthly,
      growing: summary.growing,
      happy: minusHappy,
    };
  }

  // 結果カードのキャラを感情スプライトシートで物理テンポ再生（未読み込み時は静止画フォールバック）
  function playResultChara(sheetSrc, fallbackSrc, frames, fps) {
    stopResultChara();
    var canvas = $('result-chara-canvas');
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var size = 116;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    var myRun = run;
    var sheet = new Image();
    sheet.onload = function () {
      if (myRun !== run) return;
      var cols = 8;
      var totalFrames = frames || 62;
      var playFps = fps || 9;
      var cell = Math.round(sheet.width / cols);
      var startMs = null;
      function tick(ms) {
        if (myRun !== run) return;
        if (startMs === null) startMs = ms;
        var idx = Math.floor(((ms - startMs) / 1000) * playFps) % totalFrames;
        var col = idx % cols;
        var row = Math.floor(idx / cols);
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(sheet, col * cell, row * cell, cell, cell, 0, 0, size, size);
        resultAnimRaf = requestAnimationFrame(tick);
      }
      resultAnimRaf = requestAnimationFrame(tick);
    };
    sheet.onerror = function () {
      if (myRun !== run || !fallbackSrc) return;
      var fb = new Image();
      fb.onload = function () {
        if (myRun !== run) return;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(fb, 0, 0, size, size);
      };
      fb.src = fallbackSrc;
    };
    sheet.src = sheetSrc;
  }

  // アニメーションが終わってから出す結果
  function showResult(job, kind, last) {
    var plus = side === 'plus';
    var happy = job.happy;
    var badge;
    var label;
    var value;
    var rows = [];

    if (plus) {
      label = span(job.months) + '後の金額';
      value = yen(last.balance);
      badge = happy ? 'GOAL! 増えました！' : '元本を下回りました…';
      if (job.present > 0) rows.push(['現在の評価額', yen(job.present)]);
      rows.push(['積立ての合計', yen(last.totalDeposit)]);
      var sign = last.totalInterest >= 0 ? '+' : '−';
      rows.push(['利息の増減', sign + yen(Math.abs(last.totalInterest))]);
      playResultChara(
        happy ? 'images/plus_happy_sheet.png?v=13' : 'images/plus_sad_sheet.png?v=13',
        happy ? 'images/plus_happy.png' : 'images/plus_sad.png',
        happy ? 32 : 62,
        happy ? 8 : 9
      );
    } else if (kind === 'paid') {
      badge = '完済おめでとう！';
      label = '借金が0円になるまで';
      value = span(last.month);
      rows.push(['借金の総額', yen(job.debt)]);
      rows.push(['返済した合計', yen(last.totalPaid)]);
      rows.push(['うち利息', yen(last.totalInterest)]);
      playResultChara('images/minus_happy_sheet.png?v=13', 'images/minus_happy.png', 28, 15);
    } else {
      badge = job.growing ? '返済が追いつかない…' : 'まだ残っています…';
      label = span(job.months) + '後の借金の残り';
      value = yen(last.balance);
      rows.push(['借金の総額', yen(job.debt)]);
      rows.push(['返済した合計', yen(last.totalPaid)]);
      rows.push(['うち利息', yen(last.totalInterest)]);
      if (last.balance > job.debt) rows.push(['最初から増えた分', '+' + yen(last.balance - job.debt)]);
      playResultChara('images/minus_sad_sheet.png?v=13', 'images/minus_sad.png', 62, 9);
    }

    var resultEl = $('result');
    resultEl.classList.toggle('is-happy', happy);
    resultEl.classList.toggle('is-sad', !happy);
    $('result-badge').textContent = badge;
    $('result-label').textContent = label;
    $('result-value').textContent = value;

    var dl = $('result-breakdown');
    dl.textContent = '';
    rows.forEach(function (row) {
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    resultEl.hidden = false;
  }

  function start() {
    var job = prepare();
    if (!job) return;
    sound.unlock();
    var plus = side === 'plus';
    $('stage').classList.toggle('plus', plus);
    $('stage').classList.toggle('minus', !plus);
    $('hud-rate-name').textContent = 'RATE';
    $('hud-rate').textContent = formatRate(job.rate) + '%';
    $('hud-monthly-name').textContent = 'MONTHLY';
    $('hud-monthly').textContent = yen(job.monthly);
    $('hud-balance-name').textContent = plus ? 'SNOWBALL' : 'DEBT';
    $('result').hidden = true;
    showScreen('stage');
    var myRun = run;

    scene.play($('scene'), {
      side: side,
      rows: job.rows,
      months: job.months,
      growing: !plus && job.growing,
      happy: job.happy,
      money: yen,
      onMonth: function (row) {
        setHudTime(row.month);
        $('hud-balance').textContent = yen(row.balance);
      },
      onEnd: function (kind, last) {
        setTimeout(function () {
          if (myRun === run) showResult(job, kind, last);
        }, 900);
      },
    });
  }

  // ---------- ボタン ----------

  Array.prototype.forEach.call(document.querySelectorAll('.pick'), function (button) {
    button.addEventListener('click', function () {
      choose(button.dataset.side);
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-action="start"]'), function (button) {
    button.addEventListener('click', start);
  });
  $('stage-edit').addEventListener('click', function () {
    showScreen('input');
  });
  $('stage-again').addEventListener('click', start);
  $('home-button').addEventListener('click', function () {
    showScreen('home');
  });

  var soundButton = $('sound-button');
  function syncSoundButton() {
    var on = sound.isOn();
    soundButton.setAttribute('aria-pressed', String(on));
    var lbl = soundButton.querySelector('.sound-label');
    if (lbl) lbl.textContent = on ? 'ON' : 'OFF';
  }
  syncSoundButton();
  soundButton.addEventListener('click', function () {
    sound.toggle();
    syncSoundButton();
  });

  showScreen('home');

  // PWA Service Worker 登録（HTTPS / localhost 公開時のみ有効。file:// 直接開きでは静かにスキップ）
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
