package kr.medit.smokefreenote

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.Build
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 금연노트 — Android 셸 (VaccineNote-Park#58 · VN-58-3, 대표님 2026-09-25 결정)
 *
 * 화면은 assets/index.html 에 든 웹앱 그대로입니다. 손으로 만든 파일이 아니라
 * 저장소 맨 위의 index.html 을 tools/build-packaged-app.py 가 복사합니다 (MediNote 와 같은 규칙).
 *
 * MediNote 셸과 다른 점 하나 — file:// 대신 WebViewAssetLoader 로
 * https://appassets.androidplatform.net/assets/index.html 을 띄웁니다.
 * file:// 에서는 서비스워커·Notification API 가 돌지 않아 웹앱과 앱이 갈라졌습니다 (MediNote #20).
 *
 * 네이티브가 더해 주는 것 (window.Native)
 *   healthAvailable()  Health Connect 가 이 폰에 있는지
 *   requestHealth()    걸음·심박·수면 읽기 권한을 OS 화면으로 묻고, 허락되면 바로 읽어
 *                      window.onNativeHealth(json) 으로 돌려줌
 *   readHealth()       이미 권한이 있으면 읽어서 같은 콜백으로
 *   canPickPhoto()     이 셸이 <input type=file> 사진 선택기(카메라·갤러리)를 띄울 수 있는지 (2026-12 추가)
 *   clearPhotoCache()  카메라 원본(cache/photos)을 지움 — 웹 화면이 사진을 메모리로 읽은 직후 부름
 *   shareFiles(json)   [{name, mime, text}] 글자 파일을 앱 캐시(cache/share)에 만들고 휴대폰 공유 창을 엶 — 약사·의사·보건소에 보내기 (2026-12 추가).
 *                      받는 곳은 사람이 공유 창에서 고릅니다. 앱이 저절로 보내지 않습니다.
 *   clearShareCache()  그 사본(cache/share)을 지움 — 「모든 기록 지우기」에서 부름. 앱을 새로 열 때도 지웁니다.
 *   iqosAvailable() · iqosConnect() · iqosPoll() · iqosDisconnect()  아이코스 일루마 퍼프 수 읽기 (IqosBle.kt · 2026-12-21).
 *   hrAvailable() · hrConnect() · hrDisconnect()  표준 블루투스 심박 센서 (같은 IqosBle.kt · 2026-12-30) → window.__hrNative(사건, 값).
 *                      WebView 에 Web Bluetooth 가 없어 셸이 대신 붙습니다. 결과는 window.__iqosNative(사건, 값) 으로 돌려줍니다.
 *                      블루투스 권한은 사람이 「아이코스에서 퍼프 수 읽기」를 누를 때 처음 묻습니다.
 *   alcoholHealthState() · requestAlcoholHealth() · writeAlcohol(json)  금주노트 「마셨어요」를 Health Connect 음주 칸에 남김 (AlcoholHealth.kt · 2026-12-25).
 *                      사람이 금주노트에서 켤 때만 권한을 묻고, 결과는 window.onNativeAlcohol(json) 으로 돌려줍니다. 그 칸이 없는 휴대폰은 "unsupported".
 *   (시계) 픽셀 워치 시계 앱(wear/)이 보낸 손목 가속도를 window.onWatchSamples([{t, ax, ay, az}]) 로 넘깁니다 (WatchListener.kt · 2026-12-25).
 *         새 시계 앱은 시계 안에서 감지하고, 사람이 고른 답만 window.onWatchAnswers([{id, t, what, at}]) 로 넘깁니다.
 *                      화면이 닫혀 있던 동안 받은 것은 화면이 다시 열릴 때 한꺼번에 넘깁니다. 손 움직임을 보고 묻는 일은 화면이 합니다.
 * 값은 이 폰의 localStorage 에만 둡니다. 서버로 보내지 않습니다 (docs/DESIGN.md 3절). 폰의 자동 백업에는 실려 갈 수 있습니다 (VaccineNote-Park#180 VN-180-5).
 */
class MainActivity : ComponentActivity() {

    companion object { const val APP_HOST = "appassets.androidplatform.net" }

    private lateinit var web: WebView
    private lateinit var health: HealthConnectManager
    private lateinit var iqos: IqosBle
    private lateinit var hrBle: IqosBle   // 표준 블루투스 심박 센서 (2026-12-30) — 아이코스와 같은 코드, 서비스만 다름
    private var bleWant = "iqos"         // 권한을 물은 뒤 어느 쪽을 이을지

    /* 블루투스 권한 — Android 12 이상은 찾기·연결(위치 아님), 11 이하는 OS 가 블루투스 찾기에 위치 권한을 요구합니다 */
    private val blePerms: Array<String>
        get() = if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
                else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    private val askBle = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        val ok = res.isNotEmpty() && res.values.all { it }
        if (bleWant == "hr") { if (ok) hrBle.connect() else hrEmit("error", "permission") }
        else { if (ok) iqos.connect() else iqosEmit("error", "permission") }
    }
    private fun hrEmit(ev: String, data: String) {
        runOnUiThread {
            if (this::web.isInitialized) web.evaluateJavascript("window.__hrNative && window.__hrNative(${JSONObject.quote(ev)}, ${JSONObject.quote(data)})", null)
        }
    }
    private fun iqosEmit(ev: String, data: String) {
        runOnUiThread {
            if (this::web.isInitialized) web.evaluateJavascript("window.__iqosNative && window.__iqosNative(${JSONObject.quote(ev)}, ${JSONObject.quote(data)})", null)
        }
    }

    /* 사진 선택기 — 기록 탭 「사진·바코드로 남기기」의 <input type=file> 를 이 셸에서도 열어 줍니다.
       카메라로 찍은 사진은 앱 전용 캐시 폴더(cache/photos)에만 잠깐 두고, 웹 화면이 320px 썸네일로 다시 그려
       IndexedDB 에 넣습니다(원본·위치 정보는 남기지 않음 — docs/DESIGN.md 「사진·바코드로 남기기」). 서버로 보내지 않습니다. */
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraFile: File? = null
    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val cb = fileCallback; fileCallback = null
        val data = res.data
        val cam = cameraFile; cameraFile = null
        val picked: Array<Uri>? = when {
            res.resultCode != RESULT_OK -> null
            data?.data != null -> arrayOf(data.data!!)
            data?.clipData != null && data.clipData!!.itemCount > 0 -> arrayOf(data.clipData!!.getItemAt(0).uri)
            cam != null && cam.length() > 0L -> arrayOf(FileProvider.getUriForFile(this, "$packageName.photos", cam))
            else -> null
        }
        if (picked == null) clearPhotoCache()   // 취소·실패면 원본을 남기지 않습니다
        cb?.onReceiveValue(picked)
    }

    /* 카메라 원본(EXIF 포함)을 지웁니다 — 웹 화면이 다 읽었을 때(Native.clearPhotoCache) · 취소 · 앱을 새로 열 때 · 앱을 닫을 때 (#113 Codex) */
    /* 공유 창 — 웹 화면의 「약사·의사·보건소에 보내기」가 만든 요약 CSV·기록 JSON 을 cache/share 에 쓰고 ACTION_SEND_MULTIPLE 로 엽니다.
       파일 이름은 글자·숫자·.-_ 만, 한 번에 4개 · 파일마다 5MB 까지. 앞서 만든 공유 파일은 지우고 새로 씁니다. */
    private fun shareFiles(json: String) {
        fun done(ok: Boolean, why: String) { web.evaluateJavascript("window.onNativeShare && window.onNativeShare($ok, \"$why\")", null) }
        val arr = try { JSONArray(json) } catch (_: Exception) { done(false, "bad"); return }
        val dir = File(cacheDir, "share").apply { mkdirs() }
        try { dir.listFiles()?.forEach { it.delete() } } catch (_: Exception) {}
        val uris = ArrayList<Uri>()
        for (i in 0 until minOf(arr.length(), 4)) {
            val o = arr.optJSONObject(i) ?: continue
            val name = o.optString("name").replace(Regex("""[^\p{L}\p{N}._-]"""), "_").take(80)
            val text = o.optString("text")
            if (text.length > 5_000_000) { done(false, "big"); return }   // 한 파일이라도 못 넣으면 나머지만 보내지 않는다 (#125 Sourcery)
            if (name.isBlank() || name.startsWith(".")) { done(false, "bad"); return }
            val f = File(dir, name)
            try { f.writeText(text, Charsets.UTF_8) } catch (_: Exception) { done(false, "write"); return }
            uris.add(FileProvider.getUriForFile(this, "$packageName.photos", f))
        }
        if (uris.isEmpty()) { done(false, "bad"); return }
        val send = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "*/*"
            putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            putExtra(Intent.EXTRA_SUBJECT, "금연노트 기록")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try { startActivity(Intent.createChooser(send, "보낼 곳 고르기")); done(true, "") } catch (_: Exception) { done(false, "chooser") }
    }

    /* 공유 창에 넘겼던 요약·기록 사본(cache/share)을 지웁니다 — 「모든 기록 지우기」 · 앱을 새로 열 때 (#125 Codex) */
    private fun clearShareCache() {
        try { File(cacheDir, "share").listFiles()?.forEach { it.delete() } } catch (_: Exception) {}
    }

    private fun clearPhotoCache() {
        try { File(cacheDir, "photos").listFiles()?.forEach { it.delete() } } catch (_: Exception) {}
    }

    /* 웹 화면이 요청한 종류대로 엽니다 — 사진(image 종류)이면 갤러리 + 카메라, 백업 가져오기(.json)면 파일 고르기 (#113 리뷰).
       선택기가 이미 열려 있으면 두 번째 요청은 받지 않습니다(결과가 엇갈리지 않게). */
    private fun openChooser(params: WebChromeClient.FileChooserParams): Boolean {
        val types = params.acceptTypes.filter { it.isNotBlank() }
        val image = types.isNotEmpty() && types.all { it.startsWith("image/") }
        val pick = try { params.createIntent() } catch (_: Exception) {
            Intent(Intent.ACTION_GET_CONTENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = if (image) "image/*" else "*/*" }
        }
        if (image) pick.type = "image/*"
        val extra = mutableListOf<Intent>()
        if (image) try {
            val dir = File(cacheDir, "photos").apply { mkdirs() }
            val f = File(dir, "camera-${System.currentTimeMillis()}.jpg")   // 찍을 때마다 새 이름 — 앞 사진을 덮지 않습니다
            val uri = FileProvider.getUriForFile(this, "$packageName.photos", f)
            val cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            if (cam.resolveActivity(packageManager) != null) { cameraFile = f; extra.add(cam) }
        } catch (_: Exception) { cameraFile = null }
        val chooser = Intent.createChooser(pick, if (image) "사진 찍기·고르기" else "파일 고르기").apply {
            if (extra.isNotEmpty()) putExtra(Intent.EXTRA_INITIAL_INTENTS, extra.toTypedArray())
        }
        return try { pickFile.launch(chooser); true } catch (_: Exception) { cameraFile = null; false }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        cameraFile?.let { outState.putString("cameraFile", it.absolutePath) }
    }

    private val askHealth = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { granted ->
        // 핵심 셋(걸음·심박·수면)이 허락되면 읽습니다 — 시계 센서 쪽은 허락한 것만 따라옵니다
        getSharedPreferences("health", MODE_PRIVATE).edit().putBoolean("sensorAsked", true).apply()   // 시계 센서 권한을 한 번 물었다는 표시만 남깁니다 (건강 값 아님)
        if (granted.containsAll(health.corePermissions)) pushHealth()
        else callback("""{"error":"denied"}""")
    }

    /* Health Connect 음주 쓰기 권한 — Android 14 이상은 건강 권한도 보통 권한 요청으로 Health Connect 화면이 뜹니다 */
    private val askAlcohol = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        alcoholCb(if (res[AlcoholHealth.PERM] == true) """{"perm":"granted"}""" else """{"perm":"denied"}""")
    }

    private fun alcoholCb(json: String) {
        runOnUiThread { if (this::web.isInitialized) web.evaluateJavascript("window.onNativeAlcohol && window.onNativeAlcohol($json)", null) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        health = HealthConnectManager(this)
        iqos = IqosBle(this) { ev, data -> iqosEmit(ev, data) }
        hrBle = IqosBle(this, svc = IqosBle.HR_SVC, chrU = IqosBle.HR_MEAS, namePrefix = null) { ev, data -> hrEmit(ev, data) }
        // 새로 열 때만 지난번에 남은 카메라 원본을 지웁니다. 다시 만들어지는 중이면(카메라가 열려 있던 사이) 찍던 사진을 지우지 않습니다
        if (savedInstanceState == null) { clearPhotoCache(); clearShareCache() }
        else savedInstanceState.getString("cameraFile")?.let { cameraFile = File(it) }

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    loader.shouldInterceptRequest(request.url)

                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) { pageReady = false }
                override fun onPageFinished(view: WebView, url: String?) { pageReady = true; flushWatch() }

                /* window.Native 는 건강 데이터를 돌려주므로 이 WebView 안에서는 우리 화면만 엽니다.
                   도움 탭의 바깥 링크(보건소 안내 · tel:)는 폰의 브라우저·전화 앱으로 넘깁니다. */
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url
                    if (url.host == APP_HOST) return false
                    try { startActivity(Intent(Intent.ACTION_VIEW, url)) } catch (_: Exception) {}
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    if (fileCallback != null) { callback.onReceiveValue(null); return true }   // 이미 열린 선택기가 있으면 두 번째는 받지 않음
                    fileCallback = callback
                    if (!openChooser(params)) { fileCallback = null; callback.onReceiveValue(null) }
                    return true
                }
            }
            addJavascriptInterface(Bridge(), "Native")
            // 「금주노트」 아이콘(NonAlcoholLauncher)으로 열었으면 금주노트 화면부터 — 화면 원본은 tools/build-packaged-app.py 가 assets/na/ 에 넣습니다
            loadUrl("https://$APP_HOST/${startPath(intent)}")
        }
        setContentView(web)
    }

    /* 시계 묶음을 화면으로 — 열려 있는 쪽(금연노트·금주노트)의 window.onWatchSamples 가 받습니다 */
    private fun watchToWeb(bytes: ByteArray) {
        val json = WatchListener.toJson(bytes) ?: return
        runOnUiThread { if (this::web.isInitialized) web.evaluateJavascript("window.onWatchSamples && window.onWatchSamples($json)", null) }
    }

    /* 화면이 다 열린 뒤에만 넘깁니다 — 열리는 중(처음·금주노트로 옮길 때)에 온 묶음은 파일에 두었다가 onPageFinished 에서 넘김 */
    @Volatile private var pageReady = false
    private fun startPath(i: Intent?): String =
        if (i?.component?.className?.endsWith(".NonAlcoholLauncher") == true) "assets/na/NonAlcohol_app.html" else "assets/index.html"

    /* 이미 떠 있는 앱을 다른 아이콘(금연노트 ↔ 금주노트)으로 다시 열 때 — singleTask 라 onCreate 대신 여기로 옵니다 (Codex #138).
       누른 아이콘의 화면이 아니면 그 화면을 엽니다. 같은 화면이면 그대로 둡니다(적던 내용이 사라지지 않게).
       새 화면이 다 뜨기 전에 쌓인 시계 손 움직임이 옛 화면으로 가지 않게 pageReady 를 먼저 내립니다. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.action != Intent.ACTION_MAIN || !this::web.isInitialized) return
        val want = startPath(intent)
        val inNa = (web.url ?: "").contains("/assets/na/")
        if (want.contains("/na/") != inNa) { pageReady = false; web.loadUrl("https://$APP_HOST/$want") }
    }

    private fun flushWatch() {
        if (!pageReady) return
        WatchListener.drain(this).forEach { watchToWeb(it) }
        answersToWeb(WatchListener.answers(this).toString())   // 시계가 고른 답 — 화면이 id 로 중복을 거릅니다
    }
    private fun answersToWeb(json: String) {
        runOnUiThread { if (this::web.isInitialized && pageReady) web.evaluateJavascript("window.onWatchAnswers && window.onWatchAnswers($json)", null) }
    }

    override fun onResume() {
        super.onResume()
        WatchListener.live = { b -> if (pageReady) watchToWeb(b) else WatchListener.keep(this, b) }
        WatchListener.liveAnswers = { j -> answersToWeb(j) }   // 저장은 이미 했으니, 화면이 아직이면 열릴 때 flushWatch 가 다시 넘깁니다
        flushWatch()
    }

    override fun onPause() {
        WatchListener.live = null
        WatchListener.liveAnswers = null
        super.onPause()
    }

    override fun onDestroy() {
        if (isFinishing) clearPhotoCache()   // 앱을 닫을 때만 — 화면 회전 등으로 다시 만들어질 때는 남김
        if (this::iqos.isInitialized) iqos.release()
        if (this::hrBle.isInitialized) hrBle.release()
        if (this::web.isInitialized) {
            (web.parent as? ViewGroup)?.removeView(web)
            web.stopLoading()
            web.removeJavascriptInterface("Native")
            web.destroy()
        }
        super.onDestroy()
    }

    private fun pushHealth() {
        lifecycleScope.launch {
            val json = try { health.readSummary().toString() } catch (e: Exception) { JSONObject().put("error", e.message ?: "read").toString() }
            callback(json)
        }
    }

    private fun callback(json: String) {
        runOnUiThread { web.evaluateJavascript("window.onNativeHealth && window.onNativeHealth($json)", null) }
    }

    inner class Bridge {
        @JavascriptInterface fun platform(): String = "android"
        @JavascriptInterface fun healthAvailable(): Boolean = health.isAvailable()
        @JavascriptInterface fun canPickPhoto(): Boolean = true
        @JavascriptInterface fun clearPhotoCache() { this@MainActivity.clearPhotoCache() }
        @JavascriptInterface fun shareFiles(json: String) { runOnUiThread { this@MainActivity.shareFiles(json) } }
        @JavascriptInterface fun clearShareCache() { this@MainActivity.clearShareCache() }
        @JavascriptInterface fun alcoholHealthState(): String = AlcoholHealth.state(this@MainActivity)
        @JavascriptInterface fun requestAlcoholHealth() {
            runOnUiThread {
                when (AlcoholHealth.state(this@MainActivity)) {
                    "granted" -> alcoholCb("""{"perm":"granted"}""")
                    "ask" -> askAlcohol.launch(arrayOf(AlcoholHealth.PERM))
                    else -> alcoholCb("""{"perm":"unsupported"}""")
                }
            }
        }
        @JavascriptInterface fun writeAlcohol(json: String) {
            if (Build.VERSION.SDK_INT >= 34 && AlcoholHealth.state(this@MainActivity) == "granted") AlcoholHealth.write(this@MainActivity, json) { alcoholCb(it) }
            else alcoholCb("""{"error":"no-permission"}""")
        }
        @JavascriptInterface fun iqosAvailable(): Boolean = iqos.available()
        @JavascriptInterface fun iqosConnect() {
            runOnUiThread {
                if (blePerms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) iqos.connect()
                else { bleWant = "iqos"; askBle.launch(blePerms) }
            }
        }
        @JavascriptInterface fun iqosPoll(): Boolean = iqos.poll()
        @JavascriptInterface fun iqosDisconnect() { runOnUiThread { iqos.disconnect() } }
        /* 표준 블루투스 심박 센서 — 사람이 「블루투스 심박 잇기」를 눌렀을 때만. 알림 바이트는 16진 글자로 window.__hrNative("value", hex) */
        @JavascriptInterface fun hrAvailable(): Boolean = hrBle.available()
        @JavascriptInterface fun hrConnect() {
            runOnUiThread {
                if (blePerms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) hrBle.connect()
                else { bleWant = "hr"; askBle.launch(blePerms) }
            }
        }
        @JavascriptInterface fun hrDisconnect() { runOnUiThread { hrBle.disconnect() } }
        @JavascriptInterface fun requestHealth() {
            if (!health.isAvailable()) { callback("""{"error":"unavailable"}"""); return }
            lifecycleScope.launch {
                // 핵심 권한이 있고 (시계 센서 권한도 다 있거나 이미 한 번 물었으면) 바로 읽습니다.
                // 예전 버전에서 핵심 셋만 허락한 사용자는 센서 권한을 아직 안 물었으므로 한 번 더 묻습니다 — 거절해도 다음부터는 핵심 값만 읽습니다.
                val asked = getSharedPreferences("health", MODE_PRIVATE).getBoolean("sensorAsked", false)
                if (health.hasEveryPermission() || (asked && health.hasAllPermissions())) pushHealth()
                else askHealth.launch(health.permissions)
            }
        }
        /** 맥박·심박 변이 그래프 (금주노트 hrline.js · 2026-12-25) — json {from, to, bin}(ms). 결과는 window.onNativeHrSeries({hr:[[t,bpm]…], hrv:[[t,ms]…]})
         *  권한이 없으면 {"error":"permission"}, 헬스 커넥트가 없으면 {"error":"unavailable"}. 숫자만 · 판정 없음 · 저장하지 않음 */
        @JavascriptInterface fun readHrSeries(json: String) {
            val q = runCatching { org.json.JSONObject(json) }.getOrNull()
            val now = System.currentTimeMillis()
            val to = q?.optLong("to", now)?.takeIf { it > 0 } ?: now
            val from = (q?.optLong("from", to - 86_400_000L)?.takeIf { it > 0 } ?: (to - 86_400_000L)).coerceAtLeast(to - 8 * 86_400_000L)   // 최대 8일
            val bin = (q?.optLong("bin", 300_000L) ?: 300_000L).coerceIn(60_000L, 3_600_000L)
            lifecycleScope.launch {
                val res = try {
                    if (!health.isAvailable()) """{"error":"unavailable"}"""
                    else if (!health.hasAllPermissions()) """{"error":"permission"}"""
                    else health.readHrSeries(from, to, bin).toString()
                } catch (e: Exception) { """{"error":"read"}""" }
                runOnUiThread { web.evaluateJavascript("window.onNativeHrSeries && window.onNativeHrSeries($res)", null) }
            }
        }
        /** 피운 기록 앞뒤 30분 심박 — json 은 기록 시각(ms) 배열. 결과는 window.onNativeHrWindows({…}) 로 (권한이 없으면 {"error":…}) */
        /** 시계와 링을 함께 찰 때 — 보낸 앱마다 심박(낮·밤)·밤 심박 변이·수면·걸음과 두 앱이 같은 5분 칸에 남긴 심박 차이. 최대 7일 */
        @JavascriptInterface fun readBySource(json: String) {
            val q = runCatching { org.json.JSONObject(json) }.getOrNull()
            val hours = (q?.optInt("hours", 48) ?: 48).coerceIn(6, 168)
            lifecycleScope.launch {
                val res = try {
                    if (!health.isAvailable()) """{"error":"unavailable"}"""
                    else if (!health.hasAllPermissions()) """{"error":"permission"}"""
                    else health.readBySource(hours).toString()
                } catch (e: Exception) { """{"error":"read"}""" }
                runOnUiThread { web.evaluateJavascript("window.onNativeBySource && window.onNativeBySource($res)", null) }
            }
        }
        @JavascriptInterface fun readHrWindows(json: String) {
            val times = runCatching { val a = org.json.JSONArray(json); (0 until a.length()).map { a.getLong(it) } }.getOrDefault(emptyList())
            lifecycleScope.launch {
                val res = try {
                    if (!health.isAvailable() || !health.hasAllPermissions()) """{"error":"no-permission"}"""
                    else health.readHrWindows(times).toString()
                } catch (e: Exception) { """{"error":"read"}""" }
                runOnUiThread { web.evaluateJavascript("window.onNativeHrWindows && window.onNativeHrWindows($res)", null) }
            }
        }
        @JavascriptInterface fun readHealth() {
            lifecycleScope.launch {
                if (health.isAvailable() && health.hasAllPermissions()) pushHealth()
                else callback("""{"error":"no-permission"}""")
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (this::web.isInitialized && web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
