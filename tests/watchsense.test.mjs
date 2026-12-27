import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const S = req("../watchsense.js"), W = req("../wristgesture.js");
const H = 3600e3, T0 = 1.8e12;

test("가상 시계: 담배를 입에 가져가는 동작 4번이 감지기에서 후보 하나가 된다", () => {
  const r = W.run(S.demo(T0));
  assert.equal(r.count, 4); assert.equal(r.candidates.length, 1); assert.ok(r.candidates[0].n >= 3);
});

test("꺼져 있으면 시계 후보는 받지 않고, 가상 시계(sim)는 시험용으로 받는다", () => {
  assert.equal(S.add({ on: false }, { t: T0, n: 3, src: "watch" }, T0 + 1000).item, null);
  assert.ok(S.add({ on: false }, { t: T0, n: 3, src: "sim" }, T0 + 1000).item);
  assert.ok(S.add({ on: true }, { t: T0, n: 3, src: "watch" }, T0 + 1000).item);
});

test("10분 안의 같은 흡연은 한 번만 묻고, 미래 시각·이상한 값은 받지 않는다", () => {
  let s = S.add({ on: true }, { t: T0, n: 3 }, T0).state;
  assert.equal(S.add(s, { t: T0 + 5 * 60e3, n: 4 }, T0 + 6 * 60e3).item, null);
  assert.ok(S.add(s, { t: T0 + 11 * 60e3, n: 3 }, T0 + 12 * 60e3).item);
  assert.equal(S.add(s, { t: T0 + 3 * 60e3 + 2 * H, n: 3 }, T0).item, null, "미래");
  assert.equal(S.add(s, { t: "x" }, T0).item, null);
  assert.equal(S.clean({ items: [{ t: -1 }, null, "a", { t: T0, src: "evil", ans: "maybe" }] }).items[0].src, "watch");
});

test("물음: 답하지 않은 가장 오래된 것을 12시간까지 묻고, 답하면 다음으로 넘어간다", () => {
  let s = { on: true };
  s = S.add(s, { t: T0 }, T0).state; s = S.add(s, { t: T0 + H }, T0 + H).state;
  assert.equal(S.pending(s, T0 + H).t, T0);
  s = S.answer(s, "w" + T0, "yes", T0 + H);
  assert.equal(S.pending(s, T0 + H).t, T0 + H);
  assert.equal(S.pending(s, T0 + H + 13 * H), null, "12시간이 지나면 더 묻지 않음");
  assert.equal(S.answer(s, "w" + (T0 + H), "maybe", T0).items[1].ans, null, "예·아니오만");
});

test("상담·클리닉 숫자와 CSV 줄에는 가상 시계가 빠진다", () => {
  let s = { on: true };
  s = S.add(s, { t: T0, src: "sim" }, T0).state;
  s = S.add(s, { t: T0 + H }, T0 + H).state; s = S.add(s, { t: T0 + 2 * H }, T0 + 2 * H).state; s = S.add(s, { t: T0 + 3 * H }, T0 + 3 * H).state;
  s = S.answer(s, "w" + (T0 + H), "yes", T0 + H); s = S.answer(s, "w" + (T0 + 2 * H), "no", T0 + 2 * H);
  assert.deepEqual(S.stats(s), { asked: 3, yes: 1, no: 1, open: 1 });
  assert.deepEqual(S.rows(s).map((r) => r.ans), ["피웠다고 답함", "아니라고 답함", "답하지 않음"]);
});

test("최근 200개만 남긴다", () => {
  let s = { on: true }; for (let i = 0; i < 230; i++) s = S.add(s, { t: T0 + i * H }, T0 + i * H).state;
  assert.equal(s.items.length, 200); assert.equal(s.items[0].t, T0 + 30 * H);
});

test("물음을 끄면 이미 받은 시계 물음도 메인에 띄우지 않고, 가상 시계는 그대로 묻는다", () => {
  let s = S.add({ on: true }, { t: T0 }, T0).state;
  assert.ok(S.pending(s, T0 + 1000));
  s = { ...s, on: false };
  assert.equal(S.pending(s, T0 + 1000), null);
  s = S.add(s, { t: T0 + H, src: "sim" }, T0 + H).state;
  assert.equal(S.pending(s, T0 + H).src, "sim");
});

test("12시간 지난 후보는 받지 않고, 가상 시계는 5개만 남겨 실제 물음을 밀어내지 않는다", () => {
  assert.equal(S.add({ on: true }, { t: T0 }, T0 + 13 * H).item, null);
  let s = { on: true }; for (let i = 0; i < 200; i++) s = S.add(s, { t: T0 + i * H }, T0 + i * H).state;
  for (let i = 0; i < 20; i++) s = S.add(s, { t: T0 + 200 * H + i * H, src: "sim" }, T0 + 200 * H + i * H).state;
  assert.equal(s.items.filter((x) => x.src !== "sim").length, 200); assert.equal(s.items.filter((x) => x.src === "sim").length, 5);
});

test("백업 합치기: 켜기 설정은 이 기기 것, 물음·답은 id 로 합침", () => {
  const a = S.add({ on: false }, { t: T0, src: "sim" }, T0).state;
  const b = S.answer(S.add({ on: true }, { t: T0 + H }, T0 + H).state, "w" + (T0 + H), "no", T0 + H);
  const m = S.merge(a, b); assert.equal(m.on, false); assert.equal(m.items.length, 2); assert.equal(m.items[1].ans, "no");
});

test("백업 합치기: 이 기기에서 답하지 않은 물음은 백업의 답을 받는다", () => {
  const here = S.add({ on: true }, { t: T0 }, T0).state;
  const bak = S.answer(here, "w" + T0, "yes", T0 + 1000);
  const m = S.merge(here, bak); assert.equal(m.items[0].ans, "yes");
  assert.equal(S.merge(bak, S.answer(here, "w" + T0, "no", T0)).items[0].ans, "yes", "이미 답한 것은 그대로");
});

test("앱 화면: 시계 물음 함수가 알림의 hm() 같은 기존 함수 이름을 덮어쓰지 않는다", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../SmokeFree_app.html", import.meta.url), "utf8");
  for (const name of ["hm", "wHm", "wLoad", "wSave", "wAdd", "renderWatch", "wLeaveLog", "wCurrent"]) {
    const n = (html.match(new RegExp("function " + name + "\\(", "g")) || []).length;
    assert.equal(n, 1, name + " 은 한 번만 정의");
  }
});

test("시계에서 고른 「담배」(ans): 물음을 꺼 두어도 받고, 7일까지 묻고, 같은 답이 다시 와도 한 번만", () => {
  let s = { on: false };
  const a = S.add(s, { t: T0, n: 1, src: "ans" }, T0 + H);
  assert.ok(a.item, "꺼져 있어도 받음"); assert.equal(a.item.id, "w" + T0); s = a.state;
  assert.equal(S.add(s, { t: T0, n: 1, src: "ans" }, T0 + 2 * H).item, null, "다시 와도 한 번만");
  assert.equal(S.pending(s, T0 + 3 * 24 * H).t, T0, "사흘 뒤에도 물음");
  assert.equal(S.pending(s, T0 + 8 * 24 * H), null, "7일이 지나면 묻지 않음");
  assert.equal(S.add({ on: false }, { t: T0, src: "ans" }, T0 + 8 * 24 * H).item, null, "7일 지난 답은 받지 않음");
  s = S.answer(s, "w" + T0, "yes", T0 + 3 * H);
  assert.equal(S.pending(s, T0 + 3 * H), null); assert.equal(S.add(s, { t: T0, src: "ans" }, T0 + 4 * H).item, null, "답한 뒤 다시 와도 되살아나지 않음");
  assert.equal(S.add({ on: false }, { t: T0, src: "watch" }, T0 + H).item, null, "손 움직임 후보는 여전히 켜야 받음");
  assert.equal(S.clean({ items: [{ t: T0, src: "ans" }] }).items[0].src, "ans");
});
