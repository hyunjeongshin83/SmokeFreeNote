package kr.medit.smokefreenote.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.zip.GZIPInputStream

/**
 * 시계 앱 감지(Gesture.kt)가 웹 감지(wristgesture.js)와 같은 결과를 내는지 — 같은 가속도를 넣고 동작 시각·머무름·물음을 견줍니다.
 * 자료와 정답은 labs/wrist-gesture/make-parity.mjs 가 만든 것(가짜 손목 가속도 · 실제 사람 자료 아님)입니다.
 */
class GestureParityTest {
    private val dir: File = listOf("src/test/resources/parity", "wear/src/test/resources/parity", "android/wear/src/test/resources/parity")
        .map { File(it) }.first { it.isDirectory }

    private fun nums(json: String, key: String): List<Double> =
        Regex("\"$key\":(-?[0-9.eE+-]+)").findAll(json).map { it.groupValues[1].toDouble() }.toList()

    @Test fun sameAsJs() {
        val files = dir.listFiles { f -> f.name.endsWith(".csv.gz") }!!.sortedBy { it.name }
        assertTrue("비교 자료가 있어야 합니다", files.size >= 5)
        for (f in files) {
            val name = f.name.removeSuffix(".csv.gz")
            val exp = File(dir, "$name.json").readText()
            val g = Gesture(if (name.contains("drinkopt")) Gesture.Opt.DRINK else Gesture.Opt())
            val hits = ArrayList<Gesture.Hit>(); val cands = ArrayList<Gesture.Cand>()
            var seen = 0
            GZIPInputStream(f.inputStream()).bufferedReader().useLines { lines ->
                lines.drop(1).forEach { l ->
                    if (l.isBlank()) return@forEach
                    val p = l.split(",")
                    val c = g.push(p[0].toLong(), p[1].toDouble(), p[2].toDouble(), p[3].toDouble())
                    if (g.total > seen) { seen = g.total; hits += g.last!! }
                    if (c != null) cands += c
                }
            }
            val gestBlock = exp.substringAfter("\"gestures\":[").substringBefore("]")
            val candBlock = exp.substringAfter("\"cands\":[").substringBefore("]")
            val et = nums(gestBlock, "t"); val eh = nums(gestBlock, "hold")
            assertEquals("$name 동작 수", nums(exp.substringBefore("\"gestures\""), "total").first().toInt(), g.total)
            assertEquals("$name 동작 수(목록)", et.size, hits.size)
            for (i in et.indices) {
                assertEquals("$name 동작 $i 시각", et[i], hits[i].t, 1e-6)
                assertEquals("$name 동작 $i 머무름", eh[i], hits[i].hold, 0.0101)
            }
            val ct = nums(candBlock, "t"); val ca = nums(candBlock, "at"); val cn = nums(candBlock, "n")
            assertEquals("$name 물음 수", ct.size, cands.size)
            for (i in ct.indices) {
                assertEquals("$name 물음 $i 시각", ct[i], cands[i].t, 1e-6)
                assertEquals("$name 물음 $i 알아챈 시각", ca[i].toLong(), cands[i].at)
                assertEquals("$name 물음 $i 이어진 수", cn[i].toInt(), cands[i].n)
            }
        }
    }

    @Test fun backwardsAndGap() {
        val g = Gesture(Gesture.Opt.DRINK)
        assertEquals(null, g.push(1000, 0.0, 0.0, 9.8))
        assertEquals(null, g.push(900, 0.0, 0.0, 9.8))   // 거꾸로 온 표본은 버림
        assertEquals(null, g.push(Long.MAX_VALUE / 2, Double.NaN, 0.0, 9.8))
    }
}
