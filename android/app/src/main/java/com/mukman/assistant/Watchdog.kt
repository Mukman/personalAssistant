package com.mukman.assistant

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock

/**
 * Checks every 15 minutes (and right after the app is swiped away) that
 * listening is still on, and turns it back on if the phone stopped it.
 */
class Watchdog : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = Prefs(context)
        if (!prefs.enabled) return
        if (!ListenService.running) ListenService.revive(context)
        schedule(context)
    }

    companion object {
        private const val EVERY = 15 * 60_000L

        private fun pending(context: Context) = PendingIntent.getBroadcast(
            context, 10, Intent(context, Watchdog::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        fun schedule(context: Context, delay: Long = EVERY) {
            val am = context.getSystemService(AlarmManager::class.java)!!
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delay, pending(context))
        }

        fun cancel(context: Context) {
            context.getSystemService(AlarmManager::class.java)!!.cancel(pending(context))
        }
    }
}
