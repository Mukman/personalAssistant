package com.mukman.assistant

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class AssistantException(message: String) : Exception(message)

/** Talks to the same /api/chat endpoint the web app uses. */
class AssistantClient(private val prefs: Prefs) {

    /**
     * Sends [message] with the recent [history] (role to text). [onText] gets
     * the reply piece by piece as the assistant writes it (on this thread).
     */
    fun ask(message: String, history: List<Pair<String, String>>, onText: (String) -> Unit) {
        val conn = URL(prefs.serverUrl + "/api/chat").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 90_000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            if (prefs.password.isNotEmpty()) conn.setRequestProperty("x-app-password", prefs.password)

            val hist = JSONArray()
            for ((role, content) in history.takeLast(MAX_HISTORY)) {
                hist.put(JSONObject().put("role", role).put("content", content))
            }
            // voice = short, spoken-style answers (faster to write and to say).
            val body = JSONObject().put("message", message).put("history", hist).put("voice", true).toString()
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }

            val code = conn.responseCode
            if (code !in 200..299) {
                val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                if (code == 401) throw AssistantException("The app password is wrong. Open the Assistant app and check it.")
                val err = runCatching { JSONObject(text).optString("error") }.getOrNull()
                throw AssistantException(err?.ifBlank { null } ?: "The assistant answered with error $code.")
            }
            conn.inputStream.reader(Charsets.UTF_8).use { reader ->
                val buf = CharArray(512)
                while (true) {
                    val n = reader.read(buf)
                    if (n < 0) break
                    if (n > 0) onText(String(buf, 0, n))
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    /** Wakes the server up (and opens the connection) while you're still speaking. */
    fun warmUp() {
        runCatching {
            val conn = URL(prefs.serverUrl + "/api/chat").openConnection() as HttpURLConnection
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            if (prefs.password.isNotEmpty()) conn.setRequestProperty("x-app-password", prefs.password)
            conn.inputStream.use { it.readBytes() }
        }
    }

    companion object {
        private const val MAX_HISTORY = 12
    }
}

/** A reply split into what to say and the phone actions hidden in it. */
data class Reply(val text: String, val actions: List<JSONObject>)

/**
 * Cuts a streaming reply into sentences that can be spoken right away, and
 * pulls out the phone actions as soon as they are complete.
 */
class SentenceStream(
    private val onSentence: (String) -> Unit,
    private val onAction: (JSONObject) -> Unit,
) {
    private val pending = StringBuilder()
    val full = StringBuilder()

    fun add(piece: String) {
        pending.append(piece.replace("\u2063", ""))
        drain(false)
    }

    fun end() = drain(true)

    private fun drain(final: Boolean) {
        // Complete action markers first.
        while (true) {
            val start = pending.indexOf("[[action ")
            if (start < 0) break
            val close = pending.indexOf("]]", start)
            if (close < 0) break
            runCatching { onAction(JSONObject(pending.substring(start + 9, close))) }
            pending.delete(start, close + 2)
        }
        // Don't speak a half-received marker.
        val markerStart = pending.indexOf("[[").let { if (it < 0) pending.length else it }
        val safe = if (final) pending.length else markerStart
        var cut = -1
        if (final) cut = safe
        else {
            for (i in 0 until safe) {
                val c = pending[i]
                val endOfSentence = (c == '.' || c == '!' || c == '?' || c == '።' || c == '\n') &&
                    (i + 1 < pending.length && pending[i + 1].isWhitespace())
                if (endOfSentence && i >= MIN_CHARS) cut = i + 1
            }
        }
        if (cut <= 0) return
        val sentence = pending.substring(0, cut)
        pending.delete(0, cut)
        full.append(sentence)
        if (sentence.isNotBlank()) onSentence(sentence)
    }

    companion object {
        /** Don't speak tiny fragments on their own. */
        private const val MIN_CHARS = 12
    }
}

object Replies {
    private const val OPEN = "[[action "
    private const val CLOSE = "]]"

    fun parse(raw: String): Reply {
        val s = raw.replace("⁣", "")
        val actions = mutableListOf<JSONObject>()
        val out = StringBuilder()
        var i = 0
        while (true) {
            val start = s.indexOf(OPEN, i)
            if (start < 0) { out.append(s.substring(i)); break }
            out.append(s, i, start)
            val end = s.indexOf(CLOSE, start)
            if (end < 0) break
            runCatching { actions.add(JSONObject(s.substring(start + OPEN.length, end))) }
            i = end + CLOSE.length
        }
        return Reply(out.toString().trim(), actions)
    }

    /** Text that sounds right when read aloud (no markdown, no long links). */
    fun forSpeech(text: String): String = text
        .replace(Regex("""\[([^\]]+)]\((https?://[^)]+)\)"""), "$1")
        .replace(Regex("""https?://\S+"""), "a link")
        .replace(Regex("""[*_`#>|~]+"""), "")
        .replace(Regex("""^\s*[-•]\s+""", RegexOption.MULTILINE), "")
        .replace(Regex("""\n{2,}"""), ". ")
        .replace('\n', ' ')
        .replace(Regex("""\s{2,}"""), " ")
        .trim()
}
