package kr.medit.smokefreenote.wear

import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.sqrt

/*
 * 클라우드로 보내기의 안드로이드와 무관한 부분 (2027-01-02 · docs/WEAR-CLOUD.md). 시험: CloudCoreTest
 *   CloudAgg    25번/초 가속도와 맥박을 10초 한 칸의 숫자로 줄입니다. 원자료는 여기서 사라집니다. wear/agg.js 와 같은 계산
 *   CloudQueue  보내지 못한 칸을 시계 안 파일로 쌓아 둡니다 (15분 한 파일 · 최대 7일)
 *   CloudSender 오래된 파일부터 보내고, 서버가 받았다고 한 파일만 지웁니다. 같은 것이 두 번 가도 서버에서 한 줄입니다
 */

/** 10초 한 칸 */
class CloudAgg {
    private class B { var n = 0; var s = 0.0; var q = 0.0; var a = 0.0; var am = 0.0; var hn = 0; var hs = 0.0; var lo = 0; var hi = 0 }
    private val open = java.util.TreeMap<Long, B>()
    private var last = 0L

    private fun at(t: Long): B { if (t > last) last = t; return open.getOrPut(Math.floorDiv(t, STEP) * STEP) { B() } }

    fun acc(t: Long, x: Double, y: Double, z: Double) {
        val b = at(t); val m = sqrt(x * x + y * y + z * z); val e = atan2(abs(x), sqrt(y * y + z * z)) * 57.29577951308232
        b.n++; b.s += m; b.q += m * m; b.a += e; if (e > b.am) b.am = e
    }

    fun hr(t: Long, bpm: Int) {
        if (bpm !in 20..260) return
        val b = at(t); if (b.hn == 0 || bpm < b.lo) b.lo = bpm; if (b.hn == 0 || bpm > b.hi) b.hi = bpm; b.hn++; b.hs += bpm
    }

    /** 다 찬 칸을 꺼냅니다. 맥박이 조금 늦게 올 수 있어 20초를 더 기다립니다. all 이면 지금까지의 칸을 모두 */
    fun take(all: Boolean = false): List<String> {
        val out = ArrayList<String>()
        while (open.isNotEmpty()) { val t = open.firstKey(); if (!all && t + STEP + 20_000 > last) break; out += line(t, open.remove(t)!!) }
        return out
    }

    private fun line(t: Long, b: B): String {
        val acc = if (b.n == 0) "null,null,null" else { val mu = b.s / b.n; "${f(sqrt(maxOf(0.0, b.q / b.n - mu * mu)), 2)},${f(b.a / b.n, 1)},${f(b.am, 1)}" }
        val hr = if (b.hn == 0) "null,null,null" else "${f(b.hs / b.hn, 1)},${b.lo},${b.hi}"
        return "[$t,${b.n},$acc,${b.hn},$hr]"
    }
    private fun f(v: Double, d: Int) = String.format(java.util.Locale.ROOT, "%.${d}f", v)

    companion object { const val STEP = 10_000L }
}

/** 시계 안 대기 파일. cur 에 덧붙이다가 보낼 때 q-시각 으로 닫습니다 */
class CloudQueue(private val dir: File, private val maxFiles: Int = 672) {   // 15분 × 672 = 7일
    private val cur get() = File(dir, "cur")

    @Synchronized fun add(rows: List<String>) {
        if (rows.isEmpty()) return
        dir.mkdirs(); cur.appendText(rows.joinToString("\n", postfix = "\n"))
    }

    /** 쌓던 파일을 닫습니다. 너무 오래 못 보냈으면 가장 오래된 것부터 버립니다 */
    @Synchronized fun close(now: Long) {
        if (cur.length() > 0) { var k = now; while (File(dir, name(k)).exists()) k++; cur.renameTo(File(dir, name(k))) }
        files().dropLast(maxFiles).forEach { it.delete() }
    }

    @Synchronized fun files(): List<File> = (dir.listFiles { f -> f.name.startsWith("q-") } ?: emptyArray()).sortedBy { it.name }
    /** 쓰다 끊긴 줄은 버리고 온전한 줄만 */
    @Synchronized fun rows(f: File): List<String> = f.readLines().filter { it.startsWith("[") && it.endsWith("]") }
    @Synchronized fun done(f: File) { f.delete() }
    @Synchronized fun clear() { dir.listFiles()?.forEach { it.delete() } }
    private fun name(t: Long) = "q-" + t.toString().padStart(15, '0')
}

class CloudSender(private val url: String, private val timeoutMs: Int = 20_000) {
    enum class End { DONE, LATER, REVOKED, FULL }
    class Reply(val code: Int, val body: String)

    /** 연결이 안 되면 null */
    fun post(json: String, token: String? = null): Reply? {
        var c: HttpURLConnection? = null
        return try {
            c = URL(url).openConnection() as HttpURLConnection
            c.requestMethod = "POST"; c.connectTimeout = timeoutMs; c.readTimeout = timeoutMs; c.doOutput = true; c.useCaches = false
            c.instanceFollowRedirects = false   // 토큰을 다른 주소로 넘기지 않게
            c.setRequestProperty("Content-Type", "application/json")
            if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            val b = json.toByteArray(Charsets.UTF_8); c.setFixedLengthStreamingMode(b.size)
            c.outputStream.use { it.write(b) }
            val code = c.responseCode
            Reply(code, (if (code < 400) c.inputStream else c.errorStream)?.use { it.readBytes().toString(Charsets.UTF_8) } ?: "")
        } catch (_: java.io.IOException) { null } finally { c?.disconnect() }
    }

    /** 오래된 것부터. 200 을 받은 파일만 지우고, 그 밖에는 남겨 두었다가 다음에 다시 보냅니다 */
    fun drain(q: CloudQueue, token: String): End {
        for (f in q.files()) {
            for (part in q.rows(f).chunked(900)) {
                val r = post("{\"action\":\"push\",\"rows\":[" + part.joinToString(",") + "]}", token) ?: return End.LATER
                when (r.code) { 200 -> {} 401 -> return End.REVOKED; 507 -> return End.FULL; else -> return End.LATER }
            }
            q.done(f)
        }
        return End.DONE
    }
}
