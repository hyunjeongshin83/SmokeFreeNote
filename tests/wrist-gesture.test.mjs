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

test("손목 동작: 시계를 반대로 차도(x 축 뒤집힘) 흡연을 잡고, dir 로 한 방향만 고를 수 있다", () => {
  const flip = (arr) => arr.map((s) => ({ ...s, ax: -s.ax, ay: -s.ay }));
  for (const seed of [1, 2, 3]) {
    const s = render(ACT.smoke(rng(seed), 0, 360), { seed, t1: 360 });
    const both = W.run(flip(s)), plus = W.run(flip(s), { dir: 1 }), minus = W.run(flip(s), { dir: -1 }), orig = W.run(s);
    assert.equal(both.candidates.length, 1, "두 방향 · seed " + seed);
    assert.equal(minus.candidates.length, 1, "반대 방향만 · seed " + seed);
    assert.equal(plus.candidates.length, 0, "원래 방향만 보면 뒤집힌 시계는 못 잡음 · seed " + seed);
    assert.equal(both.gestures.length, orig.gestures.length, "두 방향이 같은 동작을 두 번 세지 않음 · seed " + seed);
  }
});

test("두 방향: 반대 방향으로 내려 쉬는 동작이 끼어도 한 방향의 동작 이음이 끊기지 않는다 (Codex NonAlcoholNote#45)", () => {
  const s = [], rad = (d) => d * Math.PI / 180; let t = 0;
  const seg = (from, to, secs) => { for (let k = 0; k < secs * 50; k++) { const a = from + (to - from) * k / (secs * 50); s.push({ t, ax: 9.81 * Math.sin(rad(a)), ay: 0, az: 9.81 * Math.cos(rad(a)) }); t += 20; } };
  seg(-70, -70, 4); for (let r = 0; r < 6; r++) { seg(-70, 70, 1); seg(70, 70, 4); seg(70, -70, 1); seg(-70, -70, 4); }
  assert.ok(W.run(s, { dir: 1 }).candidates.length >= 1, "한 방향");
  assert.ok(W.run(s).candidates.length >= 1, "두 방향(기본)도 후보가 나온다");
});
