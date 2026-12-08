# Assistant for Android: always listening, like "Hey Siri"

A small Android app that listens in the background for a wake word (default
**"Hey Jarvis"**), then talks with your assistant: you speak, it answers out
loud, and keeps listening until you say **"stop"** or go quiet. It works with
the screen off and while you use other apps.

It uses the same assistant as the web app and Telegram bot (same memory,
reminders, to-dos, jobs, web search). Everything is free.

## What it can do

- **Wake word, hands-free**: say "Hey Jarvis" (or Alexa, Hey Mycroft, Hey Rhasspy, or your own word).
- **Talk**: ask anything; the answer is spoken sentence by sentence while it's still being written, and kept short for voice. Follow-up questions work without the wake word.
- **Open any app**: "open WhatsApp", "open Camera", "open Settings", "ዋትስአፕ ክፈት".
  Unlike the web app, this can open *every* installed app.
- **Call people from your phone's contacts**: "call Abebe", "ለአበበ ደውል". With the
  "Phone calls" permission it really places the call (no extra tap).
  Also "text Sara" and "WhatsApp Abebe".
- **Talk now** without the wake word: the "Talk to assistant" icon, the notification's
  "Talk now" button, or a side button / "Hey Google, open Talk to assistant".
- **Quick Settings tile**: swipe down from the top, edit tiles, add **Wake word** to switch listening on/off.

## Get it on your phone (free)

1. On your phone, open **https://github.com/Mukman/personalAssistant/releases/tag/android-latest**
   in Chrome and tap **Assistant.apk** to download it.
2. Open the downloaded file. Android will say it's blocked: tap **Settings**, turn on
   **Allow from this source** for Chrome, go back, and tap **Install**.
   (If Play Protect warns about an unknown app, tap **More details → Install anyway**.
   That's normal for apps that aren't from the Play Store.)
3. Open **Assistant** and do section **1. Allow these** from top to bottom:
   - **Microphone and notifications**: tap, then **While using the app** and **Allow**.
   - **Contacts and phone calls**: tap **Allow** twice.
   - **Display over other apps**: find **Assistant** in the list and switch it on. Without
     this, Android won't let it open apps for you while it's in the background (you'd get a
     notification to tap instead).
   - **Battery: Unrestricted**: tap **Allow**. Without this, Android may stop it after a while.
4. In **2. Your assistant**, type your **app password** (the same as the web app).
   The address is already filled in.
5. Tap **Start listening**. A small "Assistant · Listening for Hey Jarvis" notification
   stays at the top: Android requires it for any app that uses the microphone in the background.
6. Say **"Hey Jarvis"**, wait for the beep, and talk.

**Samsung phones** also need: Settings → Battery → Background usage limits → **Never auto
sleeping apps** → add Assistant. **Xiaomi/Tecno/Infinix/Oppo** phones: in the app's info
page, turn on **Autostart** and set battery to **No restrictions**. Otherwise these phones
stop background apps no matter what. See https://dontkillmyapp.com for your phone.

### After you close the app or restart the phone

Android doesn't let an app turn the microphone back on from the background. With
**Display over other apps** allowed, the app gets around this by itself: if the phone stops
it (for example when you swipe it away from recent apps, or after a restart), it flashes an
invisible screen for a moment and starts listening again, with no tap. It also checks every
15 minutes. Without that permission you get a notification
**"Tap to turn on wake-word listening"** instead.

### Updating

New versions appear on the same release page. Download and install the new APK. If Android
says **"App not installed"** or "conflicts with an existing package", uninstall the old
Assistant first (you'll need to type the password again). To avoid that, see
"Optional: fixed signing key" below.

## Battery and limits (honest version)

- **Battery**: listening all day costs battery, like any always-on wake word (Google's own
  "Hey Google" uses a special low-power chip that normal apps can't use). The app saves
  battery by skipping the wake-word work whenever the room is quiet, and pauses itself below
  15% battery until you charge (you can switch that off). Expect a noticeable but not huge
  drain; check **Settings → Battery** after a day to see the real number for your phone.
- **Accuracy**: it can miss you sometimes or wake up by mistake. Change **Sensitivity**
  (Low = fewer false alarms, High = hears you from further away).
- **The pre-made wake words are English** ("Hey Jarvis", "Alexa", ...). Your questions
  can be in English or Amharic: pick **Language you speak**. Amharic speech recognition and
  speech output depend on your phone's Google app and voices.
- **Locked phone**: it can listen and answer with the screen locked, but opening apps or
  calls may wait until you unlock.
- **Needs internet** for answers (the wake word itself works offline and nothing is sent
  anywhere until you've said it).
- When another app uses the microphone (a call, a voice note), the wake word can't be heard
  until it's done.
- The pre-made wake-word models are free for personal, non-commercial use (CC BY-NC-SA 4.0).

## Make your own wake word (free, optional)

You can train a wake word like **"Hey Mukk"** for free in your browser:

1. Open the openWakeWord training notebook in Google Colab:
   https://colab.research.google.com/drive/1q1oe2zOyZp7UsB3jJiQ1IFn8z5YfjwEb
2. Type your phrase, run all the cells (about an hour; Colab is free), and download the
   **.onnx** file it makes.
3. In the app: **3. Wake word → Load my own wake word file (.onnx)** and pick the file.

## How it works (for developers)

- `WakeWordDetector.kt`: openWakeWord in ONNX Runtime (16 kHz audio → mel spectrogram →
  speech embedding → wake-word model), the same pipeline as the Python library.
- `ListenService.kt`: foreground service (`microphone` type) that reads the microphone in
  80 ms chunks and starts a `Conversation` when the wake word is heard.
- `Conversation.kt`: Android's free SpeechRecognizer and TextToSpeech, sending what you
  said to `POST /api/chat` (header `x-app-password`), and doing any phone actions in the reply.
- `PhoneActions.kt`: "open …" and "call …" handled on the phone with no AI.
- The wake-word models are downloaded at build time (see `app/build.gradle.kts`).

Build locally with Android Studio (open the `android` folder) or `./gradlew assembleRelease`.
GitHub Actions builds it on every change (`.github/workflows/android.yml`).

### Optional: fixed signing key

So that new versions install over the old one, add two repository secrets
(GitHub → Settings → Secrets and variables → Actions → New repository secret):

- `ANDROID_KEYSTORE_PASSWORD`: a password you make up.
- `ANDROID_KEYSTORE_BASE64`: a keystore made with that password, as base64. On any computer with Java:
  `keytool -genkeypair -keystore assistant.jks -alias assistant -keyalg RSA -validity 10000 -dname CN=Assistant`
  then `base64 -w0 assistant.jks` (macOS: `base64 -i assistant.jks`) and paste the output.

Uninstall the old app once after adding them; from then on, updates install normally.
