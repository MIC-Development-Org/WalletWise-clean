package club.microsoftinnovations.moneytracker

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * A small on-device queue of bank messages that arrived while the app was closed.
 * It lives in the app's private storage, never leaves the phone, and is emptied as soon as the app
 * reads it. Only messages whose sender matches the pattern the app registered are ever kept.
 */
object SmsStore {
    private const val FILE = "sms_queue"
    private const val KEY_PATTERN = "sender_pattern"
    private const val KEY_QUEUE = "queue"
    private const val MAX_ITEMS = 100
    private const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000

    private fun prefs(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun pattern(c: Context): String? = prefs(c).getString(KEY_PATTERN, null)

    fun setPattern(c: Context, pattern: String) {
        prefs(c).edit().putString(KEY_PATTERN, pattern).apply()
    }

    /** Stops listening and forgets anything still waiting. */
    fun clear(c: Context) {
        prefs(c).edit().remove(KEY_PATTERN).remove(KEY_QUEUE).apply()
    }

    @Synchronized
    fun push(c: Context, sender: String, body: String, dateMs: Long) {
        val now = System.currentTimeMillis()
        val old = JSONArray(prefs(c).getString(KEY_QUEUE, "[]"))
        val kept = JSONArray()
        for (i in 0 until old.length()) {
            val o = old.getJSONObject(i)
            if (now - o.optLong("date") <= MAX_AGE_MS) kept.put(o)
        }
        kept.put(JSONObject().put("sender", sender).put("body", body).put("date", dateMs))
        val trimmed = JSONArray()
        val from = maxOf(0, kept.length() - MAX_ITEMS)
        for (i in from until kept.length()) trimmed.put(kept.get(i))
        prefs(c).edit().putString(KEY_QUEUE, trimmed.toString()).apply()
    }

    @Synchronized
    fun drain(c: Context): JSONArray {
        val queue = JSONArray(prefs(c).getString(KEY_QUEUE, "[]"))
        prefs(c).edit().remove(KEY_QUEUE).apply()
        return queue
    }
}
