import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const V = createRequire(import.meta.url)("../visitreport.js");
const NOW = Date.UTC(2026, 11, 30, 3, 0, 0);

test("summarize: 기기별·값별로 묶고 범위 밖 값과 30일 밖은 뺀다", () => {
  const s = [
    { t: NOW - 1e3, k: "hr", v: 70, src: "헬스 커넥트" }, { t: NOW - 864e5, k: "hr", v: 80, src: "헬스 커넥트" },
    { t: NOW - 2e3, k: "hr", v: 0, src: "헬스 커넥트" }, { t: NOW - 40 * 864e5, k: "hr", v: 90, src: "헬스 커넥트" },
    { t: NOW - 3e3, k: "pulse", v: 74, src: "블루투스 심박 센서 (1분)" }, { t: NOW - 4e3, k: "sleep", v: 420, src: "헬스 커넥트" },
    { t: NOW - 5e3, k: "nope", v: 1, src: "x" }
  ];
  const r = V.summarize(s, NOW, 30);
  const hr = r.find(x => x.k === "hr");
  assert.equal(hr.n, 2); assert.equal(hr.avg, 75); assert.equal(hr.lo, 70); assert.equal(hr.hi, 80); assert.equal(hr.daysWith, 2);
  assert.equal(r.find(x => x.k === "sleep").avg, 7);   // 420분 → 7시간
  assert.equal(r.find(x => x.k === "pulse").src, "블루투스 심박 센서 (1분)");
  assert.deepEqual(V.missing(r), ["안정시 심박", "심박 변이 (RMSSD)", "걸음", "산소포화도"]);
});

test("html: 견본 글씨 · 참고 자료 문구 · 판정 말 없음 · 사람이 적은 글은 이스케이프", () => {
  const rows = V.summarize(V.sampleSamples(NOW), NOW, 30);
  const h = V.html({ app: "금주노트", now: NOW, device: rows, self: [["마신 기록", "3건"]], answers: { rx: "<b>혈압약</b> 아침 1알", ask: "질문" }, sample: true });
  assert.match(h, /견본 · 가상 기록/);
  assert.match(h, /의료기기로 잰 값이 아니며/);
  assert.match(h, /&lt;b&gt;혈압약&lt;\/b&gt; 아침 1알/);
  assert.ok(!/<b>혈압약/.test(h));
  assert.match(h, /받지 못한 값:<\/b> 심박 변이/);
  for (const w of ["진단합니다", "정상", "위험", "중독", "의존", "취했", "피곤", "줄이세요", "끊으세요"]) assert.ok(!h.includes(w), "판정 말: " + w);
  assert.match(h, /국가건강검진 검진의사 상담매뉴얼/); assert.match(h, /fda\.gov/); assert.match(h, /nedrug\.mfds\.go\.kr/);
  assert.match(h, /값이 있는 날<\/th>/); assert.match(h, /26 \/ 30일/);   // 일주일에 하루 빈 날 → 30일 중 26일
});

test("기간은 표에 적는 날짜와 같고, 하루에 여러 번 읽은 헬스 커넥트 값은 마지막 한 번만", () => {
  const noon = new Date(2026, 11, 30, 12).getTime(), s = [];
  for (let d = 0; d <= 30; d++) s.push({ t: noon - d * 864e5, k: "steps", v: 1000, src: "헬스 커넥트" });   // 31일치 낮 12시
  for (let i = 0; i < 9; i++) s.push({ t: noon - 3600e3 * (i + 1), k: "steps", v: 100, src: "헬스 커넥트" });   // 오늘 아침에 여러 번 읽음
  s.push({ t: noon + 60e3, k: "steps", v: 1000, src: "헬스 커넥트" });
  for (let i = 0; i < 3; i++) s.push({ t: noon - i * 60e3, k: "pulse", v: 70 + i, src: "블루투스" });
  const r = V.summarize(s, noon + 120e3, 30), st = r.find(x => x.k === "steps"), pu = r.find(x => x.k === "pulse");
  assert.equal(st.daysWith, 30); assert.equal(st.n, 30); assert.equal(st.avg, 1000);
  assert.equal(pu.n, 3);
  const h = V.html({ now: noon, device: r }); assert.match(h, /2026-12-01 ~ 2026-12-30/); assert.match(h, /30 \/ 30일/); assert.match(h, /3번 잼/);
});

test("html: 고른 것만 넣는다", () => {
  const h = V.html({ now: NOW, device: [], self: [], pick: { device: false, self: false, med: false, pharm: true } });
  assert.ok(!h.includes("1. 기기로 잰 값")); assert.ok(!h.includes("2. 본인이 적은 기록")); assert.ok(!h.includes("3. 진료 때"));
  assert.match(h, /4\. 약국 상담 때 물을 것/); assert.match(h, /처방받아 먹는 약/);
  assert.ok(!h.includes("견본"));
});

test("물음마다 출처가 있거나 본인 칸이다 · 점수를 매기지 않는다", () => {
  for (const q of V.QUESTIONS) for (const k of q.src) assert.ok(V.QSRC[k], q.id + " 출처 " + k);
  assert.ok(!/AUDIT|점수/.test(JSON.stringify(V.QUESTIONS)));
});
