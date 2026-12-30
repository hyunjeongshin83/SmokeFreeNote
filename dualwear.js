/* 시계와 링을 함께 찰 때 — 값마다 어느 기기 것을 쓸지 정합니다. 금연노트·금주노트가 같은 파일을 씁니다 (원본: SmokeFreeNote/dualwear.js).
 * 대표님 요청 2026-12-30 「연구가설 입증 후 기능 기준으로 앱 메뉴를 … 와치+링 동시 착용시 센싱내용의 계산 건강정보」.
 *
 * 어느 기기 것을 쓸지는 공개 연구(다른 연구진이 실제 기기를 심전도·수면다원검사와 비교한 것 · PubMed 초록 2026-12-30)가 뒷받침하는 것만 정합니다.
 * 근거가 없는 값은 고르지 않고 모두 보여 줍니다. 두 기기의 차이는 「서로 맞는 정도」이지 정확도가 아닙니다.
 * 판정하지 않습니다: 질병·흡연·음주·피로를 말하지 않습니다. 값은 이 기기 안에서만 계산하고 저장하지 않습니다.
 *
 * 안드로이드 앱(셸)의 Native.readBySource({hours}) → window.onNativeBySource(r) 로 받은 r 을 plan(r) 로 정리합니다 (HealthConnectManager.readBySource).
 * 실제 시계·링 두 개로는 시험하지 못했습니다. 가짜 응답으로만 시험했습니다 (tests/dualwear.test.mjs).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DualWear = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  /* 헬스 커넥트에 값을 쓰는 앱 → 어떤 기기인지. 확인한 패키지 이름만 적고, 모르는 앱은 「모름」으로 둡니다 (기기 종류를 짐작하지 않음) */
  var SRC = {
    "com.ouraring.oura": ["오우라 링", "ring"],
    "com.fitbit.FitbitMobile": ["핏빗 · 픽셀 워치", "watch"],
    "com.garmin.android.apps.connectmobile": ["가민", "watch"],
    "com.sec.android.app.shealth": ["삼성 헬스 (워치·링을 나누지 못해요)", "unknown"]
  };
  var CITE = {
    kinnunen: ["Kinnunen 2020 (오우라 소속 저자)", "https://doi.org/10.1088/1361-6579/ab840a"],
    cao: ["Cao 2022", "https://doi.org/10.2196/27487"],
    liang: ["Liang 2024", "https://doi.org/10.3390/s24237475"],
    gielen: ["Gielen 2026", "https://doi.org/10.2196/85186"],
    asgari: ["Asgari Mehrabadi 2020", "https://doi.org/10.2196/20465"],
    miller: ["Miller 2022", "https://doi.org/10.3390/s22166317"]
  };
  /* 값마다 고르는 규칙 — prefer 는 근거가 가리키는 기기 종류. null 은 근거가 없어 고르지 않음 */
  var RULES = [
    { m: "hrNight", label: "밤 심박", unit: "회/분", prefer: "ring", cite: ["kinnunen", "cao"],
      why: "링은 밤에 잰 심박이 심전도와 가깝게 나왔어요" },
    { m: "hrvNight", label: "밤 심박 변이 (RMSSD)", unit: "ms", prefer: "ring", cite: ["liang", "cao"],
      why: "링의 밤 심박 변이는 30분 넘게 묶으면 심전도와 가까워졌어요. 45세 이상은 오차가 컸어요" },
    { m: "hrDay", label: "낮 심박", unit: "회/분", prefer: "watch", cite: ["gielen"],
      why: "낮 활동 중에는 픽셀 워치 2가 평균 4.9회/분, 오우라 링을 포함한 4종은 9~14회/분 틀렸어요" },
    { m: "sleepMin", label: "잠든 시간", unit: "시간", prefer: "ring", cite: ["asgari", "miller"],
      why: "링의 잠든 시간이 시계보다 기준에 가까웠어요. 수면 단계는 어느 기기도 50~65%만 맞아 보여 드리지 않아요" },
    { m: "steps", label: "걸음", unit: "걸음", prefer: null, cite: [],
      why: "걸음을 비교한 연구는 정리하지 않았어요. 기기마다 값을 그대로 보여 드려요" }
  ];
  var KINDL = { ring: "링", watch: "시계", unknown: "모름" };

  function esc(x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function num(x) { return typeof x === "number" && isFinite(x); }
  function who(pkg) { var s = SRC[pkg]; return s ? { label: s[0], kind: s[1] } : { label: "다른 앱 (" + String(pkg).slice(0, 60) + ")", kind: "unknown" }; }
  function val(src, m) {   // [평균, 개수] 또는 숫자 → 보일 값 (없으면 null)
    var x = src[m];
    if (Array.isArray(x)) return num(x[0]) && x[1] > 0 ? { v: x[0], n: x[1] } : null;
    // 걸음·수면은 셸이 「기록 없음」을 null 로 보낸다 — 0은 잰 값이라 숨기지 않는다 (#160 Codex)
    if (m === "sleepMin") return num(x) && x >= 0 ? { v: Math.round(x / 60 * 10) / 10, n: null } : null;
    return num(x) && x >= 0 ? { v: Math.round(x), n: null } : null;
  }
  function plan(r) {
    if (!r || r.error) return { error: (r && r.error) || "none" };
    var srcs = (Array.isArray(r.sources) ? r.sources : []).filter(function (s) { return s && typeof s.pkg === "string"; }).map(function (s) {
      var w = who(s.pkg); return { pkg: s.pkg, label: w.label, kind: w.kind, raw: s };
    });
    var rows = RULES.map(function (rule) {
      var have = srcs.map(function (s) { var v = val(s.raw, rule.m); return v ? { src: s, v: v } : null; }).filter(Boolean);
      var pick = null, reason;
      if (!have.length) reason = "이 기간에 받은 값이 없어요";
      else if (have.length === 1) { pick = have[0]; reason = "값을 보낸 기기가 하나라서 그 값을 써요"; }
      else if (!rule.prefer) reason = "근거가 없어 고르지 않고 모두 보여 드려요";
      else {
        var pref = have.filter(function (h) { return h.src.kind === rule.prefer; });
        if (pref.length === 1) { pick = pref[0]; reason = KINDL[rule.prefer] + " 값을 써요"; }
        else reason = pref.length ? KINDL[rule.prefer] + "이 둘 이상이라 고르지 않았어요" : "근거가 가리키는 " + KINDL[rule.prefer] + " 값이 없어 고르지 않았어요";
      }
      return { m: rule.m, label: rule.label, unit: rule.unit, pick: pick, all: have, reason: reason, why: rule.why, cite: rule.cite.map(function (k) { return CITE[k]; }) };
    });
    var name = {}; srcs.forEach(function (s) { name[s.pkg] = s.label; });
    var pairs = (Array.isArray(r.pairs) ? r.pairs : []).filter(function (p) { return p && name[p.a] && name[p.b] && p.bins > 0 && num(p.meanDiff); })
      .map(function (p) { return { a: name[p.a], b: name[p.b], bins: p.bins, meanDiff: p.meanDiff }; });
    return { hours: r.hours || 48, night: r.night === "sleep" ? "수면 기록이 있는 시간" : "수면 기록이 없어 이 폰 시계로 0~6시", sources: srcs, rows: rows, pairs: pairs,
      both: srcs.some(function (s) { return s.kind === "ring"; }) && srcs.some(function (s) { return s.kind === "watch"; }) };
  }
  function citeHtml(c) { return c.length ? ' <span style="white-space:nowrap">(' + c.map(function (x) { return '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener">' + esc(x[0]) + "</a>"; }).join(", ") + ")</span>" : ""; }
  /* 규칙만 (웹 · 기기 값이 없을 때) */
  function rulesHtml() {
    return '<ul style="margin:6px 0 0;padding-left:18px">' + RULES.map(function (r) {
      return '<li class="sub" style="margin-bottom:6px"><b>' + esc(r.label) + "</b> — " + (r.prefer ? esc(KINDL[r.prefer]) + " 값을 써요. " : "고르지 않아요. ") + esc(r.why) + "." + citeHtml(r.cite.map(function (k) { return CITE[k]; })) + "</li>";
    }).join("") + "</ul>";
  }
  function html(p) {
    if (!p || p.error) return '<p class="sub">' + esc(p && p.error === "permission" ? "건강 데이터 읽기를 허락해야 기기별로 나눠 볼 수 있어요." : p && p.error === "unavailable" ? "이 휴대폰에서는 헬스 커넥트를 쓸 수 없어요." : "읽지 못했어요. 잠시 뒤 다시 눌러 주세요.") + "</p>";
    var h = [];
    h.push('<p class="sub">지난 ' + esc(p.hours) + "시간 · 밤은 " + esc(p.night) + " · 값을 보낸 앱 " + p.sources.length + "개" +
      (p.sources.length ? ": " + esc(p.sources.map(function (s) { return s.label + "(" + KINDL[s.kind] + ")"; }).join(", ")) : "") + "</p>");
    if (!p.both) h.push('<p class="sub">지금은 링과 시계를 함께 찬 기록이 보이지 않아요. 값을 보낸 기기의 것을 그대로 보여 드려요.</p>');
    h.push('<ul class="dev" style="margin-top:6px">' + p.rows.map(function (r) {
      var main = r.pick ? esc(r.pick.v.v) + " " + esc(r.unit) + " · " + esc(r.pick.src.label) : "—";
      var others = r.all.filter(function (a) { return a !== r.pick; }).map(function (a) { return a.src.label + " " + a.v.v + " " + r.unit; });
      return '<li><span class="st ' + (r.pick ? "ok" : "md") + '">' + (r.pick ? "씀" : "보기") + "</span><div>" + esc(r.label) + ": " + main +
        "<small>" + esc(r.reason) + "." + (others.length ? " 다른 기기: " + esc(others.join(" · ")) + "." : "") + " " + esc(r.why) + "." + citeHtml(r.cite) + "</small></div></li>";
    }).join("") + "</ul>");
    if (p.pairs.length) h.push('<p class="sub">두 기기가 같은 5분에 잰 심박: ' + p.pairs.map(function (x) { return esc(x.a) + "와 " + esc(x.b) + " " + x.bins + "칸, 차이 평균 " + x.meanDiff + "회/분"; }).join(" · ") + ". 서로 맞는 정도이고 어느 쪽이 맞는지는 알 수 없어요.</p>");
    h.push('<p class="sub">공개 연구의 결과로 고른 것이고, 이 기기들로 잰 정확도가 아니에요. 진단이나 판정을 하지 않아요.</p>');
    return h.join("");
  }
  function panelHtml() {
    return '<div class="sub" id="dw_rules"></div><button class="btn ghost" id="dw_go" type="button" style="margin-top:8px;display:none">기기별로 나눠 보기 (지난 48시간)</button><div id="dw_out" role="status" aria-live="polite"></div>';
  }
  function mount(el, opt) {
    if (!el) return; el.innerHTML = panelHtml(); opt = opt || {};
    var q = function (id) { return el.querySelector("#" + id); }, N = typeof window !== "undefined" ? window.Native : null;
    q("dw_rules").innerHTML = "<b>값마다 쓰는 기기</b>" + rulesHtml();
    if (!(N && typeof N.readBySource === "function")) { q("dw_out").innerHTML = '<p class="sub">기기별로 나눠 보기는 안드로이드 앱 다음 판에서 돼요.</p>'; return; }
    q("dw_go").style.display = "";
    q("dw_go").onclick = function () {
      q("dw_out").textContent = "읽는 중이에요…";
      window.onNativeBySource = function (r) { q("dw_out").innerHTML = html(plan(r)); };
      try { N.readBySource(JSON.stringify({ hours: 48 })); } catch (e) { q("dw_out").textContent = "읽지 못했어요"; }
    };
  }
  return { SRC: SRC, RULES: RULES, CITE: CITE, plan: plan, html: html, rulesHtml: rulesHtml, mount: mount };
});
