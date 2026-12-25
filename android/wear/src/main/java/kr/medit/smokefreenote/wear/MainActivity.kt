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
 * 시계 화면 — 켜기·끄기 한 단추와 지금 상태 한 줄.
 * 켜면 SenseService 가 손목 가속도를 모아 10초마다 휴대폰 앱으로 보냅니다. 휴대폰의 금연노트·금주노트가
 * 손 움직임을 보고 「방금 피우셨나요?」·「술 드셨나요?」를 묻습니다. 시계는 판정하지 않습니다.
 */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var toggle: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (resources.displayMetrics.density * 18).toInt()
        status = TextView(this).apply { gravity = Gravity.CENTER; textSize = 14f }
        toggle = Button(this).apply { setOnClickListener { flip() } }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(pad, pad, pad, pad)
            addView(status); addView(toggle)
        })
    }

    override fun onResume() { super.onResume(); draw() }

    private fun draw() {
        val on = SenseService.isOn(this)
        status.text = if (on) "손 움직임을 휴대폰으로 보내는 중이에요" else "꺼져 있어요"
        toggle.text = if (on) "끄기" else "켜기"
    }

    private fun flip() {
        if (SenseService.isOn(this)) { SenseService.setOn(this, false); stopService(Intent(this, SenseService::class.java)); draw(); return }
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
