package club.microsoftinnovations.moneytracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

/**
 * Hears new text messages. A message is kept only if its sender matches the bank sender pattern the app
 * registered. OTPs and personal chats fail that check and are dropped here without being read further.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val pattern = SmsStore.pattern(context) ?: return
        val sender = try {
            Regex(pattern)
        } catch (e: Exception) {
            return
        }
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return

        var kept = false
        // A long message arrives in several parts from the same sender. Join them back together.
        parts.groupBy { it.originatingAddress ?: "" }.forEach { (from, msgs) ->
            if (from.isEmpty() || !sender.containsMatchIn(from)) return@forEach
            val body = msgs.joinToString("") { it.messageBody ?: "" }
            SmsStore.push(context, from, body, msgs.first().timestampMillis)
            kept = true
        }
        if (kept) SmsReaderPlugin.live?.notifyArrived()
    }
}
