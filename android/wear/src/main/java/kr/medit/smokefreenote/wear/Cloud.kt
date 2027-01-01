package kr.medit.smokefreenote.wear

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.os.BatteryManager
import android.os.PowerManager
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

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
    @Volatile private var nextTry = 0L              // elapsedRealtime
    private val busy = AtomicBoolean()
    private var one: CloudGate? = null

    private class Prefs(private val p: SharedPreferences) : CloudGate.Store {
        override val token get() = p.getString(K_TOKEN, null)
        override var state: String
            get() = p.getString(K_STATE, "") ?: ""
            set(v) { if (v != state) p.edit().putString(K_STATE, v).apply() }
        override var last: Long
            get() = p.getLong(K_LAST, 0L)
            set(v) { p.edit().putLong(K_LAST, v).apply() }
        override fun reset(token: String?) { p.edit().clear().apply { if (token != null) putString(K_TOKEN, token) }.commit() }
    }
    /** 앱에 하나만 */
    @Synchronized private fun gate(c: Context): CloudGate = one ?: CloudGate(CloudQueue(File(c.applicationContext.filesDir, "cloud")), Prefs(prefs(c))).also { one = it }
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREF, Context.MODE_PRIVATE)

    fun isOn(c: Context) = gate(c).on
    fun lastSent(c: Context) = prefs(c).getLong(K_LAST, 0L)
    fun waiting(c: Context) = gate(c).waiting
    /** 마지막으로 멈춘 까닭: "" · revoked(기록 화면에서 끊음) · full(서버 자리 없음) · net(인터넷·서버에 못 닿음) · disk(시계 저장 공간 없음) */
    fun state(c: Context) = prefs(c).getString(K_STATE, "") ?: ""

    fun acc(c: Context, x: Float, y: Float, z: Float, t: Long) = gate(c).acc(t, x.toDouble(), y.toDouble(), z.toDouble())
    fun hr(c: Context, t: Long, bpm: Int) = gate(c).hr(t, bpm)

    /** SenseService 가 10초 묶음을 받을 때마다. 새로 깨우지 않고 이미 깬 김에 합니다 */
    fun tick(c: Context, last: Boolean = false) {
        if (gate(c).tick(last) && (last || SystemClock.elapsedRealtime() >= nextTry)) send(c)
    }

    private fun charging(c: Context): Boolean =
        (c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0

    fun send(c: Context) {
        if (!busy.compareAndSet(false, true)) return
        val app = c.applicationContext
        nextTry = SystemClock.elapsedRealtime() + if (charging(app)) EVERY_CHARGING else EVERY
        val wake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smokefree:cloud").apply { setReferenceCounted(false); acquire(90_000L) }
        exec.execute { try { gate(app).send(sender, System.currentTimeMillis()) } catch (_: Exception) {} finally { busy.set(false); if (wake.isHeld) wake.release() } }
    }

    /** 끄기 — 토큰과 아직 못 보낸 기록을 지우고, 보내던 중이면 다음 묶음부터 멈춥니다. 서버에 이미 간 기록은 기록 화면에서 지웁니다. 숫자를 띄워 두고 그만둘 때도 씁니다 */
    fun off(c: Context) = gate(c).off()

    /** 여섯 자리 숫자 받기 → 허락될 때까지 묻기. 답은 부른 쪽이 화면 스레드로 옮깁니다. off 를 부르면 그만둡니다 */
    fun pair(c: Context, onCode: (String) -> Unit, onEnd: (Boolean) -> Unit) {
        val g = gate(c); val no = g.beginPair()
        Thread {
            val secret = try {
                val o = JSONObject(sender.post(JSONObject().put("action", "pair_start").put("label", android.os.Build.MODEL ?: "시계").toString())?.body ?: "")
                if (o.optBoolean("ok")) { onCode(o.getString("code")); o.getString("secret") } else null
            } catch (_: org.json.JSONException) { null }
            var ok = false
            val until = SystemClock.elapsedRealtime() + 590_000L
            while (secret != null && !ok && g.pairing(no) && SystemClock.elapsedRealtime() < until) {
                Thread.sleep(4000)
                val r = sender.post(JSONObject().put("action", "pair_poll").put("secret", secret).toString()) ?: continue
                if (r.code == 410) break
                val tk = try { JSONObject(r.body).optString("token") } catch (_: org.json.JSONException) { "" }
                if (tk.length == 64) { if (!g.endPair(no, tk)) break; nextTry = SystemClock.elapsedRealtime() + 60_000L; ok = true }   // 첫 보내기는 1분 뒤
            }
            onEnd(ok)
        }.start()
    }
}
