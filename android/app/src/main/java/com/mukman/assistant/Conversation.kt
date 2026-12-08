package com.mukman.assistant

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.concurrent.Executors

/**
 * One spoken conversation: beep, listen, answer out loud, listen again...
 * until you say "stop", stay quiet, or it opens an app for you.
 *
 * Speech-to-text and text-to-speech are Android's own (free). The answer comes
 * from your assistant's /api/chat, so it has the same memory, reminders and tools.
 */
class Conversation(
    private val context: Context,
    private val prefs: Prefs,
    private val onStatus: (String) -> Unit,
    private val onDone: () -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val client = AssistantClient(prefs)
    private val phone = PhoneActions(context)
    private val history = mutableListOf<Pair<String, String>>()
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: (() -> Unit)? = null
    private var utterance = 0
    var active = false
        private set

    init {
        tts = TextToSpeech(context.applicationContext) { status ->
            main.post {
                ttsReady = status == TextToSpeech.SUCCESS
                if (ttsReady) {
                    tts?.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                }
                pendingSpeech?.invoke()
                pendingSpeech = null
            }
        }
    }

    fun start() {
        if (active) return
        active = true
        history.clear()
        beep()
        // Wait for the beep to finish so it isn't heard as speech.
        main.postDelayed({ listen() }, 250)
    }

    fun stop() {
        if (!active) return
        tts?.stop()
        finish()
    }

    private fun listen() {
        if (!active) return
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            say("Speech recognition isn't available. Please install or update the Google app.") { finish() }
            return
        }
        recognizer?.destroy()
        val r = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                val text = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                handle(text)
            }

            override fun onError(error: Int) {
                // Silence or nothing understood: end quietly and go back to waiting for the wake word.
                if (error != SpeechRecognizer.ERROR_NO_MATCH && error != SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    onStatus("Couldn't hear you (error $error)")
                }
                finish()
            }

            override fun onReadyForSpeech(params: Bundle?) = onStatus("Listening…")
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() = onStatus("Thinking…")
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        if (prefs.language.isNotEmpty()) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, prefs.language)
        r.startListening(intent)
    }

    private fun handle(said: String) {
        if (!active) return
        val text = said.trim()
        if (text.isEmpty()) return finish()
        onStatus("You: $text")

        if (STOP.matches(text.lowercase().trim('.', '!', ' '))) {
            say("Okay, bye.") { finish() }
            return
        }

        // "Open WhatsApp", "call Abebe": done on the phone, instantly.
        val local = runCatching { phone.tryLocal(text) }.getOrNull()
        if (local != null) {
            say(local) { finish() }
            return
        }

        onStatus("Thinking…")
        val snapshot = history.toList()
        io.execute {
            val result = runCatching { client.ask(text, snapshot) }
            main.post { onReply(text, result) }
        }
    }

    private fun onReply(said: String, result: Result<String>) {
        if (!active) return
        result.onSuccess { raw ->
            val reply = Replies.parse(raw)
            history.add("user" to said)
            if (reply.text.isNotEmpty()) history.add("assistant" to reply.text)
            if (reply.actions.isNotEmpty()) phone.runServerActions(reply.actions)
            val speech = Replies.forSpeech(reply.text).ifBlank { "Done." }
            onStatus("Assistant: ${reply.text.take(200)}")
            // After opening an app or a call, stop listening so it doesn't hear the call.
            val again = prefs.keepTalking && reply.actions.isEmpty()
            say(speech) { if (again) { beep(); main.postDelayed({ listen() }, 250) } else finish() }
        }.onFailure { e ->
            val msg = if (e is AssistantException) e.message else "I couldn't reach your assistant. Check the internet connection."
            say(msg ?: "Something went wrong.") { finish() }
        }
    }

    /** Speaks [text], then runs [then] once (even if speech fails). */
    private fun say(text: String, then: () -> Unit) {
        var called = false
        val once: () -> Unit = { if (!called) { called = true; then() } }
        val engine = tts
        if (engine == null) return once()
        if (!ttsReady) {
            pendingSpeech = { if (ttsReady) say(text, then) else once() }
            return
        }
        prefs.language.takeIf { it.isNotEmpty() }?.let { tag ->
            val loc = Locale.forLanguageTag(tag)
            if (engine.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) engine.language = loc
        }
        val id = "u${++utterance}"
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { if (utteranceId == id) main.post { once() } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { if (utteranceId == id) main.post { once() } }
            override fun onError(utteranceId: String?, errorCode: Int) { if (utteranceId == id) main.post { once() } }
        })
        engine.speak(text.take(TextToSpeech.getMaxSpeechInputLength() - 1), TextToSpeech.QUEUE_FLUSH, null, id)
        // Safety net in case the speech engine never reports back.
        main.postDelayed({ once() }, 4_000L + text.length * 90L)
    }

    private fun beep() {
        runCatching {
            val tone = ToneGenerator(AudioManager.STREAM_MUSIC, 60)
            tone.startTone(ToneGenerator.TONE_PROP_BEEP, 150)
            main.postDelayed({ tone.release() }, 400)
        }
    }

    private fun finish() {
        if (!active) return
        active = false
        recognizer?.destroy()
        recognizer = null
        onDone()
    }

    fun shutdown() {
        active = false
        recognizer?.destroy()
        recognizer = null
        tts?.shutdown()
        tts = null
        io.shutdownNow()
    }

    companion object {
        private val STOP = Regex("""^(stop|cancel|never ?mind|goodbye|bye|bye bye|that's all|thank you,? that's all|አቁም|በቃ|ቻው)$""")
    }
}
