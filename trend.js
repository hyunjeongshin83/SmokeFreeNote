/* 통계 탭 그래프 — 이 기기 안에서 계산 · 서버 없음 (2026-12-23 · 대표님 요청 「그래프 기록 디스플레이 · 일기형 기록을 과학적 데이터로」)
 *
 * daily(st, now, n)   최근 n일(달력 날짜, 오래된 날이 앞)의 하루 묶음.
 *                     urge 당김 기록 수 · slip 피움 기록 수 · amt 피운 양을 단위(nk: cig·hnb·liquid)별로 더한 묶음(적은 기록이 있을 때만 · 단위가 다르면 더하지 않음) · lv 갈망 세기 평균(약함 1 · 보통 2 · 강함 3)과 lvn 세기를 고른 기록 수
 *                     · use 스티커 사용 수 · rest 안정시 심박 · hr 심박(6시간 평균) · hrv 심박변이 — 값마다 그날 마지막으로 읽힌 Health Connect 값
 *                     (나중 읽기에 안정시 심박이 빠져 있어도 앞서 읽힌 안정시 심박을 버리지 않음 · Codex #47).
 *                     5분 버티기 완료 기록(from)은 원래 당김의 결과라 새 당김으로 세지 않습니다 (renderStats · proSummary 와 같은 기준).
 * dayType(d, start)   "smoked" 피움·사용을 적은 날 · "free" 시작일 뒤 피움·사용을 안 적은 날 · null 그 밖(시작 전 기록 없는 날).
 * compare(days, key, start)  안 피운 날과 피운 날의 평균을 나눠 냅니다. 둘 다 3일 이상일 때만 ok.
 *                     **관련성일 뿐 원인이 아닙니다** — 운동·카페인·잠·스트레스도 심박을 바꿉니다. 화면에 그렇게 적습니다.
 * barsSvg(days) · lineSvg(days, key, start)  숫자로만 그린 SVG 글자열 (사용자가 적은 글자는 들어가지 않음).
 * winMean(logs)      피운 기록에 붙은 앞뒤 30분 심박(hrw: 5분 칸 13개 · -30 ~ +30분)을 칸마다 평균. 값이 4칸 이상인 기록만.
 *                     pre 피우기 전(-30 ~ -5분) 평균 · post 뒤(+5 ~ +30분) 평균. 관련성일 뿐 원인 판정이 아닙니다.
 * winSvg(mean)        그 평균을 점·선으로 (가운데 세로선 = 피운 때).
 * WEAR                헬스 커넥트에 심박을 보내는 기기·앱 목록 (2026-12-23 확인 · 화면 「심박을 보내는 기기」).
 * 브라우저에서는 window.Trend, node 에서는 require() 로 씁니다 (시험: tests/trend.test.mjs).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Trend = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var LV = ["약함", "보통", "강함"];
  function p2(n) { return ("0" + n).slice(-2); }
  function dkey(t) { var d = new Date(t); return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
  function isNum(x) { return typeof x === "number" && isFinite(x); }
  function arr(a) { return Array.isArray(a) ? a : []; }
  function dayStart(t) { var d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function round1(x) { return Math.round(x * 10) / 10; }

  function daily(st, now, n) {
    n = n || 28; st = st || {};
    var days = [], idx = {};
    for (var i = n - 1; i >= 0; i--) {
      var d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);   // 달력 날짜로 뺌 (여름시간에 하루 밀리지 않게)
      var e = new Date(d); e.setDate(e.getDate() + 1);
      var o = { key: dkey(d.getTime()), t0: d.getTime(), t1: e.getTime(), urge: 0, slip: 0, amt: null, lv: null, lvn: 0, use: 0, rest: null, hr: null, hrv: null, _lvs: 0, _lvn: 0, _ht: {} };
      idx[o.key] = o; days.push(o);
    }
    arr(st.logs).forEach(function (r) {
      if (!r || !isNum(r.t) || r.t > now || r.from) return;
      var o = idx[dkey(r.t)]; if (!o) return;
      o.urge++;
      if (r.slip) { o.slip++; if (isNum(r.n) && r.n > 0) { var u = typeof r.nk === "string" && /^(cig|hnb|liquid)$/.test(r.nk) ? r.nk : "cig"; o.amt = o.amt || {}; o.amt[u] = (o.amt[u] || 0) + r.n; } }
      var k = LV.indexOf(r.lv); if (k >= 0) { o._lvs += k + 1; o._lvn++; }
    });
    arr(st.measures).forEach(function (m) {
      if (!m || !isNum(m.t) || m.t > now) return;
      var o = idx[dkey(m.t)]; if (!o) return;
      if (m.kind === "use") o.use++;
      else if (m.kind === "health" && m.v && typeof m.v === "object") {   // 값마다 그날 마지막으로 읽힌 것 — 빈 값이 앞선 좋은 값을 지우지 않게
        [["rest", "restHr"], ["hr", "hrAvg"], ["hrv", "hrvAvg"]].forEach(function (f) {
          var v = m.v[f[1]]; if (!isNum(v) || v <= 0) return;
          if (!(f[0] in o._ht) || m.t > o._ht[f[0]]) { o._ht[f[0]] = m.t; o[f[0]] = v; }
        });
      }
    });
    days.forEach(function (o) { if (o._lvn) o.lv = round1(o._lvs / o._lvn); o.lvn = o._lvn; delete o._lvs; delete o._lvn; delete o._ht; });
    return days;
  }

  function dayType(d, start) {
    if (!d) return null;
    if (d.slip > 0 || d.use > 0) return "smoked";
    if (isNum(start) && d.t0 >= dayStart(start)) return "free";
    return null;
  }

  function stat(xs) {
    if (!xs.length) return { mean: null, n: 0 };
    var s = 0; xs.forEach(function (x) { s += x; });
    return { mean: round1(s / xs.length), n: xs.length };
  }
  function compare(days, key, start) {
    var f = [], s = [];
    arr(days).forEach(function (d) { var v = d[key]; if (!isNum(v)) return; var ty = dayType(d, start); if (ty === "free") f.push(v); else if (ty === "smoked") s.push(v); });
    var a = stat(f), b = stat(s);
    return { free: a, smoked: b, ok: a.n >= 3 && b.n >= 3, diff: a.n && b.n ? round1(a.mean - b.mean) : null };
  }

  // ── SVG (가로 320 · 그래프 칸 좌 28 ~ 우 312) ──
  var W = 320, L = 28, R = 312;
  function xOf(i, n) { return n <= 1 ? (L + R) / 2 : L + (R - L) * (i + 0.5) / n; }
  function lbl(t) { var d = new Date(t); return (d.getMonth() + 1) + "/" + d.getDate(); }
  function xLabels(days, y) {
    var out = "", n = days.length;
    days.forEach(function (d, i) { if ((n - 1 - i) % 7 === 0) out += '<text x="' + xOf(i, n).toFixed(1) + '" y="' + y + '" text-anchor="middle" font-size="11.5" fill="var(--d3)" font-weight="700">' + lbl(d.t0) + '</text>'; });
    return out;
  }

  function barsSvg(days, title) {
    var n = days.length, H = 150, top = 10, bot = 124, mx = 1;
    days.forEach(function (d) { if (d.urge > mx) mx = d.urge; });
    var bw = Math.max(2, (R - L) / n - 3), g = '';
    g += '<line x1="' + L + '" y1="' + bot + '" x2="' + R + '" y2="' + bot + '" stroke="var(--line)" stroke-width="1"/>';
    g += '<text x="' + (L - 4) + '" y="' + (top + 4) + '" text-anchor="end" font-size="11.5" fill="var(--d3)">' + mx + '</text>';
    g += '<text x="' + (L - 4) + '" y="' + bot + '" text-anchor="end" font-size="11.5" fill="var(--d3)">0</text>';
    days.forEach(function (d, i) {
      if (!d.urge) return;
      var x = xOf(i, n) - bw / 2, held = d.urge - d.slip, hh = (bot - top) * held / mx, hs = (bot - top) * d.slip / mx;
      if (hs > 0) g += '<rect x="' + x.toFixed(1) + '" y="' + (bot - hs).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hs.toFixed(1) + '" rx="2" fill="#2B6CB0" stroke="var(--ink)" stroke-width="0.5"/>';
      if (hh > 0) g += '<rect x="' + x.toFixed(1) + '" y="' + (bot - hs - hh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="2" fill="var(--g2)"/>';
    });
    g += xLabels(days, H - 8);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + (title || "") + '" focusable="false">' + g + '</svg>';
  }

  // key 값을 점과 선으로. 피운 날 파란 네모 · 안 피운 날 초록 원 · 그 밖 빈 원. 값이 없는 날은 건너뜀(선이 끊기지 않고 이어짐)
  function lineSvg(days, key, start, title) {
    var n = days.length, H = 150, top = 12, bot = 124, pts = [];
    days.forEach(function (d, i) { if (isNum(d[key])) pts.push({ i: i, v: d[key], ty: dayType(d, start) }); });
    if (!pts.length) return "";
    var lo = Math.min.apply(null, pts.map(function (p) { return p.v; })), hi = Math.max.apply(null, pts.map(function (p) { return p.v; }));
    lo = Math.floor(lo - 2); hi = Math.ceil(hi + 2);
    function yOf(v) { return bot - (bot - top) * (v - lo) / (hi - lo); }
    var g = '<line x1="' + L + '" y1="' + bot + '" x2="' + R + '" y2="' + bot + '" stroke="var(--line)" stroke-width="1"/>';
    g += '<text x="' + (L - 4) + '" y="' + (top + 4) + '" text-anchor="end" font-size="11.5" fill="var(--d3)">' + hi + '</text>';
    g += '<text x="' + (L - 4) + '" y="' + bot + '" text-anchor="end" font-size="11.5" fill="var(--d3)">' + lo + '</text>';
    if (pts.length > 1) g += '<polyline fill="none" stroke="var(--d3)" stroke-width="1.2" stroke-dasharray="3 3" points="' + pts.map(function (p) { return xOf(p.i, n).toFixed(1) + "," + yOf(p.v).toFixed(1); }).join(" ") + '"/>';
    pts.forEach(function (p) {
      var x = xOf(p.i, n), y = yOf(p.v);
      if (p.ty === "smoked") g += '<rect x="' + (x - 4.5).toFixed(1) + '" y="' + (y - 4.5).toFixed(1) + '" width="9" height="9" fill="#2B6CB0" stroke="#fff" stroke-width="1.5"/>';   // 피운 날은 네모 — 색만으로 가르지 않게
      else g += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4.5" fill="' + (p.ty === "free" ? "var(--g6)" : "#fff") + '" stroke="' + (p.ty === "free" ? "#fff" : "var(--d3)") + '" stroke-width="1.5"/>';   // 안 피운 날 초록 원 · 그 밖은 빈 원
    });
    g += xLabels(days, H - 8);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + (title || "") + '" focusable="false">' + g + '</svg>';
  }

  // ── 피운 기록 앞뒤 30분 심박 (2026-12-23 · 대표님 요청) ──
  var WIN = 13;   // -30, -25, … , 0, … , +30 분
  function okWin(a) { return Array.isArray(a) && a.length === WIN && a.filter(function (v) { return isNum(v) && v > 0; }).length >= 4; }
  function winMean(logs) {
    var rs = arr(logs).filter(function (r) { return r && r.slip && okWin(r.hrw); });
    if (!rs.length) return { n: 0, mean: null, pre: null, post: null };
    var mean = [];
    for (var i = 0; i < WIN; i++) { var xs = rs.map(function (r) { return r.hrw[i]; }).filter(function (v) { return isNum(v) && v > 0; }); mean.push(xs.length ? round1(stat(xs).mean) : null); }
    function part(a, b) { var xs = mean.slice(a, b).filter(isNum); return xs.length ? stat(xs).mean : null; }
    return { n: rs.length, mean: mean, pre: part(0, 6), post: part(7, WIN) };
  }
  function winSvg(mean, title) {
    var pts = []; arr(mean).forEach(function (v, i) { if (isNum(v)) pts.push({ i: i, v: v }); });
    if (!pts.length) return "";
    var H = 150, top = 12, bot = 124, n = WIN;
    var lo = Math.floor(Math.min.apply(null, pts.map(function (p) { return p.v; })) - 2), hi = Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.v; })) + 2);
    function yOf(v) { return bot - (bot - top) * (v - lo) / (hi - lo); }
    var x0 = xOf(6, n), g = '<line x1="' + L + '" y1="' + bot + '" x2="' + R + '" y2="' + bot + '" stroke="var(--line)" stroke-width="1"/>';
    g += '<line x1="' + x0.toFixed(1) + '" y1="' + top + '" x2="' + x0.toFixed(1) + '" y2="' + bot + '" stroke="#2B6CB0" stroke-width="1.5" stroke-dasharray="4 3"/>';
    g += '<text x="' + (L - 4) + '" y="' + (top + 4) + '" text-anchor="end" font-size="11.5" fill="var(--d3)">' + hi + '</text><text x="' + (L - 4) + '" y="' + bot + '" text-anchor="end" font-size="11.5" fill="var(--d3)">' + lo + '</text>';
    if (pts.length > 1) g += '<polyline fill="none" stroke="var(--g6)" stroke-width="2" points="' + pts.map(function (p) { return xOf(p.i, n).toFixed(1) + "," + yOf(p.v).toFixed(1); }).join(" ") + '"/>';
    pts.forEach(function (p) { g += '<circle cx="' + xOf(p.i, n).toFixed(1) + '" cy="' + yOf(p.v).toFixed(1) + '" r="3.5" fill="var(--g6)" stroke="#fff" stroke-width="1.2"/>'; });
    [[0, "-30분"], [3, "-15분"], [6, "피움"], [9, "+15분"], [12, "+30분"]].forEach(function (l) { g += '<text x="' + xOf(l[0], n).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11.5" fill="var(--d3)" font-weight="700">' + l[1] + '</text>'; });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + (title || "") + '" focusable="false">' + g + '</svg>';
  }
  // 앱이 heart rate 를 받는 길 — 헬스 커넥트에 심박을 쓰는 기기 앱. hr·rest·hrv: true 보냄 · false 안 보냄 · null 확인 못 함. ex: 운동 중에만
  // 출처(2026-12-23 읽음): 구글 헬스 도움말 「Connect third-party devices & apps」(support.google.com/googlehealth/answer/14236613) · 각 회사 도움말
  var WEAR = [
    { id: "google", name: "핏빗 · 픽셀 워치", app: "구글 헬스(옛 핏빗 앱)", hr: true, rest: true, hrv: true, how: "왼쪽 위 「연결」 › 파트너 앱 › 즐겨 쓰는 건강 앱 동기화 › 설정 › 보낼 항목을 고르고 허용" },
    { id: "samsung", name: "갤럭시 워치 · 핏 · 링", app: "삼성 헬스", hr: true, rest: false, hrv: false, how: "삼성 헬스 › 설정 › 헬스 커넥트 › 앱 권한 › 삼성 헬스 허용, 그다음 설정 › 삼성 계정과 동기화 › 지금 동기화" },
    { id: "garmin", name: "가민", app: "Garmin Connect", hr: true, rest: true, hrv: false, how: "Garmin Connect 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "oura", name: "오우라 링", app: "Oura", hr: true, rest: false, hrv: true, how: "왼쪽 위 메뉴 › 설정 › 데이터 공유 › 헬스 커넥트 › 항목 켜기" },
    { id: "polar", name: "폴라", app: "Polar Flow", hr: true, ex: true, rest: true, hrv: null, how: "일반 설정 › 헬스 커넥트 켜기 › 항목 고르고 허용" },
    { id: "amazfit", name: "어메이즈핏", app: "Zepp", hr: true, rest: true, hrv: false, how: "프로필 › 타사 계정 연결 › 헬스 커넥트" },
    { id: "xiaomi", name: "샤오미 · 레드미 밴드", app: "Mi Fitness", hr: true, ex: true, rest: null, hrv: false, how: "Mi Fitness 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "whoop", name: "웁(WHOOP)", app: "WHOOP", hr: true, ex: true, rest: true, hrv: false, how: "WHOOP 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "coros", name: "코로스", app: "COROS", hr: null, rest: null, hrv: null, how: "프로필 › 설정 › 타사 앱 › 데이터 동기화 › 헬스 커넥트" },
    { id: "withings", name: "위딩스", app: "Withings", hr: null, rest: null, hrv: null, how: "Withings 앱에서 헬스 커넥트를 연결해요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "huawei", name: "화웨이", app: "Huawei Health", none: true, how: "화웨이 헬스는 헬스 커넥트로 직접 보내지 않아요. 구글 플레이에서도 빠졌어요" }
  ];

  return { daily: daily, dayType: dayType, compare: compare, barsSvg: barsSvg, lineSvg: lineSvg, winMean: winMean, winSvg: winSvg, WEAR: WEAR, WIN: WIN, _dkey: dkey };
});
