package kr.medit.smokefreenote.wear

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.TextView
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

/**
 * 시계에서 새 판 받기 (2027-01-02 · docs/WEAR-UPDATE.md). PC·디버깅 없이 이 앱이 자기 새 판만 받아 설치 화면을 띄웁니다.
 *  - 사람이 「새 판 확인」을 눌렀을 때만 인터넷을 씁니다. 저절로 확인하거나 받지 않습니다.
 *  - 시계가 와이파이에 없으면 시스템이 휴대폰 블루투스를 거쳐 인터넷에 잇습니다.
 *  - 같은 앱 · 더 높은 판 · 같은 서명일 때만 설치로 넘기고, 설치는 늘 시계 화면에서 본인이 눌러야 됩니다(USER_ACTION_REQUIRED).
 */
class Update(private val a: Activity) {
    private enum class Step { IDLE, BUSY, FOUND, READY, INSTALLING }

    val text = TextView(a).apply { gravity = Gravity.CENTER; textSize = 13f }
    val button = Button(a).apply { setOnClickListener { press() } }
    private val fetch = UpdateFetcher()
    private val dir = File(a.cacheDir, "update")
    private val mine: PackageInfo = a.packageManager.getPackageInfo(a.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    private var step = Step.IDLE
    private var found: Release? = null
    private var askedAllow = false
    @Volatile private var job = 0      // 그만둔 일이 늦게 끝나도 화면을 바꾸지 않게

    init { current = this; show(Step.IDLE, "판 ${mine.versionName}", "새 판 확인") }

    private fun show(s: Step, t: String, b: String) { step = s; text.text = "\n$t"; button.text = b; text.keepScreenOn = s == Step.BUSY || s == Step.INSTALLING }
    /** my 가 아직 지금 일이면 화면 스레드에서 */
    private fun ui(my: Int, f: () -> Unit) = a.runOnUiThread { if (my == job && !a.isDestroyed) f() }
    private fun file(r: Release) = File(dir, "wear-${r.code}-${r.sha256.take(12)}.apk")

    private fun press() {
        when (step) {
            Step.IDLE -> check()
            Step.FOUND -> download(found!!)
            Step.READY -> install(found!!)
            Step.BUSY -> { job++; show(Step.IDLE, "그만뒀어요. 받은 데까지는 남아 있어요", "새 판 확인") }
            Step.INSTALLING -> {
                synchronized(gate) { job++; session = -1 }; work.execute { dropSessions() }
                show(Step.READY, "설치를 그만뒀어요. 시계가 묻는 화면이 남아 있으면 닫아 주세요. 다시 하려면 눌러 주세요", "설치")
            }
        }
    }

    private fun check() {
        val my = ++job; session = -1; show(Step.BUSY, "확인하는 중…", "그만두기")
        work.execute {
            val r = fetch.latest()
            ui(my) {
                found = r
                when {
                    r == null -> show(Step.IDLE, "새 판 안내를 읽지 못했어요. 인터넷을 확인하고 다시 눌러 주세요", "새 판 확인")
                    r.code <= mine.longVersionCode -> { dir.deleteRecursively(); show(Step.IDLE, "지금 판 ${mine.versionName} 이 가장 새 판이에요", "새 판 확인") }
                    else -> show(Step.FOUND, "새 판 ${r.name} 이 있어요 (${"%.1f".format(r.size / 1048576.0)}MB). 와이파이가 없으면 휴대폰 블루투스로 받아서 몇 분 걸릴 수 있어요", "받기")
                }
            }
        }
    }

    private fun download(r: Release) {
        val my = ++job; show(Step.BUSY, "받는 중…", "그만두기")
        work.execute {
            val wake = a.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "smokefree:update").apply { setReferenceCounted(false); acquire(UpdateFetcher.MAX_MS + 2 * 60_000L) }
            val end = try {
                dir.mkdirs(); dir.listFiles()?.filter { it != file(r) }?.forEach { it.delete() }
                var pct = -1
                fetch.download(r, file(r), { my == job }) { n -> val p = (n * 100 / r.size).toInt(); if (p != pct) { pct = p; ui(my) { text.text = "\n받는 중 $p%" } } }
            } catch (_: IOException) { UpdateFetcher.End.NET } finally { if (wake.isHeld) wake.release() }
            val ours = end == UpdateFetcher.End.OK && isOurs(file(r), r)
            ui(my) {
                when {
                    ours -> show(Step.READY, "다 받았어요. 「설치」를 누르면 시계가 한 번 더 물어봐요. 모은 기록과 연결은 그대로 있어요", "설치")
                    end == UpdateFetcher.End.NET -> show(Step.FOUND, "인터넷이 끊겼어요. 다시 누르면 받은 데부터 이어요", "이어 받기")
                    end == UpdateFetcher.End.STOPPED -> {}
                    end == UpdateFetcher.End.DISK -> show(Step.FOUND, "시계에 파일을 저장하지 못했어요. 저장 공간을 확인한 뒤 다시 누르면 받은 데부터 이어요", "이어 받기")
                    else -> { file(r).delete(); show(Step.IDLE, "받은 파일이 맞지 않아 지웠어요. 잠시 뒤 다시 해 주세요", "새 판 확인") }
                }
            }
        }
    }

    /** 같은 앱 · 안내와 같은 판 · 지금보다 높은 판 · 같은 서명 (안드로이드도 설치할 때 서명을 다시 봅니다) */
    private fun isOurs(f: File, r: Release): Boolean {
        val i = a.packageManager.getPackageArchiveInfo(f.path, PackageManager.GET_SIGNING_CERTIFICATES) ?: return false
        fun signers(p: PackageInfo) = p.signingInfo?.apkContentsSigners?.toSet().orEmpty()
        return i.packageName == a.packageName && i.longVersionCode == r.code.toLong() && i.longVersionCode > mine.longVersionCode && signers(i).isNotEmpty() && signers(i) == signers(mine)
    }

    private fun install(r: Release) {
        if (!a.packageManager.canRequestPackageInstalls() && !askedAllow) {
            askedAllow = true
            try {
                a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}")))
                show(Step.READY, "이 앱이 새 판을 설치하게 한 번 허용한 뒤, 돌아와 「설치」를 눌러 주세요", "설치"); return
            } catch (_: ActivityNotFoundException) {}   // 허용 화면이 없는 시계: 그대로 넘겨 보고, 안 되면 아래 onStatus 가 PC 방법을 알립니다
        }
        val my = ++job; session = -1; asked = r; show(Step.INSTALLING, "설치 화면을 여는 중…", "그만두기")
        work.execute {
            val pi = a.packageManager.packageInstaller
            dropSessions()
            var id = -1
            try {
                val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                p.setAppPackageName(a.packageName); p.setSize(r.size)
                if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
                id = pi.createSession(p)
                pi.openSession(id).use { s ->
                    s.openWrite("wear.apk", 0, r.size).use { o -> file(r).inputStream().use { it.copyTo(o) }; s.fsync(o) }
                    // 시스템이 결과를 채워 보내므로 바꿀 수 있는(MUTABLE) 것이어야 합니다. 받는 곳은 이 앱의 닫힌 UpdateReceiver 하나입니다
                    val back = PendingIntent.getBroadcast(a, id, Intent(a, UpdateReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0))
                    // 준비하는 동안 그만뒀으면 시스템에 넘기지 않습니다. 「그만두기」와 겹치지 않게 한 문으로 드나듭니다 (Sourcery #167 · #169)
                    synchronized(gate) { if (my != job) s.abandon() else { session = id; s.commit(back.intentSender) } }
                }
            } catch (e: Exception) {   // IOException · SecurityException(허용 안 됨)
                if (id >= 0) try { pi.abandonSession(id) } catch (_: Exception) {}
                ui(my) { failed(e is SecurityException) }
            }
        }
    }

    /** 이 앱이 만든, 아직 끝나지 않은 설치를 거둡니다 */
    private fun dropSessions() { val pi = a.packageManager.packageInstaller; pi.mySessions.forEach { try { pi.abandonSession(it.sessionId) } catch (_: Exception) {} } }

    private fun onStatus(i: Intent) {
        if (i.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != session) return   // 그만둔 설치의 늦은 답
        if (step != Step.INSTALLING) { found = asked ?: return; show(Step.INSTALLING, "설치 화면을 여는 중…", "그만두기") }   // 넘긴 뒤 화면이 새로 만들어졌으면 이어받습니다 (Sourcery #169)
        val s = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (s == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION") val ask = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            try { a.startActivity(ask!!); text.text = "\n시계가 묻는 화면에서 눌러 주세요" } catch (_: Exception) { failed(true) }
        } else if (s == PackageInstaller.STATUS_FAILURE_ABORTED) show(Step.READY, "설치하지 않았어요", "설치")
        else if (s != PackageInstaller.STATUS_SUCCESS) failed(s == PackageInstaller.STATUS_FAILURE_BLOCKED)
    }

    private fun failed(blocked: Boolean) = show(Step.READY,
        if (blocked || !a.packageManager.canRequestPackageInstalls()) "이 시계가 설치를 막았어요. 설정에서 이 앱의 설치 허용을 켜거나, PC 에서 한 번 허용해 주세요"
        else "설치하지 못했어요. 시계 저장 공간을 확인하고 다시 눌러 주세요", "설치")

    fun stop() { synchronized(gate) { job++ }; if (current === this) current = null }

    companion object {
        /** 한 번에 한 가지만. 그만둔 받기가 완전히 끝난 뒤에 다음 받기가 시작돼, 같은 파일을 둘이 쓰지 않습니다. 화면이 새로 만들어져도 같은 줄에 섭니다 (Codex · Sourcery #167) */
        private val work = Executors.newSingleThreadExecutor()
        private val gate = Any()             // 「그만두기」와 시스템에 넘기기가 한꺼번에 일어나지 않게
        @Volatile private var session = -1   // 지금 기다리는 설치. 그만둔 설치의 늦은 결과를 섞지 않게. 화면이 새로 만들어져도 남습니다
        private var asked: Release? = null   // 그 설치의 판 (화면 스레드에서만)
        private var current: Update? = null   // 화면 스레드에서만 (방송도 화면 스레드로 옵니다)
        fun status(i: Intent) { current?.onStatus(i) }
    }
}

/** 설치 결과를 시스템에게서 받습니다 (밖에서 부를 수 없음). 설치에 성공하면 앱이 새 판으로 다시 시작돼 여기서 할 일이 없습니다 */
class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) = Update.status(i)
}
