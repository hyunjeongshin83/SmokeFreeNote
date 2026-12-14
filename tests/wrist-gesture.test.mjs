import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
import { ACT, render, rng } from "../labs/wrist-gesture/sim.mjs";
const W = createRequire(import.meta.url)("../labs/wrist-gesture/gesture.js");
const one = (act, secs, seed = 5, rend = {}) => W.run(render(ACT[act](rng(seed), 0, secs), { seed, t1: secs, ...rend }));

test("손목 동작: 가짜 흡연 한 개비(6분)는 후보 1번으로 잡힌다", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = one("smoke", 360, seed);
    assert.equal(r.candidates.length, 1, "seed " + seed); assert.ok(r.candidates[0].n >= 3);
    assert.ok(r.gestures.length >= 5, "모금을 대부분 셈");
  }
});
test("손목 동작: 쉬기·걷기·휴대폰 10분은 묻지 않는다", () => {
  for (const a of ["rest", "walk", "phone"]) for (const seed of [1, 2, 3]) assert.equal(one(a, 600, seed).candidates.length, 0, a + " " + seed);
});
test("손목 동작: 한 번 물은 뒤 5분 안에는 다시 묻지 않는다", () => {
  const r = one("smoke", 900, 9); assert.ok(r.candidates.length >= 1, "적어도 한 번은 묻는다"); assert.ok(r.candidates.length <= 3);
  for (let i = 1; i < r.candidates.length; i++) assert.ok(r.candidates[i].at - r.candidates[i - 1].at >= 300000);
});
test("손목 동작: 이상한 표본·거꾸로 가는 시간·끊김에도 멈추지 않는다", () => {
  const d = W.create();
  assert.equal(d.push({ t: 0, ax: NaN, ay: 0, az: 9.8 }), null);
  assert.equal(d.push({ t: 10, ax: 0, ay: 0, az: 9.8 }), null);
  assert.equal(d.push({ t: 5, ax: 9.8, ay: 0, az: 0 }), null, "거꾸로 간 시간은 버림");
  assert.equal(d.push({ t: 5000, ax: 9.8, ay: 0, az: 0 }), null, "1초 넘게 끊기면 처음부터");
  assert.deepEqual(d.candidates(), []);
  assert.equal(W.create({ __proto__: { minCount: 1 }, bogus: 1 }).opts.minCount, 3, "모르는 설정은 무시");
});
test("손목 동작: 오래 돌려도 센 입 동작 수(count)는 줄지 않는다 (Codex #120)", () => {
  const r = one("eat", 3600, 77); assert.ok(r.count >= r.gestures.length); assert.ok(r.count > 50, "먹기 1시간이면 입 동작이 많다: " + r.count);
});
