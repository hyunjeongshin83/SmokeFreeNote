package kr.medit.smokefreenote

import android.content.Context
import android.content.pm.PackageManager
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.InsertRecordsResponse
import android.health.connect.datatypes.Metadata
import android.health.connect.datatypes.Record
import android.health.connect.datatypes.units.Percentage
import android.health.connect.datatypes.units.Volume
import android.os.Build
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi
import org.json.JSONObject
import java.time.Instant

/**
 * 금주노트 「마셨어요」 기록을 안드로이드 헬스(Health Connect)의 「음주」 칸에 남깁니다 (대표님 2026-12-25).
 *
 * Health Connect 의 음주 기록(AlcoholConsumptionRecord)은 API 37 · U Extensions 21 에 들어왔습니다.
 * 이 셸은 compileSdk 35 라 그 클래스를 이름으로 찾아 씁니다(리플렉션). 그 칸이 없는 휴대폰에서는 "unsupported" 를 돌려주고 아무것도 쓰지 않습니다.
 * Jetpack connect-client 에는 아직 음주 기록이 없어 플랫폼 API(HealthConnectManager)로 씁니다.
 *
 * 사람이 금주노트에서 켜고, Health Connect 권한 화면에서 허락한 뒤에만 씁니다. 지우기·읽기는 하지 않습니다.
 * Health Connect 는 이 휴대폰 안에 있지만, 거기서 허락한 다른 앱(삼성 헬스·핏빗 등)이 이 기록을 읽어 갈 수 있습니다.
 */
object AlcoholHealth {
    const val PERM = "android.permission.health.WRITE_ALCOHOL_CONSUMPTION"
    private const val RECORD = "android.health.connect.datatypes.AlcoholConsumptionRecord"
    private const val BUILDER = "$RECORD\$Builder"

    /* 금주노트의 술 이름 → Health Connect 음료 종류. 막걸리·양주처럼 맞는 칸이 없는 것은 OTHER 로 두고 이름을 메모에 남깁니다 */
    private val TYPES = mapOf(
        "소주" to "SOJU", "소주(병)" to "SOJU",
        "맥주" to "BEER", "맥주(500cc)" to "BEER",
        "와인" to "WINE", "와인(병)" to "WINE",
    )

    fun supported(): Boolean = Build.VERSION.SDK_INT >= 34 && runCatching { Class.forName(BUILDER) }.isSuccess

    /** "unsupported" · "granted" · "ask" */
    fun state(ctx: Context): String = when {
        !supported() -> "unsupported"
        ctx.checkSelfPermission(PERM) == PackageManager.PERMISSION_GRANTED -> "granted"
        else -> "ask"
    }

    /** json: {id, t, bev, cups, ml, abv} — 잔 수만큼 한 잔씩 남깁니다(같은 id 로 다시 쓰면 덮어써 두 번 쌓이지 않습니다) */
    @RequiresApi(34)
    fun write(ctx: Context, json: String, done: (String) -> Unit) {
        var id = ""
        try {
            val o = JSONObject(json)
            id = o.getString("id").take(60)
            val t = Instant.ofEpochMilli(o.getLong("t"))
            val cups = o.optInt("cups", 1).coerceIn(1, 40)
            val ml = o.optDouble("ml", Double.NaN)
            val abv = o.optDouble("abv", Double.NaN)
            val bev = o.optString("bev", "").take(20)
            val type = Class.forName(RECORD).getField("ALCOHOL_CONSUMPTION_BEVERAGE_TYPE_" + (TYPES[bev] ?: "OTHER")).getInt(null)
            val b = Class.forName(BUILDER)
            val ctor = b.getConstructor(Metadata::class.java, Instant::class.java, Int::class.javaPrimitiveType)
            val records = (0 until cups).map { i ->
                val mb = Metadata.Builder().setClientRecordId("$id-$i")
                if (Build.VERSION.SDK_INT >= 35) mb.setRecordingMethod(Metadata.RECORDING_METHOD_MANUAL_ENTRY)
                val x = ctor.newInstance(mb.build(), t, type)
                if (!ml.isNaN() && ml > 0 && ml <= 2000) b.getMethod("setServingVolume", Volume::class.java).invoke(x, Volume.fromLiters(ml / 1000.0))
                if (!abv.isNaN() && abv > 0 && abv <= 100) b.getMethod("setAlcoholByVolume", Percentage::class.java).invoke(x, Percentage.fromValue(abv))
                if (bev.isNotEmpty()) b.getMethod("setNotes", CharSequence::class.java).invoke(x, "$bev · 금주노트")
                b.getMethod("build").invoke(x) as Record
            }
            val hc = ctx.getSystemService(HealthConnectManager::class.java) ?: return done(err("unavailable", id))
            hc.insertRecords(records, ctx.mainExecutor, object : OutcomeReceiver<InsertRecordsResponse, HealthConnectException> {
                override fun onResult(r: InsertRecordsResponse) = done("""{"ok":true,"n":${records.size},"id":${JSONObject.quote(id)}}""")
                override fun onError(e: HealthConnectException) = done(err(if (e.errorCode == HealthConnectException.ERROR_SECURITY) "no-permission" else "failed", id))
            })
        } catch (e: Exception) {
            done(err("failed", id))
        }
    }

    private fun err(why: String, id: String) = """{"error":${JSONObject.quote(why)},"id":${JSONObject.quote(id)}}"""
}
