# Personal AI Assistant

Your own AI assistant, in two forms, **100% free**:

1. **A Telegram bot** you can chat with from any phone.
2. **A web app (PWA)** you can install on your phone or computer like a normal app.

Both use the same brain: Google's **Gemini** AI on its free tier. Everything is hosted on **Vercel's free plan**. You don't need a credit card for any step below.

| Piece | Service | Cost |
| --- | --- | --- |
| AI model | Google Gemini (AI Studio free key) | Free |
| Hosting (bot + web app) | Vercel Hobby plan | Free |
| Code | GitHub | Free |
| Long-term bot memory (optional) | Supabase free plan | Free |

---

## Setup (about 15 minutes)

You only do this once. Keep a notes app open to paste the keys you collect.

### Step 1: Get a free Gemini API key

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Click **Create API key**. Copy the key (it starts with `AIza...`).
3. This is your `GEMINI_API_KEY`. Keep it private.

### Step 2: Create your Telegram bot

1. In Telegram, open a chat with **@BotFather** (the one with the blue check mark).
2. Send `/newbot`, then choose a display name and a username ending in `bot` (for example `mukk_helper_bot`).
3. BotFather replies with a **token** like `123456789:AAH...`. This is your `TELEGRAM_BOT_TOKEN`.
4. Make up a **webhook secret**: any long random mix of letters and numbers, for example `myBotSecret_8fK2pQ9xL4`. Use only letters, numbers, `_` and `-`. This is your `TELEGRAM_WEBHOOK_SECRET`.
5. Find your own Telegram user id: open a chat with **@userinfobot** and send any message. It replies with your **Id** (a number). This is your `ALLOWED_TELEGRAM_USER_IDS`, so only you can use your bot (and your free AI quota).

### Step 3: Deploy to Vercel (free)

1. Go to **https://vercel.com/signup** and choose **Continue with GitHub**. Pick the **Hobby** (free) plan.
2. Click **Add New... > Project**, find the `personalAssistant` repository and click **Import**.
3. Open **Environment Variables** on that screen and add these (name on the left, your value on the right):

   | Name | Value |
   | --- | --- |
   | `GEMINI_API_KEY` | your key from Step 1 |
   | `TELEGRAM_BOT_TOKEN` | your token from Step 2 |
   | `TELEGRAM_WEBHOOK_SECRET` | the secret you made up in Step 2 |
   | `ALLOWED_TELEGRAM_USER_IDS` | your user id from Step 2 |
   | `APP_PASSWORD` | a password for the web app (so strangers can't use it) |

4. Click **Deploy** and wait about a minute.
5. When it's done, copy your app's address, for example `https://personal-assistant-abc.vercel.app`.

> Changed a variable later? Go to your project's **Deployments** tab, open the menu on the latest one and click **Redeploy** so the change takes effect.

### Step 4: Connect Telegram to your app

Open this address in your browser, replacing both parts with your own values:

```
https://YOUR-APP.vercel.app/api/telegram/setup?secret=YOUR_TELEGRAM_WEBHOOK_SECRET
```

You should see `"ok": true` and "Your Telegram bot is connected!". Now open your bot in Telegram and send `/start`. 🎉

### Step 5: Install the web app on your phone

1. Open `https://YOUR-APP.vercel.app` on your phone and enter your `APP_PASSWORD`.
2. Install it:
   - **Android (Chrome):** tap **Install app** at the top, or the **⋮** menu > **Add to Home screen / Install app**.
   - **iPhone (Safari):** tap the **Share** button > **Add to Home Screen**.
   - **Computer (Chrome/Edge):** click the install icon at the right end of the address bar.

It now opens full-screen from your home screen like any other app. Your web chats are saved on that device.

---

## Using it

- **Open apps and call people:** say "open WhatsApp" or "call Abebe" in the web app (save contacts with "save Abebe as 0911 22 33 44" or from Settings). See [docs/android-hands-free.md](docs/android-hands-free.md#open-apps-and-call-people-by-voice).

**What it can do (Telegram and web app)**

- **Remember things:** "remember my sister's birthday is 12 March". See them with `/memory` or in the app's ⚙ panel.
- **Reminders:** "remind me to call mum at 6pm". They arrive as Telegram messages, to the minute.
- **Web search:** "what's the weather in Nairobi today?" (uses Gemini's free Google Search, about 500 searches a day).
- **Jobs from Telegram channels:** "use @channelname for jobs, only network and IT jobs", then send `/jobs` (or `/jobs network`, `/jobs all`) or ask "any new jobs?". It reads the latest posts of **public** channels for free through their `t.me/s/name` page, and also accepts job website links. Set the channels and keywords in the ⚙ panel too. With a morning message on, it lists new matching jobs there. After updating, open `/api/telegram/setup?secret=...` once so `/jobs` shows in the bot's menu.
- **Voice, photos and files:** send a voice message, photo, PDF or text file. In the web app use 📎 to attach and 🎤 to speak.
- **Personality:** "call me Mukk and be more casual", or edit it in the ⚙ panel.
- **Repeating reminders:** "remind me every Monday at 8am to plan my week" (daily, weekdays, weekly or monthly).
- **Morning message:** "send me a morning brief at 7:00". Every day it sends today's reminders, the weather and top news.
- **Voice replies:** send the bot a voice message and it answers with a voice note too. Say "always reply with voice" or "stop voice replies" to change it.
- **Always listening on Android ("Hey Jarvis"):** a small free Android app listens for a wake word in the background, even with the screen off, then talks with your assistant, opens any app and calls your contacts. Install steps: **[android/README.md](android/README.md)**.
- **Talk to it like Siri (web app):** tap the sound-wave button next to 📎 to start a hands-free conversation. Speak, it answers out loud, then it listens again. Say "stop" (or "goodbye") or tap × to end. Tap the circle while it's talking to interrupt it. On Android you can also long-press the app icon and pick **Talk**, or open `/talk` (for example `https://your-app.vercel.app/talk`), to start talking straight away. To call it by voice ("Hey Google, open ...") or with a side button, see **[docs/android-hands-free.md](docs/android-hands-free.md)**.
- **Read replies aloud (web app):** tap the speaker button at the top to have every reply spoken, or tap **Listen** under any reply.
- **To-do list:** "add renew my passport to my list for Friday", "what's on my list?", "done with 2". See it with `/tasks` or in the app's ⚙ panel. The morning message mentions what's due.
- **Links and YouTube:** paste any link and ask about it; it opens the page and reads it. For YouTube links it watches the video and summarises it (public videos).
- **Weather:** "will it rain in Addis tomorrow?" gives a live 7-day forecast (free Open-Meteo, no key).
- **Money and maths:** "100 USD in ETB" uses today's exchange rates; sums and percentages use an exact calculator instead of the AI guessing.
- **Long memory of chats:** in Telegram, older messages are folded into a short summary instead of being forgotten, so it remembers what you talked about days ago. `/reset` clears it.
- **Smarter answers:** quick chat goes to the fastest free model; writing, planning, code, documents and long questions go to a stronger free model automatically.
- **Never stuck on "busy":** add a free `GROQ_API_KEY` (see Optional settings) and when Gemini's free limit runs out, a backup AI answers instead, with all the same tools.
- **Phone notifications:** in the web app, open ⚙ and tap **Turn on notifications**, and reminders will pop up on your phone too. (On iPhone, add the app to your Home Screen first.)

**Telegram commands**

- Just type to chat. The bot remembers your recent conversation.
- `/memory` shows what it remembers, `/reminders` shows upcoming reminders, `/tasks` shows your to-do list.
- `/reset` clears the recent conversation (saved memories stay).
- `/myid` shows your Telegram user id.
- `/help` shows the commands.

**Web app**

- Tap a suggestion or type a message. Press Enter to send, Shift+Enter for a new line.
- **New chat** clears the conversation.
- Voice uses your phone or browser's own built-in speech, so it's free and needs no keys. It works best in **Chrome** (Android, computer) and **Safari** (iPhone). Firefox can read replies aloud but can't listen.

> **About "Hey Siri"-style wake words:** a web app can only use the microphone while it is open on screen. Phones don't allow web apps (or Telegram bots) to listen in the background for a wake word, so you open the app (or the **Talk** shortcut, or the `/talk` link) and it starts listening. Tick **"Start talking as soon as I open the app"** on the voice screen to make every launch hands-free. While a hands-free conversation is going, the app keeps your screen on; if you switch apps or lock the phone, the conversation ends.

---

## Optional settings

Add any of these in Vercel (**Settings > Environment Variables**), then redeploy.

| Name | What it does |
| --- | --- |
| `ASSISTANT_NAME` | The assistant's name, shown in the app and used in replies. |
| `ASSISTANT_PERSONA` | Tell it about yourself, e.g. `My name is Mukk. I live in Addis Ababa. Keep answers short.` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Keys for phone notifications. Make them with `npx web-push generate-vapid-keys`. |
| `GROQ_API_KEY` | **Recommended.** A free backup AI for when Gemini's free limit runs out. Get a key at **https://console.groq.com/keys** (sign in with Google, click **Create API Key**, no card). |
| `GROQ_MODEL` | Optional Groq model to try first (default `llama-3.3-70b-versatile`). |
| `OPENROUTER_API_KEY` | Optional second backup from **https://openrouter.ai/keys**. Only free models are used, so it never costs anything. |
| `GEMINI_MODEL` | A Gemini model to try first. Leave it out: by default the app uses fast free models (`gemini-2.5-flash`, then lighter ones if Google is busy). |

### Memory, notes, reminders and your profile (free Supabase)

These features need a free Supabase database:

1. Create a free project at **https://supabase.com** (or reuse one; the tables all start with `assistant_`).
2. Open **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql), replace `CHANGE_ME` with a long random string, and click **Run**.
3. In **Project Settings > API Keys**, copy the **Project URL** and the **publishable** key.
4. In Vercel add `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_DB_SECRET` (your random string) and `CRON_SECRET` (another random string), then redeploy.
5. For reminders, paste [`supabase/cron.sql`](supabase/cron.sql) in the SQL Editor, fill in your app address and `CRON_SECRET`, and run it. It checks for due reminders every minute, for free.

> Free Supabase projects pause after a week without activity. The reminder check keeps it active, but if it ever pauses, open the Supabase dashboard and click **Restore project**.

---

## Free-tier limits to know

- **Gemini free tier** allows a limited number of requests per minute and per day. For one person's everyday use that's plenty. If you hit it, the assistant says so; just wait a minute. Note that Google may use free-tier prompts to improve its products, so avoid sending passwords or very private data.
- **Vercel Hobby** is for personal, non-commercial use, which fits a personal assistant.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Bot doesn't answer at all | Open the `/api/telegram/setup?secret=...` link again and check it says `"ok": true`. |
| Bot says "this is a private assistant" | Send `/myid` to the bot and make sure that number is in `ALLOWED_TELEGRAM_USER_IDS`, then redeploy. |
| "GEMINI_API_KEY setting is missing" | Add the key in Vercel and **redeploy**. |
| "The AI service rejected the request" | Check the Gemini key was pasted fully. If you set `GEMINI_MODEL`, remove it to use the default. |
| Hands-free mode says it can't hear you | Allow the microphone for the app: on Android, Chrome > ⋮ > Settings > Site settings > Microphone; on iPhone, Settings > Safari > Microphone. |
| Replies aren't read aloud on iPhone | Turn off silent mode (the switch on the side) and turn the volume up. |
| Web app keeps asking for a password | It must match `APP_PASSWORD` exactly (it's case-sensitive). |

To see error details: Vercel project > **Logs**.

---

## For developers

- Next.js (App Router) + TypeScript, no other runtime dependencies.
- `lib/assistant.ts` is the shared core: the system prompt and the Gemini call. Both front ends call `ask()`.
- `app/api/telegram/route.ts` is the Telegram webhook (checks Telegram's secret header and the allowed user list).
- `app/api/telegram/setup/route.ts` registers the webhook and the bot's command menu.
- `app/api/chat/route.ts` is the web app's API (protected by `APP_PASSWORD`).
- `app/page.tsx`, `app/manifest.ts` and `public/sw.js` make up the installable PWA.
- `lib/memory.ts` stores bot history in Supabase when configured, otherwise in memory, and folds older messages into a running summary.
- `lib/tools.ts` declares the assistant's tools; `lib/skills.ts` holds the keyless ones (weather, web pages/YouTube, currency, calculator).
- `lib/backup-llm.ts` is the OpenAI-compatible backup (Groq/OpenRouter) used when Gemini is out of quota.
- To-dos and chat summaries are stored in the existing `assistant_settings` table, so no database changes are needed.

Run locally:

```bash
cp .env.example .env.local   # then fill in GEMINI_API_KEY (and APP_PASSWORD if you like)
npm install
npm run dev                  # open http://localhost:3000
```

Telegram webhooks need a public HTTPS address, so test the bot on your Vercel deployment.
