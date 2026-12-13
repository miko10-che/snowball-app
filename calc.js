// 複利の計算（画面から切り離した計算だけの部品）
// 決まり:
//   ・月ごとの複利。月の利率 = 年の利率 ÷ 12（表計算ソフトの FV 関数に「年利/12」「年数*12」を渡すのと同じ）
//   ・積立ても返済も「月の終わり」に行う（FV 関数の支払期日 = 期末 と同じ）
(function (root) {
  'use strict';

  var MAX_YEARS = 100; // 計算の繰り返しの上限（100年 = 1,200か月）

  function months(years) {
    return Math.round(years * 12);
  }

  // 増える側: 今ある金額と毎月の積立てが、年数の後にいくらになるか
  //   FV(年利/12, 年数*12, -毎月の金額, -現在の評価額) と同じ値
  //   present = 現在の評価額（FV 関数の4番目「現在価値」。無ければ 0）
  function futureValue(annualRatePct, years, monthly, present) {
    var r = annualRatePct / 100 / 12;
    var n = months(years);
    var pv = present || 0;
    var growth = Math.pow(1 + r, n);
    var fromMonthly = r === 0 ? monthly * n : (monthly * (growth - 1)) / r;
    var total = pv * growth + fromMonthly;
    var principal = monthly * n;
    return {
      months: n,
      total: total, // 年数の後の金額
      present: pv, // 現在の評価額
      principal: principal, // これからの積立ての合計
      gain: total - pv - principal, // 増えた分
    };
  }

  // 増える側の月ごとの並び（アニメーション用）
  //   1か月ずつ「利息が付く → 月の終わりに積み立てる」を繰り返す（最後の値は futureValue と同じ）
  //   rows[0] = スタート時点、rows[m] = m か月目の終わり
  function plusSchedule(annualRatePct, years, monthly, present) {
    var r = annualRatePct / 100 / 12;
    var n = months(years);
    var balance = present || 0;
    var totalDeposit = 0;
    var totalInterest = 0;
    var rows = [{ month: 0, balance: balance, interest: 0, deposit: 0, totalDeposit: 0, totalInterest: 0 }];
    for (var m = 1; m <= n; m++) {
      var interest = balance * r;
      balance += interest + monthly;
      totalInterest += interest;
      totalDeposit += monthly;
      rows.push({
        month: m,
        balance: balance, // その月の終わりの金額
        interest: interest, // その月に付いた利息
        deposit: monthly, // その月の積立て
        totalDeposit: totalDeposit, // 積立ての合計
        totalInterest: totalInterest, // 利息で増えた分の合計
      });
    }
    return rows;
  }

  // 減る側の月ごとの並び
  //   毎月「利息が付く → 返済する」を1か月ずつ繰り返す
  //   途中で残りが0円になったら、その月で止める（並びもそこで終わる）
  //   rows[0] = スタート時点、rows[m] = m か月目の返済の後
  function debtSchedule(debt, annualRatePct, years, monthly) {
    var r = annualRatePct / 100 / 12;
    var n = months(years);
    var balance = debt;
    var totalPaid = 0;
    var totalInterest = 0;
    var rows = [{ month: 0, balance: balance, interest: 0, payment: 0, totalPaid: 0, totalInterest: 0 }];

    // 借金が0円なら、返すものが無いので繰り返さない
    for (var m = 1; m <= (debt > 0 ? n : 0); m++) {
      var interest = balance * r;
      balance += interest;
      totalInterest += interest;
      var pay = Math.min(monthly, balance); // 最後の月は残りの分だけ払う
      balance -= pay;
      totalPaid += pay;
      var paidOff = balance < 0.005;
      if (paidOff) balance = 0;
      rows.push({
        month: m,
        balance: balance, // 返済の後の借金の残り
        interest: interest, // その月に付いた利息
        payment: pay, // その月の返済
        totalPaid: totalPaid, // 返済した合計
        totalInterest: totalInterest, // 払った利息の合計
      });
      if (paidOff) break;
    }
    return rows;
  }

  // 減る側: 借金が、年数の後にいくら残るか（debtSchedule の最後の行から読む）
  //   途中で残りが0円になったら「何か月目で0円になったか」を返す
  function debtAfter(debt, annualRatePct, years, monthly) {
    var r = annualRatePct / 100 / 12;
    var rows = debtSchedule(debt, annualRatePct, years, monthly);
    var last = rows[rows.length - 1];
    return {
      months: months(years),
      balance: last.balance, // 年数の後の借金の残り（0円になったら 0）
      paidOffMonth: last.month > 0 && last.balance === 0 ? last.month : null, // 0円になった月（ならなければ null）
      totalPaid: last.totalPaid, // 返済した金額の合計
      totalInterest: last.totalInterest, // そのうち利息の分
      firstMonthInterest: debt * r, // 最初の月に付く利息
      growing: monthly < debt * r, // 返済が利息より少ない = 借金が増えていく
    };
  }

  var api = {
    MAX_YEARS: MAX_YEARS,
    futureValue: futureValue,
    debtAfter: debtAfter,
    plusSchedule: plusSchedule,
    debtSchedule: debtSchedule,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api; // 検算（node）から読むとき
  } else {
    root.InterestCalc = api; // ブラウザから読むとき
  }
})(typeof window !== 'undefined' ? window : globalThis);
