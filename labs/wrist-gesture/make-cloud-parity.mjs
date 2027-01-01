// 시계(CloudCore.kt)와 웹(wear/agg.js)이 같은 10초 칸을 내는지 견줄 가짜 자료 — node labs/wrist-gesture/make-cloud-parity.mjs
import { createRequire } from "node:module"; import { writeFileSync, mkdirSync } from "node:fs"; import { gzipSync } from "node:zlib";
const A = createRequire(import.meta.url)("../../wear/agg.js");
let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
const t0 = 1798800003217, lines = [];
for (let i = 0; i < 25 * 95; i++) {                       // 95초, 25번/초, 40~62초는 끊김
  const t = t0 + i * 40; if (i > 1000 && i < 1550) continue;
  lines.push([t, (2 + 6 * Math.sin(i / 90) + rnd()).toFixed(3), (1 + rnd()).toFixed(3), (9 + rnd() * 2).toFixed(3)].join(","));
  if (i % 25 === 3) lines.push([t - 1500, 60 + Math.floor(rnd() * 30)].join(","));   // 맥박은 1.5초 늦게 도착
}
const g = A.create(); for (const l of lines) g.line(l);
const d = new URL("../../android/wear/src/test/resources/cloud/", import.meta.url); mkdirSync(d, { recursive: true });
writeFileSync(new URL("raw.csv.gz", d), gzipSync(lines.join("\n") + "\n")); writeFileSync(new URL("rows.json", d), JSON.stringify(g.take()) + "\n");
