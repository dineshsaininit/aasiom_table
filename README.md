# Aasiom Table

Team workspace app for **Windows / macOS / Linux desktop** and **Android / iOS**:
group & private chat, shared documents, and one‑click video meetings ("Join the Table")
with screen sharing, live captions, and a permanent, searchable record of every meeting.

```
aasioom_Table/
├─ server/   Node.js API + realtime server (Express, Socket.io, Neon Postgres)
└─ app/      The app (React). Packaged by Electron (desktop) and Capacitor (mobile)
   └─ release/   ← built installers end up here
```

## Features

| Area | What it does |
|---|---|
| **Members** | Admin adds members (name, email, title, role, temp password), resets passwords, promotes to admin, deactivates. New members auto-join **The Table** group chat. |
| **Chat** | The Table (everyone), custom group chats, private 1:1 chats. Live delivery, typing indicators, unread badges, online presence, emoji, file attachments (drag & drop), desktop notifications. |
| **Documents** | Shared library + files shared inside chats (private files stay private to that chat). Search, type filters, grid/list, preview (images, PDF, video, audio, text), download, delete. |
| **Join the Table** | A button on every screen. First person to sit down starts a meeting; everyone else joins with one click. Video, audio, **screen share** (desktop picker for screen/window), raise hand, emoji reactions, in‑meeting chat, highlight moments, live captions, speaking indicator, rename the session. Leave the page and a mini call controller keeps you in the meeting. |
| **Meeting Discussions** | Every meeting is saved with its name: full timeline (spoken transcript, chat, highlights, joins/leaves), **auto-detected action items** (+ manual ones with checkboxes), shared notes, insights (talk share, key topics), attendees, export to .txt. Search across everything that was said. |
| **Extras** | Notice board (admin announcements pop up for everyone), dashboard stats, four green accent themes, keyboard shortcuts in meetings (`M` mic, `V` video, `H` hand). |

## 1. Run the server

```bash
cd server
npm install
npm start
```

`server/.env` is already filled in with your Neon database URL. On the first start it creates all tables
and an admin account:

- **Email:** `admin@aasiom.com`
- **Password:** `Admin@123` → change it right away in *Settings → Password*.

Everyone's app connects to this server, so for real use deploy it somewhere reachable
(Render, Railway, Fly.io, a VPS…) with the same `.env` values, behind **HTTPS**.
For testing on your Wi‑Fi, use your PC's LAN address, e.g. `http://192.168.1.20:4000`.

### Transcription (recommended)

Meetings record chat, highlights and events everywhere. To also transcribe **speech on every device**,
add a Whisper key to `server/.env` and restart:

```
TRANSCRIBE_API_KEY=your_key      # free key: https://console.groq.com/keys
```

Any OpenAI-compatible endpoint works (`TRANSCRIBE_URL`, `TRANSCRIBE_MODEL`). Each person's own microphone
is transcribed, so every line is attributed to the right speaker. Without a key, the app falls back to the
device's built-in speech recognition where it exists (it doesn't in the desktop app or Android WebView).

## 2. Install the apps

Ready-made builds are in `app/release/`:

- **Windows:** `Aasiom Table Setup 1.0.0.exe`
- **Android:** `Aasiom-Table-Android.apk` (debug build — allow "install unknown apps" on the phone)

The apps connect to **https://aasiom-table.onrender.com** out of the box — install, sign in, done.
(The login screen's **Server: …** link lets you point the app elsewhere, e.g. a local test server.)

### Rebuild

```bash
cd app
npm install
npm run dist:win        # Windows installer  → release/
npm run dist:mac        # macOS .dmg (run on a Mac)
npm run dist:linux      # AppImage + .deb
npm run android         # sync + open in Android Studio (Build → Generate Signed Bundle/APK for Play Store)
npm run ios:init && npm run ios   # needs a Mac with Xcode
```

The default server is `DEFAULT_SERVER` in `app/src/lib/api.js` (override per build with `VITE_SERVER_URL` in `app/.env`).

### Develop

```bash
cd server && npm run dev            # API with auto-reload
cd app && npm run desktop:dev       # desktop app with hot reload
cd app && node --env-file=../server/.env scripts/smoke-test.mjs   # end-to-end test (cleans up after itself)
```

## Notes & limits

- **Video calls are peer-to-peer (mesh)** — great up to ~6–8 people. For people on strict corporate/mobile
  networks add a TURN server (`VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` in `app/.env`).
- **Screen sharing** works in the desktop app. Android WebView doesn't allow it; phones can still watch shared screens.
- **Phone notifications** appear while the app is open. Background push notifications would need Firebase (FCM) — not set up yet.
- Documents are stored in Postgres (default limit 25 MB each, `MAX_DOC_MB`). Keep an eye on Neon storage.
- **Security:** the Neon password was shared in chat — rotate it in the Neon console and update `server/.env`.
  Never commit `server/.env` (it's in `.gitignore`).
