/* 링·밴드·시계 목록과 표준 블루투스 심박 읽기 — 금연노트·금주노트가 같은 파일을 씁니다 (원본: SmokeFreeNote/wearables.js · 금주노트에는 같은 내용으로 복사).
 *
 * WEAR       헬스 커넥트에 값을 보내는 기기·앱 목록. 항목마다 hr 심박 · rest 안정시 심박 · hrv 심박변이 · sleep 수면 · steps 걸음 을
 *            true(보내요) · false(안 보내요) · null(확인 못 했어요) 로 적고, src 에 무엇으로 확인했는지 적습니다 (2026-12-30 확인).
 *            ex: true 는 운동 중에만. none: true 는 헬스 커넥트로 보내지 않는 기기. 우리 앱은 헬스 커넥트에서 읽기만 합니다.
 * BLE        표준 블루투스 심박(Heart Rate Service 0x180D · 특성 0x2A37)을 내보내는 가슴 벨트·팔 밴드는 안드로이드 앱이 직접 읽습니다.
 * parseHr(b) 심박 측정값 바이트(배열 · Uint8Array · 16진 글자) → { bpm, contact(true·false·null), rr:[ms] } 또는 null.
 *            블루투스 SIG 「Heart Rate Service 1.0」의 Heart Rate Measurement 모양: 첫 바이트 flags —
 *            bit0 심박 16비트 · bit1-2 피부 접촉 · bit3 소모 에너지(2바이트) · bit4 RR 간격(1/1024초, 2바이트씩).
 * summary(xs) bpm 묶음 → { n, avg, lo, hi } (숫자만 · 판정 없음).
 * 판정하지 않습니다: 숫자만 보여 주고, 음주·흡연·피로·질병을 말하지 않습니다. 값은 이 기기 안에만 둡니다.
 * 실제 링·밴드로는 시험하지 못했습니다. 가짜 바이트로만 시험했습니다 (tests/wearables.test.mjs).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Wearables = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var WEAR = [
    { id: "google", kind: "시계·밴드", name: "핏빗 · 픽셀 워치", app: "구글 헬스(옛 핏빗 앱)", hr: true, rest: true, hrv: true, sleep: true, steps: true,
      src: "구글 헬스 도움말 「헬스 커넥트 연결」", how: "왼쪽 위 「연결」 › 파트너 앱 › 즐겨 쓰는 건강 앱 동기화 › 설정 › 보낼 항목을 고르고 허용" },
    { id: "samsung", kind: "시계·밴드·링", name: "갤럭시 워치 · 핏 · 링", app: "삼성 헬스", hr: true, rest: null, hrv: null, sleep: true, steps: true,
      src: "삼성 개발자 「Health Connect FAQ」 (갤럭시 링 기록이 들어가는지는 따로 적혀 있지 않아요)",
      how: "삼성 헬스 › 설정 › 헬스 커넥트 › 앱 권한 › 삼성 헬스 허용, 그다음 설정 › 삼성 계정과 동기화 › 지금 동기화" },
    { id: "oura", kind: "링", name: "오우라 링", app: "Oura", hr: true, rest: null, hrv: true, sleep: true, steps: true,
      src: "오우라 도움말 「Health Connect」", how: "왼쪽 위 메뉴 › 설정 › 데이터 공유 › 헬스 커넥트 › 항목 켜기" },
    { id: "ringconn", kind: "링", name: "링콘(RingConn) 링", app: "RingConn", hr: true, rest: true, hrv: false, sleep: true, steps: true,
      src: "링콘 안내 「Health Connect 동기화」", how: "Me › Data Management › Connect to Health Connect › Sync to Health Connect › 항목 허용" },
    { id: "ultrahuman", kind: "링", name: "울트라휴먼 링", app: "Ultrahuman", hr: null, rest: null, hrv: null, sleep: null, steps: null,
      src: "", how: "Ultrahuman 앱 설정에서 헬스 커넥트를 켜요 (공식 안내를 찾지 못해 보내는 항목을 확인하지 못했어요)" },
    { id: "garmin", kind: "시계·밴드", name: "가민", app: "Garmin Connect", hr: true, rest: null, hrv: false, sleep: true, steps: true,
      src: "가민 안내를 옮긴 기사(Tom's Guide) · 가민 문서를 직접 열어 보지는 못했어요", how: "Garmin Connect 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "polar", kind: "시계·센서", name: "폴라", app: "Polar Flow", hr: true, ex: true, rest: true, hrv: null, sleep: null, steps: null,
      src: "폴라 도움말", how: "일반 설정 › 헬스 커넥트 켜기 › 항목 고르고 허용" },
    { id: "amazfit", kind: "시계·밴드", name: "어메이즈핏", app: "Zepp", hr: true, rest: true, hrv: false, sleep: true, steps: null,
      src: "기사(Notebookcheck)", how: "프로필 › 타사 계정 연결 › 헬스 커넥트" },
    { id: "xiaomi", kind: "밴드", name: "샤오미 · 레드미 밴드", app: "Mi Fitness", hr: true, ex: true, rest: null, hrv: false, sleep: null, steps: null,
      src: "", how: "Mi Fitness 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "whoop", kind: "밴드", name: "웁(WHOOP)", app: "WHOOP", hr: true, ex: true, rest: true, hrv: false, sleep: null, steps: null,
      src: "", how: "WHOOP 앱 설정에서 헬스 커넥트를 켜요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "coros", kind: "시계", name: "코로스", app: "COROS", hr: null, rest: null, hrv: null, sleep: null, steps: null,
      src: "", how: "프로필 › 설정 › 타사 앱 › 데이터 동기화 › 헬스 커넥트" },
    { id: "withings", kind: "시계·밴드", name: "위딩스", app: "Withings", hr: null, rest: null, hrv: null, sleep: null, steps: null,
      src: "", how: "Withings 앱에서 헬스 커넥트를 연결해요 (메뉴 위치는 확인하지 못했어요)" },
    { id: "huawei", kind: "시계·밴드", name: "화웨이", app: "Huawei Health", none: true, src: "",
      how: "화웨이 헬스는 헬스 커넥트로 직접 보내지 않아요. 구글 플레이에서도 빠졌어요" },
    { id: "blehr", kind: "블루투스 센서", name: "블루투스 심박 센서(가슴 벨트 · 팔 밴드)", app: "앱 없이 바로", ble: true, hr: true, rest: false, hrv: null, sleep: false, steps: false,
      src: "블루투스 SIG 「Heart Rate Service」 규격",
      how: "센서를 차고 켠 뒤, 이 앱의 「블루투스 심박 잇기」를 눌러요. 표준 블루투스 심박을 내보내는 센서만 잡혀요 (안드로이드 앱 다음 판부터)" }
  ];

  function bytes(b) {
    if (typeof b === "string") {
      if (!/^([0-9a-f]{2})+$/i.test(b)) return null;
      var o = []; for (var i = 0; i < b.length; i += 2) o.push(parseInt(b.substr(i, 2), 16)); return o;
    }
    if (b && typeof b.byteLength === "number" && typeof b.getUint8 === "function") { var a = []; for (var j = 0; j < b.byteLength; j++) a.push(b.getUint8(j)); return a; }
    if (b && typeof b.length === "number") return Array.prototype.slice.call(b).map(function (x) { return x & 255; });
    return null;
  }
  function parseHr(b) {
    var a = bytes(b); if (!a || a.length < 2) return null;
    var f = a[0], i = 1, bpm;
    if (f & 1) { if (a.length < 3) return null; bpm = a[1] | (a[2] << 8); i = 3; } else { bpm = a[1]; i = 2; }
    var contact = (f & 4) ? !!(f & 2) : null;   // bit2 = 접촉 감지를 지원함, bit1 = 지금 닿아 있음
    if (f & 8) i += 2;                          // 소모 에너지는 쓰지 않습니다
    var rr = [];
    if (f & 16) for (; i + 1 < a.length; i += 2) rr.push(Math.round(((a[i] | (a[i + 1] << 8)) / 1024) * 1000));
    if (!(bpm >= 25 && bpm <= 250)) return null;   // 손목에서 떨어졌거나 아직 못 잰 값(0)은 버립니다
    return { bpm: bpm, contact: contact, rr: rr };
  }
  function summary(xs) {
    var v = (xs || []).filter(function (x) { return typeof x === "number" && x >= 25 && x <= 250; });
    if (!v.length) return { n: 0, avg: null, lo: null, hi: null };
    var s = 0, lo = 999, hi = 0; v.forEach(function (x) { s += x; if (x < lo) lo = x; if (x > hi) hi = x; });
    return { n: v.length, avg: Math.round(s / v.length), lo: lo, hi: hi };
  }
  function yn(x) { return x === true ? "보내요" : (x === false ? "안 보내요" : "확인 못 했어요"); }
  /* 화면에 보일 한 줄: 무엇이 오고 무엇이 안 오는지 */
  function what(x) {
    if (x.none) return "";
    return "심박 " + yn(x.hr) + (x.ex ? "(운동 중에만)" : "") + " · 수면 " + yn(x.sleep) + " · 걸음 " + yn(x.steps) +
      " · 안정시 심박 " + yn(x.rest) + " · 심박변이 " + yn(x.hrv) + ".";
  }
  /* 다른 연구진이 실제 기기를 심전도·가슴띠·수면다원검사와 비교한 공개 연구의 요약 (우리 앱 결과가 아님 · 대표님 확인 2026-12-30).
   * PubMed 에서 초록을 직접 읽은 것만 (2026-12-30). Kinnunen 2020 은 오우라 소속 저자의 연구입니다. 판정하지 않습니다. */
  var EVIDENCE = [
    { id: "ring", text: "다른 연구에서 링은 밤에 잰 심박이 심전도와 가깝게 나왔어요. 낮에 움직일 때는 오차가 컸어요.",
      src: [["Kinnunen 2020 (오우라 소속 저자)", "https://doi.org/10.1088/1361-6579/ab840a"], ["Cao 2022", "https://doi.org/10.2196/27487"], ["Gielen 2026", "https://doi.org/10.2196/85186"]] },
    { id: "watch", text: "손목 시계는 쉴 때 심박이 기준과 가까웠고, 움직이면 오차가 커졌어요.",
      src: [["Bent 2020", "https://doi.org/10.1038/s41746-020-0226-6"], ["Gielen 2026", "https://doi.org/10.2196/85186"]] },
    { id: "sleep", text: "잠든 시간은 비교적 가깝지만, 깊은 잠·얕은 잠 같은 단계는 수면다원검사와 50~65%만 맞았어요.",
      src: [["Miller 2022", "https://doi.org/10.3390/s22166317"]] }
  ];
  function escH(x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  /* 두 앱의 링·밴드 목록 아래에 붙이는 같은 글 (출처는 DOI 링크) */
  function evidenceHtml() {
    return '<div class="sub" style="margin-top:8px"><b>다른 연구진의 공개 연구 (우리 앱 결과가 아니에요)</b></div><ul style="margin:4px 0 0;padding-left:18px">' +
      EVIDENCE.map(function (e) {
        return '<li class="sub" style="margin-bottom:6px">' + escH(e.text) + ' <span style="white-space:nowrap">(' +
          e.src.map(function (s) { return '<a href="' + escH(s[1]) + '" target="_blank" rel="noopener">' + escH(s[0]) + '</a>'; }).join(", ") + ')</span></li>';
      }).join("") + '</ul><p class="sub" style="margin-top:4px">값을 보여 줄 뿐 진단하거나 판정하지 않아요. 의료기기로 잰 값이 아니에요.</p>';
  }
  return { WEAR: WEAR, EVIDENCE: EVIDENCE, evidenceHtml: evidenceHtml, parseHr: parseHr, summary: summary, what: what, yn: yn };
});
