package com.mukman.assistant

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context

object Notifications {
    const val LISTENING = "listening"
    const val ACTIONS = "actions"
    const val LISTEN_ID = 1
    const val ACTION_ID = 2
    const val START_ID = 3

    fun createChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)!!
        nm.createNotificationChannel(
            NotificationChannel(LISTENING, "Listening for the wake word", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while the assistant listens. Android requires it."
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(ACTIONS, "Things to tap", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Apps or calls to open, and asking to turn listening back on."
            },
        )
    }
}
