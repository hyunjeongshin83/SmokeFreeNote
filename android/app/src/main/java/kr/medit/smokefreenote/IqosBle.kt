@file:Suppress("DEPRECATION")   // Android 12 이하용 옛 블루투스 쓰기 API — 13 이상은 새 API 를 씁니다

package kr.medit.smokefreenote

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.UUID

/**
 * 금연노트 — 아이코스 일루마 퍼프 수 읽기 (안드로이드 셸 · 2026-12-21 대표님 요청)
 *
 * 앱 셸(WebView)에는 Web Bluetooth 가 없어서, 웹 화면의 iqos-ble.js 가 쓰던 같은 일을 여기서 대신합니다.
 * 프로토콜은 iqos-ble.js 와 같습니다 — 공개 역분석(okhsunrog/iqos, MIT)을 옮긴 것이고 **실기기로는 아직 확인하지 못했습니다.**
 *
 *   connect()  15초 동안 근처를 찾아 IQOS 코어 서비스를 알리거나 이름이 IQOS 로 시작하는 기기 하나에 붙고,
 *              제어 특성의 알림을 켭니다 → emit("ready")
 *   poll()     「퍼프 수 읽기」 명령 하나만 씁니다. 다른 바이트는 쓰지 않습니다 (웹 화면이 다른 명령을 보낼 길이 없음)
 *   알림       기기가 답한 바이트를 16진 문자열로 emit("value", hex) — 해석은 웹 화면의 iqos-ble.js(parseFrame)가 합니다
 *   쓰기 결과  emit("written", ok | fail) — 기기가 명령을 받았는지
 *   끊김       emit("link", "0") · 실패는 emit("error", notfound | off | permission | unsupported | scan | connect | service | notify)
 *
 * 값은 웹 화면이 「퍼프·스틱」 칸에 채울 뿐이고, 저장은 사람이 누를 때만 이 폰의 localStorage 에 됩니다. 서버로 보내지 않습니다.
 * 위치는 쓰지 않습니다 (Android 12 이상 BLUETOOTH_SCAN 은 neverForLocation. 11 이하는 OS 가 블루투스 찾기에 위치 권한을 요구합니다).
 */
@SuppressLint("MissingPermission")   // 권한은 MainActivity 가 connect() 전에 확인합니다
class IqosBle(
    private val context: Context,
    /* 2026-12-30 표준 블루투스 심박 센서(Heart Rate Service)에도 같은 코드를 씁니다 — 서비스·특성·이름만 바꿔 넣습니다 (HR_SVC · HR_MEAS) */
    private val svc: UUID = CORE,
    private val chrU: UUID = SCP,
    private val namePrefix: String? = "IQOS",
    private val emit: (String, String) -> Unit,
) {

    companion object {
        val CORE: UUID = UUID.fromString("daebb240-b041-11e4-9e45-0002a5d5c51b")
        val SCP: UUID = UUID.fromString("e16c6e20-b041-11e4-a4c3-0002a5d5c51b")
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        val CMD_TELEMETRY = byteArrayOf(0x00, 0xC9.toByte(), 0x10, 0x02, 0x01, 0x01, 0x75, 0xD6.toByte())
        const val SCAN_MS = 15_000L
        /* 블루투스 SIG Heart Rate Service 1.0 — 심박 측정값(알림). 해석은 웹 화면의 wearables.js(parseHr)가 합니다 */
        val HR_SVC: UUID = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb")
        val HR_MEAS: UUID = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb")
    }

    private val main = Handler(Looper.getMainLooper())
    private var scanner: BluetoothLeScanner? = null
    private var scanCb: ScanCallback? = null
    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var chr: BluetoothGattCharacteristic? = null
    @Volatile private var ready = false

    fun available(): Boolean =
        context.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_BLUETOOTH_LE)

    /** 메인 스레드에서 부릅니다 */
    fun connect() {
        stopAll(false)
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        if (adapter == null) { emit("error", "unsupported"); return }
        if (!adapter.isEnabled) { emit("error", "off"); return }
        val sc = adapter.bluetoothLeScanner
        if (sc == null) { emit("error", "off"); return }
        scanner = sc
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult?) {
                val r = result ?: return
                if (scanCb !== this) return
                val rec = r.scanRecord
                val name = rec?.deviceName ?: try { r.device.name } catch (_: SecurityException) { null }
                val hasCore = rec?.serviceUuids?.any { it.uuid == svc } == true
                if (!hasCore && (namePrefix == null || name?.startsWith(namePrefix, ignoreCase = true) != true)) return
                stopScan()
                gatt = try {
                    r.device.connectGatt(context, false, gattCb, BluetoothDevice.TRANSPORT_LE)
                } catch (_: SecurityException) { null }
                if (gatt == null) emit("error", "connect")
            }
            override fun onScanFailed(errorCode: Int) {
                if (scanCb !== this) return
                stopScan(); emit("error", "scan")
            }
        }
        scanCb = cb
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            sc.startScan(null, settings, cb)
        } catch (_: SecurityException) {
            scanCb = null; emit("error", "permission"); return
        } catch (_: Exception) {
            scanCb = null; emit("error", "scan"); return
        }
        main.postDelayed(timeout, SCAN_MS)
    }

    /** 「퍼프 수 읽기」 명령을 한 번 씁니다. 쓰기를 시작했으면 true */
    fun poll(): Boolean {
        val g = gatt ?: return false
        val c = chr ?: return false
        if (!ready) return false
        return try {
            if (Build.VERSION.SDK_INT >= 33) {
                g.writeCharacteristic(c, CMD_TELEMETRY, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == BluetoothStatusCodes.SUCCESS
            } else {
                c.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                c.value = CMD_TELEMETRY
                g.writeCharacteristic(c)
            }
        } catch (_: Exception) { false }
    }

    /** 메인 스레드에서 부릅니다 — 사람이 「읽기 끝내기」를 눌렀을 때 */
    fun disconnect() { stopAll(true) }

    /** 화면을 닫을 때 — 알리지 않고 정리만 */
    fun release() { stopAll(false) }

    private val timeout = Runnable { if (scanCb != null) { stopScan(); emit("error", "notfound") } }

    private fun stopScan() {
        main.removeCallbacks(timeout)
        val cb = scanCb ?: return
        scanCb = null
        try { scanner?.stopScan(cb) } catch (_: Exception) {}
    }

    private fun stopAll(report: Boolean) {
        stopScan()
        val had = gatt != null
        close(gatt)
        if (report && had) emit("link", "0")
    }

    private fun close(g: BluetoothGatt?) {
        if (g == null) return
        try { g.disconnect() } catch (_: Exception) {}
        try { g.close() } catch (_: Exception) {}
        if (g === gatt) { gatt = null; chr = null; ready = false }
    }

    private fun fail(g: BluetoothGatt, why: String) { close(g); emit("error", why) }

    private val gattCb = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            main.post {
                if (g !== gatt) { try { g.close() } catch (_: Exception) {}; return@post }
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    val ok = try { g.discoverServices() } catch (_: Exception) { false }
                    if (!ok) fail(g, "service")
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                    val was = ready
                    close(g)
                    if (was) emit("link", "0") else emit("error", "connect")
                }
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            main.post {
                if (g !== gatt) return@post
                val c = g.getService(svc)?.getCharacteristic(chrU)
                if (status != BluetoothGatt.GATT_SUCCESS || c == null) { fail(g, "service"); return@post }
                chr = c
                val on = try { g.setCharacteristicNotification(c, true) } catch (_: Exception) { false }
                if (!on) { fail(g, "notify"); return@post }
                val d = c.getDescriptor(CCCD)
                if (d == null) { ready = true; emit("ready", ""); return@post }
                val v = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                val ok = try {
                    if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, v) == BluetoothStatusCodes.SUCCESS
                    else {
                                d.value = v
                                g.writeDescriptor(d)
                    }
                } catch (_: Exception) { false }
                if (!ok) fail(g, "notify")
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            main.post {
                if (g !== gatt || ready) return@post
                if (status == BluetoothGatt.GATT_SUCCESS) { ready = true; emit("ready", "") } else fail(g, "notify")
            }
        }

        /* 쓰기가 끝난 결과 — 기기가 명령을 거절하면 웹 화면에 알려 다음 읽기를 막지 않게 합니다 (#130 Codex) */
        override fun onCharacteristicWrite(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            main.post { if (g === gatt && characteristic.uuid == chrU) emit("written", if (status == BluetoothGatt.GATT_SUCCESS) "ok" else "fail") }
        }

        /* Android 13 이상에서도 새 콜백의 기본 구현이 이 옛 콜백을 부릅니다 — 이것 하나만 받아 두 번 오지 않게 합니다 */
        @Deprecated("Deprecated in Java")
        @Suppress("OVERRIDE_DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            if (characteristic.uuid != chrU) return
            val bytes = characteristic.value ?: return
            if (bytes.size > 64) return
            val hex = bytes.joinToString("") { "%02x".format(it.toInt() and 0xFF) }
            main.post { if (g === gatt && ready) emit("value", hex) }
        }
    }
}
