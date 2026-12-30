package kr.medit.smokefreenote

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONObject
import java.time.Instant

/**
 * 금연노트 — Health Connect 읽기 (걸음 · 심박 · 수면 + 시계 센서 4종은 허락한 것만)
 *
 * 왜 이 셋인가 — 흡연 항목은 Health Connect 에 없습니다 (docs/DEVICES.md 5절).
 * 대신 걸음 · 심박 · 수면의 마지막 읽기를 화면에 보여 줍니다 (갈망 시간대와 견주는 기능은 아직 없습니다).
 * 값은 이 폰의 localStorage 에만 둡니다. 서버로 보내지 않습니다. 단, allowBackup=true 라 폰의 자동 백업에 실려 갈 수 있습니다
 * (VaccineNote-Park#180 VN-180-5).
 *
 * MediNote 의 HealthConnectManager 와 같은 골격이고, 수면을 더했습니다.
 */
class HealthConnectManager(private val context: Context) {

    val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }

    /** 처음부터 읽던 셋 — 이것이 허락되면 읽습니다 */
    val corePermissions = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(HeartRateRecord::class),
        HealthPermission.getReadPermission(SleepSessionRecord::class),
    )

    /** 시계 센서 쪽 (2026-12-04 · 대표님 요청 — 구글 픽셀 워치 값을 실험) — 허락한 것만 읽고, 안 한 것은 빈 값으로 둡니다 */
    val extraPermissions = setOf(
        HealthPermission.getReadPermission(OxygenSaturationRecord::class),
        HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
        HealthPermission.getReadPermission(RestingHeartRateRecord::class),
        HealthPermission.getReadPermission(RespiratoryRateRecord::class),
    )

    /** OS 화면에 묻는 전체 */
    val permissions = corePermissions + extraPermissions

    fun isAvailable(): Boolean =
        HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE

    /** 핵심 셋이 허락돼 있는가 (시계 센서 쪽은 따로 봅니다) */
    suspend fun hasAllPermissions(): Boolean =
        client.permissionController.getGrantedPermissions().containsAll(corePermissions)

    /** 핵심 + 시계 센서 쪽이 모두 허락돼 있는가 — 아니면 「읽기」를 눌렀을 때 권한 화면을 다시 엽니다 */
    suspend fun hasEveryPermission(): Boolean =
        client.permissionController.getGrantedPermissions().containsAll(permissions)

    /** 지난 24시간 걸음 합 — aggregate(COUNT_TOTAL).
     *  readRecords 원본을 더하면 폰(삼성 헬스·Google Fit)과 시계가 같은 걸음을 각자 써서 두 배로 세고, 한 번에 1,000건까지만 와서
     *  하루치가 잘립니다. aggregate 는 Health Connect 가 앱 우선순위로 겹친 것을 걸러 준 합계입니다 (MediNote#63 MN-63-1 · QA-tool #21). */
    suspend fun readSteps24h(): Long = readSteps24hOrNull() ?: 0L

    /** 걸음 기록이 하나도 없으면 null — 0걸음으로 잰 것과 읽을 기록이 없던 것을 나눕니다 (상담용 요약 #159 Codex) */
    suspend fun readSteps24hOrNull(): Long? {
        val now = Instant.now()
        val r = client.aggregate(AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(now.minusSeconds(86_400), now)))
        return r[StepsRecord.COUNT_TOTAL]
    }

    /** 지난 6시간 심박 (bpm 목록) */
    suspend fun readHeartRate6h(): List<Long> {
        val now = Instant.now()
        val r = client.readRecords(ReadRecordsRequest(HeartRateRecord::class, TimeRangeFilter.between(now.minusSeconds(6 * 3_600), now)))
        return r.records.flatMap { rec -> rec.samples.map { it.beatsPerMinute } }
    }

    /** 「깨어 있던」 단계 — 세션 길이에서 이것만 뺍니다 (MediNote#63 MN-63-3 와 같은 기준) */
    private val awakeStages = setOf(
        SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
        SleepSessionRecord.STAGE_TYPE_OUT_OF_BED)

    /** 지난 24시간 수면 합 (분) — 세션 길이 − 깨어 있던 단계. 단계가 없는 세션은 세션 길이 그대로 */
    suspend fun readSleepMinutes24h(): Long = readSleep24h().first

    /** (잠든 분, 수면 기록 수) — 기록 수가 0이면 「0분 잠」이 아니라 읽을 수면 기록이 없던 것입니다 */
    suspend fun readSleep24h(): Pair<Long, Int> {
        val now = Instant.now()
        val r = client.readRecords(ReadRecordsRequest(SleepSessionRecord::class, TimeRangeFilter.between(now.minusSeconds(86_400), now)))
        return r.records.sumOf { rec ->
            val sessionSec = rec.endTime.epochSecond - rec.startTime.epochSecond
            val awakeSec = rec.stages.filter { it.stage in awakeStages }.sumOf { it.endTime.epochSecond - it.startTime.epochSecond }
            maxOf(0L, sessionSec - awakeSec) / 60
        } to r.records.size
    }

    /** 한 번에 1,000건까지만 오므로 pageToken 을 끝까지 따라가며 모읍니다 */
    private suspend fun <T : androidx.health.connect.client.records.Record> readAll(
        type: kotlin.reflect.KClass<T>, from: Instant, to: Instant
    ): List<T> {
        val all = ArrayList<T>()
        var token: String? = null
        do {
            val r = client.readRecords(ReadRecordsRequest(type, TimeRangeFilter.between(from, to), pageToken = token))
            all.addAll(r.records)
            token = r.pageToken
        } while (token != null)
        return all
    }

    private fun avg(xs: List<Double>): Double? = if (xs.isEmpty()) null else xs.average()
    private fun round1(x: Double): Double = Math.round(x * 10.0) / 10.0

    /** 지난 24시간 산소포화도(%) 평균과 개수 */
    suspend fun readSpo2(): Pair<Double?, Int> {
        val now = Instant.now()
        val recs = readAll(OxygenSaturationRecord::class, now.minusSeconds(86_400), now)
        val v = recs.map { it.percentage.value }
        return Pair(avg(v), v.size)
    }

    /** 지난 24시간 심박변이(RMSSD · ms) 평균과 개수 */
    suspend fun readHrv(): Pair<Double?, Int> {
        val now = Instant.now()
        val recs = readAll(HeartRateVariabilityRmssdRecord::class, now.minusSeconds(86_400), now)
        val v = recs.map { it.heartRateVariabilityMillis }
        return Pair(avg(v), v.size)
    }

    /** 지난 48시간 안정시 심박 중 가장 최근 값 (bpm) */
    suspend fun readRestingHr(): Long? {
        val now = Instant.now()
        val r = client.readRecords(ReadRecordsRequest(RestingHeartRateRecord::class, TimeRangeFilter.between(now.minusSeconds(2 * 86_400), now), ascendingOrder = false, pageSize = 1))
        return r.records.firstOrNull()?.beatsPerMinute
    }

    /** 지난 24시간 호흡수(분당) 평균 */
    suspend fun readRespiratoryRate(): Double? {
        val now = Instant.now()
        val recs = readAll(RespiratoryRateRecord::class, now.minusSeconds(86_400), now)
        return avg(recs.map { it.rate })
    }

    /** 맥박·심박 변이 그래프 (2026-12-25 · 대표님 「넹」) — [from, to] 의 심박을 bin 칸마다 평균(정수 bpm)으로, 심박 변이(RMSSD ms)는 잰 그대로.
     *  출처 앱은 가리지 않습니다. 심박 변이 권한이 없으면 hrv 는 빈 배열입니다. 돌려주는 모양: {"hr":[[t,bpm]…], "hrv":[[t,ms]…]} — 숫자만 */
    suspend fun readHrSeries(fromMs: Long, toMs: Long, bin: Long): JSONObject {
        val from = Instant.ofEpochMilli(fromMs); val to = Instant.ofEpochMilli(toMs)
        val sums = java.util.TreeMap<Long, DoubleArray>()   // 칸 시작 → [합, 개수]
        for (rec in readAll(HeartRateRecord::class, from, to)) for (smp in rec.samples) {
            val t = smp.time.toEpochMilli(); if (t < fromMs || t > toMs) continue
            val k = fromMs + Math.floorDiv(t - fromMs, bin) * bin
            val a = sums.getOrPut(k) { DoubleArray(2) }; a[0] += smp.beatsPerMinute.toDouble(); a[1] += 1.0
        }
        val hr = org.json.JSONArray()
        for ((k, a) in sums) hr.put(org.json.JSONArray().put(k + bin / 2).put(Math.round(a[0] / a[1]).toInt()))
        val hrv = org.json.JSONArray()
        try {
            for (r in readAll(HeartRateVariabilityRmssdRecord::class, from, to).sortedBy { it.time })
                hrv.put(org.json.JSONArray().put(r.time.toEpochMilli()).put(Math.round(r.heartRateVariabilityMillis * 10.0) / 10.0))
        } catch (_: SecurityException) {}
        return JSONObject().put("hr", hr).put("hrv", hrv)
    }

    /** 피운 기록 앞뒤 30분 심박 (2026-12-23 · 대표님 요청) — 기록 시각마다 5분 칸 13개(-30 … +30분)의 평균 bpm, 값이 없는 칸은 null.
     *  웹 화면이 고른 시각(최근 7일 · 최대 20개)만 읽습니다. 출처 앱(핏빗 · 삼성 헬스 · 가민 …)은 가리지 않고, 헬스 커넥트가 가진 심박을 그대로 씁니다.
     *  돌려주는 모양: {"<기록 시각 ms>": [13개], …} — 숫자만, 판정 없음 */
    suspend fun readHrWindows(times: List<Long>): JSONObject {
        val out = JSONObject()
        val bin = 5 * 60_000L
        for (t in times.distinct().take(20)) {
            val from = Instant.ofEpochMilli(t - 6 * bin - bin / 2)
            val to = Instant.ofEpochMilli(t + 6 * bin + bin / 2)
            val sums = DoubleArray(13); val cnts = IntArray(13)
            for (rec in readAll(HeartRateRecord::class, from, to)) for (smp in rec.samples) {
                val i = Math.floorDiv(smp.time.toEpochMilli() - (t - 6 * bin - bin / 2), bin).toInt()
                if (i in 0..12) { sums[i] += smp.beatsPerMinute.toDouble(); cnts[i]++ }
            }
            val a = org.json.JSONArray()
            for (i in 0..12) a.put(if (cnts[i] == 0) JSONObject.NULL else Math.round(sums[i] / cnts[i]).toInt())
            out.put(t.toString(), a)
        }
        return out
    }

    /** 시계와 링을 함께 찰 때 (2026-12-30 · 대표님 「와치+링 동시 착용시 센싱내용의 계산」) — 값을 보낸 앱(dataOrigin)마다 따로 셉니다.
     *  밤 = 어느 앱이든 수면 기록이 있는 시간. 수면 기록이 없으면 이 폰 시계로 0~6시. 심박 변이는 밤 값만.
     *  pairs = 두 앱이 같은 5분 칸에 심박을 남긴 칸 수와 그 칸들의 차이 평균(|a-b|) — 두 기기가 서로 맞는 정도이지 정확도가 아닙니다.
     *  돌려주는 모양: {"hours", "night":"sleep"|"clock", "sources":[{pkg, hrDay:[평균,개수], hrNight:[…], hrvNight:[…], sleepMin, steps}], "pairs":[{a,b,bins,meanDiff}]} — 숫자만, 판정 없음 */
    suspend fun readBySource(hours: Int): JSONObject {
        val now = Instant.now(); val from = now.minusSeconds(hours * 3_600L)
        val fromMs = from.toEpochMilli(); val toMs = now.toEpochMilli()
        val sleeps = readAll(SleepSessionRecord::class, from, now)
        val nights = sleeps.map { Pair(it.startTime.toEpochMilli(), it.endTime.toEpochMilli()) }
        val zone = java.time.ZoneId.systemDefault()
        fun isNight(t: Long): Boolean =
            if (nights.isNotEmpty()) nights.any { t >= it.first && t <= it.second }
            else Instant.ofEpochMilli(t).atZone(zone).hour < 6
        class Acc { var s = 0.0; var n = 0; fun add(x: Double) { s += x; n++ }; fun j() = org.json.JSONArray().put(if (n == 0) JSONObject.NULL else Math.round(s / n * 10.0) / 10.0).put(n) }
        class Src { val day = Acc(); val night = Acc(); val hrv = Acc(); var sleepMin: Long? = null; var steps: Long? = null; val bins = HashMap<Long, DoubleArray>() }
        val srcs = java.util.TreeMap<String, Src>()
        val bin = 5 * 60_000L
        for (rec in readAll(HeartRateRecord::class, from, now)) {
            val o = srcs.getOrPut(rec.metadata.dataOrigin.packageName) { Src() }
            for (smp in rec.samples) {
                val t = smp.time.toEpochMilli(); if (t < fromMs || t > toMs) continue
                val v = smp.beatsPerMinute.toDouble(); if (v < 25 || v > 250) continue
                if (isNight(t)) o.night.add(v) else o.day.add(v)
                val a = o.bins.getOrPut(Math.floorDiv(t, bin)) { DoubleArray(2) }; a[0] += v; a[1] += 1.0
            }
        }
        try {
            for (r in readAll(HeartRateVariabilityRmssdRecord::class, from, now)) {
                val t = r.time.toEpochMilli(); if (!isNight(t)) continue
                srcs.getOrPut(r.metadata.dataOrigin.packageName) { Src() }.hrv.add(r.heartRateVariabilityMillis)
            }
        } catch (_: SecurityException) {}
        for (rec in sleeps) {
            val sessionSec = rec.endTime.epochSecond - rec.startTime.epochSecond
            val awakeSec = rec.stages.filter { it.stage in awakeStages }.sumOf { it.endTime.epochSecond - it.startTime.epochSecond }
            val o = srcs.getOrPut(rec.metadata.dataOrigin.packageName) { Src() }
            o.sleepMin = (o.sleepMin ?: 0L) + maxOf(0L, sessionSec - awakeSec) / 60   // null = 이 앱의 수면 기록 없음 · 0 = 기록은 있으나 잠든 시간 0분
        }
        val stepPkgs = readAll(StepsRecord::class, from, now).map { it.metadata.dataOrigin.packageName }.toSet()
        for (pkg in stepPkgs) runCatching {
            val r = client.aggregate(AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(from, now), setOf(DataOrigin(pkg))))
            srcs.getOrPut(pkg) { Src() }.steps = r[StepsRecord.COUNT_TOTAL] ?: 0L   // 걸음 기록이 있는 앱만 — 여기 0은 잰 0걸음
        }
        val arr = org.json.JSONArray()
        for ((pkg, o) in srcs) arr.put(JSONObject().put("pkg", pkg).put("hrDay", o.day.j()).put("hrNight", o.night.j()).put("hrvNight", o.hrv.j())
            .put("sleepMin", o.sleepMin ?: JSONObject.NULL).put("steps", o.steps ?: JSONObject.NULL))
        val pairs = org.json.JSONArray(); val keys = srcs.keys.toList()
        for (i in keys.indices) for (k in i + 1 until keys.size) {
            val a = srcs[keys[i]]!!.bins; val b = srcs[keys[k]]!!.bins
            var n = 0; var d = 0.0
            for ((key, x) in a) { val y = b[key] ?: continue; n++; d += Math.abs(x[0] / x[1] - y[0] / y[1]) }
            if (n > 0) pairs.put(JSONObject().put("a", keys[i]).put("b", keys[k]).put("bins", n).put("meanDiff", Math.round(d / n * 10.0) / 10.0))
        }
        return JSONObject().put("hours", hours).put("night", if (nights.isNotEmpty()) "sleep" else "clock").put("sources", arr).put("pairs", pairs)
    }

    /** 웹 화면으로 넘길 요약 — {steps, hrAvg, hrN, sleepMin, spo2Avg, spo2N, hrvAvg, hrvN, restHr, respAvg, at}
     *  시계 센서 쪽(산소포화도 · 심박변이 · 안정시 심박 · 호흡수)은 허락한 것만 읽고 값이 없으면 null 입니다. 한 센서 읽기가 실패해도 핵심 값(걸음·심박·수면)은 그대로 돌려줍니다. */
    suspend fun readSummary(): JSONObject {
        val hr = readHeartRate6h()
        val granted = client.permissionController.getGrantedPermissions()
        fun has(c: kotlin.reflect.KClass<out androidx.health.connect.client.records.Record>) = HealthPermission.getReadPermission(c) in granted
        val steps = readSteps24hOrNull()
        val (sleepMin, sleepN) = readSleep24h()
        val out = JSONObject()
            .put("steps", steps ?: 0L)
            .put("stepsOk", steps != null)   // false = 걸음 기록이 없었음 (0걸음으로 잰 것이 아님)
            .put("hrAvg", if (hr.isEmpty()) JSONObject.NULL else hr.average().toInt())
            .put("hrN", hr.size)
            .put("sleepMin", sleepMin)
            .put("sleepN", sleepN)           // 0 = 수면 기록이 없었음
            .put("at", Instant.now().toEpochMilli())
        if (has(OxygenSaturationRecord::class)) runCatching { val (a, n) = readSpo2(); out.put("spo2Avg", a?.let { round1(it) } ?: JSONObject.NULL).put("spo2N", n) }
        if (has(HeartRateVariabilityRmssdRecord::class)) runCatching { val (a, n) = readHrv(); out.put("hrvAvg", a?.let { Math.round(it).toInt() } ?: JSONObject.NULL).put("hrvN", n) }
        if (has(RestingHeartRateRecord::class)) runCatching { out.put("restHr", readRestingHr() ?: JSONObject.NULL) }
        if (has(RespiratoryRateRecord::class)) runCatching { out.put("respAvg", readRespiratoryRate()?.let { round1(it) } ?: JSONObject.NULL) }
        return out
    }
}
