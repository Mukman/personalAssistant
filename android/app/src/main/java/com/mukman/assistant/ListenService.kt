package com.mukman.assistant

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log

/**
 * Runs in the background (with the notification Android requires), listening
 * for the wake word with openWakeWord. When it hears it, it starts a
 * [Conversation]; when that ends, it goes back to listening.
 */
class ListenService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var prefs: Prefs
    private var detector: WakeWordDetector? = null
    private var detectorKey: String? = null
    private var conversation: Conversation? = null
    private var thread: Thread? = null
    @Volatile private var listening = false
    private var pausedForBattery = false
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        Notifications.createChannels(this)
        conversation = Conversation(this, prefs, { setStatus(it) }, { onConversationDone() })
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                prefs.enabled = false
                Watchdog.cancel(this)
                stopEverything()
                stopSelf()
                return START_NOT_STICKY
            }
        }

        if (!goForeground()) {
            // Android doesn't let a background app turn the microphone on (for
            // example after it was closed or the phone restarted). Bring up an
            // invisible screen for a moment, which is allowed to start it.
            stopSelf()
            val app = applicationContext
            Handler(Looper.getMainLooper()).postDelayed({ revive(app) }, 300)
            return START_NOT_STICKY
        }
        running = true
        Watchdog.schedule(this)
        getSystemService(NotificationManager::class.java)!!.cancel(Notifications.START_ID)

        if (!loadDetector()) {
            setStatus("Choose a wake word file in the app first.")
            if (intent?.action != ACTION_TALK) return START_STICKY
        }

        if (intent?.action == ACTION_TALK) {
            stopListening()
            conversation?.start()
        } else if (conversation?.active != true) {
            // (Re)start so new settings (wake word, sensitivity) take effect.
            stopListening()
            startListening()
        }
        return START_STICKY
    }

    private fun goForeground(): Boolean = try {
        val n = notification("Starting…")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(Notifications.LISTEN_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(Notifications.LISTEN_ID, n)
        }
        true
    } catch (e: Exception) {
        Log.w(TAG, "Couldn't start in the foreground", e)
        false
    }

    private fun loadDetector(): Boolean {
        val key = prefs.wakeWord
        if (detector != null && detectorKey == key) return true
        stopListening()
        detector?.close()
        detector = null
        val model = WakeWordDetector.loadModel(this, key) ?: return false
        return try {
            detector = WakeWordDetector(this, model)
            detectorKey = key
            true
        } catch (e: Exception) {
            Log.e(TAG, "Wake word model failed to load", e)
            setStatus("The wake word file didn't load. Try another one.")
            false
        }
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    private fun startListening() {
        val d = detector ?: return
        if (listening) return
        listening = true
        pausedForBattery = false
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)!!
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "assistant:wakeword")
        }
        wakeLock?.takeIf { !it.isHeld }?.acquire()
        setStatus("Listening for “${prefs.wakePhrase}”")
        d.reset()
        val threshold = prefs.threshold
        thread = Thread({ loop(d, threshold) }, "wakeword").apply { start() }
    }

    @SuppressLint("MissingPermission")
    private fun loop(d: WakeWordDetector, threshold: Float) {
        val minBuf = AudioRecord.getMinBufferSize(
            WakeWordDetector.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
        )
        val record = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, WakeWordDetector.SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf, WakeWordDetector.CHUNK * 2 * 4),
            )
        } catch (e: Exception) {
            Log.e(TAG, "No microphone", e)
            main.post { setStatus("Can't use the microphone. Allow it in the app."); listening = false }
            return
        }
        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            main.post { setStatus("Can't use the microphone. Allow it in the app."); listening = false }
            return
        }
        val buf = ShortArray(WakeWordDetector.CHUNK)
        var lastBatteryCheck = SystemClock.elapsedRealtime()
        var cooldownUntil = 0L
        try {
            record.startRecording()
            while (listening) {
                var got = 0
                while (got < buf.size && listening) {
                    val n = record.read(buf, got, buf.size - got)
                    if (n < 0) throw IllegalStateException("AudioRecord read error $n")
                    got += n
                }
                if (!listening) break
                val score = d.process(buf)
                val now = SystemClock.elapsedRealtime()
                if (score >= threshold && now > cooldownUntil) {
                    cooldownUntil = now + 2_000
                    listening = false
                    main.post { onWakeWord() }
                    break
                }
                if (now - lastBatteryCheck > 60_000) {
                    lastBatteryCheck = now
                    if (prefs.pauseOnLowBattery && batteryLow()) {
                        listening = false
                        main.post { pauseForBattery() }
                        break
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Listening stopped", e)
            listening = false
            main.post { setStatus("Listening stopped: ${e.message}") }
        } finally {
            runCatching { record.stop() }
            record.release()
        }
    }

    private fun stopListening() {
        listening = false
        thread?.let { if (it != Thread.currentThread()) it.join(1_000) }
        thread = null
        wakeLock?.takeIf { it.isHeld }?.release()
    }

    private fun onWakeWord() {
        stopListening()
        conversation?.start()
    }

    private fun onConversationDone() {
        if (running && prefs.enabled) startListening() else if (running) {
            setStatus("Not listening")
            stopSelf()
        }
    }

    private fun pauseForBattery() {
        stopListening()
        pausedForBattery = true
        setStatus("Paused: battery below 15%. Resumes when charging.")
        main.postDelayed({ checkBattery() }, 5 * 60_000L)
    }

    private fun checkBattery() {
        if (!pausedForBattery || !running) return
        if (batteryLow()) main.postDelayed({ checkBattery() }, 5 * 60_000L) else startListening()
    }

    private fun batteryLow(): Boolean {
        val b = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return false
        val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        val plugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
        return !plugged && level >= 0 && level * 100 / scale < 15
    }

    private fun setStatus(text: String) {
        status = text
        if (running) getSystemService(NotificationManager::class.java)!!.notify(Notifications.LISTEN_ID, notification(text))
        sendBroadcast(Intent(ACTION_STATUS).setPackage(packageName))
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val talk = PendingIntent.getService(
            this, 1, Intent(this, ListenService::class.java).setAction(ACTION_TALK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this, 2, Intent(this, ListenService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return Notification.Builder(this, Notifications.LISTENING)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentTitle("Assistant")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, "Talk now", talk).build())
            .addAction(Notification.Action.Builder(null, "Turn off", stop).build())
            .build()
    }

    private fun stopEverything() {
        running = false
        pausedForBattery = false
        main.removeCallbacksAndMessages(null)
        conversation?.stop()
        stopListening()
    }

    /** Swiped away from recent apps: make sure listening comes back if Android stops us. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (prefs.enabled) Watchdog.schedule(this, 2_000)
    }

    override fun onDestroy() {
        stopEverything()
        conversation?.shutdown()
        conversation = null
        detector?.close()
        detector = null
        status = "Not listening"
        sendBroadcast(Intent(ACTION_STATUS).setPackage(packageName))
        super.onDestroy()
    }

    companion object {
        private const val TAG = "ListenService"
        const val ACTION_START = "com.mukman.assistant.START"
        const val ACTION_STOP = "com.mukman.assistant.STOP"
        const val ACTION_TALK = "com.mukman.assistant.TALK"
        const val ACTION_STATUS = "com.mukman.assistant.STATUS"

        @Volatile var running = false
            private set
        @Volatile var status = "Not listening"
            private set

        fun start(context: Context, action: String = ACTION_START) {
            context.startForegroundService(Intent(context, ListenService::class.java).setAction(action))
        }

        fun stop(context: Context) {
            context.startService(Intent(context, ListenService::class.java).setAction(ACTION_STOP))
        }

        /**
         * Turns listening back on from the background. With "Display over other
         * apps" allowed, an invisible screen starts it with no tap; otherwise a
         * notification asks for one tap.
         */
        fun revive(context: Context) {
            if (!Prefs(context).enabled || running) return
            if (android.provider.Settings.canDrawOverlays(context)) {
                try {
                    context.startActivity(
                        Intent(context, WakeUpActivity::class.java).addFlags(
                            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION,
                        ),
                    )
                    return
                } catch (e: Exception) {
                    Log.w(TAG, "Couldn't start the wake-up screen", e)
                }
            }
            askToStart(context)
        }

        /** Notification asking for one tap to turn listening back on. */
        fun askToStart(context: Context) {
            Notifications.createChannels(context)
            val pi = PendingIntent.getActivity(
                context, 3, Intent(context, MainActivity::class.java).setAction(ACTION_START),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val n = Notification.Builder(context, Notifications.ACTIONS)
                .setSmallIcon(R.drawable.ic_mic)
                .setContentTitle("Tap to turn on wake-word listening")
                .setContentText("Android needs one tap after a restart before the assistant can listen.")
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            context.getSystemService(NotificationManager::class.java)!!.notify(Notifications.START_ID, n)
        }
    }
}
