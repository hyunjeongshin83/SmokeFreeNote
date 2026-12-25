package kr.medit.smokefreenote.wear

import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * 손목 동작으로 「무엇을 입에 가져가는 동작」 후보 찾기 — wristgesture.js 를 그대로 옮긴 것 (2026-12-25 · 대표님 「시계로 옮겨요」).
 * 휴대폰 화면 대신 시계 안에서 돌려, 인터넷·휴대폰 없이 바로 묻습니다. 가속도 원자료는 밖으로 나가지 않습니다.
 *
 * 하는 일 (JS 와 같음):
 *  1) 낮은 통과 필터로 중력 방향을 뽑아 팔뚝이 위로 든 각도(도)를 구한다
 *  2) 한 번의 동작 = 내림(< down) → riseMax 초 안에 올림(≥ up) → holdMin~holdMax 초 머무름(흔들림 작음) → lowerMax 초 안에 내림
 *  3) 물어볼 때 = 동작이 minCount 번 이상, 사이 간격 gapMin~gapMax 초로 이어질 때. 한 번 물으면 cooldown 초 쉰다
 *  찬 방향(손 쪽이 + 인지 −)을 모르니 두 방향을 함께 본다(dir 0). 판정이 아니라 물어볼 때를 고르는 규칙입니다.
 * 같은 자료를 넣었을 때 JS 와 결과가 같은지는 src/test 의 GestureParityTest 가 봅니다 (labs/wrist-gesture/make-parity.mjs 로 만든 자료).
 * 안드로이드에 기대지 않는 순수 코틀린이라 JVM 시험으로 돌릴 수 있습니다.
 */
class Gesture(private val o: Opt = Opt()) {

    data class Opt(
        val dir: Int = 0, val alpha: Double = 0.9, val down: Double = 20.0, val up: Double = 45.0,
        val riseMax: Double = 1.6, val lowerMax: Double = 1.6, val holdMin: Double = 1.0, val holdMax: Double = 4.5,
        val shakeMax: Double = 1.2, val gapMin: Double = 8.0, val gapMax: Double = 60.0, val minCount: Int = 3, val cooldown: Double = 300.0,
    ) {
        companion object {
            /** 마시기 — 금주노트 watchsense.js 의 OPT 와 같은 값: 한 모금 사이 최대 5분, 두 번이면 묻고, 한 번 물으면 30분 쉰다 */
            val DRINK = Opt(minCount = 2, gapMax = 300.0, cooldown = 1800.0)
        }
    }

    /** 잡은 동작 하나 — t 는 올린 순간(ms), hold 는 머무른 초(소수 둘째 자리) */
    class Hit(val t: Double, val hold: Double)
    /** 물어볼 때 — t 는 마지막 동작 시각, at 은 그것을 알아챈 표본 시각(ms), n 은 이어진 동작 수 */
    class Cand(val t: Double, val at: Long, val n: Int)

    private enum class St { IDLE, DOWN, HOLD, LOWER }

    private inner class Machine(private val sign: Int) {
        private var state = St.IDLE
        private var tDown = 0.0; private var tUp = 0.0; private var tHoldEnd = 0.0
        private var holdN = 0; private var hss = 0.0
        private var prev: DoubleArray? = null
        val seq = ArrayList<Hit>()

        fun reset() { state = St.IDLE; prev = null }

        fun step(e0: Double, sec: Double, cur: DoubleArray): Hit? {
            val e = sign * e0; var got: Hit? = null
            when (state) {
                St.IDLE -> if (e < o.down) { state = St.DOWN; tDown = sec }
                St.DOWN -> {
                    if (e < o.down) tDown = sec                      // 내려 있는 동안 마지막 순간을 기억
                    else if (e >= o.up) { if (sec - tDown <= o.riseMax) { state = St.HOLD; tUp = sec; holdN = 0; hss = 0.0 } else state = St.IDLE }
                }
                St.HOLD -> {
                    if (e >= o.up) {
                        prev?.let { p -> val dx = cur[0] - p[0]; val dy = cur[1] - p[1]; val dz = cur[2] - p[2]; holdN++; hss += dx * dx + dy * dy + dz * dz }
                        if (sec - tUp > o.holdMax) state = St.IDLE  // 너무 오래 들고 있으면 휴대폰 보기 등
                    } else { tHoldEnd = sec; state = St.LOWER }
                }
                St.LOWER -> {
                    if (e < o.down) {
                        val hold = tHoldEnd - tUp
                        val sd = if (holdN > 0) sqrt(hss / holdN) else 0.0
                        if (sec - tHoldEnd <= o.lowerMax && hold >= o.holdMin && hold <= o.holdMax && sd <= o.shakeMax) got = Hit(tUp * 1000, round2(hold))
                        state = St.DOWN; tDown = sec
                    } else if (e >= o.up) state = St.HOLD              // 다시 올렸다 (머무름 계속)
                    else if (sec - tHoldEnd > o.lowerMax) state = St.IDLE
                }
            }
            prev = cur
            return got
        }
    }

    private var gx = 0.0; private var gy = 0.0; private var gz = G; private var inited = false
    private var lastT: Long? = null
    private val ms: List<Machine> = (if (o.dir > 0) listOf(1) else if (o.dir < 0) listOf(-1) else listOf(1, -1)).map { Machine(it) }
    private var gestures = ArrayList<Hit>()
    private var lastCand = Double.NEGATIVE_INFINITY

    /** 지금까지 잡은 동작 수 (끊겨 다시 시작해도 줄지 않음) */
    var total = 0; private set
    /** 마지막으로 센 동작 */
    var last: Hit? = null; private set

    private fun elev(): Double {
        val n = sqrt(gx * gx + gy * gy + gz * gz).let { if (it == 0.0) 1.0 else it }
        return Math.toDegrees(asin(max(-1.0, min(1.0, gx / n))))
    }

    /** 표본 하나 (t ms, 가속도 m/s²) — 물어볼 때면 Cand, 아니면 null */
    fun push(t: Long, ax: Double, ay: Double, az: Double): Cand? {
        if (!ax.isFinite() || !ay.isFinite() || !az.isFinite()) return null
        val lt = lastT
        if (lt != null && t <= lt) return null                       // 시간이 거꾸로 가거나 같은 표본은 버린다
        if (lt != null && t - lt > 1000) { inited = false; gestures = ArrayList(); ms.forEach { it.reset(); it.seq.clear() } }   // 1초 넘게 끊기면 처음부터
        lastT = t
        if (!inited) { gx = ax; gy = ay; gz = az; inited = true }
        else { val a = o.alpha; gx = a * gx + (1 - a) * ax; gy = a * gy + (1 - a) * ay; gz = a * gz + (1 - a) * az }
        val e = elev(); val sec = t / 1000.0; val cur = doubleArrayOf(ax, ay, az)
        var cand: Cand? = null
        for (d in ms) {
            val got = d.step(e, sec, cur) ?: continue
            d.seq.add(got); if (d.seq.size > 50) { val keep = ArrayList(d.seq.subList(d.seq.size - 20, d.seq.size)); d.seq.clear(); d.seq.addAll(keep) }
            var dup = false
            var q = gestures.size - 1
            while (q >= 0 && q >= gestures.size - 3) {                // 다른 방향이 잡은 것과만 견줌 (같은 동작을 두 방향이 함께 잡으면 한 번만 셈)
                val g = gestures[q]
                if (d.seq.none { it === g } && abs(got.t - g.t) < o.gapMin * 1000 / 2) dup = true
                q--
            }
            if (!dup) { gestures.add(got); total++; last = got; if (gestures.size > 50) gestures = ArrayList(gestures.subList(gestures.size - 20, gestures.size)) }
            val g = d.seq; var i = g.size - 1; var n = 1
            while (i > 0) { val gap = (g[i].t - g[i - 1].t) / 1000; if (gap < o.gapMin || gap > o.gapMax) break; n++; i-- }
            if (cand == null && n >= o.minCount && (t - lastCand) / 1000 >= o.cooldown) { lastCand = t.toDouble(); cand = Cand(got.t, t, n) }
        }
        return cand
    }

    companion object {
        const val G = 9.80665
        /** JS 의 (+x.toFixed(2)) 와 같게 — 소수 둘째 자리 반올림 */
        fun round2(x: Double): Double = Math.round(x * 100.0) / 100.0
    }
}
