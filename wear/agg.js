/* 시계 기록을 10초 한 칸으로 줄이기 — 시계 앱 CloudCore.kt 의 CloudAgg 와 같은 계산 (시험: tests/wear-cloud.test.mjs · CloudCoreTest.kt).
   PC 에 모아 둔 acc-날짜.csv(t,ax,ay,az) · hr-날짜.csv(t,bpm) 를 이 브라우저 안에서 줄여 올릴 때 씁니다. 원자료는 기기 밖으로 나가지 않습니다. */
(function (root, make) { if (typeof module === "object" && module.exports) module.exports = make(); else root.WearAgg = make(); })(this, function () {
  const STEP = 10000;
  const fix = (v, d) => +v.toFixed(d);
  function create() {
    const m = new Map();
    const at = t => { const k = Math.floor(t / STEP) * STEP; let b = m.get(k); if (!b) m.set(k, b = { n: 0, s: 0, q: 0, a: 0, am: 0, hn: 0, hs: 0, lo: 0, hi: 0 }); return b; };
    return {
      get size() { return m.size; },
      acc(t, x, y, z) { const b = at(t), g = Math.sqrt(x * x + y * y + z * z), e = Math.atan2(Math.abs(x), Math.sqrt(y * y + z * z)) * 57.29577951308232; b.n++; b.s += g; b.q += g * g; b.a += e; if (e > b.am) b.am = e; },
      hr(t, v) { if (!(v >= 20 && v <= 260)) return; const b = at(t); if (!b.hn || v < b.lo) b.lo = v; if (!b.hn || v > b.hi) b.hi = v; b.hn++; b.hs += v; },
      /* 한 줄: 시각,x,y,z 또는 시각,맥박. 머리줄·깨진 줄은 false */
      line(l) {
        const p = l.split(","); if (p.length !== 2 && p.length !== 4) return false;
        if (!/^\d{12,14}$/.test(p[0])) return false;
        const v = p.map(Number); if (!v.every(Number.isFinite) || p.some(x => x.trim() === "")) return false;
        if (p.length === 4) this.acc(v[0], v[1], v[2], v[3]); else this.hr(v[0], v[1]);
        return true;
      },
      /* [[시각, 표본, 흔들림, 팔 각도 평균, 팔 각도 최대, 맥박 표본, 맥박 평균, 최저, 최고], …] 시각 순서. before 보다 앞의 칸만 꺼냄 */
      take(before = Infinity) {
        const ks = [...m.keys()].filter(k => k < before).sort((a, b) => a - b);
        return ks.map(k => { const b = m.get(k); m.delete(k); const mu = b.n ? b.s / b.n : 0;
          return [k, b.n, ...(b.n ? [fix(Math.sqrt(Math.max(0, b.q / b.n - mu * mu)), 2), fix(b.a / b.n, 1), fix(b.am, 1)] : [null, null, null]), b.hn, ...(b.hn ? [fix(b.hs / b.hn, 1), Math.round(b.lo), Math.round(b.hi)] : [null, null, null])]; });
      },
    };
  }
  return { create, STEP };
});
