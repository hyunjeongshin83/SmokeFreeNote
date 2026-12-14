import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const H = createRequire(import.meta.url)("../healthqr.js");
const now = new Date(2026, 11, 14, 9);
const sample = { v: 1, t: "checkup", d: "2026-09-01", x: [["hgb", 14.2], ["fbs", 92], ["bad", 1], ["ldl", 9999], ["hgb", 13]] };

test("건강검진 QR: 주소(#hq1=)와 HQ1: 글자 모두 풀고, 사전에 없는 항목·범위 밖 값은 뺀다", async () => {
  for (const mode of ["url", "b45"]) {
    const text = await H.encodeHQ(sample, mode);
    if (mode === "url") assert.match(text, /^https:\/\/hyunjeongshin83\.github\.io\/SmokeFreeNote\/#hq1=[A-Za-z0-9_-]+$/);
    const r = await H.decodeAny(text); assert.equal(r.type, "hq1");
    const v = H.validateHQ(r.obj, now);
    assert.equal(v.ok, true); assert.equal(v.date, "2026-09-01");
    assert.deepEqual(v.items.map(i => [i.k, i.val]), [["hgb", 14.2], ["fbs", 92]]);
    assert.equal(v.rejected.length, 2); assert.equal(v.warnings.length, 1, "두 번 나온 hgb 는 첫 값만");
  }
});

test("건강검진 QR: 앱 주소 뒤에 붙어 와도(폰 카메라로 연 경우) 읽는다", async () => {
  const text = await H.encodeHQ(sample);
  const hash = text.slice(text.indexOf("#"));
  const r = await H.decodeAny("https://hyunjeongshin83.github.io/SmokeFreeNote/SmokeFree_app.html" + hash);
  assert.equal(r.type, "hq1");
});

test("건강검진 QR: 이상한 글자는 던지지 않고 거절한다", async () => {
  assert.equal((await H.decodeAny("")).type, "empty");
  assert.equal((await H.decodeAny("HQ1:!!!")).type, "rejected");
  assert.equal((await H.decodeAny("x".repeat(H.MAX_TEXT + 1))).type, "rejected");
  assert.equal((await H.decodeAny("아무 글")).type, "unknown");
  assert.equal(H.validateHQ({ v: 1, t: "checkup", d: "2027-01-01", x: [["hgb", 14]] }, now).ok, false, "미래 검진일");
  assert.equal(H.validateHQ({ v: 1, t: "checkup", d: "2026-02-30", x: [["hgb", 14]] }, now).ok, false, "달력에 없는 날");
  assert.equal(H.validateHQ({ v: 2, t: "checkup", d: "2026-09-01", x: [] }, now).ok, false);
  assert.equal(H.validateHQ({ v: 1, t: "checkup", d: "2026-09-01", x: [["__proto__", 1], ["constructor", 1]] }, now).ok, false, "사전 밖 이름");
});

test("건강검진 QR: 기록은 kind lab · 항목마다 고유 id · 다시 읽어도 같은 id (중복 저장 방지)", async () => {
  const v = H.validateHQ((await H.decodeAny(await H.encodeHQ(sample))).obj, now);
  const a = H.toRecords(v, "b1"), b = H.toRecords(v, "b2");
  assert.deepEqual(a.map(r => r.id), ["lab:2026-09-01:hgb", "lab:2026-09-01:fbs"]);
  assert.ok(a.every(r => r.kind === "lab" && r.v.src === "qr" && r.v.imp === "b1"));
  assert.deepEqual(a.map(r => [r.t, r.id]), b.map(r => [r.t, r.id]));
  assert.notEqual(a[0].t, a[1].t, "같은 날 다른 항목은 t 가 다르다");
});

test("건강검진 QR: 앱이 스크립트를 싣고 서비스워커·안드로이드 묶음에도 들어 있다", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../SmokeFree_app.html", import.meta.url), "utf8");
  assert.match(app, /<script src="healthqr\.js"><\/script>/);
  assert.match(app, /id="hq_card"/); assert.match(app, /#hq1=/);
  assert.match(fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8"), /"healthqr\.js"/);
  assert.match(fs.readFileSync(new URL("../tools/build-packaged-app.py", import.meta.url), "utf8"), /healthqr\.js/);
});

test("건강검진 QR: 건강 탭을 열 때·백업을 불러온 뒤에도 검진 값 목록을 다시 그린다 (Codex #119)", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../SmokeFree_app.html", import.meta.url), "utf8");
  assert.match(app, /if\(v==="health"\)\{ renderTimeline\(\); renderHq\(\); \}/);
  assert.match(app, /renderQrList\(\); renderHq\(\); toast\("기록 "/);
});
