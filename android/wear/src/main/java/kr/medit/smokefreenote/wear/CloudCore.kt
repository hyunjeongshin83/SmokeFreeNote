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
 *   CloudGate   켜짐·칸·대기 파일을 한 잠금으로 묶습니다. 끄기를 누른 뒤에 쌓이거나 나가는 것이 없게, 켜기 전 값이 나가지 않게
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

    /** 모으던 칸을 버립니다 (클라우드가 꺼져 있을 때의 값이 나중에 나가지 않게) */
    fun reset() { open.clear(); last = 0L }

    private fun line(t: Long, b: B): String {
        val acc = if (b.n == 0) "null,null,null" else { val mu = b.s / b.n; "${f(sqrt(maxOf(0.0, b.q / b.n - mu * mu)), 2)},${f(b.a / b.n, 1)},${f(b.am, 1)}" }
        val hr = if (b.hn == 0) "null,null,null" else "${f(b.hs / b.hn, 1)},${b.lo},${b.hi}"
        return "[$t,${b.n},$acc,${b.hn},$hr]"
    }
    private fun f(v: Double, d: Int) = String.format(java.util.Locale.ROOT, "%.${d}f", v)

    companion object { const val STEP = 10_000L }
}

/** 시계 안 대기 파일. cur 에 덧붙이다가 보낼 때 q-시각 으로 닫습니다. 센서 스레드와 보내는 스레드가 함께 쓰므로 한 폴더에 한 개만 만듭니다 (Cloud.gate) */
class CloudQueue(private val dir: File, private val maxFiles: Int = 2100, private val keepMs: Long = 7 * 86_400_000L) {   // 7일 · 충전 중에는 5분에 한 파일이라 개수만으로 자르면 이틀 남짓에 잘림
    private val cur get() = File(dir, "cur")

    @Synchronized fun add(rows: List<String>) {
        if (rows.isEmpty()) return
        dir.mkdirs(); cur.appendText(rows.joinToString("\n", postfix = "\n"))
    }

    /** 쌓던 파일을 닫습니다. 너무 오래 못 보냈으면 가장 오래된 것부터 버립니다 */
    @Synchronized fun close(now: Long) {
        if (cur.length() > 0) { var k = now; while (File(dir, name(k)).exists()) k++; cur.renameTo(File(dir, name(k))) }
        files().filter { (it.name.removePrefix("q-").toLongOrNull() ?: 0L) < now - keepMs }.forEach { it.delete() }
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
    enum class End { DONE, LATER, REVOKED, FULL, STOPPED }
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

    /** 오래된 것부터. 200 을 받은 파일만 지우고, 그 밖에는 남겨 두었다가 다음에 다시 보냅니다. go 가 false 면(그 사이 껐으면) 더 보내지 않습니다 */
    fun drain(q: CloudQueue, token: String, go: () -> Boolean = { true }): End {
        for (f in q.files()) {
            for (part in q.rows(f).chunked(900)) {
                if (!go()) return End.STOPPED
                val r = post("{\"action\":\"push\",\"rows\":[" + part.joinToString(",") + "]}", token) ?: return End.LATER
                when (r.code) { 200 -> {} 401 -> return End.REVOKED; 507 -> return End.FULL; else -> return End.LATER }
            }
            q.done(f)
        }
        return End.DONE
    }
}

/**
 * 켜고 끄는 문. 센서 스레드(껐다 바로 켜면 잠깐 둘) · 보내는 스레드 · 화면 · 연결 스레드가 함께 씁니다.
 * 토큰이 있다 = 켜짐. 토큰·줄이는 중인 칸·대기 파일은 늘 같은 잠금 안에서 함께 바꿉니다.
 */
class CloudGate(private val q: CloudQueue, private val store: Store) {
    interface Store { val token: String?; var state: String; var last: Long; fun reset(token: String?) }
    private val lock = Any()
    private val agg = CloudAgg()
    private val held = ArrayList<String>()   // 시계 저장 공간이 없을 때 붙들어 둔 칸
    private var pairNo = 0

    val on get() = store.token != null
    val waiting get() = q.files().size

    /* 꺼져 있을 때의 값은 줄이지도 않습니다 */
    fun acc(t: Long, x: Double, y: Double, z: Double) { synchronized(lock) { if (on) agg.acc(t, x, y, z) } }
    fun hr(t: Long, bpm: Int) { synchronized(lock) { if (on) agg.hr(t, bpm) } }

    /** 다 찬 칸을 파일에 적습니다. 켜져 있으면 true */
    fun tick(all: Boolean = false): Boolean = synchronized(lock) {
        if (!on) { wipe(); return false }
        held += agg.take(all)
        try { q.add(held); held.clear(); if (store.state == "disk") store.state = "" }
        catch (_: java.io.IOException) { while (held.size > HELD) held.removeAt(0); store.state = "disk" }   // 자리가 나면 다시 씁니다
        true
    }

    private fun wipe() { agg.reset(); held.clear(); q.clear() }

    /** 끄기 · 그만두기: 토큰과 못 보낸 기록을 지웁니다. 진행 중이던 연결도 무효가 됩니다 */
    fun off(state: String = "") { synchronized(lock) { pairNo++; store.reset(null); if (state != "") store.state = state; wipe() } }

    fun beginPair(): Int = synchronized(lock) { ++pairNo }
    fun pairing(no: Int): Boolean = synchronized(lock) { no == pairNo }
    /** 허락이 도착함. 그 사이 그만뒀으면 켜지 않고 false */
    fun endPair(no: Int, token: String): Boolean = synchronized(lock) { if (no != pairNo) return false; wipe(); store.reset(token); true }

    /** 보내는 스레드에서. 묶음마다 아직 같은 연결로 켜져 있는지 보고, 아니면 멈춥니다 */
    fun send(s: CloudSender, now: Long) {
        val tk = synchronized(lock) { val t = store.token ?: return; q.close(now); t }
        val had = q.files().isNotEmpty()
        val end = try { s.drain(q, tk) { store.token == tk } } catch (_: java.io.IOException) { CloudSender.End.LATER }
        synchronized(lock) {
            if (store.token != tk) return
            when (end) {
                CloudSender.End.DONE -> if (had) { store.last = now; if (store.state != "disk") store.state = "" }
                CloudSender.End.REVOKED -> off("revoked")
                CloudSender.End.FULL -> store.state = "full"
                CloudSender.End.LATER -> store.state = "net"
                CloudSender.End.STOPPED -> {}
            }
        }
    }
    companion object { const val HELD = 360 }   // 1시간
}
