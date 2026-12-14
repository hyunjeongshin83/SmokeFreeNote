// 가짜 손목 가속도 만들기 — 실제 사람 자료가 아님. 동작의 모양(올림·머무름·내림, 간격)만 문헌의 대략값으로 흉내 낸다.
// 간격은 모두 동작 시작부터 다음 동작 시작까지. 흡연: 한 개비 5~7분, 모금 간격 20~50초, 입에 머무름 1.2~3초 (StopWatch·Sense2Quit 의 서술을 따른 가정)
// 먹기: 한 입 간격 8~25초, 머무름 0.2~0.8초 · 마시기: 간격 30~90초, 머무름 1.5~4초 · 휴대폰 보기: 팔을 30~55°로 오래 듦
// 걷기: 1Hz 팔 흔들기 · 얼굴 만지기: 띄엄띄엄 한 번씩 · 손떨림(4~6Hz)은 옵션
const G = 9.80665;
export function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const U = (r, a, b) => a + (b - a) * r();
const N = (r) => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// 팔 각도 궤적 조각: [{t(초), e(도)}] 를 이어 붙인다. 사이는 코사인으로 부드럽게
function bringToMouth(r, keys, t, rest, hold, mouth = U(r, 55, 80)) {
  const rise = U(r, 0.5, 1.1), lower = U(r, 0.5, 1.1);
  keys.push({ t, e: rest }, { t: t + rise, e: mouth }, { t: t + rise + hold, e: mouth + U(r, -4, 4) }, { t: t + rise + hold + lower, e: rest });
  return t + rise + hold + lower;
}
export const ACT = {
  smoke(r, T0, dur) { const k = [], rest = () => U(r, -15, 12); let t = T0 + U(r, 2, 10); while (t < T0 + dur - 8) { const s = t, e = bringToMouth(r, k, t, rest(), U(r, 1.2, 3.0)); t = Math.max(e + 1, s + U(r, 20, 50)); } return k; },
  eat(r, T0, dur) { const k = []; let t = T0 + U(r, 1, 5); while (t < T0 + dur - 4) { const s = t, e = bringToMouth(r, k, t, U(r, 0, 15), U(r, 0.2, 0.8), U(r, 50, 70)); t = Math.max(e + 1, s + U(r, 8, 25)); } return k; },
  drink(r, T0, dur) { const k = []; let t = T0 + U(r, 2, 20); while (t < T0 + dur - 8) { const s = t, e = bringToMouth(r, k, t, U(r, -10, 15), U(r, 1.5, 4.0), U(r, 55, 85)); t = Math.max(e + 1, s + U(r, 30, 90)); } return k; },
  phone(r, T0, dur) { const k = []; let t = T0; while (t < T0 + dur - 4) { const e = U(r, 30, 55), held = Math.min(U(r, 5, 60), T0 + dur - t - 2); /* 맡은 구간 끝을 넘지 않게 */ k.push({ t, e: U(r, -10, 10) }, { t: t + 1, e }, { t: t + 1 + held, e: e + U(r, -5, 5) }, { t: t + 2 + held, e: U(r, -10, 10) }); t += 2 + held + U(r, 2, 20); } return k; },
  walk(r, T0, dur) { const k = [], f = U(r, 0.8, 1.1); for (let t = T0; t < T0 + dur; t += 0.25 / f) k.push({ t, e: -10 + 20 * Math.sin(2 * Math.PI * f * (t - T0)) + N(r) * 2 }); return k; },
  face(r, T0, dur) { const k = []; let t = T0 + U(r, 10, 120); while (t < T0 + dur - 8) { const s = t, e = bringToMouth(r, k, t, U(r, -10, 15), U(r, 0.5, 3.0), U(r, 50, 75)); t = Math.max(e + 1, s + U(r, 60, 300)); } return k; },
  rest(r, T0, dur) { return [{ t: T0, e: U(r, -20, 5) }, { t: T0 + dur, e: U(r, -20, 5) }]; },
};

// 각도 궤적 → 가속도 표본
export function render(keys, { hz = 50, seed = 1, noise = 0.15, tremor = 0, t0 = 0, t1 } = {}) {
  const r = rng(seed ^ 0x9e3779b9); keys = keys.slice().sort((a, b) => a.t - b.t);
  if (!keys.length) return [];
  const end = t1 ?? keys[keys.length - 1].t, out = [], dt = 1 / hz, L = 0.3;
  let j = 0, ePrev = null, vPrev = 0; const roll = U(r, -20, 20) * Math.PI / 180, tf = U(r, 4, 6);
  for (let t = t0; t <= end; t += dt) {
    while (j < keys.length - 2 && keys[j + 1].t <= t) j++;
    const a = keys[j], b = keys[Math.min(j + 1, keys.length - 1)];
    let e; if (t <= a.t) e = a.e; else if (t >= b.t) e = b.e; else { const p = (t - a.t) / (b.t - a.t); e = a.e + (b.e - a.e) * (1 - Math.cos(Math.PI * p)) / 2; }
    e += 1.5 * Math.sin(2 * Math.PI * 0.3 * t);                                // 몸의 느린 흔들림
    const er = e * Math.PI / 180, v = ePrev === null ? 0 : (er - ePrev) / dt, acc = (v - vPrev) / dt; ePrev = er; vPrev = v;
    const lin = Math.max(-15, Math.min(15, L * acc));                           // 팔을 움직일 때의 직선 가속
    const tr = tremor ? tremor * Math.sin(2 * Math.PI * tf * t) : 0;
    out.push({ t: Math.round(t * 1000), ax: G * Math.sin(er) + N(r) * noise + tr, ay: G * Math.cos(er) * Math.sin(roll) + lin + N(r) * noise, az: G * Math.cos(er) * Math.cos(roll) + N(r) * noise + tr * 0.5 });
  }
  return out;
}

// 하루 한 토막: 활동을 이어 붙이고, 흡연 구간을 정답으로 돌려준다
export function day(seed, { hours = 3, smokes = 4, mix = ["rest", "walk", "eat", "drink", "phone", "face"] } = {}) {
  const r = rng(seed), total = hours * 3600, keys = [], truth = []; let t = 0;
  const smokeAt = new Set(); const slots = Math.floor(total / 600); while (smokeAt.size < Math.min(smokes, slots)) smokeAt.add(Math.floor(r() * slots));
  for (let s = 0; s < slots; s++) {
    const T0 = s * 600;
    if (smokeAt.has(s)) { const d = U(r, 300, 420); keys.push(...ACT.smoke(r, T0, d), ...ACT.rest(r, T0 + d, 600 - d)); truth.push([T0, T0 + d]); }
    else { const a = mix[Math.floor(r() * mix.length)]; keys.push(...ACT[a](r, T0, 600)); }
  }
  return { keys, truth, total };
}
