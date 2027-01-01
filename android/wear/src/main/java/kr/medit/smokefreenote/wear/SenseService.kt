package kr.medit.smokefreenote.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.io.File

/**
 * 손목 가속도(중력 포함, m/s²)를 약 25번/초로 받아 시계 안의 Gesture.kt(마시기 값)에 바로 넣습니다 (2026-12-25 · 대표님 「시계로 옮겨요」).
 * 컵을 입에 가져가는 듯한 동작이 이어지면 Ask.kt 가 진동과 함께 「드셨나요?」를 묻고, 고른 답만 휴대폰으로 보냅니다(/smokefree/answer).
 * 가속도 원자료는 휴대폰으로 보내지 않습니다(예전 /smokefree/accel 보내기는 뺐습니다). 인터넷·휴대폰이 없어도 감지와 묻기는 됩니다.
 * 위치·소리는 모으지 않습니다.
 * 화면이 꺼져도 모으도록 깨우는(wake-up) 가속도계를 씁니다. 그런 센서가 없는 시계에서만 일반 가속도계 + 부분 깨움 잠금으로 대신합니다 (Codex #137).
 * 묶음(buf·ts)은 센서 스레드(handler)에서만 만지고, 마지막 보내기도 그 스레드에서 합니다 (Codex #137).
 * 시험판(디버그 빌드)에서만: 마지막 2분 가속도를 앱 전용 파일 files/test_last.csv 에 덮어 씁니다. 시계 밖으로 나가지 않고,
 *   휴대폰 Termux 에서 adb run-as 로만 읽습니다 (tools/wear.sh test). 정식판(디버그 아님)에서는 쓰지 않습니다.
 *   시험판에서 사람이 신체 센서(심박)를 허용했을 때만 심박도 files/test_hr.csv 에 마지막 2분을 남깁니다. 심박은 휴대폰으로 보내지 않습니다.
 * 「클라우드로 보내기」를 사람이 켰을 때만(기본 꺼짐) 10초마다 줄인 움직임·맥박 숫자를 본인 서버로 보냅니다 (Cloud.kt · docs/WEAR-CLOUD.md).
 */
class SenseService : Service(), SensorEventListener {
    companion object {
        private const val PREF = "sense"; private const val KEY_ON = "on"
        private const val CH = "sense"; private const val NOTE = 1
        private const val STEP_MS = 40L        // 25번/초
        private const val FLUSH_MS = 10_000L   // 10초 묶음
        private const val MAX = 600            // 한 묶음 최대 (메시지 한도 100KB 보다 훨씬 작게)
        private const val TEST_MAX = 3000      // 시험 파일: 25번/초 × 2분
        const val TEST_FILE = "test_last.csv"
        const val TEST_HR = "test_hr.csv"
        const val EXTRA_BOOT = "boot"
        /** 마지막으로 맥박이 들어온 때(elapsedRealtime) — 앱을 열었을 때 다시 걸어야 하는지 봅니다 */
        @Volatile var lastHr = 0L
        private const val HR_MAX = 240         // 심박은 약 1번/초 × 2분 남짓
        fun isOn(c: Context) = c.getSharedPreferences(PREF, MODE_PRIVATE).getBoolean(KEY_ON, false)
        fun setOn(c: Context, on: Boolean) { c.getSharedPreferences(PREF, MODE_PRIVATE).edit().putBoolean(KEY_ON, on).apply() }
    }

    private lateinit var sm: SensorManager
    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private val buf = ArrayList<FloatArray>(MAX); private val ts = ArrayList<Long>(MAX)
    private var lastT = 0L
    private var lastFlush = 0L
    private var lock: PowerManager.WakeLock? = null   // 깨우는 가속도계가 없을 때만
    private val gesture = Gesture(Gesture.Opt.DRINK)   // 시계 안 감지 (센서 스레드에서만)
    private val ring = ArrayDeque<String>()            // 시험 파일용 마지막 2분 (센서 스레드에서만)
    private val hrRing = ArrayDeque<String>()          // 시험판 · 허용했을 때만 · 심박 마지막 2분 (센서 스레드에서만)
    private val testOn by lazy { (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0 }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        sm = getSystemService(SensorManager::class.java)
        thread = HandlerThread("sense").apply { start() }
        handler = Handler(thread.looper)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!isOn(this)) { stopSelf(); return START_NOT_STICKY }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH, "손 움직임 보기", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CH).setContentTitle("손 움직임을 보는 중")
            .setContentText(if (intent == null || intent.getBooleanExtra(EXTRA_BOOT, false)) "맥박은 앱을 한 번 열면 다시 들어와요" else null).setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(open).setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH) else startForeground(NOTE, n)
        sm.unregisterListener(this)
        val wake = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER, true)
        val acc = wake ?: sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        if (acc == null) { stopSelf(); return START_NOT_STICKY }
        if (wake == null && lock == null) {   // 깨우는 센서가 없으면 화면이 꺼져도 CPU 가 받도록 잡아 둡니다 (켜 둔 동안만)
            lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smokefree:sense").apply { setReferenceCounted(false); acquire() }
        }
        // 깨우는 센서는 하드웨어가 10초씩 모아 깨워 보내 배터리를 아낍니다. 보내기는 받은 시각을 보고 onSensorChanged 에서 합니다
        sm.registerListener(this, acc, (STEP_MS * 1000).toInt(), (FLUSH_MS * 1000).toInt(), handler)
        if ((testOn || Cloud.isOn(this)) && checkSelfPermission(android.Manifest.permission.BODY_SENSORS) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            sm.getDefaultSensor(Sensor.TYPE_HEART_RATE)?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL, handler) }
        }
        Ask.sync(this)   // 전에 못 보낸 답이 있으면 보냅니다
        return START_STICKY
    }

    override fun onSensorChanged(e: SensorEvent) {
        if (e.sensor.type == Sensor.TYPE_HEART_RATE) { onHeart(e); return }
        val t = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - e.timestamp) / 1_000_000L
        if (t - lastT < STEP_MS - 5) return
        lastT = t
        if (buf.size >= MAX) flush()
        ts += t; buf += floatArrayOf(e.values[0], e.values[1], e.values[2])
        gesture.push(t, e.values[0].toDouble(), e.values[1].toDouble(), e.values[2].toDouble())?.let { c -> Ask.show(this, c.t.toLong()) }
        Cloud.acc(this, e.values[0], e.values[1], e.values[2], t)
        val now = SystemClock.elapsedRealtime()
        if (lastFlush == 0L) lastFlush = now
        if (now - lastFlush >= FLUSH_MS) flush()
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    /* 센서 스레드(handler)에서만 부릅니다 */
    private fun flush(last: Boolean = false) {
        lastFlush = SystemClock.elapsedRealtime()
        Cloud.tick(this, last)
        if (buf.isEmpty()) return
        val n = buf.size
        if (testOn) writeTest(n)
        buf.clear(); ts.clear()
        if (Ask.unsentCount(this) > 0) Ask.sync(this)   // 휴대폰과 다시 이어졌으면 못 보낸 답을 보냅니다 (10초마다 한 번 확인)
    }

    /* 허용했을 때만 · 센서 스레드에서만. 손목에서 떨어진 값(0 이하 · 접촉 없음)은 버립니다 */
    private fun onHeart(e: SensorEvent) {
        if (e.accuracy == SensorManager.SENSOR_STATUS_NO_CONTACT || e.accuracy == SensorManager.SENSOR_STATUS_UNRELIABLE) return
        val bpm = e.values.firstOrNull() ?: return
        if (bpm <= 0f) return
        val t = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - e.timestamp) / 1_000_000L
        lastHr = SystemClock.elapsedRealtime()
        Cloud.hr(this, t, Math.round(bpm))
        if (!testOn) return
        hrRing.addLast("$t,${bpm.toInt()}")
        while (hrRing.size > HR_MAX) hrRing.removeFirst()
    }

    /* 시험판에서만 · 센서 스레드에서만 부릅니다. 실패해도 보내기는 그대로 합니다 */
    private fun writeTest(n: Int) {
        try {
            for (i in 0 until n) ring.addLast("${ts[i]},${"%.3f".format(java.util.Locale.ROOT, buf[i][0])},${"%.3f".format(java.util.Locale.ROOT, buf[i][1])},${"%.3f".format(java.util.Locale.ROOT, buf[i][2])}")
            while (ring.size > TEST_MAX) ring.removeFirst()
            val tmp = File(filesDir, "$TEST_FILE.tmp")
            tmp.writeText("t,ax,ay,az\n" + ring.joinToString("\n") + "\n")
            tmp.renameTo(File(filesDir, TEST_FILE))
            if (hrRing.isNotEmpty()) {
                val th = File(filesDir, "$TEST_HR.tmp")
                th.writeText("t,bpm\n" + hrRing.joinToString("\n") + "\n")
                th.renameTo(File(filesDir, TEST_HR))
            }
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        sm.unregisterListener(this)
        handler.post { flush(true) }   // 이미 줄 선 센서 일을 마친 뒤, 같은 스레드에서 마지막 묶음을 보냅니다
        thread.quitSafely()        // 줄 선 일을 다 하고 끝납니다
        lock?.let { if (it.isHeld) it.release() }; lock = null
        super.onDestroy()
    }
}
