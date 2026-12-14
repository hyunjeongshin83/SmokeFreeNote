// 연구실 수신(labUrl) 길 시험.  실행: node --test tests/research-lab.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const KEY = "smokefree.research.v1", LAB = "https://script.google.com/macros/s/AKfycbxTEST_abc-123/exec";
const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h).getTime();
const st = () => ({ kind: "hnb", perDay: 12, price: 4500, start: at(2026, 11, 3), reason: "비밀 이유 문장", logs: [{ v: 2, t: at(2026, 11, 5, 21), lv: "강함", mood: "나쁨", trig: ["스트레스"], cope: [], slip: false }], measures: [] });
function fresh(cfg = {}, { fail = null, seed = null } = {}) {
  delete require.cache[require.resolve("../research.js")];
  const store = {}, reqs = [];
  globalThis.addEventListener = () => {};
  globalThis.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  if (seed) store[KEY] = JSON.stringify(seed);
  globalThis.fetch = async (url, opts = {}) => { reqs.push({ url: String(url), opts, body: opts.body ? JSON.parse(opts.body) : null });
    if (fail) return { ok: fail !== 200, status: fail, json: async () => ({ ok: false, error: "boom" }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  globalThis.google = { accounts: { oauth2: { initTokenClient() { throw new Error("로그인이 불리면 안 됨"); }, revoke() {} } } };
  globalThis.SF_RESEARCH_CONFIG = { enabled: true, clientId: "", labUrl: LAB, consentText: "문구", consentVersion: "v1", irb: "IRB-TEST-1", ...cfg };
  const R = require("../research.js"); R.init({ getState: () => st() });
  return { R, store, reqs };
}
test("labUrl 만 있어도(clientId 없이) 준비되고, 모양이 다른 주소는 없는 것으로 본다", () => {
  assert.equal(fresh().R.config().ready, true); assert.equal(fresh().R.config().lab, true);
  for (const bad of ["http://script.google.com/macros/s/AK/exec", "https://evil.example/macros/s/AK/exec", "https://script.google.com/macros/s/AK/exec?x=1", "https://script.google.com/macros/s/AK/dev", ""]) {
    const c = fresh({ labUrl: bad }).R.config(); assert.equal(c.lab, false, bad); assert.equal(c.ready, false, bad);
  }
});
test("동의 문구가 비면 labUrl 이 있어도 준비되지 않는다", () => { assert.equal(fresh({ consentText: "" }).R.config().ready, false); });
test("IRB 번호가 비면 labUrl 이 있어도 준비되지 않는다 (2026-11-14 대표님 결정)", () => {
  for (const bad of [undefined, "", "   ", null]) assert.equal(fresh({ irb: bad }).R.config().ready, false, "irb=" + JSON.stringify(bad));
  assert.equal(fresh().R.config().ready, true);
});
test("켜면 Google 로그인 없이 연구실 주소로 표를 보낸다 (참여자 이름·이유 글은 없음)", async () => {
  const { R, reqs, store } = fresh(); const r = await R.enable(); assert.equal(r.ok, true);
  assert.equal(reqs.length, 1); const q = reqs[0];
  assert.equal(q.url, LAB); assert.equal(q.opts.method, "POST"); assert.equal(q.opts.credentials, "omit"); assert.equal(q.opts.referrerPolicy, "no-referrer");
  assert.match(q.opts.headers["Content-Type"], /^text\/plain/);
  assert.equal(q.body.action, "put"); assert.match(q.body.pid, /^P-[0-9a-f]{8}$/); assert.equal(q.body.consentVersion, "v1");
  assert.deepEqual(Object.keys(q.body.sheets).sort(), ["codebook", "daily", "measures", "meds", "participant", "records"]);
  assert.ok(!JSON.stringify(q.body).includes("비밀 이유"));
  assert.equal(JSON.parse(store[KEY]).fileId, "lab");
});
test("동의하지 않았으면(꺼짐) sync 는 아무 데도 보내지 않는다", async () => {
  const { R, reqs } = fresh(); const r = await R.sync(true); assert.equal(r.ok, false); assert.equal(reqs.length, 0);
});
test("연구실이 거절하거나 끊기면 실패로 남고 참여 표시는 그대로", async () => {
  const { R, store } = fresh({}, { fail: 500 }); const r = await R.enable(); assert.equal(r.ok, false);
  assert.match(JSON.parse(store[KEY]).lastError, /^lab_/);
});
test("끄면 이후 touch 는 보내지 않는다", async () => {
  const { R, reqs } = fresh(); await R.enable(); R.disable(); const n = reqs.length; R.touch(); await new Promise(r => setTimeout(r, 30)); assert.equal(reqs.length, n);
});
test("보낸 자료 지우기: 참여를 끄고 연구 번호로 delete 요청, 동의가 꺼져 있어도 나간다", async () => {
  const { R, reqs, store } = fresh(); await R.enable(); const pid = JSON.parse(store[KEY]).pid;
  const r = await R.deleteRemote(); assert.equal(r.ok, true);
  const last = reqs[reqs.length - 1]; assert.deepEqual(last.body, { action: "delete", pid });
  assert.equal(R.consented(), false); assert.equal(JSON.parse(store[KEY]).fileId, null);
});
test("지우기 요청이 실패하면 ok:false 이고 참여는 꺼진 채", async () => {
  const { R, store } = fresh(); await R.enable();
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const r = await R.deleteRemote(); assert.equal(r.ok, false); assert.equal(R.consented(), false);
});

// ── 사진도 연구실로 (labPhotos · 대표님 결정 2026-12-15 · 기본 꺼짐) ─────────────────────────────
const jpeg = (n = 10) => { const u = new Uint8Array(n); u[0] = 0xFF; u[1] = 0xD8; return { size: n, arrayBuffer: async () => u.buffer }; };
test("사진: labPhotos 설정이 없으면 참여자가 켜도 보내지 않는다 (기본 꺼짐)", async () => {
  const { R, reqs } = fresh(); await R.enable(); R.setPhotos(true);
  assert.equal(R.config().labPhotos, false); assert.equal(R.photoConsented(), false);
  const r = await R.sendPhoto({ id: "abcdef12", t: 1 }, jpeg()); assert.equal(r.ok, false);
  assert.equal(reqs.filter(q => q.body.action === "photo").length, 0);
});
test("사진: 설정이 받아도 참여자가 「사진도 보내기」를 켜지 않으면 보내지 않는다", async () => {
  const { R, reqs } = fresh({ labPhotos: true }); await R.enable();
  assert.equal(R.config().labPhotos, true); assert.equal(R.photoConsented(), false);
  assert.equal((await R.sendPhoto({ id: "abcdef12", t: 1 }, jpeg())).ok, false);
  assert.equal(reqs.filter(q => q.body.action === "photo").length, 0);
});
test("사진: 둘 다 켜면 JPEG·번호·시각·바코드만 보내고 메모는 보내지 않는다", async () => {
  const { R, reqs } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  const r = await R.sendPhoto({ id: "abcdef12", t: 123, code: "8801234567890", note: "비밀 메모" }, jpeg());
  assert.equal(r.ok, true);
  const q = reqs.find(x => x.body.action === "photo");
  assert.equal(q.url, LAB); assert.match(q.body.pid, /^P-[0-9a-f]{8}$/); assert.equal(q.body.id, "abcdef12"); assert.equal(q.body.t, 123); assert.equal(q.body.code, "8801234567890");
  assert.ok(q.body.jpeg.length > 0); assert.ok(!JSON.stringify(q.body).includes("비밀 메모"));
});
test("사진: JPEG 이 아니거나 너무 크면 보내지 않는다", async () => {
  const { R, reqs } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  assert.equal((await R.sendPhoto({ id: "abcdef12" }, { size: 10, arrayBuffer: async () => new Uint8Array(10).buffer })).ok, false);
  assert.equal((await R.sendPhoto({ id: "abcdef12" }, { size: 400 * 1024, arrayBuffer: async () => new Uint8Array(1).buffer })).why, "too_big");
  assert.equal(reqs.filter(q => q.body.action === "photo").length, 0);
});
test("사진: 못 보내면 다시 보낼 목록에 남고, 「사진도 보내기」를 끄면 목록도 비운다", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) });
  const r = await R.sendPhoto({ id: "abcdef12", t: 1 }, jpeg()); assert.equal(r.ok, false);
  assert.deepEqual(R.pendingPhotos(), ["abcdef12"]);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
  assert.equal((await R.sendPhoto({ id: "abcdef12", t: 1 }, jpeg())).ok, true); assert.deepEqual(R.pendingPhotos(), []);
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) });
  await R.sendPhoto({ id: "ghijkl34", t: 1 }, jpeg()); assert.deepEqual(R.pendingPhotos(), ["ghijkl34"]);
  R.setPhotos(false); assert.deepEqual(R.pendingPhotos(), []);
});
test("사진: 이 기기에서 지워진 사진은 대기 목록에서 빠져 뒤의 사진을 막지 않는다 (Codex · 금주 #41 과 같은 문제)", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) });
  for (const id of ["aaaaaa01", "bbbbbb02", "cccccc03"]) await R.sendPhoto({ id, t: 1 }, jpeg());
  assert.deepEqual(R.pendingPhotos(), ["aaaaaa01", "bbbbbb02", "cccccc03"]);
  R.dropPending("aaaaaa01"); R.dropPending("cccccc03");
  assert.deepEqual(R.pendingPhotos(), ["bbbbbb02"]);
});
test("사진: 「보낸 자료 지우기」를 하면 대기 목록과 사진 동의도 지워 다시 참여해도 옛 사진이 올라가지 않는다 (Codex)", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) });
  await R.sendPhoto({ id: "dddddd04", t: 1 }, jpeg()); assert.deepEqual(R.pendingPhotos(), ["dddddd04"]);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
  await R.deleteRemote();
  assert.deepEqual(R.pendingPhotos(), []); assert.equal(R.state().photos, false);
});
test("사진: 보내는 중에는 이미 대기 목록에 있어, 앱이 닫혀도 다음에 다시 보낸다 (Codex)", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  let release; globalThis.fetch = () => new Promise(res => { release = () => res({ ok: true, status: 200, json: async () => ({ ok: true }) }); });
  const p = R.sendPhoto({ id: "eeeeee05", t: 1 }, jpeg());
  for (let i = 0; i < 20 && !release; i++) await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(R.pendingPhotos(), ["eeeeee05"], "보내는 중");
  release(); assert.equal((await p).ok, true); assert.deepEqual(R.pendingPhotos(), [], "성공하면 뺀다");
});
test("사진: 「사진도 보내기」를 끄면 가고 있던 사진 요청도 바로 끊는다 (Codex·Sourcery)", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  let sig = null; globalThis.fetch = (u, o) => new Promise((res, rej) => { sig = o.signal; o.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))); });
  const p = R.sendPhoto({ id: "ffffff06", t: 1 }, jpeg());
  for (let i = 0; i < 20 && !sig; i++) await new Promise(r => setTimeout(r, 5));
  assert.ok(sig && !sig.aborted); R.setPhotos(false); assert.equal(sig.aborted, true);
  assert.equal((await p).ok, false); assert.deepEqual(R.pendingPhotos(), [], "끈 뒤에는 다시 보낼 목록에도 넣지 않는다");
});
test("사진: 동의 문구 버전이 바뀌면 사진 동의는 다시 골라야 한다 · 참여를 끄면 사진 동의도 지운다 (Sourcery)", async () => {
  const { R } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true); assert.equal(R.photoConsented(), true);
  globalThis.SF_RESEARCH_CONFIG.consentVersion = "v1"; assert.equal(R.photoConsented(), true);
  globalThis.SF_RESEARCH_CONFIG.consentVersion = "v2"; await R.enable(); assert.equal(R.photoConsented(), false, "참여는 새 문구로 동의했어도 옛 사진 동의는 이어지지 않음");
  R.setPhotos(true); assert.equal(R.photoConsented(), true); globalThis.SF_RESEARCH_CONFIG.consentVersion = "v1"; await R.enable();
  R.disable(); assert.equal(R.state().photos, false);
});
test("사진: 화면이 읽기 시작한 뒤 동의를 껐다 켜면 그 사진은 보내지 않는다 (Codex)", async () => {
  const { R, reqs } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true);
  const since = R.photoGen(); R.setPhotos(false); R.setPhotos(true);
  assert.equal((await R.sendPhoto({ id: "gggggg07", t: 1 }, jpeg(), since)).why, "stale");
  assert.equal(reqs.filter(q => q.body && q.body.action === "photo").length, 0);
});
test("사진: 참여를 끄면 사진 동의도 효력이 없다", async () => {
  const { R, reqs } = fresh({ labPhotos: true }); await R.enable(); R.setPhotos(true); assert.equal(R.photoConsented(), true);
  R.disable(); assert.equal(R.photoConsented(), false);
  assert.equal((await R.sendPhoto({ id: "abcdef12" }, jpeg())).ok, false);
  assert.equal(reqs.filter(q => q.body.action === "photo").length, 0);
});
