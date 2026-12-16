/* 손목 동작으로 「담배를 입에 가져가는 동작」 후보 찾기 — 규칙 1차 (docs/NATIVE.md 3단계 · 앱은 watchsense.js 로 후보를 받아 물어봄)
 * 입력: 시계 가속도 {t(ms), ax, ay, az (m/s²)} — x 축이 팔뚝 방향(손 쪽 +)이라고 둔다 (Wear OS 시계를 왼손목에 찼을 때의 흔한 방향).
 * 하는 일:
 *   1) 낮은 통과 필터로 중력 방향을 뽑아 팔뚝이 위로 든 각도(elev, 도)를 구한다
 *   2) 한 번의 동작 = 내림(elev<down) → 빠르게 올림(riseMax 안에 up 넘김) → 머무름(holdMin~holdMax 초, 흔들림 작음) → 내림(lowerMax 안에)
 *   3) 한 번의 흡연 후보 = 동작이 minCount 번 이상, 동작 사이 간격이 gapMin~gapMax 초로 이어질 때
 * 후보가 나오면 시계가 「지금 피우고 계신가요?」를 한 번 묻고, 사람이 「예」라고 한 것만 기록한다 — 이 규칙은 판정이 아니라 물어볼 때를 고르는 것.
 * 수치는 시뮬레이션(sim.mjs)에 맞춘 출발값이며 실제 손목 자료로 확인하지 않았다.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WristGesture = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var DEF = { alpha: 0.9, down: 20, up: 45, riseMax: 1.6, lowerMax: 1.6, holdMin: 1.0, holdMax: 4.5, shakeMax: 1.2, gapMin: 8, gapMax: 60, minCount: 3, cooldown: 300 };
  var G = 9.80665;

  function create(opt) {
    var o = {}, k; for (k in DEF) o[k] = DEF[k]; if (opt) Object.keys(opt).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(DEF, k) && isFinite(+opt[k])) o[k] = +opt[k]; });   // 자기 칸만 · 숫자만
    var gx = 0, gy = 0, gz = G, inited = false, lastT = null;
    var state = "idle", tDown = null, tUp = null, holdN = 0, hss = 0, prev = null, tHoldEnd = null;   // hss: 머무는 동안 표본 사이 가속도 벡터 차이의 제곱합 (크기가 같고 방향만 바뀌는 흔들림도 잡게)
    var gestures = [], total = 0, lastCand = -Infinity, out = [];

    function elevOf() { var n = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1; return Math.asin(Math.max(-1, Math.min(1, gx / n))) * 180 / Math.PI; }

    function push(s) {
      var t = +s.t, ax = +s.ax, ay = +s.ay, az = +s.az;
      if (!isFinite(t) || !isFinite(ax) || !isFinite(ay) || !isFinite(az)) return null;
      if (lastT !== null && t <= lastT) return null;   // 시간이 거꾸로 가거나 같은 표본은 버린다
      if (lastT !== null && t - lastT > 1000) { state = "idle"; inited = false; gestures = []; prev = null; }   // 1초 넘게 끊기면 처음부터 (끊기 전 동작과 잇지 않는다)
      lastT = t;
      if (!inited) { gx = ax; gy = ay; gz = az; inited = true; }
      else { var a = o.alpha; gx = a * gx + (1 - a) * ax; gy = a * gy + (1 - a) * ay; gz = a * gz + (1 - a) * az; }
      var e = elevOf(), sec = t / 1000, got = null, cur = [ax, ay, az];

      if (state === "idle") { if (e < o.down) { state = "down"; tDown = sec; } }
      else if (state === "down") {
        if (e < o.down) tDown = sec;                       // 내려 있는 동안 마지막 순간을 기억
        else if (e >= o.up) { if (sec - tDown <= o.riseMax) { state = "hold"; tUp = sec; holdN = 0; hss = 0; } else state = "idle"; }
      } else if (state === "hold") {
        if (e >= o.up) { if (prev) { var dx = ax - prev[0], dy = ay - prev[1], dz = az - prev[2]; holdN++; hss += dx * dx + dy * dy + dz * dz; } if (sec - tUp > o.holdMax) state = "idle"; }   // 너무 오래 들고 있으면 휴대폰 보기 등
        else { tHoldEnd = sec; state = "lower"; }
      } else if (state === "lower") {
        if (e < o.down) {
          var hold = tHoldEnd - tUp, sd = 0;
          if (holdN > 0) sd = Math.sqrt(hss / holdN);   // 표본 사이 흔들림의 크기 (천천히 드는 방향 변화는 거의 안 잡히고, 떨림·흔듦은 잡힌다)
          if (sec - tHoldEnd <= o.lowerMax && hold >= o.holdMin && hold <= o.holdMax && sd <= o.shakeMax) { got = { t: tUp * 1000, hold: +hold.toFixed(2) }; gestures.push(got); total++; }
          state = "down"; tDown = sec;
        } else if (e >= o.up) { state = "hold"; }          // 다시 올렸다 (머무름 계속)
        else if (sec - tHoldEnd > o.lowerMax) state = "idle";
      }
      prev = cur;
      if (got) {
        var g = gestures, i = g.length - 1, n = 1;
        while (i > 0) { var gap = (g[i].t - g[i - 1].t) / 1000; if (gap < o.gapMin || gap > o.gapMax) break; n++; i--; }
        if (g.length > 50) gestures = g.slice(-20);
        if (n >= o.minCount && (t - lastCand) / 1000 >= o.cooldown) { lastCand = t; var c = { t: got.t, at: t, n: n }; out.push(c); if (out.length > 50) out.shift(); return c; }   // 쉬는 시간은 실제로 묻는 때(at) 기준 · 목록은 최근 50개만
      }
      return null;
    }
    return { push: push, candidates: function () { return out.slice(); }, gestures: function () { return gestures.slice(); }, count: function () { return total; }, opts: o };   // gestures() 는 최근 것만 · count() 는 지금까지 모두
  }
  function run(samples, opt) { var d = create(opt); for (var i = 0; i < samples.length; i++) d.push(samples[i]); return { candidates: d.candidates(), gestures: d.gestures(), count: d.count() }; }
  return { create: create, run: run, DEF: DEF };
});
