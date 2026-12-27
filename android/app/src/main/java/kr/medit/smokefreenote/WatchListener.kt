package kr.medit.smokefreenote

import android.content.Context
import android.util.AtomicFile
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 픽셀 워치(시계 앱 wear/)가 10초마다 보내는 손목 가속도 묶음을 받습니다. 경로 /smokefree/accel.
 * 앱 화면이 열려 있으면 바로 넘기고(live), 닫혀 있으면 이 폰의 앱 저장소 파일(files/watch-accel.bin)에
 * 최근 약 1시간 반 치만 모아 두었다가 화면이 열릴 때 넘깁니다. 서버로 보내지 않습니다.
 * 넘기는 곳은 화면의 window.onWatchSamples([{t, ax, ay, az}, …]) — 금연노트·금주노트 둘 다 같은 이름입니다.
 * (2026-12-25 부터 새 시계 앱은 가속도를 보내지 않고, 시계 안에서 감지해 사람이 고른 답만 /smokefree/answer 로 보냅니다. 옛 시계 앱을 위해 받기는 남겨 둡니다.)
 */
class WatchListener : WearableListenerService() {
    companion object {
        const val PATH = "/smokefree/accel"
        private const val FILE = "watch-accel.bin"
        private const val MAX_BYTES = 3_000_000L   // 약 15만 개 ≈ 25번/초로 1시간 반
        @Volatile var live: ((ByteArray) -> Unit)? = null

        /* 시계가 고른 답 (2026-12-25 · 시계 안 감지) — 경로 /smokefree/answer, 글자 {"v":1,"items":[{id,t,what,at}]}.
           what 은 smoke·soju·beer·soda·sugar·no 중 하나 (smoke 는 금연노트 화면이, 나머지는 금주노트 화면이 받음 · 2026-12-27). 이 폰의 앱 저장소 파일(files/watch-answers.json)에 id 로 합쳐 최근 300개만 두고,
           화면이 열리면 window.onWatchAnswers([...]) 로 넘깁니다. 화면(금주노트)도 id 로 중복을 거릅니다. 서버로 보내지 않습니다. */
        const val ANSWER_PATH = "/smokefree/answer"
        const val ACK_PATH = "/smokefree/answer-ack"   // 파일에 쓴 뒤에만 시계에 「받았어요」(id 목록) — 시계는 이것을 받아야 보낸 것으로 칩니다
        private const val ANSWERS = "watch-answers.json"
        private val WHAT = setOf("smoke", "soju", "beer", "soda", "sugar", "no")
        @Volatile var liveAnswers: ((String) -> Unit)? = null

        /** 받은 글자를 합쳐 저장하고, 이번에 온 것(깨끗하게 거른 것)을 JSON 배열 글자로 돌려줍니다 */
        @Synchronized fun saveAnswers(c: Context, bytes: ByteArray): String? {
            val inc = try { JSONObject(String(bytes, Charsets.UTF_8)).optJSONArray("items") } catch (_: Exception) { null } ?: return null
            val got = JSONArray()
            for (i in 0 until minOf(inc.length(), 300)) {
                val o = inc.optJSONObject(i) ?: continue
                val t = o.optLong("t"); val what = o.optString("what"); val at = o.optLong("at")
                if (t <= 0L || what !in WHAT) continue
                got.put(JSONObject().put("id", "w$t").put("t", t).put("what", what).put("at", if (at > 0) at else t))
            }
            if (got.length() == 0) return null
            val byId = LinkedHashMap<String, JSONObject>()
            val all = answers(c)
            for (i in 0 until all.length()) all.optJSONObject(i)?.let { byId[it.optString("id")] = it }
            for (i in 0 until got.length()) got.getJSONObject(i).let { byId[it.optString("id")] = it }
            val keep = JSONArray(); byId.values.toList().takeLast(300).forEach { keep.put(it) }
            // 새 파일에 다 쓴 뒤에만 바꿔 끼움(AtomicFile) — 쓰다 멈춰도 이전 답 파일이 남음. 못 썼으면 받았다고 하지 않음 → 시계가 다시 보냄
            val af = AtomicFile(File(c.filesDir, ANSWERS)); var fo: FileOutputStream? = null
            try { fo = af.startWrite(); fo.write(keep.toString().toByteArray(Charsets.UTF_8)); af.finishWrite(fo) }
            catch (_: Exception) { if (fo != null) af.failWrite(fo); return null }
            return got.toString()
        }

        @Synchronized fun answers(c: Context): JSONArray =
            try { JSONArray(String(AtomicFile(File(c.filesDir, ANSWERS)).readFully(), Charsets.UTF_8)) } catch (_: Exception) { JSONArray() }

        /** 묶음 하나 → [{t,ax,ay,az}] JSON 글자. 모양이 맞지 않으면 null */
        fun toJson(bytes: ByteArray): String? {
            if (bytes.size < 4) return null
            val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val n = bb.int
            if (n <= 0 || n > 2000 || bytes.size != 4 + n * 20) return null
            val arr = JSONArray()
            repeat(n) {
                val t = bb.long; val x = bb.float; val y = bb.float; val z = bb.float
                if (x.isFinite() && y.isFinite() && z.isFinite()) arr.put(JSONObject().put("t", t).put("ax", x.toDouble()).put("ay", y.toDouble()).put("az", z.toDouble()))
            }
            return arr.toString()
        }

        /** 모아 둔 묶음들을 꺼내고 파일을 비웁니다 */
        @Synchronized fun drain(c: Context): List<ByteArray> {
            val f = File(c.filesDir, FILE); if (!f.exists()) return emptyList()
            val out = ArrayList<ByteArray>()
            try {
                DataInputStream(FileInputStream(f).buffered()).use { inp ->
                    while (inp.available() > 0) { val len = inp.readInt(); if (len <= 0 || len > 100_000) break; val b = ByteArray(len); inp.readFully(b); out += b }
                }
            } catch (_: Exception) {}
            f.delete()
            return out
        }

        @Synchronized fun keep(c: Context, bytes: ByteArray) {
            val f = File(c.filesDir, FILE)
            if (f.length() > MAX_BYTES) {   // 오래된 것부터 버립니다 — 가장 최근 절반만 남김
                val all = drain(c); val tail = all.takeLast(all.size / 2)
                tail.forEach { b -> append(f, b) }
            }
            append(f, bytes)
        }

        private fun append(f: File, b: ByteArray) {
            try { DataOutputStream(FileOutputStream(f, true).buffered()).use { it.writeInt(b.size); it.write(b) } } catch (_: Exception) {}
        }
    }

    override fun onMessageReceived(e: MessageEvent) {
        if (e.path == ANSWER_PATH) {
            val items = saveAnswers(this, e.data) ?: return
            val ids = JSONArray(); val ats = JSONArray()
            try { val a = JSONArray(items); for (i in 0 until a.length()) { val o = a.getJSONObject(i); ids.put(o.optString("id")); ats.put(o.optLong("at")) } } catch (_: Exception) {}
            Wearable.getMessageClient(this).sendMessage(e.sourceNodeId, ACK_PATH, JSONObject().put("v", 1).put("ids", ids).put("ats", ats).toString().toByteArray(Charsets.UTF_8))
            liveAnswers?.invoke(items); return
        }
        if (e.path != PATH) return
        val cb = live
        if (cb != null) cb(e.data) else keep(this, e.data)
    }
}
