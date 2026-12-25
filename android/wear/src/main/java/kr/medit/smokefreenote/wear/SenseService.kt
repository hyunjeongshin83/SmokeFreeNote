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
import android.os.SystemClock
import com.google.android.gms.wearable.Wearable
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 손목 가속도(중력 포함, m/s²)를 약 25번/초로 모아 10초마다 휴대폰으로 보냅니다.
 * 보내는 곳: Wearable MessageClient, 경로 /smokefree/accel — 휴대폰 앱의 WatchListener 가 받습니다.
 * 묶음 모양(little-endian): int 개수 n, 그 뒤 n 번 [long t(epoch ms), float ax, float ay, float az].
 * 휴대폰이 멀어 못 보낸 묶음은 버립니다(시계에 쌓지 않음). 위치·심박·소리는 모으지 않습니다.
 */
class SenseService : Service(), SensorEventListener {
    companion object {
        const val PATH = "/smokefree/accel"
        private const val PREF = "sense"; private const val KEY_ON = "on"
        private const val CH = "sense"; private const val NOTE = 1
        private const val STEP_MS = 40L        // 25번/초
        private const val FLUSH_MS = 10_000L   // 10초 묶음
        private const val MAX = 600            // 한 묶음 최대 (메시지 한도 100KB 보다 훨씬 작게)
        fun isOn(c: Context) = c.getSharedPreferences(PREF, MODE_PRIVATE).getBoolean(KEY_ON, false)
        fun setOn(c: Context, on: Boolean) { c.getSharedPreferences(PREF, MODE_PRIVATE).edit().putBoolean(KEY_ON, on).apply() }
    }

    private lateinit var sm: SensorManager
    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private val buf = ArrayList<FloatArray>(MAX); private val ts = ArrayList<Long>(MAX)
    private var lastT = 0L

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
        nm.createNotificationChannel(NotificationChannel(CH, "손 움직임 보내기", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CH).setContentTitle("손 움직임 보내는 중").setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentIntent(open).setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH) else startForeground(NOTE, n)
        sm.unregisterListener(this)
        val acc = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        if (acc == null) { stopSelf(); return START_NOT_STICKY }
        // 하드웨어가 10초씩 모아 깨우게 해서 배터리를 아낍니다
        sm.registerListener(this, acc, (STEP_MS * 1000).toInt(), (FLUSH_MS * 1000).toInt(), handler)
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed(object : Runnable { override fun run() { flush(); handler.postDelayed(this, FLUSH_MS) } }, FLUSH_MS)
        return START_STICKY
    }

    override fun onSensorChanged(e: SensorEvent) {
        val t = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - e.timestamp) / 1_000_000L
        if (t - lastT < STEP_MS - 5) return
        lastT = t
        if (buf.size >= MAX) flush()
        ts += t; buf += floatArrayOf(e.values[0], e.values[1], e.values[2])
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun flush() {
        if (buf.isEmpty()) return
        val n = buf.size
        val bb = ByteBuffer.allocate(4 + n * 20).order(ByteOrder.LITTLE_ENDIAN).putInt(n)
        for (i in 0 until n) { bb.putLong(ts[i]); bb.putFloat(buf[i][0]); bb.putFloat(buf[i][1]); bb.putFloat(buf[i][2]) }
        buf.clear(); ts.clear()
        val bytes = bb.array()
        Wearable.getNodeClient(this).connectedNodes.addOnSuccessListener { nodes ->
            nodes.forEach { node -> Wearable.getMessageClient(this).sendMessage(node.id, PATH, bytes) }
        }
    }

    override fun onDestroy() {
        sm.unregisterListener(this)
        handler.removeCallbacksAndMessages(null)
        flush()
        thread.quitSafely()
        super.onDestroy()
    }
}
