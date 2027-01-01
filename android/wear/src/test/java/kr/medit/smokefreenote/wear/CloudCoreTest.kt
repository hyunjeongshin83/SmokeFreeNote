package kr.medit.smokefreenote.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.ServerSocket
import java.util.zip.GZIPInputStream
import kotlin.concurrent.thread

/** 가짜 값으로: 웹과 같은 10초 칸 · 끊김 뒤 이어 보내기 · 답을 못 받은 것 다시 보내기 · 연결 끊긴 토큰 · 쌓아 두는 한도 */
class CloudCoreTest {
    private fun res(n: String) = javaClass.classLoader!!.getResourceAsStream("cloud/$n")!!
    private fun cells(s: String) = Regex("\\[([^\\[\\]]+)]").findAll(s).map { m -> m.groupValues[1].split(",").map { if (it == "null") null else it.toDouble() } }.toList()

    @Test fun sameCellsAsWeb() {
        val g = CloudAgg(); val out = ArrayList<String>()
        GZIPInputStream(res("raw.csv.gz")).bufferedReader().forEachLine { l ->
            val p = l.split(","); if (p.size == 4) g.acc(p[0].toLong(), p[1].toDouble(), p[2].toDouble(), p[3].toDouble()) else g.hr(p[0].toLong(), p[1].toInt())
            out += g.take()                                   // 시계처럼 받는 대로 꺼내도 늦게 온 맥박이 같은 칸에 들어가야 함
        }
        out += g.take(true)
        val want = cells(res("rows.json").bufferedReader().readText()); val got = cells(out.joinToString(","))
        assertEquals(want.size, got.size)
        want.zip(got).forEach { (w, r) -> w.zip(r).forEachIndexed { i, (a, b) -> if (a == null || b == null) assertEquals("$w", a, b) else assertEquals("칸 ${w[0]} 의 $i 번째", a, b, if (i in 2..4) 0.11 else 0.051) } }
    }

    /** 받은 칸을 시각으로 합치는 가짜 서버. mode: 200 저장 · 0 저장했지만 답 없이 끊음 · 그 밖은 그 번호로 거절 */
    private class Fake : AutoCloseable {
        val ss = ServerSocket(0); val rows = java.util.TreeMap<String, String>(); var hits = 0; var auth = ""; @Volatile var mode: (Int) -> Int = { 200 }
        val url get() = "http://127.0.0.1:${ss.localPort}/"
        init {
            thread(isDaemon = true) { while (true) { val s = try { ss.accept() } catch (_: Exception) { break }
                s.use { k ->
                    val i = k.getInputStream(); val head = StringBuilder()
                    while (!head.endsWith("\r\n\r\n")) { val c = i.read(); if (c < 0) break; head.append(c.toChar()) }
                    val n = Regex("(?i)content-length: (\\d+)").find(head)?.groupValues?.get(1)?.toInt() ?: 0
                    auth = Regex("(?i)authorization: (.+)\r\n").find(head)?.groupValues?.get(1) ?: ""
                    val b = ByteArray(n); var o = 0; while (o < n) { val r = i.read(b, o, n - o); if (r < 0) break; o += r }
                    val m = mode(++hits)
                    if (m == 200 || m == 0) Regex("\\[(\\d+),[^\\[\\]]+]").findAll(String(b)).forEach { rows[it.groupValues[1]] = it.value }
                    if (m != 0) { val a = "{\"ok\":${m == 200}}"; k.getOutputStream().write("HTTP/1.1 $m X\r\nContent-Length: ${a.length}\r\nConnection: close\r\n\r\n$a".toByteArray()); k.getOutputStream().flush() }
                } } }
        }
        override fun close() = ss.close()
    }
    private fun dir() = File.createTempFile("cloud", "").let { it.delete(); it.mkdirs(); it }
    private fun row(i: Int) = "[${1798800000000L + i * 10000L},250,0.5,20.0,40.0,10,70.0,65,75]"

    @Test fun offlineThenCatchUpWithoutLossOrDuplicates() {
        val d = dir(); val q = CloudQueue(d); val tk = "a".repeat(64); var i = 0
        fun quarter(k: Int) { repeat(90) { q.add(listOf(row(i++))) }; q.close(1000L + k) }
        Fake().use { f ->
            val s = CloudSender(f.url, 3000)
            quarter(0); assertEquals(CloudSender.End.DONE, s.drain(q, tk)); assertEquals(90, f.rows.size); assertEquals("Bearer $tk", f.auth)
            val dead = ServerSocket(0).let { val p = it.localPort; it.close(); CloudSender("http://127.0.0.1:$p/", 500) }   // 인터넷 없음
            for (k in 1..30) { quarter(k); assertEquals(CloudSender.End.LATER, dead.drain(q, tk)) }
            assertEquals(30, q.files().size)
            f.mode = { h -> if (h % 5 == 0) 0 else 200 }       // 가끔 저장은 됐는데 답이 안 옴
            val again = CloudQueue(d); var n = 0               // 시계를 껐다 켠 뒤에도 파일이 남아 있음
            while (s.drain(again, tk) != CloudSender.End.DONE) { assertTrue("끝나지 않음", ++n < 30) }
            assertTrue("답을 못 받은 적이 있어야 함", n > 0)
            assertEquals(i, f.rows.size); assertEquals(0, again.files().size)
            assertEquals((0 until i).map { row(it) }, f.rows.values.toList())
        }
    }

    @Test fun keepsDataWhenRefused() {
        val q = CloudQueue(dir()); q.add(listOf(row(0))); q.close(1)
        Fake().use { f -> val s = CloudSender(f.url, 3000)
            f.mode = { 401 }; assertEquals(CloudSender.End.REVOKED, s.drain(q, "x")); f.mode = { 507 }; assertEquals(CloudSender.End.FULL, s.drain(q, "x")); f.mode = { 500 }; assertEquals(CloudSender.End.LATER, s.drain(q, "x"))
            assertEquals(1, q.files().size) }
    }

    @Test fun dropsOldestOverLimitAndBrokenLine() {
        val d = dir(); val q = CloudQueue(d, 3); for (k in 0 until 5) { q.add(listOf(row(k))); q.close(k.toLong()) }
        assertEquals(listOf(row(2), row(3), row(4)), q.files().flatMap { q.rows(it) })
        q.add(listOf(row(9))); File(d, "cur").appendText("[17988"); q.close(99)   // 쓰다가 꺼짐
        assertEquals(listOf(row(9)), q.rows(q.files().last()))
        q.clear(); assertEquals(0, q.files().size)
    }
}
