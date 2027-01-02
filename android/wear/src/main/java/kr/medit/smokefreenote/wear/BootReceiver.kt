package kr.medit.smokefreenote.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * 시계가 꺼졌다 켜져도(배터리가 다 됐을 때 등) 켜 두었던 모으기를 이어 갑니다.
 * 새 판을 설치한 뒤(Update.kt)에도 같습니다. 설치하면 앱이 멈추므로, 켜 두었던 사람만 이어 갑니다.
 * 맥박은 「사용 중에만」 허용이라 화면 없이 시작하면 들어오지 않습니다 — 앱을 한 번 열면 다시 들어옵니다 (SenseService 알림에 적음).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if ((i.action != Intent.ACTION_BOOT_COMPLETED && i.action != Intent.ACTION_MY_PACKAGE_REPLACED) || !SenseService.isOn(c)) return
        try { c.startForegroundService(Intent(c, SenseService::class.java).putExtra(SenseService.EXTRA_BOOT, true)) } catch (_: Exception) {}
    }
}
