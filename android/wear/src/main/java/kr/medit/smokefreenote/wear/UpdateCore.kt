package kr.medit.smokefreenote.wear

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/*
 * 시계에서 새 판 받기의 안드로이드와 무관한 부분 (2027-01-02 · docs/WEAR-UPDATE.md). 시험: UpdateCoreTest
 *   Release        배포 파일 옆의 작은 안내(smokefreenote-wear.json): 판 번호 · 크기 · sha256
 *   UpdateFetcher  안내를 읽고 APK 를 받습니다. 블루투스는 느리고 자주 끊기므로 받은 데까지 두고 이어서 받습니다
 * 여기서 확인하는 것은 「파일이 온전한가」까지입니다. 「우리가 서명한 앱인가」는 Update.kt 와 안드로이드가 봅니다.
 */

data class Release(val code: Int, val name: String, val size: Long, val sha256: String) {
    companion object {
        const val MAX = 60L * 1024 * 1024   // 지금 시계 앱은 7MB 안팎. 이보다 크면 잘못된 안내로 봅니다
        /** 모양이 조금이라도 다르면 null (org.json 은 단위 시험에서 쓸 수 없어 정해진 네 칸만 읽습니다) */
        fun parse(s: String): Release? {
            fun num(k: String) = Regex("\"$k\"\\s*:\\s*(\\d{1,10})\\s*[,}]").find(s)?.groupValues?.get(1)?.toLongOrNull()
            fun str(k: String, re: String) = Regex("\"$k\"\\s*:\\s*\"($re)\"").find(s)?.groupValues?.get(1)
            val code = num("versionCode")?.takeIf { it in 1..Int.MAX_VALUE.toLong() } ?: return null
            val size = num("size")?.takeIf { it in 1..MAX } ?: return null
            return Release(code.toInt(), str("versionName", "[0-9A-Za-z._-]{1,20}") ?: return null, size, str("sha256", "[0-9a-f]{64}") ?: return null)
        }
    }
}

class UpdateFetcher(private val base: String = BASE, private val timeoutMs: Int = 30_000, private val pauseMs: Long = 3_000, private val maxMs: Long = MAX_MS,
                    private val hostOk: (URL) -> Boolean = { it.protocol == "https" && (it.host == "github.com" || it.host.endsWith(".githubusercontent.com")) }) {
    enum class End { OK, NET, BAD, DISK, STOPPED }
    private class CantWrite(e: IOException) : IOException(e)

    /** 안내를 읽습니다. 인터넷이 안 되거나 모양이 다르면 null */
    fun latest(): Release? = try {
        val c = open(base + INFO, 0)
        try { if (c.responseCode == 200) Release.parse(c.inputStream.use { String(it.readNBytesCompat(4096), Charsets.UTF_8) }) else null } finally { c.disconnect() }
    } catch (_: IOException) { null }

    /**
     * f 에 받습니다. 끊기면 잠깐 쉬고 받은 데부터 잇고, 연달아 TRIES 번 한 바이트도 못 받거나 maxMs 를 넘기면 NET (받은 것은 남겨 다음에 이어 받음).
     * 시계에 파일을 쓰지 못하면 DISK (자리 부족이 가장 흔하지만 그것만은 아님).
     * 크기나 sha256 이 다르면 지우고 BAD. go 가 false 면 STOPPED.
     */
    fun download(r: Release, f: File, go: () -> Boolean = { true }, onBytes: (Long) -> Unit = {}): End {
        var dry = 0; val t0 = System.nanoTime()
        fun late() = (System.nanoTime() - t0) / 1_000_000 > maxMs   // 조금씩만 이어지는 연결이 배터리를 계속 쓰지 않게 (Sourcery #167)
        while (f.length() < r.size) {
            if (!go()) return End.STOPPED
            if (late()) return End.NET
            val before = f.length()
            try {
                val c = open(base + APK, before)
                try {
                    val code = c.responseCode
                    val append = code == 206 && c.getHeaderField("Content-Range")?.startsWith("bytes $before-") == true
                    if (code == 416) { f.delete(); return End.BAD }        // 서버 파일이 더 짧아짐 = 그 사이 바뀜
                    if (!append && code != 200) throw IOException("HTTP $code")
                    disk { FileOutputStream(f, append) }.use { out ->
                        val b = ByteArray(16 * 1024); var n = if (append) before else 0L
                        c.inputStream.use { i -> while (true) {
                            if (!go()) return End.STOPPED
                            val k = i.read(b); if (k < 0) break
                            if (!go()) return End.STOPPED   // 읽는 동안 그만뒀으면 쓰지 않습니다
                            n += k; if (n > r.size) { out.close(); f.delete(); return End.BAD }   // 안내보다 크면 더 받지 않습니다
                            disk { out.write(b, 0, k) }; onBytes(n)
                            if (late()) return End.NET
                        } }
                        disk { out.close() }   // 닫을 때에야 드러나는 저장 실패도 인터넷 탓으로 돌리지 않게 (Sourcery #169)
                    }
                } finally { c.disconnect() }
            } catch (_: CantWrite) { return End.DISK } catch (_: IOException) {}
            if (f.length() > before) dry = 0 else if (++dry >= TRIES) return End.NET
            if (f.length() < r.size) { var w = pauseMs; while (w > 0 && go()) { Thread.sleep(minOf(w, 200L)); w -= 200 } }
        }
        if (f.length() != r.size || sha256(f) != r.sha256) { f.delete(); return End.BAD }
        return End.OK
    }

    private fun <T> disk(f: () -> T): T = try { f() } catch (e: IOException) { throw CantWrite(e) }

    /** 넘겨주기(redirect)는 정해 둔 곳으로만 따라갑니다 */
    private fun open(from: String, offset: Long): HttpURLConnection {
        var u = URL(from)
        repeat(5) {
            if (!hostOk(u)) throw IOException("막은 주소")
            val c = u.openConnection() as HttpURLConnection
            c.connectTimeout = timeoutMs; c.readTimeout = timeoutMs; c.useCaches = false; c.instanceFollowRedirects = false
            c.setRequestProperty("User-Agent", "smokefreenote-wear")   // 기종·OS 를 알리지 않게
            c.setRequestProperty("Accept-Encoding", "identity")
            if (offset > 0) c.setRequestProperty("Range", "bytes=$offset-")
            if (c.responseCode !in intArrayOf(301, 302, 303, 307, 308)) return c
            val to = c.getHeaderField("Location"); c.disconnect()
            u = URL(u, to ?: throw IOException("넘겨준 주소 없음"))
        }
        throw IOException("너무 많이 넘김")
    }

    companion object {
        const val BASE = "https://github.com/hyunjeongshin83/SmokeFreeNote/releases/download/apk-latest/"
        const val INFO = "smokefreenote-wear.json"; const val APK = "smokefreenote-wear-debug.apk"
        const val TRIES = 4
        const val MAX_MS = 20 * 60_000L
        fun sha256(f: File): String {
            val d = MessageDigest.getInstance("SHA-256"); val b = ByteArray(64 * 1024)
            f.inputStream().use { while (true) { val n = it.read(b); if (n < 0) break; d.update(b, 0, n) } }
            return d.digest().joinToString("") { "%02x".format(it) }
        }
        private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {   // InputStream.readNBytes 는 API 33 부터
            val o = java.io.ByteArrayOutputStream(); val b = ByteArray(1024)
            while (o.size() < max) { val n = read(b, 0, minOf(b.size, max - o.size())); if (n < 0) break; o.write(b, 0, n) }
            return o.toByteArray()
        }
    }
}
