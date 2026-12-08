package com.mukman.assistant

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** Quick Settings tile (swipe down from the top) to turn listening on and off. */
class ListenTile : TileService() {
    override fun onStartListening() = refresh()

    override fun onClick() {
        val prefs = Prefs(this)
        if (ListenService.running) {
            prefs.enabled = false
            ListenService.stop(this)
        } else {
            prefs.enabled = true
            // Starting the microphone needs the app in front, so open it briefly.
            val intent = Intent(this, MainActivity::class.java)
                .setAction(ListenService.ACTION_START)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (Build.VERSION.SDK_INT >= 34) {
                startActivityAndCollapse(
                    PendingIntent.getActivity(this, 4, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
                )
            } else {
                @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
                startActivityAndCollapse(intent)
            }
        }
        refresh()
    }

    private fun refresh() {
        val tile = qsTile ?: return
        tile.state = if (ListenService.running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }
}
