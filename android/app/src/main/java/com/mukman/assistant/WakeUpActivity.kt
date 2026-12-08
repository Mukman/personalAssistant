package com.mukman.assistant

import android.app.Activity
import android.os.Bundle

/**
 * Invisible screen that only turns listening back on, then closes at once.
 * Android lets an app start the microphone only while one of its screens is
 * showing, so this is how it comes back by itself after being closed.
 */
class WakeUpActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            ListenService.start(this)
        } catch (e: Exception) {
            ListenService.askToStart(this)
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
