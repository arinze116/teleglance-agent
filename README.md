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

## Try it (for judges)

No access to the author's accounts or backend is needed. Everything
below runs against the live public deployment:

- **Bot:** https://t.me/teleglancebot
- **App (public link):** https://node1.taild90918.ts.net:10000/

1. Open the bot link and DM **@teleglancebot**. Send `/pair`. The bot
   replies with a 6-digit pairing code (single-use; sessions last
   30 days).
2. Open the app link with your code on the end, like this:
   `https://node1.taild90918.ts.net:10000/#code=123456` (use your own
   code). The app reads the code from the link, pairs to your Telegram,
   and loads your top card. Nothing is typed on the glasses. In a plain
   browser the page is the app shell; on the G2, or in the Even Hub
   simulator pointed at the same link, the card renders on the display.
3. Add **@teleglancebot** to a Telegram group or channel **as an
   admin** (admin status is what lets it read the messages). New
   messages are then ranked automatically: needs-a-reply,
   worth-knowing, or noise, with a reply drafted for the first kind.
4. **Channels auto-reply by default:** a needs-a-reply channel post
   gets its drafted reply posted automatically. **Groups are
   approve-first:** the card appears in the app; first tap arms the
   send, second tap posts the reply from the bot account. Send
   `/auto on` or `/auto off` inside a chat to change that chat's
   setting.

Verified end to end from the public internet on 23 Nov 2026: the app
page and its bundle serve at the link above; a fresh pairing code
claimed at the public API returned a session; and that session loaded
a real pending card (a group message ranked needs-a-reply, with its
drafted reply) from the public API. Unauthenticated calls and bad
codes return 401.

One honest note on the route: the app and API share one public origin
through Tailscale Funnel (port 10000) to a small gateway on the VPS
(`scripts/serve-public.mjs`, PM2 app `teleglance-web`) that serves the
built app and proxies `/api` to the backend, which still binds to
localhost only. The funnel hostname is stable for as long as the VPS
keeps its Tailscale node name; if the node were renamed or the funnel
reconfigured, the link would change and this section would need the
new one.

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
   the drafted reply. Top means top: pending cards are ordered
   needs-a-reply first, then worth-knowing, oldest first inside each rank,
   so the card is the most important unhandled message, not just the
   oldest. An empty queue shows the assistant brief instead:
   how much was filtered as noise and how much you have handled.
4. **Read and write.** Sending is two steps, on purpose: the first tap
   arms the send (the card shows an ARMED state with the reply), and a
   second tap confirms it, and only then does the bot post the drafted
   reply into the original chat. Scroll down peeks at the next card (and
   cancels an armed send); double-tap dismisses. A scroll gesture can arm
   a send but can never confirm one. If a post fails, the card stays on
   screen with its failure recorded; nothing silently vanishes.
5. **Auto-reply for channels.** A channel has no approval thread, so
   channels auto-reply by default: when a channel post is triaged
   needs-a-reply, the bot posts the drafted reply itself, as a channel
   post, and the record is marked auto-sent, never as a human approval.
   Groups and DMs stay approve-first. Any chat can be changed with
   `/auto on` or `/auto off`: in a group, by the chat's owner or a group
   admin; in a channel, by posting the command in the channel (only
   admins can post, so the command is its own proof); from a DM, with
   `/auto <chatId> on` or `off` for chats you own. Auto-reply only ever
   fires for needs-a-reply with a draft: worth-knowing and noise never
   post, and a failed auto-send returns the card to pending for manual
   approval instead of retrying in a loop.
6. **Pairing.** DM the bot, get a 6-digit code, enter it in the app. No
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
  SDK enum's 0 and 3. The app treats `eventType` 1 as arm-only: it can
  start a send but never complete one, so even if a real scroll-up on G2
  hardware produces the same event, scrolling cannot post a reply. The
  gesture mapping must still be re-verified on real hardware. See
  `SIMULATOR-NOTES.md`.
- **Per-user scoping.** Cards are scoped to the paired user who brought
  the bot to a chat: the user who added the bot to a group owns that
  group's cards, and a DM belongs to its user. Another paired user cannot
  see, approve, or dismiss those cards. Rows ingested before ownership
  existed were backfilled where the stored evidence identifies the owner
  unambiguously (`scripts/backfill-chat-owners.mjs`): in the live
  deployment the operator's DM and the "Testing." group are owned, and a
  second paired session gets a 404 on that group's cards. The remaining
  limit: chats where Telegram does not identify who added the bot
  (channels, whose posts carry no user) and seeded test-fixture rows,
  whose sender is not a real paired user, have no recorded owner, and
  their cards are visible to any paired user. In the current deployment
  there is exactly one operator, so this is a design limit stated
  plainly, not a live exposure.
- **Auto-sent replies are marked, not hidden.** An automatic post is
  stored as approved with an `auto_sent` flag (exposed as `autoSent` in
  the card API), so the brief and the history distinguish bot-posted
  approvals from human ones. Turning a channel's auto-reply off returns
  its posts to the same pending queue as everything else.
- **Sessions expire.** A pairing session lasts 30 days, then the app must
  pair again. Pairing codes are single-use, expire in 10 minutes, and are
  generated with a cryptographic random source.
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
   - bot.mjs    intake + pairing codes + posting replies + /auto auto-reply
   - triage.mjs Gemini ranking + draft replies (heuristic fallback)
   - db.mjs     SQLite: users, pairing codes, sessions, messages
   - app.mjs    card API: pair/claim, cards/top, cards/next,
                cards/:id/approve, cards/:id/dismiss, brief
        |
  G2 glasses app (src/main.ts, Even Hub SDK 0.0.14)
   one card, first tap arms the send, second tap sends,
   scroll = next, double-tap = dismiss
```

## How the glasses reach the backend

The backend binds to 127.0.0.1 only, on the host it runs on. The glasses
app is a WebView page that calls the relative path `/api/...`, so
something in front of it must route those calls to the backend:

- **Development and the recorded demo/proofs:** the app runs in the Even
  Hub simulator on the same VPS as the backend. Vite serves the app and
  proxies `/api` to 127.0.0.1:8797 (see `vite.config.ts`). Every proof in
  this repo was produced over that path.
- **The public judges' route (stood up 23 Nov 2026):** the production
  build is served by `scripts/serve-public.mjs` on the VPS, which also
  proxies `/api` to 127.0.0.1:8797, and Tailscale Funnel exposes that
  one origin at https://node1.taild90918.ts.net:10000/ (see "Try it
  (for judges)" above). App and API share the origin, so the relative
  `/api` calls work unchanged and the claim-to-card flow was verified
  from the public internet. A packaged `.ehpk` on real glasses would
  additionally need its origin whitelisted in Even Hub; that hardware
  path remains untested (no G2 hardware is available to the author).
  Nothing in the app contains a host, a key, or a token.

The backend binds to localhost only. Session tokens and pairing codes are
stored SHA-256 hashed; pairing codes are CSPRNG-generated and single-use,
and sessions expire after 30 days. API errors are generic codes; no
internals leak.
The bot token and the Gemini key live only in the server-side `.env`
(gitignored, never committed).

## Run it yourself

Prerequisites: Node 22+, a Telegram bot from BotFather, a Gemini API key.

```bash
cp .env.example .env   # fill in TELEGRAM_BOT_TOKEN and GEMINI_API_KEY
npm install
npm run server         # backend + bot polling on 127.0.0.1:8797
npm run dev            # glasses app dev server (Vite, proxies /api)
npm run test:server    # API, triage, DB, bot, scoping, backfill and auto-reply tests (35)
```

Production on a VPS: run `server/index.mjs` under PM2
(`pm2 start server/index.mjs --name teleglance-backend`), and the
public gateway likewise
(`pm2 start scripts/serve-public.mjs --name teleglance-web`), exposed
through Tailscale Funnel on port 10000.

## Demo

See the demo video linked from the DoraHacks submission. The strongest
proof is the group one, and it is real: on 23 Nov 2026 the author added
`@teleglancebot` to a live group ("Testing."), promoted it to admin, and
posted "Can you confirm the demo session is still on for today?" The
backend ingested it, Gemini ranked it needs-a-reply and drafted the
reply, the card was captured live in the simulator, and approving it
through the real API posted the reply into the group, threaded to the
original message. The production database records that message as
approved with delivery_status sent, and the author's screenshot shows the
bot's threaded reply in the group at 16:48. The same write path was
proven earlier against the author's own Telegram DM.

Channel intake is proven live too: on 23 Nov 2026 the author created a
channel ("Testing"), added the bot as admin, and posted the same
demo-session question. It arrived as a genuine `channel_post`, was ranked
needs-a-reply, and got a draft. When auto-reply shipped later that day,
that pending card became the first live auto-reply proof: the draft was
posted into the channel automatically, and the database records it as
approved with delivery_status sent and the auto-sent flag set, distinct
from every human approval.

## Build log

`BUILD-LOG.md` records each day: what was built, the tests, and the proof.
`SIMULATOR-NOTES.md` documents the simulator's input behaviour in detail.
