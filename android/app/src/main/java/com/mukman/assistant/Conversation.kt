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
import java.util.concurrent.atomic.AtomicBoolean

/**
 * One spoken conversation: beep, listen, answer out loud, listen again...
 * until you say "stop", stay quiet, or it opens an app for you.
 *
 * Speech-to-text and text-to-speech are Android's own (free). The answer is
 * spoken sentence by sentence while it is still being written, and comes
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
    private var ttsFailed = false
    var active = false
        private set

    // Speech queue: sentences are spoken as soon as they arrive.
    private var utterance = 0
    private var lastQueued: String? = null
    private var lastDone: String? = null
    private var speechEnded = false
    private var queuedChars = 0
    private val waiting = mutableListOf<String>()
    private var afterSpeech: (() -> Unit)? = null
    private val safety = Runnable { runAfterSpeech() }

    init {
        tts = TextToSpeech(context.applicationContext) { status ->
            main.post {
                ttsReady = status == TextToSpeech.SUCCESS
                ttsFailed = !ttsReady
                tts?.takeIf { ttsReady }?.let { engine ->
                    engine.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {}
                        override fun onDone(utteranceId: String?) { main.post { utteranceDone(utteranceId) } }
                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) { main.post { utteranceDone(utteranceId) } }
                        override fun onError(utteranceId: String?, errorCode: Int) { main.post { utteranceDone(utteranceId) } }
                    })
                }
                val queued = waiting.toList()
                waiting.clear()
                if (ttsReady) queued.forEach { enqueue(it) }
                if (speechEnded && lastQueued == null) runAfterSpeech()
                else if (speechEnded) main.postDelayed(safety, 4_000L + queuedChars * 90L)
            }
        }
    }

    fun start() {
        if (active) return
        active = true
        history.clear()
        // Wake the server up while you're still talking.
        Thread { client.warmUp() }.start()
        beep()
        // Wait for the beep to finish so it isn't heard as speech.
        main.postDelayed({ listen() }, 250)
    }

    fun stop() {
        if (!active) return
        tts?.stop()
        afterSpeech = null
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
            // Stop listening sooner after you finish talking (some phones ignore this).
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 900L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 700L)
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
        val hadAction = AtomicBoolean(false)
        // After opening an app or a call, stop listening so it doesn't hear the call.
        beginSpeech {
            if (prefs.keepTalking && !hadAction.get()) { beep(); main.postDelayed({ listen() }, 250) } else finish()
        }
        val stream = SentenceStream(
            onSentence = { s -> main.post { if (active) enqueue(Replies.forSpeech(s)) } },
            onAction = { a ->
                hadAction.set(true)
                main.post { if (active) phone.runServerActions(listOf(a)) }
            },
        )
        io.execute {
            val result = runCatching {
                client.ask(text, snapshot) { stream.add(it) }
                stream.end()
            }
            main.post {
                if (!active) return@post
                result.onSuccess {
                    val full = stream.full.toString().trim()
                    history.add("user" to text)
                    if (full.isNotEmpty()) history.add("assistant" to full)
                    onStatus("Assistant: ${full.take(200)}")
                    if (lastQueued == null && waiting.isEmpty()) enqueue(if (hadAction.get()) "Done." else "Sorry, I didn't get an answer.")
                }.onFailure { e ->
                    val msg = if (e is AssistantException) e.message else "I couldn't reach your assistant. Check the internet connection."
                    enqueue(msg ?: "Something went wrong.")
                }
                endSpeech()
            }
        }
    }

    // ---- Speaking ----

    /** Starts a new spoken answer; [then] runs once it has all been said. */
    private fun beginSpeech(then: () -> Unit) {
        tts?.stop()
        main.removeCallbacks(safety)
        waiting.clear()
        lastQueued = null
        lastDone = null
        speechEnded = false
        queuedChars = 0
        afterSpeech = then
    }

    private fun enqueue(text: String) {
        if (text.isBlank()) return
        val engine = tts
        if (!ttsReady || engine == null) {
            if (!ttsFailed) waiting.add(text)
            return
        }
        if (lastQueued == null) {
            prefs.language.takeIf { it.isNotEmpty() }?.let { tag ->
                val loc = Locale.forLanguageTag(tag)
                if (engine.isLanguageAvailable(loc) >= TextToSpeech.LANG_AVAILABLE) engine.language = loc
            }
        }
        val id = "u${++utterance}"
        lastQueued = id
        queuedChars += text.length
        engine.speak(text.take(TextToSpeech.getMaxSpeechInputLength() - 1), TextToSpeech.QUEUE_ADD, null, id)
    }

    /** No more text is coming for this answer. */
    private fun endSpeech() {
        speechEnded = true
        if (waiting.isNotEmpty()) return // waits for the speech engine to start
        if (lastQueued == null || lastQueued == lastDone) return runAfterSpeech()
        // Safety net in case the speech engine never reports back.
        main.postDelayed(safety, 4_000L + queuedChars * 90L)
    }

    private fun utteranceDone(id: String?) {
        lastDone = id
        if (speechEnded && id != null && id == lastQueued) runAfterSpeech()
    }

    private fun runAfterSpeech() {
        main.removeCallbacks(safety)
        val next = afterSpeech
        afterSpeech = null
        next?.invoke()
    }

    /** Says one thing, then runs [then]. */
    private fun say(text: String, then: () -> Unit) {
        beginSpeech(then)
        enqueue(text)
        endSpeech()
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
        afterSpeech = null
        main.removeCallbacks(safety)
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
