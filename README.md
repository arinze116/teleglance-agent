# TeleGlance Agent

**Your Telegram, handled in glances.**

TeleGlance watches the Telegram groups and chats you choose, ranks what
actually needs you, and writes the reply for you. Open the app on your Even
Realities G2 glasses and you see one card: the most important message, why
it matters, and the reply already drafted. One tap sends it. No phone, no
scrolling through 400 unread messages.

> Messages shows you everything. TeleGlance shows you the one thing that
> needs you, with the reply already written.

Built for the **Heads Up: Even Realities Hackathon** (DoraHacks), build
week 23 to 29 Nov 2026. Tracks: **01 Messaging and News (Telegram)** and
**04 AI Assistants and Work**. This repository was created on 22 Nov 2026
for setup only; all application code was built during the build week,
23 to 29 Nov 2026.

## How it works

1. **Intake.** You add `@teleglancebot` to the groups you want watched, or
   forward messages to it in a DM. The bot (Telegram Bot API, long polling)
   stores every message in SQLite on the backend.
2. **Triage.** Each message is ranked once, the moment it arrives, by
   Gemini (`gemini-flash-lite-latest`): `needs-a-reply`, `worth-knowing`,
   or `noise`. For needs-a-reply messages the model also drafts a short
   reply in your voice. Noise never reaches your glasses. If the model is
   briefly unavailable, a built-in heuristic keeps triage running and the
   record says so honestly.
3. **One card.** The G2 app asks the backend for the top card and renders
   it inside the 576x288 display budget: sender, chat, message, rank, and
   the drafted reply. An empty queue shows the assistant brief instead:
   how much was filtered as noise and how much you have handled.
4. **Read and write.** Tap (or an R1 ring press) approves: the bot posts
   the drafted reply into the original chat. Scroll down peeks at the next
   card; double-tap dismisses. If a post fails, the card stays on screen
   with its failure recorded; nothing silently vanishes.
5. **Pairing.** DM the bot, get a 6-digit code, enter it in the app. No
   Google sign-in (impossible in the G2 WebView) and no keys in the app.

## Honest limits

- **Replies post from the bot account**, clearly attributed to
  `@teleglancebot`, not from your personal account. That is a Telegram Bot
  API limit, not a bug, and the demo shows it as it is.
- **Foreground only.** G2 apps cannot push or run in the background. The
  pitch is "open the app and everything is already triaged", never
  "the glasses alert you".
- **Display budget.** 576x288 monochrome, roughly 420 characters of text
  per card. Cards are designed to that budget.
- **Group privacy mode.** For the bot to see all group messages, make it
  a group admin or turn off privacy mode in BotFather.
- **Simulator quirk.** In evenhub-simulator 0.9.5 a tap arrives as
  `eventType` 1 (documented as scroll-top) and double-tap as 2, not the
  SDK enum's 0 and 3. The app handles both mappings. This must be
  re-verified on real G2 hardware: a real scroll-up must not count as a
  tap. See `SIMULATOR-NOTES.md`.
- The SDK exposes no long-press event, so dismiss lives on double-tap.
- Voice replies (Whisper) were cut at the feature freeze: the tap path
  was prioritised, per the build plan's quality-over-speed rule.

## Architecture

```
Telegram groups/DMs
        |
   @teleglancebot  (Bot API long polling)
        |
  Node.js backend (this repo, server/)
   - bot.mjs    intake + pairing codes + posting replies
   - triage.mjs Gemini ranking + draft replies (heuristic fallback)
   - db.mjs     SQLite: users, pairing codes, sessions, messages
   - app.mjs    card API: pair/claim, cards/top, cards/next,
                cards/:id/approve, cards/:id/dismiss, brief
        |
  G2 glasses app (src/main.ts, Even Hub SDK 0.0.14)
   one card, tap = send, scroll = next, double-tap = dismiss
```

The backend binds to localhost only. Session tokens and pairing codes are
stored SHA-256 hashed. API errors are generic codes; no internals leak.
The bot token and the Gemini key live only in the server-side `.env`
(gitignored, never committed).

## Run it yourself

Prerequisites: Node 22+, a Telegram bot from BotFather, a Gemini API key.

```bash
cp .env.example .env   # fill in TELEGRAM_BOT_TOKEN and GEMINI_API_KEY
npm install
npm run server         # backend + bot polling on 127.0.0.1:8797
npm run dev            # glasses app dev server (Vite, proxies /api)
npm run test:server    # API + triage tests (13)
```

Production on a VPS: run `server/index.mjs` under PM2
(`pm2 start server/index.mjs --name teleglance-backend`).

## Demo

See the demo video linked from the DoraHacks submission. It shows a real
message arriving in a test group, the live Gemini ranking, the card on the
(simulated) glasses with its drafted reply, one tap, and the reply landing
in the chat from the bot. The end-to-end write path was also proven
against the author's own Telegram DM: approving the card posted the
drafted reply there, with Telegram's delivery recorded in the database.

## Build log

`BUILD-LOG.md` records each day: what was built, the tests, and the proof.
`SIMULATOR-NOTES.md` documents the simulator's input behaviour in detail.
