/* 진료·약국 상담용 기록 요약 — 금연노트·금주노트가 같은 파일을 씁니다 (원본: SmokeFreeNote/visitreport.js · 금주노트에는 같은 내용으로 복사).
 * 대표님 요청 2026-12-30 「데이터로 측정하여 받을 수 있는 정보와 의료 문진이나 약학 문진으로 활용할 수 있게 레포트」.
 *
 * 이 기기 안에서만 만듭니다. 서버로 보내지 않고, 사람이 「인쇄」나 「파일로 보내기」를 눌러야 밖으로 나갑니다.
 * 저장하지 않습니다: 레포트 칸에 적은 글(복용 중인 약 등)은 화면을 닫으면 사라집니다.
 * 판정하지 않습니다: 값을 그대로 보여 주고 진단·흡연·음주·피로 판정이나 약을 바꾸라는 말을 넣지 않습니다.
 * 문진 질문은 공개 자료에서 가져온 물음을 쉬운 말로 옮긴 것이고 점수를 매기지 않습니다 (AUDIT 같은 선별 점수 없음). 출처는 QSRC.
 *
 * summarize(samples, now, days)  samples [{t(ms), k, v, src}] → 값별·기기별 줄 [{k, label, unit, src, n, daysWith, days, avg, lo, hi}]
 *     기간은 오늘을 포함한 days 일(첫날 0시부터). 헬스 커넥트 값은 하루에 마지막으로 읽은 한 번만, 1분 잰 맥박은 모두 셉니다.
 *     k: hr 심박 · rest 안정시 심박 · hrv 심박 변이(ms) · steps 걸음 · sleep 수면(분) · spo2 산소포화도(%) · pulse 맥박(1분 잰 것)
 * html(o)  인쇄·파일용 레포트 한 장(HTML 문서 글자). o = { app, title, now, days, device[], missing[], self[[label, value]], answers{id: 글}, pick{device, self, med, pharm}, sample }
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VisitReport = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var KIND = {
    hr: { label: "심박", unit: "회/분", lim: "ring watch" },
    rest: { label: "안정시 심박", unit: "회/분", lim: "ring watch" },
    pulse: { label: "맥박 (1분 잰 것)", unit: "회/분", lim: "band" },
    hrv: { label: "심박 변이 (RMSSD)", unit: "ms", lim: "hrv" },
    steps: { label: "걸음", unit: "걸음/일", lim: "" },
    sleep: { label: "수면 시간", unit: "시간", lim: "sleep" },
    spo2: { label: "산소포화도", unit: "%", lim: "" }
  };
  var ORDER = ["hr", "rest", "pulse", "hrv", "sleep", "steps", "spo2"];
  /* 값마다 알아 둘 점 — 다른 연구진의 공개 연구 (우리 앱 결과 아님 · PubMed 초록 2026-12-30). 연구를 정리하지 않은 값은 그렇게 적습니다 */
  var LIMIT = {
    ring: "링은 밤 심박이 심전도와 가까웠고 낮에 움직일 때는 오차가 컸어요 (Kinnunen 2020 · Cao 2022 · Gielen 2026)",
    watch: "손목 시계는 쉴 때 기준과 가까웠고 움직이면 오차가 커졌어요 (Bent 2020 · Gielen 2026)",
    band: "가슴 벨트는 운동 중에도 박동 간격을 99% 넘게 맞게 잡았어요 (Gilgen-Ammann 2019, 10명). 팔 밴드는 따로 확인하지 않았어요",
    hrv: "심박 변이는 기기와 나이에 따라 오차가 컸어요 (Liang 2024 · Cao 2022)",
    sleep: "잠든 시간은 비교적 가깝지만 수면 단계는 수면다원검사와 50~65%만 맞았어요 (Miller 2022)",
    "": "이 값의 정확도 연구는 따로 정리하지 않았어요"
  };
  /* 문진 질문 — 본인이 적는 칸. src 는 QSRC 의 열쇠 */
  var QUESTIONS = [
    { id: "smoke", g: "med", q: "담배(전자담배 포함)를 피운 적이 있나요? 지금도 피운다면 하루에 얼마나 피우나요?", src: ["kdca"] },
    { id: "drink", g: "med", q: "술은 얼마나 자주 마시고, 한 번에 보통 얼마나 마시나요?", src: ["kdca"] },
    { id: "active", g: "med", q: "평소 일주일에 숨이 찰 만큼 몸을 움직이는 날은 며칠인가요?", src: ["kdca"] },
    { id: "symptom", g: "med", q: "요즘 불편한 점은 무엇이고, 언제부터인가요?", src: [] },
    { id: "rx", g: "pharm", q: "처방받아 먹는 약 (약 이름 · 용량 · 언제 먹는지)", src: ["fda"] },
    { id: "otc", g: "pharm", q: "약국에서 산 약, 비타민·건강기능식품", src: ["fda", "mfds"] },
    { id: "allergy", g: "pharm", q: "알레르기, 약을 먹고 불편했던 적", src: ["fda", "kpic"] },
    { id: "hard", g: "pharm", q: "약 먹기 어려운 점 (삼키기 · 먹는 횟수 · 잊어버림 등)", src: ["mfds", "kpic"] },
    { id: "ask", g: "both", q: "의사·약사에게 물어보고 싶은 것", src: [] }
  ];
  var QSRC = {
    kdca: ["질병관리본부 「국가건강검진 검진의사 상담매뉴얼 – 일반건강검진」 2018 (흡연·전자담배·음주·신체활동 문진)", "https://kdca.go.kr/bbs/kdca/55/259116/download.do"],
    fda: ["미국 FDA 「Create and Keep a Medication List for Your Health」 2025-01-08 (알레르기 · 처방약 · 일반약 · 비타민·보충제 · 약마다 이름·용량·먹는 때)", "https://www.fda.gov/consumers/consumer-updates/create-and-keep-medication-list-your-health"],
    mfds: ["식품의약품안전처 의약품안전나라 (일반의약품·건강기능식품은 먹기 전에 약사와 상의 · 삼키기 어렵거나 먹는 횟수가 불편하면 미리 문의)", "https://nedrug.mfds.go.kr/cntnts/51"],
    kpic: ["약학정보원 「약사의 포괄적 약물관리서비스」 (복약 이행 · 부작용 · 중복약 점검)", "https://common.health.kr/shared/healthkr/pharmreview/Social Pharmacy Perspectives_약사의 포괄적 약물관리서비스_최종본_오류수정_230303(1).pdf"]
  };
  var DISC = "이 요약은 금연노트·금주노트에 적은 기록과 연결한 기기가 보낸 값을 그대로 옮긴 참고 자료예요. 의료기기로 잰 값이 아니며, 진단이나 판정을 하지 않아요. 약은 의사·약사와 상의하지 않고 바꾸지 마세요.";

  function esc(x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function num(x) { return typeof x === "number" && isFinite(x); }
  function ok(k, v) {
    if (!num(v)) return false;
    if (k === "hr" || k === "rest" || k === "pulse") return v >= 25 && v <= 250;
    if (k === "hrv") return v > 0 && v < 500;
    if (k === "steps") return v >= 0 && v < 200000;
    if (k === "sleep") return v > 0 && v <= 1440;
    if (k === "spo2") return v >= 50 && v <= 100;
    return false;
  }
  function firstDay(now, days) { var d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (days - 1)); return d.getTime(); }
  function dayKey(t) { var d = new Date(t); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
  function summarize(samples, now, days) {
    days = days || 30; now = num(now) ? now : Date.now();
    var from = firstDay(now, days), g = {};   // 표에 적는 기간(첫날 0시~지금)과 같게 (Codex #159·#63)
    (samples || []).forEach(function (s) {
      if (!s || !KIND[s.k] || !num(s.t) || s.t < from || s.t > now + 6e4 || !ok(s.k, s.v)) return;
      var src = String(s.src || "기기").slice(0, 60), key = s.k + "|" + src, r = g[key] = g[key] || { k: s.k, src: src, xs: [], ds: {} }, d = dayKey(s.t);
      // 헬스 커넥트 값은 「읽은 때」의 요약(걸음은 지난 24시간 합 등)이라 하루에 여러 번 읽어도 그날의 마지막 한 번만 씁니다 (Codex #159).
      // 1분 잰 맥박(pulse)은 잴 때마다 따로 센 값이라 모두 씁니다.
      if (s.k === "pulse") { r.xs.push(s.v); r.ds[d] = 1; }
      else if (!r.ds[d] || s.t >= r.ds[d].t) r.ds[d] = { t: s.t, v: s.v };
    });
    Object.keys(g).forEach(function (key) { var r = g[key]; if (r.k !== "pulse") r.xs = Object.keys(r.ds).map(function (d) { return r.ds[d].v; }); });
    return Object.keys(g).map(function (key) {
      var r = g[key], lo = Infinity, hi = -Infinity, sum = 0;
      r.xs.forEach(function (x) { sum += x; if (x < lo) lo = x; if (x > hi) hi = x; });
      var f = r.k === "sleep" ? function (m) { return Math.round(m / 60 * 10) / 10; } : r.k === "spo2" || r.k === "hrv" ? function (m) { return Math.round(m * 10) / 10; } : Math.round;
      return { k: r.k, label: KIND[r.k].label, unit: KIND[r.k].unit, src: r.src, n: r.xs.length, daysWith: Object.keys(r.ds).length, days: days,
        avg: f(sum / r.xs.length), lo: f(lo), hi: f(hi) };
    }).sort(function (a, b) { return ORDER.indexOf(a.k) - ORDER.indexOf(b.k) || (a.src < b.src ? -1 : 1); });
  }
  function missing(rows, expect) { var have = {}; rows.forEach(function (r) { have[r.k] = 1; }); return (expect || ORDER).filter(function (k) { return !have[k] && KIND[k]; }).map(function (k) { return KIND[k].label; }); }
  function limitOf(r) {
    var l = KIND[r.k].lim; if (!l) return LIMIT[""];
    if (l === "ring watch") return /링/.test(r.src) ? LIMIT.ring : /센서|벨트|밴드/.test(r.src) ? LIMIT.band : LIMIT.watch + ". " + LIMIT.ring;
    return LIMIT[l] || LIMIT[""];
  }
  function fmtD(t) { var d = new Date(t); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function qBlock(group, answers) {
    var qs = QUESTIONS.filter(function (q) { return q.g === group || q.g === "both"; });
    return '<table><thead><tr><th style="width:42%">물음</th><th>본인이 적은 답</th></tr></thead><tbody>' + qs.map(function (q) {
      var a = answers && typeof answers[q.id] === "string" ? answers[q.id].trim().slice(0, 1000) : "";
      var s = q.src.length ? ' <span class="src">[' + q.src.map(function (k) { return Object.keys(QSRC).indexOf(k) + 1; }).join(", ") + "]</span>" : "";
      return "<tr><td>" + esc(q.q) + s + "</td><td>" + (a ? esc(a).replace(/\n/g, "<br>") : '<span class="blank">　</span>') + "</td></tr>";
    }).join("") + "</tbody></table>";
  }
  function html(o) {
    o = o || {}; var now = num(o.now) ? o.now : Date.now(), days = o.days || 30, pick = o.pick || { device: true, self: true, med: true, pharm: true };
    var dev = o.device || [], h = [];
    h.push('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(o.title || "진료·약국 상담용 기록 요약") + "</title><style>" +
      "body{font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#111;background:#fff;margin:0;padding:20px;font-size:15px;line-height:1.5}" +
      "h1{font-size:21px;margin:0 0 4px}h2{font-size:17px;margin:22px 0 6px;border-bottom:2px solid #111;padding-bottom:2px}" +
      "table{width:100%;border-collapse:collapse;margin:6px 0}th,td{border:1px solid #555;padding:6px;text-align:left;vertical-align:top}th{background:#eee}" +
      ".disc{border:2px solid #111;padding:8px;margin:10px 0;font-weight:600}.sub{color:#333;font-size:13px}.src{color:#333;font-size:12px}" +
      ".blank{display:inline-block;min-width:60%;border-bottom:1px solid #777;height:1.4em}" +
      ".sample{border:4px solid #111;text-align:center;font-size:30px;font-weight:800;padding:8px;margin-bottom:12px;letter-spacing:4px}" +
      "@media print{body{padding:0}.sample{-webkit-print-color-adjust:exact}}</style></head><body>");
    if (o.sample) h.push('<div class="sample">견본 · 가상 기록</div><p class="sub" style="text-align:center">아래 숫자는 시험용으로 지어낸 값이에요. 실제 사람의 기록이 아니에요.</p>');
    h.push("<h1>" + esc(o.title || "진료·약국 상담용 기록 요약") + "</h1>");
    h.push('<p class="sub">만든 날 ' + fmtD(now) + " · 기간 " + fmtD(firstDay(now, days)) + " ~ " + fmtD(now) + " (" + days + "일) · " + esc(o.app || "") + " · 이름·연락처는 넣지 않았어요</p>");
    h.push('<div class="disc">' + esc(DISC) + "</div>");
    if (pick.device) {
      h.push("<h2>1. 기기로 잰 값</h2>");
      if (dev.length) {
        h.push('<table><thead><tr><th>값</th><th>보낸 곳</th><th>값이 있는 날</th><th>평균 (최저~최고)</th><th>알아 둘 점</th></tr></thead><tbody>' + dev.map(function (r) {
          return "<tr><td>" + esc(r.label) + "</td><td>" + esc(r.src) + "</td><td>" + r.daysWith + " / " + r.days + "일" + (r.k === "pulse" ? " (" + r.n + "번 잼)" : "") + "</td><td>" + esc(r.avg) + " " + esc(r.unit) + " (" + esc(r.lo) + "~" + esc(r.hi) + ")</td><td class=\"sub\">" + esc(limitOf(r)) + "</td></tr>";
        }).join("") + "</tbody></table>");
        h.push('<p class="sub">헬스 커넥트 값은 하루에 여러 번 읽었어도 그날 마지막으로 읽은 값 하나만 셌어요. 「값이 있는 날」이 기간보다 적으면 그 사이 값이 오지 않은 날이 있다는 뜻이에요. 기기를 차지 않았거나, 앱이 보내지 않았거나, 읽어 오지 않은 날이에요.</p>');
      } else h.push('<p>이 기간에 기기에서 받은 값이 없어요.</p>');
      var miss = o.missing || missing(dev);
      if (miss.length) h.push('<p><b>받지 못한 값:</b> ' + esc(miss.join(" · ")) + "</p>");
      h.push('<p class="sub">「알아 둘 점」은 다른 연구진이 실제 기기를 심전도·가슴띠·수면다원검사와 비교한 공개 연구의 요약이에요. 이 사람의 기기로 잰 정확도가 아니에요.</p>');
    }
    if (pick.self) {
      h.push("<h2>2. 본인이 적은 기록</h2>");
      var self = (o.self || []).filter(function (x) { return x && x.length === 2; });
      h.push(self.length ? "<table><tbody>" + self.map(function (x) { return "<tr><th style=\"width:42%\">" + esc(x[0]) + "</th><td>" + esc(x[1]) + "</td></tr>"; }).join("") + "</tbody></table>" : "<p>이 기간에 적은 기록이 없어요.</p>");
    }
    if (pick.med) { h.push("<h2>3. 진료 때 물을 것 (의료 문진)</h2>"); h.push(qBlock("med", o.answers)); }
    if (pick.pharm) { h.push("<h2>4. 약국 상담 때 물을 것 (약학 문진)</h2>"); h.push(qBlock("pharm", o.answers)); }
    if (pick.med || pick.pharm || pick.device) {
      h.push("<h2>출처</h2><ol class=\"src\">" + Object.keys(QSRC).map(function (k) { return "<li>" + esc(QSRC[k][0]) + " — " + esc(QSRC[k][1]) + "</li>"; }).join("") + "</ol>");
      if (pick.device) h.push('<p class="src">기기 정확도 연구: Kinnunen 2020 doi.org/10.1088/1361-6579/ab840a (오우라 소속 저자) · Cao 2022 doi.org/10.2196/27487 · Gielen 2026 doi.org/10.2196/85186 · Bent 2020 doi.org/10.1038/s41746-020-0226-6 · Gilgen-Ammann 2019 doi.org/10.1007/s00421-019-04142-5 · Liang 2024 doi.org/10.3390/s24237475 · Miller 2022 doi.org/10.3390/s22166317</p>');
      h.push('<p class="src">물음은 위 자료의 내용을 쉬운 말로 옮긴 것이며 점수를 매기지 않아요.</p>');
    }
    h.push("</body></html>");
    return h.join("");
  }
  /* 견본용 가상 기록 — 화면의 「견본 보기」와 시험에서 씁니다. 실제 사람의 값이 아닙니다 */
  function sampleSamples(now) {
    var s = [], d;
    for (d = 0; d < 30; d++) {
      if (d % 7 === 3) continue;   // 일주일에 하루는 값이 없는 날
      var t = now - d * 864e5;
      s.push({ t: t, k: "hr", v: 68 + (d % 5), src: "헬스 커넥트 (픽셀 워치)" }, { t: t, k: "rest", v: 58 + (d % 3), src: "헬스 커넥트 (픽셀 워치)" },
        { t: t, k: "steps", v: 4200 + d * 97, src: "헬스 커넥트 (픽셀 워치)" }, { t: t, k: "sleep", v: 380 + (d % 4) * 15, src: "헬스 커넥트 (픽셀 워치)" });
      if (d % 3 === 0) s.push({ t: t, k: "pulse", v: 72 + (d % 4), src: "블루투스 심박 센서 (가슴 벨트)" });
    }
    return s;
  }
  /* 두 앱의 「함께 보기」 화면에 붙는 같은 칸. 적은 글은 저장하지 않고, 사람이 누를 때만 인쇄·파일·공유 창으로 나갑니다.
   * opt = { el(칸을 넣을 요소), app("금연노트"|"금주노트"), file("금연노트" 파일 이름 앞), samples() → [...], self() → [[label, value]], toast(글), now() } */
  function panelHtml() {
    var box = function (id, t) { return '<label style="display:flex;align-items:center;gap:10px;min-height:44px"><input type="checkbox" id="' + id + '" checked style="width:22px;height:22px"> <span>' + t + "</span></label>"; };
    return '<div class="sect">진료·약국 상담용 요약</div>' +
      '<p class="sub" style="margin-top:0">최근 30일 기기 값과 내 기록, 의사·약사에게 물을 것을 한 장으로 만들어요. 이 기기 안에서만 만들고, 아래에 적은 글은 저장하지 않아요. 「인쇄」나 「보내기」를 눌러야 밖으로 나가요. 의료기기로 잰 값이 아니며 참고 자료예요.</p>' +
      '<fieldset style="border:0;padding:0;margin:0"><legend class="sub">넣을 것 고르기</legend>' +
      box("vr_dev", "기기로 잰 값 (받은 값 · 받지 못한 값 · 알아 둘 점)") + box("vr_self", "내가 적은 기록") + box("vr_med", "진료 때 물을 것 (의료 문진)") + box("vr_pharm", "약국 상담 때 물을 것 (약학 문진)") + "</fieldset>" +
      '<details style="margin-top:6px"><summary style="min-height:44px;display:flex;align-items:center">물음에 미리 답 적기 (적지 않은 칸은 빈칸으로 나가요)</summary>' +
      QUESTIONS.map(function (q) { return '<div class="fld" style="margin-top:8px"><label for="vr_q_' + q.id + '">' + esc(q.q) + '</label><textarea id="vr_q_' + q.id + '" rows="2" maxlength="1000" style="width:100%"></textarea></div>'; }).join("") + "</details>" +
      '<div class="row2" style="margin-top:9px"><button class="btn" id="vr_make" type="button">요약 만들기</button><button class="btn ghost" id="vr_sample" type="button">견본 보기</button></div>' +
      '<div id="vr_out" style="display:none;margin-top:10px"><div class="sub" id="vr_what" role="status" aria-live="polite"></div>' +
      '<iframe id="vr_frame" title="진료·약국 상담용 요약 미리 보기" sandbox="allow-same-origin allow-modals" style="width:100%;height:480px;border:1px solid var(--line,#ccc);background:#fff;margin-top:6px"></iframe>' +
      '<div class="row2" style="margin-top:9px"><button class="btn" id="vr_print" type="button">인쇄</button><button class="btn ghost" id="vr_save" type="button">파일로 받기</button></div>' +
      '<button class="btn" id="vr_send" type="button" style="margin-top:9px;width:100%">의사·약사에게 보내기 (받는 곳은 직접 골라요)</button>' +
      '<p class="sub" id="vr_note">파일은 HTML 이라 휴대폰·컴퓨터의 인터넷 창에서 열려요. 보내는 곳은 휴대폰 공유 창(카카오톡·메일 등)에서 직접 골라 주세요. 앱이 저절로 보내지 않아요.</p></div>';
  }
  function mount(opt) {
    var el = opt && opt.el; if (!el) return null;
    el.innerHTML = panelHtml();
    var $ = function (id) { return el.querySelector("#" + id); }, cur = null, curName = "";
    var N = typeof window !== "undefined" ? window.Native : null, nshare = !!(N && typeof N.shareFiles === "function");
    if (N) { $("vr_print").style.display = "none"; if (!nshare) $("vr_send").style.display = "none"; $("vr_save").style.display = "none"; }   // 앱 WebView 는 인쇄·내려받기를 받지 못해 공유 창으로 보낸다
    function answers() { var a = {}; QUESTIONS.forEach(function (q) { var t = $("vr_q_" + q.id); if (t && t.value.trim()) a[q.id] = t.value; }); return a; }
    function pick() { return { device: $("vr_dev").checked, self: $("vr_self").checked, med: $("vr_med").checked, pharm: $("vr_pharm").checked }; }
    function build(sample) {
      var now = opt.now ? opt.now() : Date.now(), p = pick();
      if (!p.device && !p.self && !p.med && !p.pharm) { opt.toast && opt.toast("넣을 것을 하나 이상 골라 주세요"); return; }
      var rows = summarize(sample ? sampleSamples(now) : (opt.samples ? opt.samples() : []), now, 30);
      var self = sample ? [["기록 기간 (견본)", "30일"], ["적은 기록 (견본)", "24건"]] : (opt.self ? opt.self() : []);
      cur = html({ app: opt.app, title: (opt.app || "") + " · 진료·약국 상담용 기록 요약", now: now, days: 30, device: rows, missing: missing(rows), self: self, answers: sample ? {} : answers(), pick: p, sample: !!sample });
      curName = (opt.file || "기록") + (sample ? "-견본" : "") + "-상담요약-" + fmtD(now) + ".html";
      $("vr_out").style.display = ""; $("vr_frame").srcdoc = cur;
      $("vr_what").textContent = sample ? "견본이에요. 지어낸 값으로 만든 모양 보기예요." : "아래가 만들어진 요약이에요. 아직 아무 데도 보내지 않았어요.";
    }
    $("vr_make").onclick = function () { build(false); };
    $("vr_sample").onclick = function () { build(true); };
    $("vr_print").onclick = function () { try { $("vr_frame").contentWindow.focus(); $("vr_frame").contentWindow.print(); } catch (e) { opt.toast && opt.toast("이 기기에서는 인쇄를 열지 못했어요. 「파일로 받기」 뒤에 열어서 인쇄해 주세요"); } };
    $("vr_save").onclick = function () { if (!cur) return; var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([cur], { type: "text/html;charset=utf-8" })); a.download = curName; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 60000); opt.toast && opt.toast("파일로 받았어요"); };
    $("vr_send").onclick = function () {
      if (!cur) return;
      if (nshare) {
        window.onNativeShare = function (ok, why) { if (!ok) opt.toast && opt.toast(why === "big" ? "요약이 너무 커서 보내지 못했어요" : "보내지 못했어요. 잠시 뒤 다시 눌러 주세요"); };
        try { N.shareFiles(JSON.stringify([{ name: curName, mime: "text/html", text: cur }])); } catch (e) { opt.toast && opt.toast("보내지 못했어요. 앱을 최신으로 바꿔 주세요"); }
        return;
      }
      var f = null; try { f = new File([cur], curName, { type: "text/html" }); } catch (e) {}
      var data = f && { files: [f], title: (opt.app || "") + " 상담 요약" };
      if (data && navigator.canShare && navigator.share && navigator.canShare(data)) { navigator.share(data).catch(function (e) { if (!e || e.name !== "AbortError") opt.toast && opt.toast("보내지 못했어요. 「파일로 받기」를 써 주세요"); }); return; }
      opt.toast && opt.toast("이 기기에서는 공유 창을 쓸 수 없어요. 「파일로 받기」로 받아 메일·메신저에 붙여 주세요");
    };
    return { build: build };
  }
  return { KIND: KIND, QUESTIONS: QUESTIONS, panelHtml: panelHtml, mount: mount, QSRC: QSRC, LIMIT: LIMIT, DISC: DISC, summarize: summarize, missing: missing, html: html, sampleSamples: sampleSamples, esc: esc };
});
