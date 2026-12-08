package com.mukman.assistant

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class AssistantException(message: String) : Exception(message)

/** Talks to the same /api/chat endpoint the web app uses. */
class AssistantClient(private val prefs: Prefs) {

    /** Sends [message] with the recent [history] (role to text) and returns the full reply. */
    fun ask(message: String, history: List<Pair<String, String>>): String {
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
            val body = JSONObject().put("message", message).put("history", hist).toString()
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            if (code == 401) throw AssistantException("The app password is wrong. Open the Assistant app and check it.")
            if (code !in 200..299) {
                val err = runCatching { JSONObject(text).optString("error") }.getOrNull()
                throw AssistantException(err?.ifBlank { null } ?: "The assistant answered with error $code.")
            }
            return text
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        private const val MAX_HISTORY = 12
    }
}

/** A reply split into what to say and the phone actions hidden in it. */
data class Reply(val text: String, val actions: List<JSONObject>)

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
