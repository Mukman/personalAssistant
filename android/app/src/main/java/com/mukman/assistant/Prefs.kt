package com.mukman.assistant

import android.content.Context

/** Settings, saved on the phone only. */
class Prefs(context: Context) {
    private val p = context.applicationContext.getSharedPreferences("assistant", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = p.getString("server", DEFAULT_SERVER) ?: DEFAULT_SERVER
        set(v) = p.edit().putString("server", v.trim().trimEnd('/').ifBlank { DEFAULT_SERVER }).apply()

    var password: String
        get() = p.getString("password", "") ?: ""
        set(v) = p.edit().putString("password", v.trim()).apply()

    /** One of [WAKE_WORDS] keys. */
    var wakeWord: String
        get() = p.getString("wakeWord", "hey_jarvis") ?: "hey_jarvis"
        set(v) = p.edit().putString("wakeWord", v).apply()

    /** 0 = low (fewer false alarms), 1 = normal, 2 = high (hears you from further away). */
    var sensitivity: Int
        get() = p.getInt("sensitivity", 1)
        set(v) = p.edit().putInt("sensitivity", v).apply()

    val threshold: Float
        get() = when (sensitivity) { 0 -> 0.7f; 2 -> 0.35f; else -> 0.5f }

    /** BCP-47 tag for speech recognition, or "" for the phone's language. */
    var language: String
        get() = p.getString("language", "") ?: ""
        set(v) = p.edit().putString("language", v).apply()

    var keepTalking: Boolean
        get() = p.getBoolean("keepTalking", true)
        set(v) = p.edit().putBoolean("keepTalking", v).apply()

    var startOnBoot: Boolean
        get() = p.getBoolean("startOnBoot", true)
        set(v) = p.edit().putBoolean("startOnBoot", v).apply()

    var pauseOnLowBattery: Boolean
        get() = p.getBoolean("pauseOnLowBattery", true)
        set(v) = p.edit().putBoolean("pauseOnLowBattery", v).apply()

    /** True while the user wants it listening (survives restarts). */
    var enabled: Boolean
        get() = p.getBoolean("enabled", false)
        set(v) = p.edit().putBoolean("enabled", v).apply()

    val wakePhrase: String
        get() = WAKE_WORDS[wakeWord] ?: "your wake word"

    companion object {
        const val DEFAULT_SERVER = "https://personal-assistant-dusky-delta.vercel.app"
        const val CUSTOM = "custom"

        /** Model file (in assets/wakeword) -> what you say. */
        val WAKE_WORDS = linkedMapOf(
            "hey_jarvis" to "Hey Jarvis",
            "alexa" to "Alexa",
            "hey_mycroft" to "Hey Mycroft",
            "hey_rhasspy" to "Hey Rhasspy",
            CUSTOM to "My own wake word (file)",
        )

        val LANGUAGES = linkedMapOf(
            "" to "Phone's language",
            "en-US" to "English",
            "am-ET" to "Amharic (አማርኛ)",
        )
    }
}
