import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const I = createRequire(import.meta.url)("../iqos-ble.js");
const blk = (v, tag) => [0,0,0,0, v & 255, v >> 8, 0, tag];
const tele = (puff, days) => Uint8Array.from([0,0,0x90,0x22,1,1, ...blk(puff,0x8E), ...blk(days,0x17), ...blk(0,0), ...blk(0,0)]);
test("프레임: 퍼프 수·사용일 (참조 저장소 모양)", () => { const p = I.parseFrame(tele(777, 30)); assert.equal(p.puffCount, 777); assert.equal(p.daysUsed, 30); });
test("프레임: 모르는 머리·짧은 것·마커 불일치는 빈 객체", () => {
  assert.deepEqual(I.parseFrame(Uint8Array.from([0,8,0x88,0x21,0,0xE8,0x0F])), {});
  assert.deepEqual(I.parseFrame(Uint8Array.from([1,2])), {});
  const f = tele(5, 1); f[4] = 2; assert.deepEqual(I.parseFrame(f), {});
});
test("차이: 돌아감 · 0 · 튀는 값", () => {
  assert.equal(I.delta(10, 13), 3); assert.equal(I.delta(65535, 1), 2);
  assert.equal(I.delta(10, 10), null); assert.equal(I.delta(10, 5000), null); assert.equal(I.delta(null, 5), null);
});
function fake(counters) {
  let i = 0, listener, ch;
  ch = { addEventListener: (_, f) => { listener = f; }, removeEventListener() {}, startNotifications: async () => {},
    writeValue: async () => { const c = counters[Math.min(i++, counters.length - 1)]; setTimeout(() => listener({ target: { value: new DataView(tele(c, 1).buffer) } }), 0); } };
  const dev = { addEventListener() {}, removeEventListener() {}, gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ch }) }), disconnect() {} } };
  return { requestDevice: async (r) => { fake.req = r; return dev; } };
}
test("연결: 첫 읽기는 기준값, 이후 차이만 알림", async () => {
  const got = [];
  const p = I.create({ bluetooth: fake([100, 100, 103]), intervalMs: 5, onCount: (c, d) => got.push([c, d]) });
  await p.connect(); await new Promise(r => setTimeout(r, 60)); p.disconnect();
  assert.deepEqual(got[0], [100, null]); assert.ok(got.some(x => x[1] === 3)); assert.equal(p.isConnected(), false);
  assert.ok(fake.req.filters.some(f => f.services && f.services[0] === I.CORE_SERVICE));
});
test("연결 거부: 정리하고 거절", async () => {
  const p = I.create({ bluetooth: { requestDevice: async () => { throw new Error("denied"); } } });
  await assert.rejects(p.connect(), /denied/); assert.equal(p.isConnected(), false);
});
test("Web Bluetooth 없음", async () => { await assert.rejects(I.create({ bluetooth: null }).connect(), /no_web_bluetooth/); });

/* 안드로이드 셸의 네이티브 블루투스를 Web Bluetooth 모양으로 감싼 것 (2026-12-21) */
function fakeNative(counters, opts = {}) {
  const hub = {}; let i = 0; const log = [];
  const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
  const nat = {
    iqosConnect: () => { log.push("connect"); setTimeout(() => opts.fail ? hub.__iqosNative("error", opts.fail) : hub.__iqosNative("ready", ""), 0); },
    iqosPoll: () => { log.push("poll"); const c = counters[Math.min(i++, counters.length - 1)];
      setTimeout(() => { hub.__iqosNative("written", opts.reject ? "fail" : "ok"); if (!opts.reject) hub.__iqosNative("value", hex(tele(c, 1))); }, 0); return true; },
    iqosDisconnect: () => { log.push("disconnect"); }
  };
  return { nat, hub, log };
}
test("셸 블루투스: 같은 create() 로 퍼프 차이를 받고, 끝내면 셸에 끊기를 알린다", async () => {
  const f = fakeNative([200, 200, 205]); const got = [];
  const p = I.create({ bluetooth: I.nativeBluetooth(f.nat, f.hub), intervalMs: 5, onCount: (c, d) => got.push([c, d]) });
  await p.connect(); await new Promise((r) => setTimeout(r, 60)); p.disconnect();
  assert.deepEqual(got[0], [200, null]); assert.ok(got.some((x) => x[1] === 5));
  assert.equal(f.log[0], "connect"); assert.ok(f.log.includes("disconnect")); assert.equal(p.isConnected(), false);
});
test("셸 블루투스: 못 찾으면 notfound 로 거절, 꺼짐·권한도 이유를 그대로", async () => {
  for (const why of ["notfound", "off", "permission"]) {
    const f = fakeNative([1], { fail: why });
    await assert.rejects(I.create({ bluetooth: I.nativeBluetooth(f.nat, f.hub) }).connect(), (e) => e.message === why);
  }
});
test("셸 블루투스: 「퍼프 수 읽기」 명령 말고는 쓰지 않는다", async () => {
  const f = fakeNative([1]); const bt = I.nativeBluetooth(f.nat, f.hub);
  const dev = await bt.requestDevice({}); const svc = await (await dev.gatt.connect()).getPrimaryService(I.CORE_SERVICE);
  const ch = await svc.getCharacteristic(I.SCP_CHAR);
  await assert.rejects(ch.writeValue(new Uint8Array([1, 2, 3])), /only_telemetry/);
  assert.ok(!f.log.includes("poll"));
  await ch.writeValue(new Uint8Array(I.CMD_TELEMETRY)); assert.ok(f.log.includes("poll"));
});
test("셸 블루투스: 셸이 끊김을 알리면 앱도 끊긴 것으로 본다", async () => {
  const f = fakeNative([10, 11]); const links = [];
  const p = I.create({ bluetooth: I.nativeBluetooth(f.nat, f.hub), intervalMs: 1000, onLink: (c) => links.push(c) });
  await p.connect(); f.hub.__iqosNative("link", "0");
  assert.deepEqual(links, [true, false]); assert.equal(p.isConnected(), false);
});
test("셸 블루투스: 기기가 명령을 거절하면 쓰기가 실패로 끝나고, 다음 읽기를 막지 않는다 (#130 Codex)", async () => {
  const f = fakeNative([1], { reject: true }); const errs = [];
  const p = I.create({ bluetooth: I.nativeBluetooth(f.nat, f.hub), intervalMs: 5, onError: (e) => errs.push(e.message) });
  await p.connect(); await new Promise((r) => setTimeout(r, 60)); p.disconnect();
  assert.ok(errs.includes("write")); assert.ok(f.log.filter((x) => x === "poll").length >= 2, "거절 뒤에도 다시 읽음");
});
test("응답 없는 명령: 5초가 지나면 다시 묻는다", async () => {
  let n = 0; const ch = { addEventListener() {}, removeEventListener() {}, startNotifications: async () => {}, writeValue: async () => { n++; } };
  const dev = { addEventListener() {}, removeEventListener() {}, gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async () => ch }) }), disconnect() {} } };
  const p = I.create({ bluetooth: { requestDevice: async () => dev }, intervalMs: 5, waitMs: 20 });
  await p.connect(); await new Promise((r) => setTimeout(r, 80)); p.disconnect();
  assert.ok(n >= 2, "답이 없어도 다시 씀: " + n);
});
