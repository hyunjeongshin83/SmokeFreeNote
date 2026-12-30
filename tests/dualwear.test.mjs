import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const D = createRequire(import.meta.url)("../dualwear.js");
const both = { hours: 48, night: "sleep", sources: [
  { pkg: "com.ouraring.oura", hrDay: [80, 300], hrNight: [58, 900], hrvNight: [42, 60], sleepMin: 420, steps: 6100 },
  { pkg: "com.fitbit.FitbitMobile", hrDay: [76, 2000], hrNight: [61, 700], hrvNight: [null, 0], sleepMin: 450, steps: 6400 } ],
  pairs: [{ a: "com.fitbit.FitbitMobile", b: "com.ouraring.oura", bins: 310, meanDiff: 3.4 }] };

test("링+시계: 밤 심박·심박 변이·잠은 링, 낮 심박은 시계, 걸음은 고르지 않음", () => {
  const p = D.plan(both); const r = Object.fromEntries(p.rows.map(x => [x.m, x]));
  assert.equal(p.both, true);
  assert.equal(r.hrNight.pick.src.kind, "ring"); assert.equal(r.hrNight.pick.v.v, 58);
  assert.equal(r.hrvNight.pick.src.kind, "ring");
  assert.equal(r.hrDay.pick.src.kind, "watch"); assert.equal(r.hrDay.pick.v.v, 76);
  assert.equal(r.sleepMin.pick.src.kind, "ring"); assert.equal(r.sleepMin.pick.v.v, 7);
  assert.equal(r.steps.pick, null); assert.equal(r.steps.all.length, 2);
  assert.equal(p.pairs[0].bins, 310); assert.equal(p.pairs[0].meanDiff, 3.4);
  const h = D.html(p);
  assert.match(h, /서로 맞는 정도이고 어느 쪽이 맞는지는 알 수 없어요/);
  assert.match(h, /이 기기들로 잰 정확도가 아니에요/);
  for (const w of ["정상", "위험", "진단합니다", "피곤", "취했"]) assert.ok(!h.includes(w), w);
});

test("시계만 (픽셀 워치): 값을 보낸 기기가 하나라 그대로 쓴다", () => {
  const p = D.plan({ hours: 48, night: "clock", sources: [{ pkg: "com.fitbit.FitbitMobile", hrDay: [74, 900], hrNight: [60, 400], hrvNight: [35, 20], sleepMin: 400, steps: 5000 }], pairs: [] });
  assert.equal(p.both, false);
  for (const r of p.rows) assert.equal(r.pick && r.pick.src.kind, "watch", r.m);
  assert.match(D.html(p), /함께 찬 기록이 보이지 않아요/);
  assert.match(p.night, /0~6시/);
});

test("모르는 앱은 짐작하지 않는다 · 근거가 가리키는 기기가 없으면 고르지 않는다", () => {
  const p = D.plan({ sources: [{ pkg: "com.example.unknown", hrNight: [60, 10] }, { pkg: "com.sec.android.app.shealth", hrNight: [62, 10] }], pairs: [] });
  const r = p.rows.find(x => x.m === "hrNight");
  assert.equal(r.pick, null); assert.match(r.reason, /링 값이 없어 고르지 않았어요/);
  assert.equal(p.sources[0].kind, "unknown");
});

test("오류 · 이상한 값", () => {
  assert.equal(D.plan({ error: "permission" }).error, "permission");
  assert.match(D.html(D.plan({ error: "permission" })), /허락/);
  const p = D.plan({ sources: [{ pkg: "<b>x</b>", hrDay: ["a", 3] }, null], pairs: [{ a: "zz", b: "yy", bins: 3, meanDiff: 1 }] });
  assert.equal(p.rows.find(x => x.m === "hrDay").pick, null); assert.equal(p.pairs.length, 0);
  assert.ok(!D.html(p).includes("<b>x</b>"));
});

test("규칙마다 근거가 있거나 고르지 않는다", () => {
  for (const r of D.RULES) { if (r.prefer) assert.ok(r.cite.length, r.m); for (const c of r.cite) assert.ok(D.CITE[c], c); }
});

test("걸음 0은 잰 값이라 숨기지 않고, 기록이 없는 앱(null)만 뺀다 (#160 Codex)", () => {
  const r = Object.fromEntries(D.plan({ hours: 48, night: "clock", sources: [
    { pkg: "com.ouraring.oura", hrDay: [null, 0], hrNight: [null, 0], hrvNight: [null, 0], sleepMin: null, steps: 0 },
    { pkg: "com.fitbit.FitbitMobile", hrDay: [null, 0], hrNight: [null, 0], hrvNight: [null, 0], sleepMin: 400, steps: 6400 } ], pairs: [] }).rows.map(x => [x.m, x]));
  assert.equal(r.steps.pick, null); assert.equal(r.steps.all.length, 2, "두 기기 걸음을 모두 보여 줌");
  assert.equal(r.sleepMin.all.length, 1, "수면 기록이 없는 링(null)은 빠짐"); assert.equal(r.sleepMin.pick.src.kind, "watch");
});
