// 金額を入れるテンキー（数字・00・000 と「万」「億」のボタン）
//   前半 = 押したキーから金額を組み立てる部分（画面なしで検算できる）
//   後半 = 画面に出す部分
(function (root) {
  'use strict';

  var MAN = 1e4;
  var OKU = 1e8;

  // ---------- 前半: 金額の組み立て ----------
  // 例: 「5」「000」→ 5,000 ／「3」「万」「5」「000」→ 35,000 ／「1」「億」「2」「0」「0」「0」「万」→ 120,000,000
  //   committed = 「万」「億」で確定した分 / buffer = いま打っている数字 / unit = 最後に押した単位
  //   fresh = 開いた直後（数字を押すと新しく打ち直す）
  function createEntry(initial) {
    var s = {
      committed: 0,
      buffer: initial === null || initial === undefined ? '' : String(initial),
      unit: null,
      fresh: true,
    };
    var history = []; // 「1字消す」で1つ前に戻すための控え

    function snap() {
      history.push({ committed: s.committed, buffer: s.buffer, unit: s.unit, fresh: s.fresh });
    }

    function digit(d) {
      if (!/^[0-9]+$/.test(String(d))) return false;
      var committed = s.fresh ? 0 : s.committed;
      var unit = s.fresh ? null : s.unit;
      var buf = s.fresh ? '' : s.buffer;
      // 打てる桁数: 「万」の後は4桁（1万未満）・「億」の後は8桁（1億未満）・最初は12桁（1兆未満）
      var maxLen = unit === 'man' ? 4 : unit === 'oku' ? 8 : 12;
      var next = (buf + d).replace(/^0+(?=\d)/, ''); // 頭の余分な0は取る
      if (next.length > maxLen) return false;
      if (!s.fresh && next === buf) return false;
      snap();
      s.committed = committed;
      s.unit = unit;
      s.buffer = next;
      s.fresh = false;
      return true;
    }

    function canUnit(u) {
      if (s.fresh || s.buffer === '') return false;
      var n = Number(s.buffer);
      if (n === 0) return false;
      if (u === 'oku') return s.unit === null && n < 10000;
      if (u === 'man') {
        if (s.unit === 'man') return false;
        if (s.unit === 'oku') return n < 10000;
        return n < OKU;
      }
      return false;
    }

    function unit(u) {
      if (!canUnit(u)) return false;
      var n = Number(s.buffer);
      snap();
      s.committed += n * (u === 'oku' ? OKU : MAN);
      s.buffer = '';
      s.unit = u;
      return true;
    }

    function back() {
      if (history.length) {
        s = history.pop();
        return true;
      }
      if (s.buffer === '') return false;
      s.buffer = s.buffer.slice(0, -1); // 前の値を1字ずつ消す
      s.fresh = false;
      return true;
    }

    function clear() {
      if (s.committed === 0 && s.buffer === '') return false;
      snap();
      s.committed = 0;
      s.buffer = '';
      s.unit = null;
      s.fresh = false;
      return true;
    }

    // いまの金額（何も入っていなければ null）
    function value() {
      if (s.committed === 0 && s.buffer === '') return null;
      return s.committed + (s.buffer === '' ? 0 : Number(s.buffer));
    }

    return { digit: digit, unit: unit, canUnit: canUnit, back: back, clear: clear, value: value };
  }

  // 3桁ごとのカンマ（空なら空文字）
  function formatAmount(v) {
    return v === null ? '' : v.toLocaleString('ja-JP');
  }

  // 欄の文字から金額を読む（空なら null）
  function parseAmount(text) {
    var digits = String(text).normalize('NFKC').replace(/[^\d]/g, '');
    return digits === '' ? null : Number(digits);
  }

  // 「1億2,000万円」の読み方
  function reading(v) {
    if (v === null) return '';
    var oku = Math.floor(v / OKU);
    var man = Math.floor((v % OKU) / MAN);
    var rest = v % MAN;
    var text = '';
    if (oku) text += oku.toLocaleString('ja-JP') + '億';
    if (man) text += man.toLocaleString('ja-JP') + '万';
    if (rest || text === '') text += rest.toLocaleString('ja-JP');
    return text + '円';
  }

  var api = { createEntry: createEntry, formatAmount: formatAmount, parseAmount: parseAmount, reading: reading };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api; // 検算（node）から読むとき
    return;
  }

  // ---------- 後半: 画面 ----------
  var pad = null; // テンキーの箱
  var current = null; // いま入力している欄
  var entry = null;
  var prevValue = '';
  var prevPlaceholder = '';
  var touched = false;
  var inputs = [];

  function $(id) {
    return document.getElementById(id);
  }

  function fieldName(input) {
    var name = input.closest('.field').querySelector('.name');
    return name.childNodes[0].textContent.trim();
  }

  function render() {
    var v = entry.value();
    var disp = $('keypad-value');
    var wrap = disp.parentElement;
    disp.textContent = v === null ? '0' : formatAmount(v);
    if (wrap) wrap.classList.toggle('is-empty', v === null);
    $('keypad-reading').textContent = reading(v);
    pad.querySelector('[data-key="man"]').disabled = !entry.canUnit('man');
    pad.querySelector('[data-key="oku"]').disabled = !entry.canUnit('oku');
  }

  // 置き場所: 狭い画面は下に貼り付け。広い画面は、入力中の箱の結果が隠れないよう隣の箱の上に出す
  function place() {
    var sheet = window.matchMedia('(max-width: 599px)').matches;
    pad.classList.toggle('sheet', sheet);
    if (sheet) {
      pad.style.top = '';
      pad.style.left = '';
      document.body.style.paddingBottom = pad.offsetHeight + 16 + 'px';
      current.scrollIntoView({ block: 'center' });
      return;
    }
    document.body.style.paddingBottom = '';
    var gap = 10;
    var w = pad.offsetWidth;
    var h = pad.offsetHeight;
    var field = current.getBoundingClientRect();
    var panel = current.closest('.panel').getBoundingClientRect();
    var onLeft = panel.left + panel.width / 2 < window.innerWidth / 2;
    var left = onLeft ? panel.right + gap : panel.left - gap - w;
    var top = Math.max(gap, Math.min(field.top, window.innerHeight - h - gap));
    if (left < gap || left + w > window.innerWidth - gap) {
      left = Math.max(gap, Math.min(field.right - w, window.innerWidth - w - gap));
      top = field.bottom + gap;
      if (top + h > window.innerHeight - gap && field.top - gap - h > 0) top = field.top - gap - h;
    }
    pad.style.left = left + window.scrollX + 'px';
    pad.style.top = top + window.scrollY + 'px';
  }

  function open(input) {
    if (current === input) return;
    close();
    current = input;
    prevValue = input.value;
    prevPlaceholder = input.placeholder;
    touched = false;
    // ワンクリックで即空欄にしてすぐ入力できる状態にする（元の値は薄字のヒントとして表示）
    input.placeholder = prevValue !== '' ? prevValue : prevPlaceholder || '0';
    input.value = '';
    entry = createEntry(null);
    input.classList.add('editing');
    $('keypad-name').textContent = fieldName(input);
    var panel = input.closest('.panel');
    pad.classList.toggle('plus', panel.classList.contains('plus'));
    pad.classList.toggle('minus', panel.classList.contains('minus'));
    pad.hidden = false;
    render();
    place();
  }

  function close() {
    if (!current) return;
    current.placeholder = prevPlaceholder;
    if (!touched) {
      // 何も入力せず閉じたときは元の値に戻す
      current.value = prevValue;
    } else if (current.value.trim() === '' && current.defaultValue !== '') {
      // 全部消して閉じた場合、初期値が空欄でない欄は 0 を書く
      current.value = formatAmount(0);
    }
    current.dispatchEvent(new Event('input', { bubbles: true }));
    current.classList.remove('editing');
    current = null;
    entry = null;
    pad.hidden = true;
    document.body.style.paddingBottom = '';
  }

  function press(key) {
    if (!current) return;
    if (key === 'ok') {
      close();
      return;
    }
    if (key === 'clear') {
      touched = true;
      entry.clear();
      current.value = '';
      current.dispatchEvent(new Event('input', { bubbles: true }));
      render();
      return;
    }
    var changed =
      key === 'back'
        ? entry.back()
        : key === 'man' || key === 'oku'
          ? entry.unit(key)
          : entry.digit(key);
    if (!changed) return;
    touched = true;
    current.value = formatAmount(entry.value());
    current.dispatchEvent(new Event('input', { bubbles: true }));
    render();
  }

  // キーボードのキー → テンキーのキー
  function keyOf(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return null;
    if (/^[0-9]$/.test(e.key)) return e.key;
    if (e.key === 'Backspace') return 'back';
    if (e.key === 'Delete') return 'clear';
    if (e.key === 'Enter') return 'ok';
    if (e.key === 'Escape') return 'ok';
    return null;
  }

  function attach(targets) {
    pad = $('keypad');
    inputs = targets;

    inputs.forEach(function (input) {
      input.addEventListener('click', function () {
        open(input);
      });
    });

    document.addEventListener('focusin', function (e) {
      if (inputs.indexOf(e.target) !== -1) open(e.target);
      else if (!pad.contains(e.target)) close();
    });

    document.addEventListener('pointerdown', function (e) {
      if (!current || pad.contains(e.target)) return;
      var label = e.target.closest ? e.target.closest('label') : null;
      if (label && label.contains(current)) return;
      close();
    });

    ['pointerdown', 'mousedown'].forEach(function (type) {
      pad.addEventListener(type, function (e) {
        e.preventDefault();
      });
    });

    pad.addEventListener('click', function (e) {
      var button = e.target.closest('button[data-key]');
      if (button && !button.disabled) press(button.dataset.key);
    });

    document.addEventListener('keydown', function (e) {
      var key = keyOf(e);
      if (key === null) return;
      if (!current) {
        if (inputs.indexOf(document.activeElement) === -1 || e.key === 'Escape') return;
        open(document.activeElement);
        e.preventDefault();
        if (key !== 'ok') press(key);
        return;
      }
      e.preventDefault();
      press(key);
    });

    window.addEventListener('resize', function () {
      if (current) place();
    });
  }

  api.attach = attach;
  root.Keypad = api;
})(typeof window !== 'undefined' ? window : globalThis);
