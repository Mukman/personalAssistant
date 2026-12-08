package com.mukman.assistant

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import org.json.JSONObject

/**
 * Opens apps and starts calls right on the phone.
 *
 * Unlike the web app, a real app can open ANY installed app (Camera, Settings,
 * Clock too), find people in the phone's own contacts, and place a call
 * directly (with the "Phone calls" permission) instead of only showing the dialer.
 */
class PhoneActions(private val context: Context) {

    data class Contact(val name: String, val phone: String)

    /**
     * Handles simple commands without the AI ("open WhatsApp", "call Abebe",
     * "ዋትስአፕ ክፈት", "ለአበበ ደውል"). Returns what to say, or null if it isn't one.
     */
    fun tryLocal(said: String): String? {
        val t = said.trim().trimEnd('.', '!', '?', '።').lowercase()
            .replace(Regex("""\s+(please|for me|now)$"""), "")
            .replace(Regex("""^(please|can you|could you)\s+"""), "")

        OPEN_EN.matchEntire(t)?.let { m -> return openByName(m.groupValues[1]) }
        (OPEN_AM_AFTER.matchEntire(t) ?: OPEN_AM_BEFORE.matchEntire(t))?.let { m ->
            return openByName(m.groupValues[1].trim().removeSuffix("ን"))
        }

        CALL_EN.matchEntire(t)?.let { m -> return contactAction("call", m.groupValues[1]) }
        CALL_AM.matchEntire(t)?.let { m -> return contactAction("call", m.groupValues[1]) }
        WHATSAPP_EN.matchEntire(t)?.let { m -> return contactAction("whatsapp", m.groupValues[1]) }
        TEXT_EN.matchEntire(t)?.let { m -> return contactAction("sms", m.groupValues[1]) }
        return null
    }

    /** Runs the actions the assistant sent back (same format as the web app). */
    fun runServerActions(actions: List<JSONObject>) {
        for (a in actions) {
            try {
                when (a.optString("type")) {
                    "call" -> call(a.optString("phone"), a.optString("name"))
                    "sms" -> launch(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + a.optString("phone"))), "Text ${a.optString("name")}")
                    "whatsapp" -> launch(Intent(Intent.ACTION_VIEW, Uri.parse(a.optString("webUrl"))), "WhatsApp ${a.optString("name")}")
                    "open" -> {
                        val name = a.optString("app")
                        val local = findApp(name)
                        if (local != null) launch(local.second, local.first)
                        else launch(parseUrl(a.optString("url")), name)
                    }
                    "pick_contact" -> contactAction(a.optString("then", "call"), a.optString("name"))
                }
            } catch (e: Exception) {
                Log.w(TAG, "Action failed: $a", e)
            }
        }
    }

    private fun openByName(rawName: String): String? {
        val name = (AMHARIC_APPS[rawName.trim()] ?: rawName).trim()
        if (name.isEmpty()) return null
        val found = findApp(name) ?: special(name) ?: return null
        launch(found.second, found.first)
        return "Opening ${found.first}."
    }

    /** Installed app whose name best matches what was said: (label, launch intent). */
    fun findApp(name: String): Pair<String, Intent>? {
        val n = name.lowercase().removeSuffix(" app").trim()
        if (n.length < 2) return null
        val pm = context.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(main, 0)
            .filter { it.activityInfo.packageName != context.packageName }
            .map { it to it.loadLabel(pm).toString() }
        val pick = apps.firstOrNull { it.second.lowercase() == n }
            ?: apps.firstOrNull { it.second.lowercase().replace(" ", "") == n.replace(" ", "") }
            ?: apps.filter { it.second.length >= 3 && it.second.lowercase().startsWith(n) }.minByOrNull { it.second.length }
            ?: apps.filter { it.second.length >= 3 && (it.second.lowercase().contains(n) || n.contains(it.second.lowercase())) }
                .minByOrNull { it.second.length }
            ?: return null
        val info = pick.first.activityInfo
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(info.packageName, info.name)
        return pick.second to intent
    }

    private fun special(n: String): Pair<String, Intent>? = when {
        n.contains("camera") || n == "ካሜራ" -> "Camera" to Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
        n.contains("setting") -> "Settings" to Intent(Settings.ACTION_SETTINGS)
        n.contains("alarm") || n.contains("clock") -> "Clock" to Intent(AlarmClock.ACTION_SHOW_ALARMS)
        n.contains("wifi") || n.contains("wi-fi") -> "Wi-Fi settings" to Intent(Settings.ACTION_WIFI_SETTINGS)
        n.contains("bluetooth") -> "Bluetooth settings" to Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
        else -> null
    }

    private fun contactAction(type: String, rawName: String): String? {
        val target = rawName.trim().removePrefix("my ").removePrefix("to ").trim()
        if (target.isEmpty()) return null
        val contact = if (PHONE_RE.matches(target)) Contact(target, target) else findContact(target) ?: return null
        when (type) {
            "call" -> call(contact.phone, contact.name)
            "sms" -> launch(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + clean(contact.phone))), "Text ${contact.name}")
            "whatsapp" -> launch(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + international(contact.phone))), "WhatsApp ${contact.name}")
            else -> return null
        }
        return when (type) {
            "call" -> "Calling ${contact.name}."
            "sms" -> "Opening a text to ${contact.name}."
            else -> "Opening WhatsApp with ${contact.name}."
        }
    }

    /** Looks the name up in the phone's contacts (needs the Contacts permission). */
    fun findContact(name: String): Contact? {
        if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
        val bare = name.removePrefix("ለ").removePrefix("ወደ").trim()
        val found = mutableListOf<Contact>()
        val cols = arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER)
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI, cols,
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ? OR ${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?",
            arrayOf("%$name%", "%$bare%"), null,
        )?.use { c ->
            while (c.moveToNext() && found.size < 50) {
                val n = c.getString(0) ?: continue
                val p = c.getString(1) ?: continue
                found.add(Contact(n, p))
            }
        }
        if (found.isEmpty()) return null
        val lower = listOf(name.lowercase(), bare.lowercase())
        return found.firstOrNull { it.name.lowercase() in lower }
            ?: found.firstOrNull { c -> c.name.lowercase().split(" ").any { it in lower } }
            ?: found.first()
    }

    private fun call(phone: String, name: String) {
        val uri = Uri.parse("tel:" + clean(phone))
        val canCall = context.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
        launch(Intent(if (canCall) Intent.ACTION_CALL else Intent.ACTION_DIAL, uri), "Call $name")
    }

    private fun parseUrl(url: String): Intent =
        if (url.startsWith("intent:")) Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
        else Intent(Intent.ACTION_VIEW, Uri.parse(url))

    /**
     * Opens an app or screen. Android only lets a background app do this with
     * "Display over other apps" allowed; otherwise a notification to tap is shown.
     */
    fun launch(intent: Intent, label: String) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(context)
        try {
            context.startActivity(intent)
        } catch (e: Exception) {
            Log.w(TAG, "Couldn't open $label", e)
        }
        if (!allowed) notifyTap(intent, label)
    }

    private fun notifyTap(intent: Intent, label: String) {
        val nm = context.getSystemService(NotificationManager::class.java)!!
        val pi = PendingIntent.getActivity(
            context, label.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val n = Notification.Builder(context, Notifications.ACTIONS)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle("Tap to open: $label")
            .setContentText("Allow \"Display over other apps\" in the Assistant app to skip this step.")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        nm.notify(Notifications.ACTION_ID, n)
    }

    companion object {
        private const val TAG = "PhoneActions"
        private val OPEN_EN = Regex("""^(?:open|launch)\s+(?:the\s+|my\s+)?(.+?)(?:\s+app)?$""")
        private val OPEN_AM_AFTER = Regex("""^(.+?)\s*ክፈት(?:ልኝ|ልን)?$""")
        private val OPEN_AM_BEFORE = Regex("""^ክፈት(?:ልኝ)?\s+(.+)$""")
        private val CALL_EN = Regex("""^(?:call|ring|phone|dial)\s+(.+)$""")
        private val CALL_AM = Regex("""^(.+?)\s*(?:ጋ|ጋር)?\s*ደውል(?:ልኝ|ለት|ይ)?$""")
        private val WHATSAPP_EN = Regex("""^(?:whatsapp|message .+ on whatsapp)\s+(.+)$""")
        private val TEXT_EN = Regex("""^(?:text|sms)\s+(.+)$""")
        private val PHONE_RE = Regex("""^\+?[\d\s\-()]{6,}$""")
        private val AMHARIC_APPS = mapOf(
            "ዋትስአፕ" to "whatsapp", "ዋትሳፕ" to "whatsapp", "ዋትስ አፕ" to "whatsapp",
            "ቴሌግራም" to "telegram", "ዩቲዩብ" to "youtube", "ዩትዩብ" to "youtube",
            "ካርታ" to "maps", "ካሜራ" to "camera", "ሴቲንግ" to "settings", "ፌስቡክ" to "facebook",
            "ቲክቶክ" to "tiktok", "ኢንስታግራም" to "instagram", "ሰዓት" to "clock",
        )

        fun clean(phone: String): String {
            val p = phone.trim()
            val digits = p.filter { it.isDigit() }
            return if (p.startsWith("+") || p.startsWith("00")) "+" + digits.removePrefix("00") else digits
        }

        /** Number with country code (Ethiopia 251 by default) for WhatsApp links. */
        fun international(phone: String, cc: String = "251"): String {
            val p = clean(phone)
            return when {
                p.startsWith("+") -> p.substring(1)
                p.startsWith("0") -> cc + p.substring(1)
                p.startsWith(cc) -> p
                p.length <= 9 -> cc + p
                else -> p
            }
        }
    }
}
