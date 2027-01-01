package kr.medit.smokefreenote.wear

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * 클라우드로 보내기 (2027-01-02 · docs/WEAR-CLOUD.md). 기본은 꺼짐.
 * 켜려면 시계에 뜬 여섯 자리 숫자를 본인이 로그인한 기록 화면에 넣어 허락해야 합니다. 그때 받은 토큰으로 쓰기만 할 수 있고 읽지는 못합니다.
 * 보내는 것: 10초마다 줄인 움직임·팔 각도·맥박 숫자. 가속도 원자료·「드셨나요?」 답·위치·소리는 보내지 않습니다.
 * 15분마다(충전 중에는 5분마다) 한 번 모아 보냅니다. 인터넷이 없으면 시계 안에 최대 7일 쌓아 두었다가 이어서 보냅니다.
 */
object Cloud {
    private const val URL = "https://xaclqvveppvccdpebzsz.supabase.co/functions/v1/wear"
    private const val PREF = "cloud"; private const val K_TOKEN = "token"; private const val K_LAST = "last"; private const val K_STATE = "state"
    private const val EVERY = 15 * 60_000L; private const val EVERY_CHARGING = 5 * 60_000L
    private val exec = Executors.newSingleThreadExecutor()
    private val sender = CloudSender(URL)
    private val agg = CloudAgg()                    // 센서 스레드에서만
    @Volatile private var nextTry = 0L              // elapsedRealtime
    @Volatile private var busy = false

    private fun prefs(c: Context) = c.getSharedPreferences(PREF, Context.MODE_PRIVATE)
    private fun queue(c: Context) = CloudQueue(File(c.filesDir, "cloud"))
    private fun token(c: Context) = prefs(c).getString(K_TOKEN, null)
    fun isOn(c: Context) = token(c) != null
    fun lastSent(c: Context) = prefs(c).getLong(K_LAST, 0L)
    fun waiting(c: Context) = queue(c).files().size
    /** 마지막으로 멈춘 까닭: "" · revoked(기록 화면에서 끊음) · full(서버 자리 없음) */
    fun state(c: Context) = prefs(c).getString(K_STATE, "") ?: ""

    /* 아래 둘은 센서 스레드에서만 */
    fun acc(x: Float, y: Float, z: Float, t: Long) = agg.acc(t, x.toDouble(), y.toDouble(), z.toDouble())
    fun hr(t: Long, bpm: Int) = agg.hr(t, bpm)

    /** SenseService 가 10초 묶음을 받을 때마다 · 센서 스레드에서만. 새로 깨우지 않고 이미 깬 김에 합니다 */
    fun tick(c: Context, last: Boolean = false) {
        val rows = agg.take(last)
        if (!isOn(c)) return
        try { queue(c).add(rows) } catch (_: java.io.IOException) {}   // 자리가 없으면 이 칸만 버립니다
        if (last || SystemClock.elapsedRealtime() >= nextTry) send(c)
    }

    private fun charging(c: Context): Boolean =
        (c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0

    fun send(c: Context) {
        if (busy) return
        busy = true
        val app = c.applicationContext
        nextTry = SystemClock.elapsedRealtime() + if (charging(app)) EVERY_CHARGING else EVERY
        val lock = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smokefree:cloud").apply { setReferenceCounted(false); acquire(90_000L) }
        exec.execute {
            try {
                val tk = token(app)
                if (tk != null) {
                    val q = queue(app); q.close(System.currentTimeMillis())
                    val had = q.files().isNotEmpty()
                    when (sender.drain(q, tk)) {
                        CloudSender.End.DONE -> if (had) prefs(app).edit().putLong(K_LAST, System.currentTimeMillis()).putString(K_STATE, "").apply()
                        CloudSender.End.REVOKED -> if (token(app) == tk) { off(app); prefs(app).edit().putString(K_STATE, "revoked").apply() }
                        CloudSender.End.FULL -> prefs(app).edit().putString(K_STATE, "full").apply()
                        CloudSender.End.LATER -> {}
                    }
                }
            } catch (_: Exception) {} finally { busy = false; if (lock.isHeld) lock.release() }
        }
    }

    /** 끄기 — 토큰과 아직 못 보낸 기록을 지웁니다. 서버에 이미 간 기록은 기록 화면에서 지웁니다 */
    fun off(c: Context) { prefs(c).edit().clear().apply(); exec.execute { queue(c).clear() } }

    /** 여섯 자리 숫자 받기 → 허락될 때까지 묻기. 답은 부른 쪽이 화면 스레드로 옮깁니다. stop 이 true 를 내면 그만둡니다 */
    fun pair(c: Context, onCode: (String) -> Unit, onEnd: (Boolean) -> Unit, stop: () -> Boolean) {
        val app = c.applicationContext
        Thread {
            val secret = try {
                val o = JSONObject(sender.post(JSONObject().put("action", "pair_start").put("label", android.os.Build.MODEL ?: "시계").toString())?.body ?: "")
                if (o.optBoolean("ok")) { onCode(o.getString("code")); o.getString("secret") } else null
            } catch (_: org.json.JSONException) { null }
            var ok = false
            val until = SystemClock.elapsedRealtime() + 590_000L
            while (secret != null && !ok && !stop() && SystemClock.elapsedRealtime() < until) {
                Thread.sleep(4000)
                val r = sender.post(JSONObject().put("action", "pair_poll").put("secret", secret).toString()) ?: continue
                if (r.code == 410) break
                val tk = try { JSONObject(r.body).optString("token") } catch (_: org.json.JSONException) { "" }
                if (tk.length == 64) { prefs(app).edit().clear().putString(K_TOKEN, tk).commit(); nextTry = SystemClock.elapsedRealtime() + 60_000L; ok = true }   // 첫 보내기는 1분 뒤
            }
            onEnd(ok)
        }.start()
    }
}
