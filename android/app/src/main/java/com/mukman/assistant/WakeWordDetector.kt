package com.mukman.assistant

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import java.io.Closeable
import java.nio.FloatBuffer
import kotlin.math.sqrt

/**
 * openWakeWord running on the phone (free, offline, no account).
 *
 * Same pipeline as the Python library: 80 ms of 16 kHz audio -> mel spectrogram
 * (32 bins) -> speech embedding (96 numbers, from the last 76 mel frames) ->
 * wake-word model (last 16 embeddings) -> score 0..1.
 *
 * To save battery, all three models are skipped while the room is quiet.
 */
class WakeWordDetector(context: Context, wakeWordModel: ByteArray) : Closeable {
    private val env = OrtEnvironment.getEnvironment()
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(1)
        setInterOpNumThreads(1)
    }
    private val melSession = env.createSession(asset(context, "melspectrogram.onnx"), options)
    private val embSession = env.createSession(asset(context, "embedding_model.onnx"), options)
    private val wwSession = env.createSession(wakeWordModel, options)
    private val wwInput = wwSession.inputNames.first()

    private val raw = FloatArray(RAW_LEN)
    private val mel = ArrayDeque<FloatArray>()
    private val features = ArrayDeque<FloatArray>()
    private val silentMel: FloatArray
    private val silentFeature: FloatArray
    private var quietChunks = 0
    private var skipping = false

    /** Latest score (for the "test" display). */
    @Volatile var lastScore = 0f
        private set

    init {
        silentMel = melFrames(FloatArray(RAW_LEN))[0]
        repeat(MEL_WINDOW) { mel.addLast(silentMel) }
        silentFeature = embed()
        reset()
    }

    /** Forget recent audio (call after a detection or a pause). */
    fun reset() {
        raw.fill(0f)
        mel.clear()
        repeat(MEL_WINDOW) { mel.addLast(silentMel) }
        features.clear()
        repeat(FEATURE_WINDOW) { features.addLast(silentFeature) }
        quietChunks = 0
        skipping = false
    }

    /** Feed exactly [CHUNK] samples. Returns the wake-word score (0..1). */
    fun process(chunk: ShortArray): Float {
        System.arraycopy(raw, CHUNK, raw, 0, RAW_LEN - CHUNK)
        var sum = 0.0
        for (i in 0 until CHUNK) {
            val s = chunk[i].toFloat()
            raw[RAW_LEN - CHUNK + i] = s
            sum += s * s
        }
        val rms = sqrt(sum / CHUNK)

        // Quiet room: skip the models (the biggest battery saving).
        quietChunks = if (rms < QUIET_RMS) quietChunks + 1 else 0
        if (quietChunks > QUIET_CHUNKS) {
            skipping = true
            lastScore = 0f
            return 0f
        }
        if (skipping) {
            // Sound again: start from a "silence" history, like the real thing.
            skipping = false
            mel.clear(); repeat(MEL_WINDOW) { mel.addLast(silentMel) }
            features.clear(); repeat(FEATURE_WINDOW) { features.addLast(silentFeature) }
        }

        for (row in melFrames(raw)) {
            mel.addLast(row)
            if (mel.size > MEL_WINDOW) mel.removeFirst()
        }
        features.addLast(embed())
        if (features.size > FEATURE_WINDOW) features.removeFirst()
        lastScore = score()
        return lastScore
    }

    private fun melFrames(audio: FloatArray): List<FloatArray> {
        OnnxTensor.createTensor(env, FloatBuffer.wrap(audio), longArrayOf(1, audio.size.toLong())).use { input ->
            melSession.run(mapOf("input" to input)).use { out ->
                @Suppress("UNCHECKED_CAST")
                val v = out[0].value as Array<Array<Array<FloatArray>>>
                return v[0][0].map { frame -> FloatArray(frame.size) { frame[it] / 10f + 2f } }
            }
        }
    }

    private fun embed(): FloatArray {
        val buf = FloatBuffer.allocate(MEL_WINDOW * MEL_BINS)
        for (row in mel) buf.put(row)
        buf.rewind()
        OnnxTensor.createTensor(env, buf, longArrayOf(1, MEL_WINDOW.toLong(), MEL_BINS.toLong(), 1)).use { input ->
            embSession.run(mapOf("input_1" to input)).use { out ->
                @Suppress("UNCHECKED_CAST")
                val v = out[0].value as Array<Array<Array<FloatArray>>>
                return v[0][0][0].copyOf()
            }
        }
    }

    private fun score(): Float {
        val buf = FloatBuffer.allocate(FEATURE_WINDOW * EMBEDDING)
        for (f in features) buf.put(f)
        buf.rewind()
        OnnxTensor.createTensor(env, buf, longArrayOf(1, FEATURE_WINDOW.toLong(), EMBEDDING.toLong())).use { input ->
            wwSession.run(mapOf(wwInput to input)).use { out ->
                @Suppress("UNCHECKED_CAST")
                val v = out[0].value as Array<FloatArray>
                return v[0][0]
            }
        }
    }

    override fun close() {
        wwSession.close()
        embSession.close()
        melSession.close()
        options.close()
    }

    companion object {
        const val SAMPLE_RATE = 16000
        const val CHUNK = 1280 // 80 ms
        private const val RAW_LEN = CHUNK + 160 * 3
        private const val MEL_WINDOW = 76
        private const val MEL_BINS = 32
        private const val FEATURE_WINDOW = 16
        private const val EMBEDDING = 96
        /** Below this loudness (out of 32768) the room counts as quiet. */
        private const val QUIET_RMS = 45.0
        /** ~2 seconds of quiet before the models are paused. */
        private const val QUIET_CHUNKS = 25

        private fun asset(context: Context, name: String): ByteArray =
            context.assets.open("wakeword/$name").use { it.readBytes() }

        /** The chosen wake-word model, or null when "my own" is picked but no file was loaded. */
        fun loadModel(context: Context, key: String): ByteArray? {
            if (key == Prefs.CUSTOM) {
                val f = java.io.File(context.filesDir, "custom_wakeword.onnx")
                return if (f.exists()) f.readBytes() else null
            }
            return asset(context, "$key.onnx")
        }
    }
}
