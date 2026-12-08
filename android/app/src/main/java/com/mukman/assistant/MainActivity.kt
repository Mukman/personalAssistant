package com.mukman.assistant

import android.Manifest
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import java.io.File

/** The settings screen: turn listening on/off, permissions, and options. */
class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private lateinit var status: TextView
    private lateinit var toggle: Button
    private lateinit var server: EditText
    private lateinit var password: EditText
    private lateinit var wakeWord: Spinner
    private val permissionRows = mutableListOf<Pair<Button, () -> Boolean>>()

    private val statusReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = refresh()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        Notifications.createChannels(this)
        setContentView(buildUi())
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent?.action == ListenService.ACTION_START) startListening()
    }

    override fun onResume() {
        super.onResume()
        val filter = IntentFilter(ListenService.ACTION_STATUS)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(statusReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(statusReceiver, filter)
        }
        refresh()
    }

    override fun onPause() {
        super.onPause()
        unregisterReceiver(statusReceiver)
        saveTexts()
    }

    // ---- UI ----

    private fun buildUi(): View {
        val pad = dp(16)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad * 2)
        }

        status = TextView(this).apply { textSize = 16f; setPadding(0, 0, 0, dp(8)) }
        root.addView(status)

        toggle = Button(this).apply { setOnClickListener { if (ListenService.running) stopListening() else startListening() } }
        root.addView(toggle, matchWidth())
        root.addView(Button(this).apply {
            text = "Talk now (no wake word)"
            setOnClickListener { saveTexts(); withMic { ListenService.start(this@MainActivity, ListenService.ACTION_TALK) } }
        }, matchWidth())

        root.addView(heading("1. Allow these (once)"))
        permissionRow(root, "Microphone and notifications (needed)", ::hasMic) { requestBasics() }
        permissionRow(root, "Contacts and phone calls (to call people by name)", ::hasContacts) {
            requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS, Manifest.permission.CALL_PHONE), REQ_CONTACTS)
        }
        permissionRow(root, "Display over other apps (to open apps, and to turn back on by itself)", ::hasOverlay) {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        permissionRow(root, "Battery: Unrestricted (keeps listening with the screen off)", ::hasBattery) {
            @Suppress("BatteryLife")
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }

        root.addView(heading("2. Your assistant"))
        root.addView(label("Assistant address"))
        server = EditText(this).apply {
            setText(prefs.serverUrl)
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
        }
        root.addView(server, matchWidth())
        root.addView(label("App password (the same one as the web app)"))
        password = EditText(this).apply {
            setText(prefs.password)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine = true
        }
        root.addView(password, matchWidth())

        root.addView(heading("3. Wake word"))
        val keys = Prefs.WAKE_WORDS.keys.toList()
        wakeWord = spinner(Prefs.WAKE_WORDS.values.toList(), keys.indexOf(prefs.wakeWord).coerceAtLeast(0)) { i ->
            if (keys[i] != prefs.wakeWord) {
                prefs.wakeWord = keys[i]
                if (keys[i] == Prefs.CUSTOM && !customFile().exists()) pickCustomFile() else restartIfRunning()
            }
        }
        root.addView(wakeWord, matchWidth())
        root.addView(Button(this).apply {
            text = "Load my own wake word file (.onnx)"
            setOnClickListener { pickCustomFile() }
        }, matchWidth())

        root.addView(label("Sensitivity"))
        root.addView(spinner(listOf("Low (fewer false alarms)", "Normal", "High (hears you from further away)"), prefs.sensitivity) { i ->
            if (i != prefs.sensitivity) { prefs.sensitivity = i; restartIfRunning() }
        }, matchWidth())

        root.addView(label("Language you speak"))
        val langs = Prefs.LANGUAGES.keys.toList()
        root.addView(spinner(Prefs.LANGUAGES.values.toList(), langs.indexOf(prefs.language).coerceAtLeast(0)) { i ->
            prefs.language = langs[i]
        }, matchWidth())

        root.addView(heading("4. Options"))
        root.addView(check("Keep listening after each answer (say \"stop\" to end)", prefs.keepTalking) { prefs.keepTalking = it })
        root.addView(check("Turn on again after the phone restarts", prefs.startOnBoot) { prefs.startOnBoot = it })
        root.addView(check("Pause when battery is below 15%", prefs.pauseOnLowBattery) { prefs.pauseOnLowBattery = it })

        root.addView(TextView(this).apply {
            setPadding(0, dp(16), 0, 0)
            text = "Everything here is free. The wake word is heard on the phone itself (openWakeWord); " +
                "nothing is sent anywhere until after you say it. Listening all the time uses some battery."
        })

        return ScrollView(this).apply { addView(root) }
    }

    private fun refresh() {
        status.text = if (ListenService.running) ListenService.status else "Not listening"
        toggle.text = if (ListenService.running) "Turn off listening" else "Start listening for “${prefs.wakePhrase}”"
        for ((button, granted) in permissionRows) {
            val ok = granted()
            button.text = (if (ok) "✓ " else "○ ") + button.tag
            button.isEnabled = !ok
        }
    }

    // ---- Actions ----

    private fun startListening() {
        saveTexts()
        withMic {
            if (prefs.wakeWord == Prefs.CUSTOM && !customFile().exists()) {
                toast("Load your wake word file first, or pick another wake word.")
                return@withMic
            }
            prefs.enabled = true
            ListenService.start(this)
            status.postDelayed({ refresh() }, 500)
        }
    }

    private fun stopListening() {
        prefs.enabled = false
        ListenService.stop(this)
        status.postDelayed({ refresh() }, 500)
    }

    private fun restartIfRunning() {
        if (ListenService.running) ListenService.start(this)
        refresh()
    }

    private var afterMic: (() -> Unit)? = null

    private fun withMic(then: () -> Unit) {
        if (hasMic()) then() else { afterMic = then; requestBasics() }
    }

    private fun requestBasics() {
        val perms = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) perms.add(Manifest.permission.POST_NOTIFICATIONS)
        requestPermissions(perms.toTypedArray(), REQ_MIC)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_MIC) {
            if (hasMic()) afterMic?.invoke() else toast("The assistant can't hear you without the microphone.")
            afterMic = null
        }
        refresh()
    }

    private fun customFile() = File(filesDir, "custom_wakeword.onnx")

    private fun pickCustomFile() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        @Suppress("DEPRECATION")
        startActivityForResult(intent, REQ_FILE)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILE || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        try {
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return
            // Check that it really is a wake-word model before saving it.
            WakeWordDetector(this, bytes).close()
            customFile().writeBytes(bytes)
            prefs.wakeWord = Prefs.CUSTOM
            wakeWord.setSelection(Prefs.WAKE_WORDS.keys.indexOf(Prefs.CUSTOM))
            toast("Your wake word is loaded.")
            restartIfRunning()
        } catch (e: Exception) {
            toast("That file isn't an openWakeWord .onnx model.")
        }
    }

    private fun saveTexts() {
        if (!::server.isInitialized) return
        prefs.serverUrl = server.text.toString()
        prefs.password = password.text.toString()
    }

    // ---- Permission checks ----

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    private fun hasMic() = granted(Manifest.permission.RECORD_AUDIO)
    private fun hasContacts() = granted(Manifest.permission.READ_CONTACTS) && granted(Manifest.permission.CALL_PHONE)
    private fun hasOverlay() = Settings.canDrawOverlays(this)
    private fun hasBattery() = getSystemService(PowerManager::class.java)!!.isIgnoringBatteryOptimizations(packageName)

    // ---- Small UI helpers ----

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun matchWidth() = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    private fun heading(text: String) = TextView(this).apply {
        this.text = text
        textSize = 18f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(20), 0, dp(4))
    }

    private fun label(text: String) = TextView(this).apply {
        this.text = text
        setPadding(0, dp(8), 0, 0)
    }

    private fun permissionRow(root: LinearLayout, text: String, granted: () -> Boolean, ask: () -> Unit) {
        val b = Button(this).apply {
            tag = text
            isAllCaps = false
            setOnClickListener { ask() }
        }
        permissionRows.add(b to granted)
        root.addView(b, matchWidth())
    }

    private fun check(text: String, value: Boolean, onChange: (Boolean) -> Unit) = CheckBox(this).apply {
        this.text = text
        isChecked = value
        setOnCheckedChangeListener { _, v -> onChange(v) }
    }

    private fun spinner(items: List<String>, selected: Int, onPick: (Int) -> Unit) = Spinner(this).apply {
        adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, items)
        setSelection(selected, false)
        onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) = onPick(position)
            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    companion object {
        private const val REQ_MIC = 1
        private const val REQ_CONTACTS = 2
        private const val REQ_FILE = 3
    }
}
