import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const T = createRequire(import.meta.url)("../trend.js");
const at = (d, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
const now = at(23, 15);

test("daily: 최근 n일을 오래된 날부터, 달력 날짜로", () => {
  const d = T.daily({}, now, 7);
  assert.equal(d.length, 7);
  assert.equal(d[0].key, "2026-12-17"); assert.equal(d[6].key, "2026-12-23");
  assert.ok(d.every((x) => x.urge === 0 && x.slip === 0 && x.amt === null && x.lv === null && x.rest === null));
});

test("daily: 당김·피움·양·세기를 날마다 모음 · 5분 버티기 완료(from)·미래 기록은 빼고", () => {
  const st = { logs: [
    { t: at(22, 9), lv: "약함", slip: false }, { t: at(22, 10), lv: "강함", slip: true, n: 2 }, { t: at(22, 11), lv: "보통", slip: true },
    { t: at(22, 12), from: at(22, 9), slip: false }, { t: at(23, 20), lv: "강함", slip: true, n: 5 }, { t: at(1), slip: true }
  ] };
  const d = T.daily(st, now, 7), y = d[5];
  assert.equal(y.key, "2026-12-22"); assert.equal(y.urge, 3); assert.equal(y.slip, 2); assert.deepEqual(y.amt, { cig: 2 }); assert.equal(y.lv, 2);
  assert.equal(d[6].urge, 0, "지금보다 뒤 기록은 세지 않음");
});

test("daily: 심박은 그날 마지막으로 읽은 값 · 0이나 빈 값은 없음으로", () => {
  const st = { measures: [
    { t: at(21, 8), kind: "health", v: { restHr: 70, hrAvg: 80, hrvAvg: 30 } },
    { t: at(21, 20), kind: "health", v: { restHr: 64, hrAvg: null, hrvAvg: 0 } },
    { t: at(21, 9), kind: "use", v: 1 }
  ] };
  const d = T.daily(st, now, 7).find((x) => x.key === "2026-12-21");
  assert.equal(d.rest, 64); assert.equal(d.hr, 80, "나중 읽기에 없던 값은 앞선 값을 지키다"); assert.equal(d.hrv, 30); assert.equal(d.use, 1);
});

test("dayType · compare: 시작일 뒤 안 적은 날만 「안 피운 날」, 둘 다 3일 이상이어야 ok", () => {
  const start = at(17, 0);
  const st = { logs: [], measures: [] };
  [17, 18, 19].forEach((x) => st.measures.push({ t: at(x, 22), kind: "health", v: { restHr: 62 } }));
  [20, 21, 22].forEach((x) => { st.measures.push({ t: at(x, 22), kind: "health", v: { restHr: 72 } }); st.logs.push({ t: at(x, 10), slip: true }); });
  st.measures.push({ t: at(15, 22), kind: "health", v: { restHr: 90 } });   // 시작 전 · 기록 없음 → 어느 쪽도 아님
  const days = T.daily(st, now, 10);
  assert.equal(T.dayType(days.find((x) => x.key === "2026-12-15"), start), null);
  const c = T.compare(days, "rest", start);
  assert.deepEqual(c.free, { mean: 62, n: 3 }); assert.deepEqual(c.smoked, { mean: 72, n: 3 });
  assert.equal(c.ok, true); assert.equal(c.diff, -10);
  assert.equal(T.compare(days.slice(-4), "rest", start).ok, false, "한쪽이 3일 미만이면 비교하지 않음");
});

test("SVG: 숫자만 들어가고, 값이 없으면 선 그래프는 빈 글자", () => {
  const days = T.daily({ logs: [{ t: at(22), slip: true, lv: "보통" }] }, now, 28);
  const b = T.barsSvg(days, "28일 당김");
  assert.match(b, /^<svg /); assert.match(b, /#2B6CB0/); assert.match(b, /12\/23/);
  assert.equal(T.lineSvg(days, "rest", null, "x"), "");
  const l = T.lineSvg(T.daily({ measures: [{ t: at(22), kind: "health", v: { restHr: 60 } }] }, now, 28), "rest", null, "y");
  assert.match(l, /<circle /);
});

test("daily: 피운 양은 기록할 때의 단위(nk)별로 따로 더함 (Codex #134)", () => {
  const st = { logs: [{ t: at(22, 9), slip: true, n: 2, nk: "cig" }, { t: at(22, 10), slip: true, n: 20, nk: "liquid" }, { t: at(22, 11), slip: true, n: 1 }] };
  assert.deepEqual(T.daily(st, now, 2)[0].amt, { cig: 3, liquid: 20 });
});

test("winMean: 피운 기록의 앞뒤 30분 심박을 칸마다 평균 · 값이 4칸 미만인 기록은 뺌", () => {
  const w = (b) => Array.from({ length: 13 }, (_, i) => b + (i >= 6 ? 6 : 0));
  const logs = [{ slip: true, hrw: w(70) }, { slip: true, hrw: w(74) }, { slip: true, hrw: [80, null, null, null, null, null, null, null, null, null, null, null, 90] }, { slip: false, hrw: w(50) }];
  const m = T.winMean(logs);
  assert.equal(m.n, 2); assert.equal(m.mean[0], 72); assert.equal(m.mean[12], 78);
  assert.equal(m.pre, 72); assert.equal(m.post, 78);
  assert.match(T.winSvg(m.mean, "x"), /피움/);
  assert.deepEqual(T.winMean([]), { n: 0, mean: null, pre: null, post: null });
});

test("WEAR: 기기 목록은 id 가 겹치지 않고 각자 안내가 있음", () => {
  const ids = T.WEAR.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(T.WEAR.every((x) => x.name && x.app && x.how));
});
