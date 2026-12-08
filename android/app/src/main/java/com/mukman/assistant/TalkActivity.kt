package com.mukman.assistant

import android.app.Activity
import android.os.Bundle

/** Invisible screen that starts a conversation right away, then closes. */
class TalkActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            ListenService.start(this, ListenService.ACTION_TALK)
        } else {
            startActivity(android.content.Intent(this, MainActivity::class.java))
        }
        finish()
    }
}
