package com.mukman.assistant

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/** After a restart or an update, turn listening back on (or ask for one tap). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = Prefs(context)
        if (!prefs.enabled || !prefs.startOnBoot) return
        try {
            ListenService.start(context)
        } catch (e: Exception) {
            // Android 14+ doesn't let apps turn on the microphone by themselves after a restart.
            Log.w("BootReceiver", "Can't start listening without a tap", e)
            ListenService.askToStart(context)
        }
    }
}
