package kr.medit.smokefreenote.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONArray
import org.json.JSONObject

/**
 * 시계에서 바로 묻기 (2026-12-25 · 대표님 「시계로 옮겨요」).
 * Gesture.kt 가 손을 입에 가져가는 듯한 동작을 보면, 진동과 함께 「드셨나요? 피우셨나요?」 알림을 띄우고 고르게 합니다:
 *   담배 · 소주 · 맥주 · 탄산 · 단 것 · 아니에요 · 1시간 묻지 않기
 * 판정이 아닙니다 — 사람이 고른 것만 남깁니다. 「담배」(smoke)는 금연노트가, 나머지는 금주노트가 받습니다 (2026-12-27 대표님 「금연기록 추가」).
 * 남기는 것: 답 하나마다 {id, t(동작 시각 ms), what, at(답한 시각 ms)} — 시계 안 설정 파일에 최근 200개만.
 *   휴대폰과 이어지면 /smokefree/answer 로 보내고, 보낸 것에 표시합니다. 휴대폰은 id 로 중복을 거릅니다.
 *   가속도 원자료는 보내지 않습니다. 끄면(시계 앱 「끄기」) 보내지 못한 답도 지웁니다.
 */
object Ask {
    const val PATH = "/smokefree/answer"
    const val ACK_PATH = "/smokefree/answer-ack"
    private const val PREF = "ask"; private const val K_ON = "on"; private const val K_SNOOZE = "snooze"; private const val K_ITEMS = "items"
    private const val CH = "ask"; private const val NOTE = 2
    private const val MAX = 200
    const val EXTRA_ID = "id"; const val EXTRA_T = "t"; const val EXTRA_WHAT = "what"
    /** 고를 것 — (보내는 값, 시계에 보이는 글) */
    val CHOICES = listOf("smoke" to "담배", "soju" to "소주", "beer" to "맥주", "soda" to "탄산", "sugar" to "단 것", "no" to "아니에요", "snooze" to "1시간 묻지 않기")

    private fun prefs(c: Context) = c.getSharedPreferences(PREF, Context.MODE_PRIVATE)
    fun isOn(c: Context) = prefs(c).getBoolean(K_ON, true)
    fun setOn(c: Context, on: Boolean) { prefs(c).edit().putBoolean(K_ON, on).apply() }

    /** 물어봐도 되는가 — 묻기를 껐거나 「1시간 묻지 않기」 중이면 묻지 않습니다 */
    fun canAsk(c: Context, now: Long = System.currentTimeMillis()) = isOn(c) && now >= prefs(c).getLong(K_SNOOZE, 0L)

    /** 동작 시각 t 로 한 번 묻습니다. 같은 동작을 두 번 묻지 않도록 알림 번호를 하나만 씁니다 */
    fun show(c: Context, t: Long) {
        if (!canAsk(c)) return
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH, "드셨나요? 피우셨나요? 묻기", NotificationManager.IMPORTANCE_HIGH).apply {
            enableVibration(true); vibrationPattern = longArrayOf(0, 250, 150, 250)
        })
        val b = Notification.Builder(c, CH)
            .setSmallIcon(android.R.drawable.ic_menu_help)
            .setContentTitle("드셨나요? 피우셨나요?")
            .setContentText("손 움직임을 보고 여쭤봐요. 고른 것만 기록돼요.")
            .setCategory(Notification.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setTimeoutAfter(10 * 60_000L)   // 10분 안에 답하지 않으면 닫힙니다 (다시 묻지 않음)
        CHOICES.forEachIndexed { i, (what, label) ->
            val pi = PendingIntent.getBroadcast(c, 100 + i,
                Intent(c, AnswerReceiver::class.java).putExtra(EXTRA_T, t).putExtra(EXTRA_WHAT, what),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, label, pi).build())
        }
        try { nm.notify(NOTE, b.build()) } catch (_: SecurityException) {}   // 알림을 허용하지 않았으면 묻지 못합니다
    }

    fun cancel(c: Context) { c.getSystemService(NotificationManager::class.java).cancel(NOTE) }

    @Synchronized private fun load(c: Context): JSONArray = try { JSONArray(prefs(c).getString(K_ITEMS, "[]")) } catch (_: Exception) { JSONArray() }
    @Synchronized private fun save(c: Context, a: JSONArray) {
        val out = JSONArray(); val from = maxOf(0, a.length() - MAX)
        for (i in from until a.length()) out.put(a.get(i))
        prefs(c).edit().putString(K_ITEMS, out.toString()).apply()
    }

    /** 답 하나 남기기 — 같은 동작(t)의 답은 마지막 것만 */
    @Synchronized fun record(c: Context, t: Long, what: String, now: Long = System.currentTimeMillis()) {
        if (what == "snooze") { prefs(c).edit().putLong(K_SNOOZE, now + 3_600_000L).apply(); return }
        if (CHOICES.none { it.first == what }) return
        val a = load(c); val keep = JSONArray()
        for (i in 0 until a.length()) { val o = a.getJSONObject(i); if (o.optLong("t") != t) keep.put(o) }
        keep.put(JSONObject().put("id", "w$t").put("t", t).put("what", what).put("at", now).put("sent", false))
        save(c, keep)
    }

    /** 끄면 보내지 못한 답도 지웁니다 */
    @Synchronized fun clear(c: Context) { prefs(c).edit().remove(K_ITEMS).remove(K_SNOOZE).apply(); cancel(c) }

    @Synchronized fun unsentCount(c: Context): Int { val a = load(c); var n = 0; for (i in 0 until a.length()) if (!a.getJSONObject(i).optBoolean("sent")) n++; return n }

    /** 보내지 못한 답을 휴대폰으로 — 이어진 기기가 없으면 그대로 두었다가 다음에 다시 보냅니다.
     *  sendMessage 의 성공은 「보낼 줄에 넣음」일 뿐이라(전달 보장 없음) 여기서는 보낸 표시를 하지 않고,
     *  휴대폰이 파일에 쓴 뒤 돌려주는 /smokefree/answer-ack 를 받아야(AckListener) 보낸 것으로 칩니다. 그 전까지는 10초마다 다시 보냅니다(휴대폰이 id 로 합침). */
    fun sync(c: Context) {
        val a = load(c); val items = JSONArray()
        for (i in 0 until a.length()) { val o = a.getJSONObject(i); if (!o.optBoolean("sent")) items.put(JSONObject().put("id", o.optString("id")).put("t", o.optLong("t")).put("what", o.optString("what")).put("at", o.optLong("at"))) }
        if (items.length() == 0) return
        val bytes = JSONObject().put("v", 1).put("items", items).toString().toByteArray(Charsets.UTF_8)
        Wearable.getNodeClient(c).connectedNodes.addOnSuccessListener { nodes ->
            nodes.forEach { node ->
                Wearable.getMessageClient(c).sendMessage(node.id, PATH, bytes)
            }
        }
    }

    /** 휴대폰이 「받았어요」 한 id 만 보낸 것으로 — 그 사이 같은 동작의 답을 바꿨으면(at 이 더 늦음) 바뀐 답은 다시 보냅니다 */
    @Synchronized fun acked(c: Context, ids: Set<String>, ats: Map<String, Long>) {
        val a = load(c); var hit = false
        for (i in 0 until a.length()) { val o = a.getJSONObject(i); val id = o.optString("id")
            if (id in ids && (ats[id] ?: 0L) >= o.optLong("at")) { o.put("sent", true); hit = true } }
        if (hit) save(c, a)
    }
}

/** 알림에서 고른 답을 받습니다 (밖에서 부를 수 없음) */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val t = i.getLongExtra(Ask.EXTRA_T, 0L); val what = i.getStringExtra(Ask.EXTRA_WHAT) ?: return
        if (t <= 0L) return
        Ask.record(c, t, what)
        Ask.cancel(c)
        Ask.sync(c)
    }
}

/** 휴대폰의 「받았어요」(/smokefree/answer-ack, {"v":1,"ids":[…]}) — 시계 앱이 닫혀 있어도 받습니다 */
class AckListener : WearableListenerService() {
    override fun onMessageReceived(e: MessageEvent) {
        if (e.path != Ask.ACK_PATH) return
        val ids = HashSet<String>(); val ats = HashMap<String, Long>()
        try {
            val o = JSONObject(String(e.data, Charsets.UTF_8)); val a = o.optJSONArray("ids") ?: return; val t = o.optJSONArray("ats")
            for (i in 0 until minOf(a.length(), 300)) { val id = a.optString(i); if (!id.startsWith("w")) continue
                ids += id; ats[id] = t?.optLong(i, 0L) ?: 0L }   // at 이 없으면 0 → 시계의 답이 더 늦은 것으로 보고 다시 보냄
        } catch (_: Exception) { return }
        if (ids.isNotEmpty()) Ask.acked(this, ids, ats)
    }
}
