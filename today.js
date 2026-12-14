/* 「오늘 한눈에」와 「이 폰에서 되는 것」 — 이 기기 안에서 계산 · 서버 없음 · 생성형 AI 없음 (2026-12 · 인식형 1단계)
 *
 * summary(st, now)  오늘(이 기기의 달력 날짜) 모인 값을 한 줄씩 돌려줍니다. 값이 없는 줄은 빼고, 아무것도 없으면 빈 배열.
 *                   기록(당김·넘김·피움) · 전자담배 퍼프 · QR/NFC 사용 · 날숨 CO · 걸음·수면(Health Connect) · 사진 기록.
 *                   숫자만 보여 주고 좋고 나쁨을 말하지 않습니다. 피운 날도 「실패」로 쓰지 않습니다 (docs/DESIGN.md 재발 규칙).
 * caps(env)         이 폰·브라우저가 지금 무엇을 자동으로 받을 수 있는지. env 는 화면이 navigator · window.Native 에서 채워 넘깁니다.
 *                   기기를 스캔하지 않습니다 — 지원 여부만 봅니다 (Web Bluetooth 는 사용자가 단추를 눌러야만 기기를 찾을 수 있음).
 * 브라우저에서는 window.Today, node 에서는 require() 로 씁니다 (시험: tests/today.test.mjs).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Today = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  function p2(n) { return ("0" + n).slice(-2); }
  function dkey(t) { var d = new Date(t); return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
  function isNum(x) { return typeof x === "number" && isFinite(x); }
  function arr(a) { return Array.isArray(a) ? a : []; }

  function summary(st, now) {
    if (!st || !isNum(now)) return [];
    var day = dkey(now), today = function (x) { return x && isNum(x.t) && x.t <= now && dkey(x.t) === day; };
    var out = [];
    var logs = arr(st.logs).filter(function (l) { return today(l) && !l.from; });
    if (logs.length) {
      var slip = logs.filter(function (l) { return l.slip; }).length, held = logs.length - slip;
      out.push({ id: "logs", label: "기록", value: logs.length + "번", note: "넘김 " + held + " · 피움 " + slip });
    }
    var ms = arr(st.measures).filter(today);
    // 「이번 주 퍼프·스틱」은 주간 합계를 옮겨 적는 칸이라 같은 날 여러 번 적으면 나중 값이 맞다 — 더하지 않는다 (#113 Codex)
    var puff = ms.filter(function (m) { return m.kind === "puffs" && isNum(m.v) && m.v >= 0; }).sort(function (a, b) { return b.t - a.t; })[0];
    if (puff) out.push({ id: "puffs", label: "이번 주 퍼프·스틱", value: puff.v + "", note: "오늘 마지막으로 적은 값" });
    var use = ms.filter(function (m) { return m.kind === "use" && m.v === 1; }).length;   // 가져온 파일의 깨진 값은 세지 않음
    if (use) out.push({ id: "use", label: "QR·NFC 사용", value: use + "회", note: "스티커로 적은 횟수" });
    var co = ms.filter(function (m) { return m.kind === "co" && isNum(m.v) && m.v >= 0 && m.v < 100; }).sort(function (a, b) { return b.t - a.t; })[0];
    if (co) out.push({ id: "co", label: "날숨 CO", value: co.v + " ppm", note: "오늘 마지막으로 적은 값" });
    var h = ms.filter(function (m) { return m.kind === "health" && m.v && typeof m.v === "object"; }).sort(function (a, b) { return b.t - a.t; })[0];
    if (h) {
      if (isNum(h.v.steps) && h.v.steps >= 0) out.push({ id: "steps", label: "걸음", value: h.v.steps.toLocaleString("ko-KR"), note: "폰 건강 데이터 · 지난 24시간" });
      if (isNum(h.v.sleepMin) && h.v.sleepMin > 0) out.push({ id: "sleep", label: "수면", value: Math.round(h.v.sleepMin / 60 * 10) / 10 + "시간", note: "폰 건강 데이터 · 지난 24시간" });
    }
    var media = arr(st.media).filter(today).length;
    if (media) out.push({ id: "media", label: "사진 기록", value: media + "장", note: "이 기기에만 있어요" });
    return out;
  }

  /* env: { bluetooth, native, health, photo, barcode, iqos } — 모두 참/거짓 */
  function caps(env) {
    env = env || {};
    var rows = [];
    rows.push(env.photo
      ? { id: "photo", ok: true, label: "사진 찍기·고르기", note: "찍은 시각으로 기록돼요. 사진은 이 기기에만 남아요." }
      : { id: "photo", ok: false, label: "사진 찍기·고르기", note: env.native ? "이 앱 버전에는 사진 선택기가 없어요. 새 버전으로 바꿔 주세요." : "이 브라우저는 사진 선택을 지원하지 않아요." });
    rows.push(env.barcode
      ? { id: "barcode", ok: true, label: "사진 속 바코드 자동 읽기", note: "번호만 읽고 밖으로 찾으러 가지 않아요." }
      : { id: "barcode", ok: false, label: "사진 속 바코드 자동 읽기", note: "이 브라우저는 못 읽어요. 번호를 직접 적으면 돼요." });
    if (env.native) rows.push(env.health
      ? { id: "health", ok: true, label: "걸음·심박·수면·시계 센서", note: "아래 「건강 데이터 읽기」로 가져와요 (Health Connect)." }
      : { id: "health", ok: false, label: "걸음·심박·수면·시계 센서", note: "이 폰에 Health Connect 가 없어요." });
    rows.push(env.bluetooth && env.iqos
      ? { id: "iqos", ok: true, label: "아이코스 일루마 퍼프 수 (실험)", note: "기록 탭에서 「연결」을 눌러야 찾아요. 실제 기기로는 아직 확인하지 못했어요." }
      : { id: "iqos", ok: false, label: "아이코스 일루마 퍼프 수 (실험)", note: env.native ? "앱에서는 아직 안 돼요. 폰의 크롬 브라우저로 열면 돼요." : "이 브라우저는 블루투스 연결을 지원하지 않아요 (아이폰 Safari 등)." });
    return rows;
  }

  return { summary: summary, caps: caps, _dkey: dkey };
});
