package kr.medit.smokefreenote

import android.content.Context
import com.google.android.gms.wearable.MessageEvent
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
 */
class WatchListener : WearableListenerService() {
    companion object {
        const val PATH = "/smokefree/accel"
        private const val FILE = "watch-accel.bin"
        private const val MAX_BYTES = 3_000_000L   // 약 15만 개 ≈ 25번/초로 1시간 반
        @Volatile var live: ((ByteArray) -> Unit)? = null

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
        if (e.path != PATH) return
        val cb = live
        if (cb != null) cb(e.data) else keep(this, e.data)
    }
}
