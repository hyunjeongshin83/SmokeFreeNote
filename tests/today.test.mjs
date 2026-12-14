import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const T = createRequire(import.meta.url)("../today.js");
const at = (h, m = 0, d = 14) => new Date(2026, 11, d, h, m).getTime();
const now = at(15);

test("오늘 한눈에: 아무것도 없으면 빈 배열", () => {
  assert.deepEqual(T.summary({}, now), []);
  assert.deepEqual(T.summary(null, now), []);
  assert.deepEqual(T.summary({ logs: [{ t: at(9, 0, 13), slip: false }] }, now), [], "어제 기록은 세지 않음");
});

test("오늘 한눈에: 기록·퍼프·사용·CO·걸음·수면·사진을 오늘 것만 모음", () => {
  const st = {
    logs: [{ t: at(9), slip: false }, { t: at(10), slip: true }, { t: at(11), slip: false, from: at(9) }, { t: at(16), slip: false }],
    measures: [
      { t: at(8), kind: "puffs", v: 12 }, { t: at(12), kind: "puffs", v: 3 }, { t: at(8, 0, 13), kind: "puffs", v: 99 },
      { t: at(9), kind: "use", v: 1 }, { t: at(13), kind: "use", v: 1 },
      { t: at(7), kind: "co", v: 9 }, { t: at(14), kind: "co", v: 4 },
      { t: at(6), kind: "health", v: { steps: 1000, sleepMin: 300 } }, { t: at(13), kind: "health", v: { steps: 4321, sleepMin: 390 } }
    ],
    media: [{ t: at(9), id: "abcdef" }, { t: at(9, 0, 12), id: "ghijkl" }]
  };
  const r = Object.fromEntries(T.summary(st, now).map(x => [x.id, x]));
  assert.equal(r.logs.value, "2번", "from 이 붙은 것(5분 버티기 덧기록)·미래 시각은 세지 않음");
  assert.equal(r.logs.note, "넘김 1 · 피움 1");
  assert.equal(r.puffs.value, "3", "주간 합계 칸이라 더하지 않고 오늘 마지막 값");
  assert.equal(r.use.value, "2회");
  assert.equal(r.co.value, "4 ppm", "가장 나중 값");
  assert.equal(r.steps.value, (4321).toLocaleString("ko-KR"));
  assert.equal(r.sleep.value, "6.5시간");
  assert.equal(r.media.value, "1장");
  for (const x of Object.values(r)) assert.doesNotMatch(x.label + x.value + x.note, /실패|성공|위험|진단/);
});

test("오늘 한눈에: 깨진 값은 건너뜀", () => {
  const st = { logs: "x", measures: [{ t: at(9), kind: "puffs", v: -1 }, { t: at(9), kind: "co", v: "a" }, { t: at(9), kind: "health", v: null }, null], media: [{}] };
  assert.deepEqual(T.summary(st, now), []);
});

test("이 폰에서 되는 것: 웹 · 앱 셸 · 옛 앱 셸", () => {
  const web = Object.fromEntries(T.caps({ native: false, photo: true, barcode: true, bluetooth: true, iqos: true }).map(x => [x.id, x]));
  assert.equal(web.photo.ok, true); assert.equal(web.iqos.ok, true); assert.equal(web.health, undefined, "웹에서는 Health Connect 줄이 없음");
  const app = Object.fromEntries(T.caps({ native: true, photo: true, health: true, barcode: false, bluetooth: false, iqos: true }).map(x => [x.id, x]));
  assert.equal(app.health.ok, true); assert.equal(app.iqos.ok, false); assert.match(app.iqos.note, /크롬/);
  const old = Object.fromEntries(T.caps({ native: true, photo: false }).map(x => [x.id, x]));
  assert.equal(old.photo.ok, false); assert.match(old.photo.note, /새 버전/);
  assert.match(web.iqos.note, /확인하지 못했어요/, "실기기 미확인을 숨기지 않음");
});
