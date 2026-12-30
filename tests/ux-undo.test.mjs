// 기록 지우기 「되돌리기」 · 꼭 고를 칸 안내 (UX 리서치 2026-12-30 · docs/DESIGN.md 「UX 리서치 반영」)
// 브라우저 없이: 앱 본체에서 되돌리기 코드를 잘라 가짜 화면 요소로 돌려 본다
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import vm from "node:vm";
const HTML = fs.readFileSync(new URL("../SmokeFree_app.html", import.meta.url), "utf8");

function cut(from, endMark){
  const a = HTML.indexOf(from); assert.ok(a >= 0, "코드를 찾지 못함: " + from);
  const b = HTML.indexOf(endMark, HTML.indexOf('$("l_undo_b").onclick', a)); assert.ok(b > a);
  return HTML.slice(a, b + endMark.length);
}
function el(){ return { hidden: false, textContent: "", focused: 0, classList: { on: false, toggle(_, v){ this.on = !!v; } }, focus(){ this.focused++; }, querySelector(){ return null; } }; }
function env(logs, saveOk = true){
  const E = { l_undo: el(), l_undo_t: el(), l_undo_b: el(), l_list: el() }, toasts = [], st = { logs };
  const ctx = { st, toasts, itemKey: x => "t" + x.t + "|" + JSON.stringify(x), $: id => E[id] || (E[id] = el()), toast: m => toasts.push(m), renderLogs(){}, save: () => saveOk, ok: v => { saveOk = v; } };
  vm.createContext(ctx);
  vm.runInContext(cut("  var undoDel = null;", "\n  };") + "\nthis.setDel = function(r){ undoDel = r; undoShow(); }; this.getDel = function(){ return undoDel; };", ctx);
  return { ctx, E, st, toasts };
}

test("되돌리기: 지운 기록을 시각 순 제자리에 같은 모양으로 다시 넣고 닫힌다", () => {
  const a = { t: 300, lv: "강함" }, b = { t: 200, lv: "보통", trig: ["식사 후"] }, c = { t: 100 };
  const { ctx, E, st, toasts } = env([a, c]);
  ctx.setDel(b);
  assert.equal(E.l_undo_b.hidden, false); assert.equal(E.l_undo.classList.on, true); assert.match(E.l_undo_t.textContent, /기록을 지웠어요$/);
  E.l_undo_b.onclick();
  assert.deepEqual(st.logs, [a, b, c]); assert.equal(st.logs[1], b, "같은 객체(같은 모양)");
  assert.equal(ctx.getDel(), null); assert.equal(E.l_undo_b.hidden, true); assert.equal(E.l_undo_t.textContent, "");
  assert.deepEqual(toasts, ["기록을 되돌렸어요"]);
});

test("되돌리기: 다른 탭이 먼저 되돌려 같은 기록이 이미 있으면 두 번 넣지 않고 닫힌다", () => {
  const a = { t: 300 }, b = { t: 200, lv: "보통" };
  const { ctx, E, st, toasts } = env([a, { t: 200, lv: "보통" }]);
  ctx.setDel(b); E.l_undo_b.onclick();
  assert.equal(st.logs.length, 2); assert.equal(ctx.getDel(), null); assert.equal(E.l_undo_b.hidden, true);
  assert.deepEqual(toasts, ["이미 되돌려진 기록이에요"]);
});

test("되돌리기: 저장이 안 되면 목록에 남기지 않고 되돌리기 단추도 그대로", () => {
  const a = { t: 300 }, b = { t: 200 };
  const { ctx, E, st } = env([a], false);
  ctx.setDel(b); E.l_undo_b.onclick();
  assert.deepEqual(st.logs, [a]); assert.equal(ctx.getDel(), b); assert.equal(E.l_undo_b.hidden, false);
});

test("기록 지우기 단추: 어느 기록인지 이름에 날짜·시각이 들어가고, 꼭 고를 칸은 그 칸 위에 글로 알린다", () => {
  assert.match(HTML, /' 기록 지우기">×<\/button>/);
  assert.doesNotMatch(HTML, /aria-label="삭제"/);
  assert.match(HTML, /<span id="l_undo_t" role="status"><\/span>/);
  assert.match(HTML, /function needPick\(gid, msg\)/);
  assert.match(HTML, /needPick\("l_lv", /); assert.match(HTML, /needPick\("l_mood", /);
});
