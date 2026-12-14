// node run.mjs — 시뮬레이션 결과 표 (결과는 results.txt 에도 남긴다)
import { createRequire } from "node:module"; import { writeFileSync } from "node:fs";
import { ACT, render, day, rng } from "./sim.mjs";
const W = createRequire(import.meta.url)("./gesture.js");
const lines = [], log = (s = "") => { lines.push(s); console.log(s); };

function evalDays(n, opt = {}, rend = {}) {
  let ep = 0, hit = 0, fa = 0, hrs = 0, offHrs = 0;
  for (let i = 0; i < n; i++) {
    const d = day(1000 + i, opt.day), s = render(d.keys, { seed: 1000 + i, t1: d.total, ...rend }), c = W.run(s, opt.det).candidates;
    ep += d.truth.length; hrs += d.total / 3600; offHrs += (d.total - d.truth.reduce((n, [a, b]) => n + Math.min(d.total, b + 30) - a, 0)) / 3600;   // 흡연 구간(+맞춤 30초)을 뺀 시간
    for (const [a, b] of d.truth) if (c.some(x => x.t / 1000 >= a && x.t / 1000 <= b + 30)) hit++;
    fa += c.filter(x => !d.truth.some(([a, b]) => x.t / 1000 >= a && x.t / 1000 <= b + 30)).length;
  }
  return { ep, hit, recall: hit / ep, faPerHour: fa / offHrs, fa, hrs, offHrs };
}
function falseAlone(act, mins, seeds, rend = {}) {
  let fa = 0, g = 0;
  for (let i = 0; i < seeds; i++) { const r = rng(77 + i); const s = render(ACT[act](r, 0, mins * 60), { seed: 77 + i, t1: mins * 60, ...rend }); const out = W.run(s); fa += out.candidates.length; g += out.count; }
  return { perHour: fa / (seeds * mins / 60), gestPerHour: g / (seeds * mins / 60) };
}
const pct = x => (100 * x).toFixed(0) + "%", f2 = x => x.toFixed(2);
log("손목 동작 흡연 후보 — 시뮬레이션 (가짜 자료 · 실제 손목 자료로 확인하지 않음)");
log("");
log("1) 하루 3시간 토막 × 40 (흡연 4번 + 쉬기·걷기·먹기·마시기·휴대폰·얼굴 만지기 섞음)");
const base = evalDays(40); log(`   흡연 잡음 ${base.hit}/${base.ep} (${pct(base.recall)}) · 흡연 아닌 시간 ${base.offHrs.toFixed(0)}시간 동안 물어봄 ${f2(base.faPerHour)}회/시간`);
log("");
log("2) 한 가지 활동만 1시간씩 × 20 — 「지금 피우고 계신가요?」를 잘못 물어보는 횟수");
for (const a of ["rest", "walk", "eat", "drink", "phone", "face"]) { const r = falseAlone(a, 60, 20); log(`   ${a.padEnd(6)} 물어봄 ${f2(r.perHour)}회/시간 (입 동작으로 센 것 ${f2(r.gestPerHour)}회/시간)`); }
log("");
log("3) 조건을 바꿔 보기 (1번과 같은 하루 토막)");
for (const [name, rend] of [["표본 25Hz", { hz: 25 }], ["잡음 2배", { noise: 0.3 }], ["손떨림 0.4 m/s²", { tremor: 0.4 }], ["손떨림 1.0 m/s²", { tremor: 1.0 }]]) { const r = evalDays(40, {}, rend); log(`   ${name.padEnd(14)} 잡음 ${pct(r.recall)} · 잘못 물어봄 ${f2(r.faPerHour)}회/시간`); }
for (const [name, det] of [["최소 2번", { minCount: 2 }], ["최소 4번", { minCount: 4 }], ["머무름 0.8초부터", { holdMin: 0.8 }], ["머무름 1.5초부터", { holdMin: 1.5 }]]) { const r = evalDays(40, { det }); log(`   ${name.padEnd(14)} 잡음 ${pct(r.recall)} · 잘못 물어봄 ${f2(r.faPerHour)}회/시간`); }
log("");
log("주의: 모금 모양·간격을 가정으로 만든 자료라 실제 성능이 아닙니다. 실제 시계로 사람이 「예/아니오」를 누른 자료를 모아야 수치가 나옵니다.");
writeFileSync(new URL("./results.txt", import.meta.url), lines.join("\n") + "\n");
