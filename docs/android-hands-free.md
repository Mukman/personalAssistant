# Talk to your assistant hands-free on Android

> **Want it always listening, like "Hey Siri"?** Install the free Android app instead: it hears a wake word ("Hey Jarvis") with the screen off and while you use other apps. See [android/README.md](../android/README.md). The steps below are for the web app.

Goal: say a few words (or press one button) and start talking to your assistant, like a phone call, without tapping around. Everything here is free.

Your talk link is:

**https://personal-assistant-dusky-delta.vercel.app/talk**

Opening it starts a voice conversation straight away: you speak, it answers out loud, then it listens again. Say **"stop"** or **"goodbye"** to end.

---

## Step 1: Install the app (once)

1. Open the link above in **Chrome** on your phone.
2. Tap **⋮** (top right) and then **Add to Home screen** or **Install app**, then **Install**.
3. Open the app, tap the sound-wave button, and tap **Allow** when it asks for the microphone. Choose **"While using the app"** or **"Allow"** (not "Only this time"), so it never asks again.

Installing matters: once the app is installed, Android opens the talk link inside the app instead of a browser tab.

## Step 2: Make it start talking every time you open it

1. Open the app and tap the sound-wave button.
2. Tick **"Start talking as soon as I open the app"**.

Now just opening the app (from its icon, a shortcut, or by voice) starts the conversation. Untick it any time.

## Step 3: Pick how you want to "call" it

You can set up more than one of these.

### A. By voice: "Hey Google, open Assistant"

Your app is a real installed app, so Google can open it by name. Say:

> **"Hey Google, open _[your app's name]_"**

Use the name shown under the app's icon (for example "Assistant", or the name you set with `ASSISTANT_NAME`). With Step 2 ticked, it starts listening as soon as it opens.

Tip: if the name is a common word (like "Assistant") and Google gets confused, set `ASSISTANT_NAME` in Vercel to something unique (for example "Jarvis"), redeploy, then remove and re-install the app so the icon gets the new name.

**Shorter phrase (optional, Google Assistant):** in the **Google Home** app, go to **Automations → +  → Personal → Add starter → When I say to Google Assistant**, type a phrase like **"call my assistant"**. Then **Add action → Try adding your own** and type **"open _[your app's name]_"**. Save. Now "Hey Google, call my assistant" opens it. (Gemini on newer phones may not run routines yet; the plain "open ..." phrase still works.)

### B. One tap from the home screen

1. Long-press the app's icon.
2. You'll see a **Talk** shortcut. Hold it and drag it onto your home screen.

Tapping that icon starts a conversation immediately, even if Step 2 is off.

### C. A button on the side of the phone (if your phone has it)

- **Samsung:** Settings → Advanced features → **Side button** → Double press → **Open app** → pick your assistant.
- **Pixel:** Settings → System → Gestures → **Quick Tap** → **Open app** → pick your assistant. Then double-tap the back of the phone.

With Step 2 ticked, this gives you a "press and talk" button like a walkie-talkie.

---

## What it can do while you talk

Anything it can do in chat: answer questions, search the web (news, weather, prices), remember things, set one-off and repeating reminders, find places, plan your day, and so on. Ask naturally: "remind me at 6 to call mum", "what's the weather in Nairobi tomorrow?", "remember my passport number expires in May".

It can't control your phone (send SMS, make calls, turn on the torch, open other apps). Web apps aren't allowed to do that. For phone actions, use "Hey Google" directly.

## Honest limits (what isn't free or isn't possible)

- **No wake word while the app is closed.** Android only lets the built-in assistant (Google/Gemini) listen in the background. A web app can only listen while it's open on screen. That's why you say "Hey Google, open ..." first. Once open, the conversation is fully hands-free until you say "stop".
- **No real phone-number call.** Calling a normal phone number and talking to the assistant needs a telephone service like Twilio, which charges per minute and for the number. Not free, so it isn't set up.
- **Screen stays on while talking.** The app keeps your screen awake during a conversation. If you lock the phone or switch apps, the conversation ends.
- **Silent first answer?** On some phones Chrome won't speak until you've touched the screen once. If the first answer appears as text but isn't read out, tap the circle once; after that it talks normally.

## Troubleshooting

- **It keeps asking for the microphone:** Android Settings → Apps → your assistant (or Chrome) → Permissions → Microphone → **Allow only while using the app**.
- **The link opens in a Chrome tab, not the app:** the app isn't installed from that same address. Re-install it from the link in Step 1.
- **It stops listening by itself:** after three silent turns it goes quiet to save battery. Tap the circle to start again.

## Open apps and call people by voice

Say (or type) things like:

- "Open WhatsApp", "open YouTube", "ዋትስአፕ ክፈት"
- "Call Abebe", "ለአበበ ደውል", "call 0911 22 33 44"
- "WhatsApp Abebe" (opens the chat), "text Abebe" (opens an SMS)

Save people first: say "save Abebe as 0911 22 33 44", or open Settings (gear icon) and tap
**Add from my phone contacts**. If you ask to call someone who isn't saved, a button lets you pick
them from your phone's contacts and saves them for next time.

What a web app can and can't do (honest list):

- Android always shows the dialer with the number filled in; you press the green call button yourself.
- If the phone doesn't open the app by itself (phones only allow it right after a tap), a big
  button appears: tap it once.
- Apps that work: WhatsApp, Telegram, YouTube, Google Maps, Chrome, Google, Facebook, Messenger,
  Instagram, TikTok, X, Spotify, Gmail/email, Phone, Messages, Play Store, Drive, LinkedIn, Zoom.
  Any other app opens its Play Store page, where you tap **Open**.
- Camera, Settings, Clock, Calculator and Gallery can't be opened from a website. Use
  "Hey Google, open camera" for those.
- In Telegram the bot can't open apps; it replies with a number or link you can tap.
- WhatsApp links need the country code. Local numbers (starting with 0) get 251 (Ethiopia) by
  default; change it in Settings > "Phone country code" (254 for Kenya).
