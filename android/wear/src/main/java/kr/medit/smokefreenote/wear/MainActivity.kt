package kr.medit.smokefreenote.wear

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * 시계 화면 — 켜기·끄기, 「드셨나요?」 묻기 켜기·끄기, 지금 상태.
 * 켜면 SenseService 가 손목 가속도를 시계 안의 Gesture.kt 에 넣고, 컵을 입에 가져가는 듯한 동작이 이어지면
 * Ask.kt 가 진동과 함께 「드셨나요?」를 묻습니다(소주·맥주·탄산·단 것·아니에요). 고른 답만 휴대폰 금주노트로 갑니다.
 * 시계는 판정하지 않습니다. 끄면 아직 휴대폰으로 못 보낸 답도 지웁니다.
 * 맨 아래 「새 판 확인」은 PC 없이 이 앱의 새 판을 받아 설치 화면을 띄웁니다 (Update.kt).
 * 「클라우드로 보내기」(기본 꺼짐)는 무엇이 어디로 가는지 먼저 보이고, 본인이 기록 화면에서 여섯 자리 숫자로 허락해야 켜집니다 (Cloud.kt).
 */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var toggle: Button
    private lateinit var askBtn: Button
    private lateinit var cloudText: TextView
    private lateinit var cloudBtn: Button
    private lateinit var update: Update
    /** 클라우드 단계: 0 평소 · 1 설명 보는 중 · 2 숫자 띄우고 기다리는 중 */
    private var step = 0
    private var askedHr = false
    private var tryNo = 0   // 그만둔 연결이 늦게 답해도 화면을 바꾸지 않게

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        status = TextView(this).apply { gravity = Gravity.CENTER; textSize = 14f }
        toggle = Button(this).apply { setOnClickListener { flip() } }
        askBtn = Button(this).apply { setOnClickListener { Ask.setOn(this@MainActivity, !Ask.isOn(this@MainActivity)); if (!Ask.isOn(this@MainActivity)) Ask.cancel(this@MainActivity); draw() } }
        cloudText = TextView(this).apply { gravity = Gravity.CENTER; textSize = 13f }
        cloudBtn = Button(this).apply { setOnClickListener { cloudStep() } }
        update = Update(this)
        val side = (resources.displayMetrics.widthPixels * 0.09).toInt(); val top = (resources.displayMetrics.heightPixels * 0.16).toInt()   // 둥근 화면에서 잘리지 않게
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(side, top, side, top)
            addView(status); addView(toggle); addView(askBtn); addView(cloudText); addView(cloudBtn); addView(update.text); addView(update.button)
        }) })
    }

    override fun onResume() {
        super.onResume(); draw()
        // 켜 두었는데 맥박이 1분 넘게 없으면(다시 켜진 뒤 등) 화면이 열린 지금 센서를 다시 겁니다. 이때 걸어야 맥박이 들어옵니다
        if (SenseService.isOn(this) && checkSelfPermission(Manifest.permission.BODY_SENSORS) == PackageManager.PERMISSION_GRANTED
            && (SenseService.lastHr == 0L || SystemClock.elapsedRealtime() - SenseService.lastHr > 60_000L)) startForegroundService(Intent(this, SenseService::class.java))
    }

    override fun onDestroy() { update.stop(); tryNo++; if (step == 2) Cloud.off(this); super.onDestroy() }

    private fun draw() {
        val on = SenseService.isOn(this)
        val left = Ask.unsentCount(this)
        status.text = (if (on) "손 움직임을 보는 중이에요" else "꺼져 있어요") + (if (left > 0) "\n휴대폰으로 보낼 답 ${left}개" else "")
        toggle.text = if (on) "끄기" else "켜기"
        askBtn.text = if (Ask.isOn(this)) "묻기 끄기" else "묻기 켜기"
        if (step == 0) drawCloud()
    }

    private fun drawCloud(note: String? = null) {
        val on = Cloud.isOn(this)
        cloudText.text = "\n" + (note ?: when {
            on && !SenseService.isOn(this) -> "클라우드: 켜짐. 위의 「켜기」를 눌러야 모아요"
            on && Cloud.state(this) == "full" -> "클라우드: 서버 자리가 차서 시계에 쌓아 두는 중"
            on && Cloud.state(this) == "disk" -> "클라우드: 시계 저장 공간이 없어 기록을 못 쌓고 있어요"
            on && Cloud.state(this) == "net" -> "클라우드: 켜짐 · 아직 못 보낸 묶음 ${Cloud.waiting(this)}개" + (if (Cloud.lastSent(this) > 0) "\n마지막 보냄 " + java.text.SimpleDateFormat("M/d HH:mm", java.util.Locale.KOREA).format(java.util.Date(Cloud.lastSent(this))) else "") + "\n인터넷이 되면 이어서 보내요"
            on -> "클라우드: 켜짐 · " + (if (Cloud.lastSent(this) > 0) "마지막 보냄 " + java.text.SimpleDateFormat("M/d HH:mm", java.util.Locale.KOREA).format(java.util.Date(Cloud.lastSent(this))) else "곧 첫 기록을 보내요")
            Cloud.state(this) == "revoked" -> "클라우드: 기록 화면에서 끊었어요"
            else -> "클라우드: 꺼짐"
        })
        cloudBtn.text = if (on) "클라우드 끄기" else "클라우드로 보내기"
    }

    private fun cloudStep() {
        when {
            Cloud.isOn(this) -> { tryNo++; Cloud.off(this); endPair(null, false) }
            step == 0 -> { step = 1
                cloudText.text = "\n10초마다 줄인 손 움직임과 맥박 숫자를 일본(도쿄)에 있는 본인 서버에 저장해요. 본인 로그인으로만 볼 수 있고, 시계를 껐다 켜도 이어져요. 언제든 끄고 지울 수 있어요."
                cloudBtn.text = "동의하고 연결" }
            step == 1 && checkSelfPermission(Manifest.permission.BODY_SENSORS) != PackageManager.PERMISSION_GRANTED && !askedHr -> { askedHr = true; requestPermissions(arrayOf(Manifest.permission.BODY_SENSORS), 2) }   // 허용하지 않아도 움직임만으로 이어 갑니다
            step == 1 -> { step = 2; val my = ++tryNo
                cloudText.text = "\n서버에 연결하는 중…"; cloudBtn.text = "그만두기"
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                Cloud.pair(this, { code -> runOnUiThread { if (my == tryNo) cloudText.text = "\n기록 화면에 이 숫자를 넣으세요\n\n${code.substring(0, 3)} ${code.substring(3)}\n\n10분 안에" } },
                    { ok -> runOnUiThread { if (my == tryNo) endPair(if (ok) null else "연결하지 못했어요. 인터넷을 확인하고 다시 해 주세요", ok) } }) }
            else -> { tryNo++; Cloud.off(this); endPair(null, false) }
        }
    }

    private fun endPair(note: String?, ok: Boolean) {
        step = 0; window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (ok && SenseService.isOn(this)) startForegroundService(Intent(this, SenseService::class.java))
        drawCloud(note)
    }

    private fun flip() {
        if (SenseService.isOn(this)) { SenseService.setOn(this, false); stopService(Intent(this, SenseService::class.java)); Ask.clear(this); draw(); return }
        val need = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED) need += Manifest.permission.ACTIVITY_RECOGNITION
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need += Manifest.permission.POST_NOTIFICATIONS
        // 시험판에서만 심박을 묻습니다 (허용하지 않아도 가속도는 그대로 모읍니다)
        val testable = (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (testable && checkSelfPermission(Manifest.permission.BODY_SENSORS) != PackageManager.PERMISSION_GRANTED) need += Manifest.permission.BODY_SENSORS
        if (need.isNotEmpty()) { requestPermissions(need.toTypedArray(), 1); return }
        start()
    }

    private fun start() {
        SenseService.setOn(this, true)
        startForegroundService(Intent(this, SenseService::class.java))
        draw()
    }

    @Deprecated("Deprecated in Java")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 2) { if (step == 1) cloudStep(); return }
        if (checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED) start()
        else status.text = "활동 인식을 허용해야 화면이 꺼져도 보낼 수 있어요"
    }
}
