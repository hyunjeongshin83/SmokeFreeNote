import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const I = req("../iqos-ble.js"), F = req("../labs/iqos-emu/fake-iqos.js");
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const run = async (emu, steps) => {
  const got = [], links = [];
  const p = I.create({ bluetooth: emu.bluetooth, intervalMs: 10, onCount: (c, d) => got.push([c, d]), onLink: (l) => links.push(l) });
  await p.connect(); await wait(30);
  for (const s of steps) { s(); await wait(40); }
  p.disconnect(); return { got, links, p };
};
const sum = (got) => got.reduce((s, x) => s + (x[1] || 0), 0);

test("에뮬레이터: 같은 UUID·명령을 쓰는지 (iqos-ble.js 와 어긋나면 실패)", () => {
  assert.equal(F.CORE_SERVICE, I.CORE_SERVICE); assert.equal(F.SCP_CHAR, I.SCP_CHAR);
  assert.deepEqual(I.parseFrame(F.frame(1234, 9)), { puffCount: 1234, daysUsed: 9 });
});
test("에뮬레이터: 퍼프 12번 → 늘어난 수 12", async () => {
  const emu = F.create({ counter: 500 });
  const { got, links } = await run(emu, [() => emu.puff(5), () => emu.puff(7)]);
  assert.deepEqual(got[0], [500, null], "첫 읽기는 기준값");
  assert.equal(sum(got), 12); assert.deepEqual(links, [true, false]);
  assert.equal(emu.state().lastCmdOk, true, "앱이 보낸 명령이 텔레메트리 명령");
});
test("에뮬레이터: 65535 → 2 돌아감도 3으로 셈", async () => {
  const emu = F.create({ counter: 65535 });
  const { got } = await run(emu, [() => emu.puff(3)]);
  assert.equal(sum(got), 3);
});
test("에뮬레이터: 기기 초기화(0)·튀는 값은 버림", async () => {
  const emu = F.create({ counter: 300 });
  const { got } = await run(emu, [() => emu.setCounter(0), () => emu.puff(2), () => emu.setCounter(5000)]);
  assert.equal(sum(got), 2, "0 으로 떨어진 것·4998 튄 것은 세지 않고, 그 뒤 2만 셈");
});
test("에뮬레이터: 깨진 프레임은 무시하고 다음 것은 받음", async () => {
  const emu = F.create({ counter: 10 });
  const { got } = await run(emu, [() => { emu.garbage(); emu.puff(1); }, () => emu.puff(1)]);
  assert.equal(sum(got), 2);
});
test("에뮬레이터: 연결이 끊기면 링크 꺼짐·읽기 멈춤", async () => {
  const emu = F.create({ counter: 10 });
  const links = [];
  const p = I.create({ bluetooth: emu.bluetooth, intervalMs: 10, onLink: (l) => links.push(l) });
  await p.connect(); await wait(30); emu.drop(); const n = emu.state().attempts; await wait(50);
  assert.equal(p.isConnected(), false); assert.deepEqual(links, [true, false]); assert.equal(emu.state().attempts, n, "끊긴 뒤에는 묻지도 않음 (실패한 시도까지 셈)");
});
test("에뮬레이터: 기기 고르기 취소", async () => {
  const emu = F.create(); emu.refuse();
  await assert.rejects(I.create({ bluetooth: emu.bluetooth }).connect(), /cancelled/);
});
test("에뮬레이터: 끊겼다 다시 붙으면 끊기 전 응답은 버린다", async () => {
  const emu = F.create({ counter: 10, latencyMs: 30 }), got = [];
  const p = I.create({ bluetooth: emu.bluetooth, intervalMs: 1000, onCount: (c, d) => got.push([c, d]) });
  await p.connect(); emu.drop(); emu.puff(5);              // 첫 응답(10)이 오기 전에 끊김
  const q = I.create({ bluetooth: emu.bluetooth, intervalMs: 1000, onCount: (c, d) => got.push([c, d]) });
  await q.connect(); await wait(80); q.disconnect();
  assert.deepEqual(got, [[15, null]], "옛 연결의 10 은 새 연결로 오지 않음");
});
