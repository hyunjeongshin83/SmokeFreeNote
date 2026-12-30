// 링·밴드 목록과 표준 블루투스 심박 해석 (wearables.js).  실행: node --test tests/wearables.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const W = createRequire(import.meta.url)("../wearables.js");

test("WEAR: id 가 겹치지 않고, 항목마다 이름·앱·켜는 법이 있고, 값은 true·false·null 만", () => {
  const ids = W.WEAR.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const x of W.WEAR) {
    assert.ok(x.name && x.app && x.how, x.id);
    for (const k of ["hr", "rest", "hrv", "sleep", "steps"]) if (!x.none) assert.ok(x[k] === true || x[k] === false || x[k] === null, x.id + " " + k);
  }
  assert.ok(W.WEAR.some((x) => x.kind.includes("링")), "링이 있어야 함");
  assert.ok(W.WEAR.some((x) => x.ble), "블루투스 센서가 있어야 함");
});
test("what: 무엇이 오고 안 오는지를 숫자 판정 없이 적음", () => {
  const o = W.what(W.WEAR.find((x) => x.id === "ringconn"));
  assert.match(o, /수면 보내요/); assert.match(o, /심박변이 안 보내요/);
  assert.equal(W.what(W.WEAR.find((x) => x.id === "huawei")), "");
  for (const x of W.WEAR) assert.doesNotMatch(W.what(x) + x.how, /진단|위험|중독|음주 상태|흡연 상태/);
});
test("parseHr: 8비트 심박", () => { assert.deepEqual(W.parseHr([0x00, 72]), { bpm: 72, contact: null, rr: [] }); });
test("parseHr: 16비트 심박 · 접촉 · RR", () => {
  // flags 0x17 = 16비트 + 접촉 지원·닿음 + RR. 심박 0x0050=80, RR 1024 → 1000ms, 819 → 800ms
  assert.deepEqual(W.parseHr([0x17, 0x50, 0x00, 0x00, 0x04, 0x33, 0x03]), { bpm: 80, contact: true, rr: [1000, 800] });
});
test("parseHr: 소모 에너지 칸을 건너뜀 · 16진 글자도 받음", () => {
  const r = W.parseHr("185a10000004"); assert.equal(r.bpm, 90); assert.deepEqual(r.rr, [1000]);
  assert.equal(W.parseHr("06" + "3c").contact, true); assert.equal(W.parseHr("04" + "3c").contact, false);
});
test("parseHr: 못 잰 값(0)·짧은 값·이상한 글자는 버림", () => {
  assert.equal(W.parseHr([0x00, 0]), null); assert.equal(W.parseHr([0x01, 0x10]), null);
  assert.equal(W.parseHr("zz"), null); assert.equal(W.parseHr(null), null);
});
test("summary: 평균·최저·최고 (범위 밖 값은 뺌)", () => {
  assert.deepEqual(W.summary([70, 72, 74, 0, 300]), { n: 3, avg: 72, lo: 70, hi: 74 });
  assert.deepEqual(W.summary([]), { n: 0, avg: null, lo: null, hi: null });
});

test("EVIDENCE: 세 줄 · 출처는 doi 링크 · 판정 말 없음", async () => {
  const { createRequire } = await import("node:module");
  const W = createRequire(import.meta.url)("../wearables.js");
  assert.equal(W.EVIDENCE.length, 3);
  for (const e of W.EVIDENCE) { assert.ok(e.src.length); for (const s of e.src) assert.match(s[1], /^https:\/\/doi\.org\//); }
  const h = W.evidenceHtml();
  assert.match(h, /우리 앱 결과가 아니에요/); assert.match(h, /50~65%/); assert.match(h, /얕은 잠/);
  assert.ok(!/진단합니다|정상|위험/.test(h));
});
