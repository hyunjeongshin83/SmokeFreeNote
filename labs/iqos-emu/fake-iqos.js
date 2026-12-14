/* 아이코스 일루마 에뮬레이터 — 실기기 없이 iqos-ble.js 를 시험하는 가짜 블루투스 (실험 · 앱 본체에 연결 안 됨)
 *
 * iqos-ble.js 가 기대하는 것만 흉내 냅니다: requestDevice → gatt.connect → 서비스(CORE_SERVICE) → 특성(SCP_CHAR)
 * → startNotifications → writeValue(CMD_TELEMETRY) 에 「누적 퍼프 수 · 사용일」 응답 프레임 한 장을 알림으로 돌려줌.
 * 프레임 모양은 iqos-ble.js 가 옮겨 온 공개 역분석(okhsunrog/iqos)을 따른 것이고, **실제 기기가 이렇게 답하는지는 확인하지 못했습니다.**
 * 이 에뮬레이터가 통과한다고 실기기에서 된다는 뜻이 아닙니다 — 앱 쪽 흐름(연결·차이 계산·끊김·돌아감)을 시험하는 도구입니다.
 *
 * FakeIqos.create({ counter, days, latencyMs }) → {
 *   bluetooth            iqos-ble.js 의 create({ bluetooth }) 에 넣는 가짜 navigator.bluetooth
 *   puff(n)              퍼프 n 번 (누적 수가 늘어남, 65535 다음은 0)
 *   setCounter(v)        누적 수를 바로 바꿈 (기기 초기화·튀는 값 시험)
 *   drop()               연결이 끊김 (gattserverdisconnected)
 *   garbage(on)          켜면 다음 응답을 깨진 프레임으로
 *   refuse(on)           켜면 기기 고르기 창에서 「취소」
 *   state()              { counter, connected, polls, lastCmdOk }
 * }
 * 브라우저에서는 window.FakeIqos, node 에서는 require() (시험: tests/iqos-emu.test.mjs). 값은 메모리에만 있고 아무 데도 보내지 않습니다.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FakeIqos = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var CORE_SERVICE = "daebb240-b041-11e4-9e45-0002a5d5c51b";
  var SCP_CHAR = "e16c6e20-b041-11e4-a4c3-0002a5d5c51b";
  var CMD_TELEMETRY = [0x00, 0xC9, 0x10, 0x02, 0x01, 0x01, 0x75, 0xD6];

  function blk(v, tag) { return [0, 0, 0, 0, v & 255, (v >> 8) & 255, 0, tag]; }
  function frame(puff, days) { return Uint8Array.from([0, 0, 0x90, 0x22, 1, 1].concat(blk(puff, 0x8E), blk(days, 0x17), blk(0, 0), blk(0, 0))); }
  function sameCmd(v) {
    var b = v && v.buffer ? new Uint8Array(v.buffer, v.byteOffset || 0, v.byteLength) : new Uint8Array(v || []);
    if (b.length !== CMD_TELEMETRY.length) return false;
    for (var i = 0; i < b.length; i++) if (b[i] !== CMD_TELEMETRY[i]) return false;
    return true;
  }

  function create(o) {
    o = o || {};
    var counter = (o.counter | 0) & 0xFFFF, days = o.days | 0, lat = o.latencyMs == null ? 5 : o.latencyMs;
    var connected = false, gen = 0, polls = 0, attempts = 0, lastCmdOk = null, bad = false, refusing = false;
    var devL = [], chrL = [];
    function later(f) { setTimeout(f, lat); }
    var chr = {
      uuid: SCP_CHAR,
      addEventListener: function (t, f) { if (t === "characteristicvaluechanged") chrL.push(f); },
      removeEventListener: function (t, f) { chrL = chrL.filter(function (x) { return x !== f; }); },
      startNotifications: function () { return connected ? Promise.resolve(chr) : Promise.reject(new Error("not_connected")); },
      writeValue: function (v) {
        attempts++;   // 끊긴 뒤에도 앱이 묻는지 시험이 볼 수 있게, 실패한 시도도 센다 (#114 리뷰)
        if (!connected) return Promise.reject(new Error("not_connected"));
        polls++; lastCmdOk = sameCmd(v);
        if (!lastCmdOk) return Promise.resolve();          // 모르는 명령에는 답하지 않음
        var f = bad ? Uint8Array.from([0, 8, 0x88, 0x21, 0, 0xE8, 0x0F]) : frame(counter, days); bad = false;
        var g = gen;   // 이 응답을 만든 연결 — 끊겼다 다시 붙었으면 옛 응답은 버린다 (#114 리뷰)
        later(function () { if (!connected || g !== gen) return; var ev = { target: { value: new DataView(f.buffer) } }; chrL.slice().forEach(function (h) { h(ev); }); });
        return Promise.resolve();
      }
    };
    var svc = { uuid: CORE_SERVICE, getCharacteristic: function (u) { return u === SCP_CHAR ? Promise.resolve(chr) : Promise.reject(new Error("no_char")); } };
    var gatt = {
      get connected() { return connected; },
      connect: function () { if (!connected) gen++; connected = true; return Promise.resolve({ getPrimaryService: function (u) { return u === CORE_SERVICE ? Promise.resolve(svc) : Promise.reject(new Error("no_service")); } }); },
      disconnect: function () { if (!connected) return; connected = false; gen++; devL.slice().forEach(function (h) { h({ target: dev }); }); }   // 같은 기기를 쓰는 다른 쪽에도 끊김을 알림 (#114 리뷰)
    };
    var dev = {
      name: "IQOS ILUMA (에뮬레이터)", gatt: gatt,
      addEventListener: function (t, f) { if (t === "gattserverdisconnected") devL.push(f); },
      removeEventListener: function (t, f) { devL = devL.filter(function (x) { return x !== f; }); }
    };
    var bluetooth = {
      requestDevice: function (req) {
        if (refusing) return Promise.reject(Object.assign(new Error("User cancelled the requestDevice() chooser."), { name: "NotFoundError" }));
        var ok = req && Array.isArray(req.filters) && req.filters.some(function (f) { return (f.services && f.services.indexOf(CORE_SERVICE) >= 0) || (typeof f.namePrefix === "string" && "IQOS".indexOf(f.namePrefix) === 0); });
        return ok ? Promise.resolve(dev) : Promise.reject(Object.assign(new Error("no_matching_device"), { name: "NotFoundError" }));
      }
    };
    return {
      bluetooth: bluetooth,
      puff: function (n) { counter = (counter + (n == null ? 1 : n)) & 0xFFFF; return counter; },
      setCounter: function (v) { counter = (v | 0) & 0xFFFF; },
      drop: function () { if (!connected) return; connected = false; gen++; devL.slice().forEach(function (h) { h({ target: dev }); }); },
      garbage: function (on) { bad = on !== false; },
      refuse: function (on) { refusing = on !== false; },
      state: function () { return { counter: counter, connected: connected, polls: polls, attempts: attempts, lastCmdOk: lastCmdOk }; }
    };
  }
  return { create: create, frame: frame, CORE_SERVICE: CORE_SERVICE, SCP_CHAR: SCP_CHAR };
});
