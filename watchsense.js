/* 시계 물음 — 손목 동작 후보(wristgesture.js)를 받아 「방금 피우셨나요?」 하고 묻고, 답을 이 기기에만 남긴다.
 * 판정이 아니다: 시계는 손 움직임만 보고, 기록은 사람이 「예」라고 한 것만 남긴다.
 * 저장 키는 따로 둔다 (기록 키 smokefree.v1 은 건드리지 않는다 · 「모든 기록 지우기」에서 함께 지운다).
 *   {v:1, on:true|false, items:[{id, t(동작 시각 ms), at(받은 시각 ms), n(동작 수), src:"watch"|"sim"|"ans", ans:null|"yes"|"no", ansAt}]}
 * src "ans": 시계 앱(Ask.kt)에서 사람이 이미 「담배」를 고른 것 (2026-12-27). 시계에서 답했으므로 휴대폰의 「시계 물음」 켜기와 상관없이 받고,
 *   휴대폰을 며칠 열지 않아도 사라지지 않게 7일까지 남겨, 메인에서 그때 당김·기분만 더 골라 기록하게 한다.
 * 후보는 시계 앱(안드로이드 셸이 window.onWatchCandidate 로 넘김)이나, 실제 시계 없이 흐름을 보는 「가상 시계」(src:"sim")에서 온다.
 * 가상 시계로 만든 물음은 상담·클리닉 파일과 통계에 넣지 않는다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WatchSense = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var MAX = 200, NEAR = 10 * 60 * 1000, AGE = 12 * 3600 * 1000;   // 최근 200개 · 10분 안의 후보는 한 번만 · 12시간 지난 물음은 더 묻지 않는다
  var SRC = { watch: 1, sim: 1, ans: 1 }, AGE_ANS = 7 * 24 * 3600 * 1000;
  function ageOf(src) { return src === "ans" ? AGE_ANS : AGE; }

  function num(x) { x = +x; return isFinite(x) ? x : null; }
  function cleanItem(x) {
    if (!x || typeof x !== "object") return null;
    var t = num(x.t), at = num(x.at); if (t === null || t <= 0) return null;
    var ans = x.ans === "yes" || x.ans === "no" ? x.ans : null;
    return { id: "w" + Math.round(t), t: Math.round(t), at: at === null ? Math.round(t) : Math.round(at), n: Math.max(0, Math.min(99, Math.round(num(x.n) || 0))),
      src: SRC[x.src] ? x.src : "watch", ans: ans, ansAt: ans ? (num(x.ansAt) || null) : null };
  }
  /* 시간순 · 실제 시계는 최근 200개, 가상 시계(sim)는 최근 5개만 — 시험이 실제 물음을 밀어내지 않게 */
  function trim(items) {
    items.sort(function (a, b) { return a.t - b.t; });
    var real = items.filter(function (x) { return x.src !== "sim"; }), sim = items.filter(function (x) { return x.src === "sim"; });
    return real.slice(-MAX).concat(sim.slice(-5)).sort(function (a, b) { return a.t - b.t; });
  }
  function clean(o) {
    var items = [], seen = {};
    ((o && Array.isArray(o.items)) ? o.items : []).forEach(function (x) { var c = cleanItem(x); if (c && !seen[c.id]) { seen[c.id] = 1; items.push(c); } });
    return { v: 1, on: !!(o && o.on), items: trim(items) };
  }
  /* 후보 하나를 받는다. 꺼져 있으면(on:false) 받지 않는다 — 가상 시계(sim)는 켜고 끄기와 상관없이 시험용으로 받는다.
   * 같은 흡연에서 나온 후보가 10분 안에 또 오면 새로 묻지 않는다. 돌려주는 item 이 null 이면 묻지 않은 것. */
  function add(state, cand, now) {
    var s = clean(state), c = cleanItem({ t: cand && cand.t, at: now, n: cand && cand.n, src: cand && cand.src });
    if (!c) return { state: s, item: null };
    if (c.src === "watch" && !s.on) return { state: s, item: null };   // 시계에서 이미 고른 답(ans)과 가상 시계(sim)는 켜기와 상관없이
    if (c.t > now + 60000 || now - c.t > ageOf(c.src)) return { state: s, item: null };   // 미래 시각(시계 시간이 틀림)이나 12시간 지나 묻지 못할 것은 받지 않는다
    for (var i = 0; i < s.items.length; i++) { var o = s.items[i]; if (o.src === c.src && Math.abs(o.t - c.t) < NEAR) return { state: s, item: null }; }
    s.items.push(c); s.items = trim(s.items);
    return { state: s, item: c };
  }
  function answer(state, id, ans, now) {
    var s = clean(state);
    if (ans !== "yes" && ans !== "no") return s;
    s.items.forEach(function (x) { if (x.id === id) { x.ans = ans; x.ansAt = now; } });
    return s;
  }
  /* 지금 물을 것 — 답하지 않은 것 가운데 12시간이 안 지난 가장 오래된 것. 물음을 끄면 이미 받은 시계 물음도 묻지 않는다(가상 시계는 시험용이라 그대로) */
  function pending(state, now) {
    var s = clean(state), p = null;
    s.items.forEach(function (x) { if (!x.ans && (s.on || x.src !== "watch") && now - x.t <= ageOf(x.src) && x.t <= now + 60000 && !p) p = x; });
    return p;
  }
  /* 상담·클리닉용 숫자 — 가상 시계는 빼고 센다. open 은 답하지 않은 채 지난 물음 */
  function stats(state) {
    var s = clean(state), r = { asked: 0, yes: 0, no: 0, open: 0 };
    s.items.forEach(function (x) { if (x.src === "sim") return; r.asked++; if (x.ans === "yes") r.yes++; else if (x.ans === "no") r.no++; else r.open++; });
    return r;
  }
  function rows(state) {
    return clean(state).items.filter(function (x) { return x.src !== "sim"; }).map(function (x) {
      return { t: x.t, ans: x.ans === "yes" ? "피웠다고 답함" : x.ans === "no" ? "아니라고 답함" : "답하지 않음" };
    });
  }
  /* 가상 시계 — 담배를 입에 가져갔다 내리는 동작 4번(25초 간격)을 50Hz 가속도로 만든다. 실제 손목 자료가 아니라 흐름 시험용 */
  function demo(start) {
    var G = 9.80665, out = [], hz = 50, dt = 1000 / hz, t0 = +start || 0;
    function at(deg) { var r = deg * Math.PI / 180; return { ax: G * Math.sin(r), ay: 0.3, az: G * Math.cos(r) }; }
    function seg(from, to, sec, t) {
      var n = Math.max(1, Math.round(sec * hz));
      for (var i = 0; i < n; i++) { var e = from + (to - from) * (i / n), a = at(e); out.push({ t: t + i * dt, ax: a.ax, ay: a.ay, az: a.az }); }
      return t + n * dt;
    }
    var t = t0;
    t = seg(5, 5, 3, t);
    for (var k = 0; k < 4; k++) {
      t = seg(5, 70, 0.7, t);    // 올림
      t = seg(70, 70, 2.0, t);   // 입에 머무름
      t = seg(70, 5, 0.7, t);    // 내림
      t = seg(5, 5, 21.6, t);    // 쉬기 (다음 동작까지 약 25초)
    }
    return out;
  }
  /* 백업 합치기 — 이 기기의 켜기 설정은 그대로, 물음·답은 id 로 합친다 */
  function merge(state, other) {
    var s = clean(state), o = clean(other), have = {};
    s.items.forEach(function (x) { have[x.id] = x; });
    o.items.forEach(function (x) { var h = have[x.id]; if (!h) s.items.push(x); else if (!h.ans && x.ans) { h.ans = x.ans; h.ansAt = x.ansAt; } });   // 이 기기에서 답하지 않은 물음은 백업의 답을 받는다
    s.items = trim(s.items); return s;
  }
  return { merge: merge, KEY: "smokefree.watch.v1", clean: clean, add: add, answer: answer, pending: pending, stats: stats, rows: rows, demo: demo, NEAR: NEAR, AGE: AGE, MAX: MAX };
});
