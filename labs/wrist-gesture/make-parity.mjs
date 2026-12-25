// 시계 앱(Kotlin Gesture.kt)과 웹(wristgesture.js)의 감지가 같은지 보는 비교 자료 만들기 (2026-12-25 · 대표님 「시계로 옮겨요」)
// 가짜 손목 가속도(sim.mjs)를 25Hz 로 만들어 소수 넷째 자리로 적고, 그 적은 값을 다시 읽어 wristgesture.js 를 돌린 결과를 정답으로 둔다.
// 실제 사람 자료가 아니다. 공개 손목 자료(SED)는 저장소에 넣지 않았으니 같은 비교는 그 CSV 를 손에 넣은 쪽에서 parity-csv.mjs 로 돌린다.
// 쓰는 법: node labs/wrist-gesture/make-parity.mjs  → android/wear/src/test/resources/parity/*.csv.gz · *.json
import { createRequire } from "node:module"; import fs from "node:fs"; import zlib from "node:zlib";
import { ACT, rng, render } from "./sim.mjs";
const require = createRequire(import.meta.url);
const W = require("../../wristgesture.js");
const OUT = new URL("../../android/wear/src/test/resources/parity/", import.meta.url);
const DRINK = { minCount: 2, gapMax: 300, cooldown: 1800 };   // 금주노트 watchsense.js 와 같은 값

export function expected(samples, opt) {
  const d = W.create(opt), gestures = [], cands = []; let total = 0;
  for (const s of samples) {
    const c = d.push(s);
    if (d.count() > total) { total = d.count(); const g = d.gestures(); const last = g[g.length - 1]; gestures.push({ t: last.t, hold: last.hold }); }
    if (c) cands.push({ t: c.t, at: c.at, n: c.n });
  }
  return { opt, total, gestures, cands };
}
const fmt = (s) => s.t + "," + s.ax.toFixed(4) + "," + s.ay.toFixed(4) + "," + s.az.toFixed(4);
const scen = [
  ["drink", 900, 11, DRINK], ["drink", 900, 12, {}], ["eat", 420, 21, DRINK], ["walk", 300, 31, DRINK],
  ["smoke", 420, 41, {}], ["phone", 420, 51, DRINK], ["face", 600, 61, DRINK],
  ["drink", 900, 71, DRINK, "gap"],   // 중간 3초가 비고(끊김) 표본 하나가 거꾸로 온 경우 — 둘 다 처음부터 다시 잇는지
];
if (import.meta.url === `file://${process.argv[1]}`) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [act, dur, seed, opt, mod] of scen) {
    const r = rng(seed), keys = ACT[act](r, 0, dur);
    let raw = render(keys, { hz: 25, seed, t1: dur }).map(s => ({ ...s, t: s.t + 1766660000000 }));
    if (mod === "gap") { const i = Math.floor(raw.length / 2); raw = raw.slice(0, i).concat([{ ...raw[i - 5] }], raw.slice(i + 75)); }
    const lines = raw.map(fmt), back = lines.map(l => { const [t, ax, ay, az] = l.split(",").map(Number); return { t, ax, ay, az }; });
    const name = `${act}-${seed}${Object.keys(opt).length ? "-drinkopt" : ""}${mod ? "-" + mod : ""}`;
    fs.writeFileSync(new URL(name + ".csv.gz", OUT), zlib.gzipSync("t,ax,ay,az\n" + lines.join("\n") + "\n", { level: 9 }));
    const e = expected(back, opt);
    fs.writeFileSync(new URL(name + ".json", OUT), JSON.stringify(e) + "\n");
    console.log(name, "표본", back.length, "동작", e.total, "물음", e.cands.length);
  }
}
