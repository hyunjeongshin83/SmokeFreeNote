package kr.medit.smokefreenote.wear

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * 시계 화면 — 켜기·끄기, 「드셨나요?」 묻기 켜기·끄기, 지금 상태.
 * 켜면 SenseService 가 손목 가속도를 시계 안의 Gesture.kt 에 넣고, 컵을 입에 가져가는 듯한 동작이 이어지면
 * Ask.kt 가 진동과 함께 「드셨나요?」를 묻습니다(소주·맥주·탄산·단 것·아니에요). 고른 답만 휴대폰 금주노트로 갑니다.
 * 시계는 판정하지 않습니다. 흡연 물음은 없습니다. 끄면 아직 휴대폰으로 못 보낸 답도 지웁니다.
 */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var toggle: Button
    private lateinit var askBtn: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (resources.displayMetrics.density * 18).toInt()
        status = TextView(this).apply { gravity = Gravity.CENTER; textSize = 14f }
        toggle = Button(this).apply { setOnClickListener { flip() } }
        askBtn = Button(this).apply { setOnClickListener { Ask.setOn(this@MainActivity, !Ask.isOn(this@MainActivity)); if (!Ask.isOn(this@MainActivity)) Ask.cancel(this@MainActivity); draw() } }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(pad, pad, pad, pad)
            addView(status); addView(toggle); addView(askBtn)
        })
    }

    override fun onResume() { super.onResume(); draw() }

    private fun draw() {
        val on = SenseService.isOn(this)
        val left = Ask.unsentCount(this)
        status.text = (if (on) "손 움직임을 보는 중이에요" else "꺼져 있어요") + (if (left > 0) "\n휴대폰으로 보낼 답 ${left}개" else "")
        toggle.text = if (on) "끄기" else "켜기"
        askBtn.text = if (Ask.isOn(this)) "「드셨나요?」 묻기 끄기" else "「드셨나요?」 묻기 켜기"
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
        if (checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED) start()
        else status.text = "활동 인식을 허용해야 화면이 꺼져도 보낼 수 있어요"
    }
}
