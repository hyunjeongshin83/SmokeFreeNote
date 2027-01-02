package kr.medit.smokefreenote.wear

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.ServerSocket
import java.net.URL
import kotlin.concurrent.thread
import kotlin.random.Random

/** 가짜 배포 서버로: 블루투스처럼 자꾸 끊겨도 이어 받기 · 바뀐 파일 거절 · 큰 파일 거절 · 그만두기 · 정해 둔 주소만 */
class UpdateCoreTest {
    private val apk = Random(7).nextBytes(300_000)
    private val sha = File.createTempFile("apk", "").let { it.writeBytes(apk); UpdateFetcher.sha256(it) }
    private fun info(code: Int = 5, size: Int = apk.size, s: String = sha) = "{\n  \"versionCode\": $code,\n  \"versionName\": \"0.5\",\n  \"size\": $size,\n  \"sha256\": \"$s\"\n}\n"
    private val rel = Release(5, "0.5", apk.size.toLong(), sha)
    private fun tmp() = File.createTempFile("wear", ".apk").also { it.delete() }

    /** cut: 몇 번째 APK 요청에서 몇 바이트만 주고 끊을지 (null 이면 끝까지). range=false 면 이어 받기를 모르는 서버 */
    private inner class Fake(val body: ByteArray = apk, val info: String = info(), val range: Boolean = true, val cut: (Int) -> Int? = { null }, val to: String? = null) : AutoCloseable {
        val ss = ServerSocket(0); val offsets = ArrayList<Int>(); var heads = ""
        val url get() = "http://127.0.0.1:${ss.localPort}/"
        init { thread(isDaemon = true) { while (true) { val s = try { ss.accept() } catch (_: Exception) { break }; try { s.use { k ->
            val h = StringBuilder(); val i = k.getInputStream(); while (!h.endsWith("\r\n\r\n")) { val c = i.read(); if (c < 0) break; h.append(c.toChar()) }
            heads = h.toString(); val o = k.getOutputStream(); val path = h.split(" ").getOrElse(1) { "" }
            fun head(c: Int, n: Int, x: String = "") = o.write("HTTP/1.1 $c X\r\nContent-Length: $n\r\n${x}Connection: close\r\n\r\n".toByteArray())
            when {
                to != null -> head(302, 0, "Location: $to\r\n")
                path.endsWith(".json") -> { head(200, info.length); o.write(info.toByteArray()) }
                else -> {
                    val at = if (range) Regex("(?i)range: bytes=(\\d+)-").find(h)?.groupValues?.get(1)?.toInt() ?: 0 else 0
                    offsets += at
                    if (at >= body.size) head(416, 0) else {
                        val n = body.size - at
                        if (at > 0) head(206, n, "Content-Range: bytes $at-${body.size - 1}/${body.size}\r\n") else head(200, n)
                        o.write(body, at, minOf(n, cut(offsets.size) ?: n))
                    }
                }
            }
            o.flush() } } catch (_: Exception) {} } } }
        fun fetcher() = UpdateFetcher(url, 2000, 1, 60_000) { true }
        override fun close() = ss.close()
    }

    @Test fun readsInfoAndRefusesOddOnes() {
        assertEquals(rel, Release.parse(info()))
        for (bad in listOf("", "{}", "<html>", info(code = 0), info(size = 0), info(size = 70_000_000), info(s = "AB"), info(s = sha.uppercase() + "G"), info().replace("0.5", "0.5\\u0000"), info().replace("\"sha256\"", "\"sha\"")))
            assertNull(bad, Release.parse(bad))
        Fake().use { assertEquals(rel, it.fetcher().latest()) }
        Fake(info = "Not Found").use { assertNull(it.fetcher().latest()) }
        val dead = ServerSocket(0).let { s -> s.localPort.also { s.close() } }
        assertNull(UpdateFetcher("http://127.0.0.1:$dead/", 300, 1, 60_000) { true }.latest())
    }

    @Test fun resumesOverFlakyLink() {
        Fake(cut = { k -> if (k <= 6) 40_000 else null }).use { s ->
            val f = tmp(); val seen = ArrayList<Long>()
            assertEquals(UpdateFetcher.End.OK, s.fetcher().download(rel, f) { seen += it })
            assertArrayEquals(apk, f.readBytes())
            assertTrue("처음부터 다시 받지 않아야 함: ${s.offsets}", s.offsets.size >= 7 && s.offsets.zipWithNext().all { (x, y) -> y > x })
            assertTrue(s.heads.contains("User-Agent: smokefreenote-wear")); assertEquals(apk.size.toLong(), seen.last())
        }
    }

    @Test fun keepsPartWhenLinkDiesAndContinuesLater() {
        val f = tmp()
        Fake(cut = { k -> if (k == 1) 120_000 else 0 }).use { s -> assertEquals(UpdateFetcher.End.NET, s.fetcher().download(rel, f)) }
        val part = f.length(); assertTrue("받은 데까지 남아야 함: $part", part in 1 until apk.size.toLong())
        Fake().use { s -> assertEquals(UpdateFetcher.End.OK, s.fetcher().download(rel, f)); assertEquals(listOf(part.toInt()), s.offsets) }
        assertArrayEquals(apk, f.readBytes())
    }

    @Test fun startsOverWhenServerCannotResume() {
        val f = tmp(); f.writeBytes(apk.copyOf(1000))
        Fake(range = false).use { s -> assertEquals(UpdateFetcher.End.OK, s.fetcher().download(rel, f)) }
        assertArrayEquals(apk, f.readBytes())
    }

    @Test fun refusesChangedOrOversizedFile() {
        val other = apk.copyOf().also { it[299_999] = (it[299_999] + 1).toByte() }
        for (b in listOf(other, apk + ByteArray(50_000))) Fake(body = b).use { s -> val f = tmp(); assertEquals(UpdateFetcher.End.BAD, s.fetcher().download(rel, f)); assertFalse(f.exists()) }
        Fake(body = apk.copyOf(200_000)).use { s -> val f = tmp(); assertEquals(UpdateFetcher.End.BAD, s.fetcher().download(rel, f)); assertFalse(f.exists()) }   // 더 짧은 파일
    }

    @Test fun stopsWhenAsked() {
        Fake().use { s -> val f = tmp(); var n = 0; assertEquals(UpdateFetcher.End.STOPPED, s.fetcher().download(rel, f, { n < 3 }) { n++ }); assertTrue(f.length() < apk.size) }
    }

    /** 읽기가 막혀 있는 동안 그만두면, 늦게 온 바이트를 파일에 쓰지 않아야 다음 받기와 겹치지 않습니다 (Codex #167) */
    @Test fun lateBytesAreNotWrittenAfterStop() {
        Fake().use { s -> val f = tmp(); f.writeBytes(apk.copyOf(1000)); var calls = 0
            assertEquals(UpdateFetcher.End.STOPPED, s.fetcher().download(rel, f, { ++calls < 3 }))   // 1 시작 · 2 읽기 전 · 3 읽은 뒤
            assertEquals(1000L, f.length()) }
    }

    @Test fun followsOnlyKnownHosts() {
        val ok = UpdateFetcher::class.java.getDeclaredField("hostOk").let { f -> f.isAccessible = true; @Suppress("UNCHECKED_CAST") (f.get(UpdateFetcher()) as (URL) -> Boolean) }
        for (u in listOf("https://github.com/a", "https://objects.githubusercontent.com/a", "https://release-assets.githubusercontent.com/a")) assertTrue(u, ok(URL(u)))
        for (u in listOf("http://github.com/a", "https://github.com.evil.example/a", "https://evilgithubusercontent.com/a", "https://example.com/github.com")) assertFalse(u, ok(URL(u)))
        // 막은 곳은 요청이 가기 전에 멈춰야 함: 읽을 수 있는 안내를 주는 서버로 넘겨도 그 서버에 아무것도 닿지 않음 (Sourcery #167)
        Fake().use { t -> Fake(to = t.url + "smokefreenote-wear.json").use { s ->
            assertNull(UpdateFetcher(s.url, 2000, 1, 60_000) { it.port == s.ss.localPort }.latest()); assertEquals("막은 서버에 요청이 감", "", t.heads) } }
        Fake().use { t -> Fake(to = t.url + "smokefreenote-wear.json").use { s -> assertEquals(rel, s.fetcher().latest()) } }
    }

    @Test fun saysDiskNotInternetWhenItCannotWrite() {
        val noRoom = File(tmp(), "in/wear.apk")   // 없는 폴더라 열 수 없는 파일 = 쓰기 실패
        Fake().use { s -> assertEquals(UpdateFetcher.End.DISK, s.fetcher().download(rel, noRoom)); assertEquals(1, s.offsets.size) }
        val full = File("/dev/full")              // 열리지만 쓰면 「공간 없음」이 나는 파일 (리눅스)
        if (full.exists()) Fake().use { s -> assertEquals(UpdateFetcher.End.DISK, s.fetcher().download(rel, full)) }
    }

    @Test fun givesUpAfterTimeLimitEvenIfBytesTrickle() {
        val f = tmp()
        Fake(cut = { 2_000 }).use { s -> assertEquals(UpdateFetcher.End.NET, UpdateFetcher(s.url, 2000, 100, 700) { true }.download(rel, f)) }
        assertTrue("받은 데까지 남아야 함: ${f.length()}", f.length() in 1 until apk.size.toLong())
        Fake().use { s -> assertEquals(UpdateFetcher.End.OK, s.fetcher().download(rel, f)) }; assertArrayEquals(apk, f.readBytes())
    }
}
