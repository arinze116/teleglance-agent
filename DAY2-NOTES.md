# Day 2 notes (23 Nov 2026, built a day ahead of the roadmap)

## What was built

- `server/` (Node 22, no runtime dependencies; uses the built-in
  `node:sqlite`):
  - `bot.mjs`: Telegram long-polling intake for @teleglancebot.
    Group/channel messages are stored; a private DM with `/start` or
    `/pair` replies with a 6-digit pairing code (10-minute expiry,
    single use); any other DM is saved as a watched message.
  - `db.mjs`: SQLite store (`data/teleglance.sqlite`, gitignored):
    users, pairing codes (stored hashed), sessions (stored hashed),
    messages with status pending/approved/dismissed, and a kv table
    holding the Telegram update offset.
  - `app.mjs`: card API on 127.0.0.1:8787 (localhost only):
    `POST /api/pair/claim` (rate-limited, 30 attempts / 10 min / IP),
    `GET /api/cards/top`, `GET /api/cards/next?after=<id>`,
    `POST /api/cards/:id/approve`, `POST /api/cards/:id/dismiss`.
    All card endpoints require the session token from pairing.
    Errors are generic codes; no internals leak.
  - `index.mjs`: entry point; reads the bot token from the repo `.env`
    (chmod 600, gitignored). The token is never logged.
- Runs under PM2 as `teleglance-backend`.
- Glasses app (`src/main.ts`): fetches the top card through the Vite
  `/api` proxy, renders sender + chat + text within the 576x288 /
  ~420-char budget, tap approves (status flips in SQLite) and shows
  the next card or "No messages need you yet". Pairing: a code in the
  URL hash (`#code=123456`) is claimed once and exchanged for a
  session token in localStorage.

## How to run

- Backend: `pm2 start server/index.mjs --name teleglance-backend`
  (or `node server/index.mjs` in the foreground).
- App dev: `npm run dev`, then the simulator recipe in
  SIMULATOR-NOTES.md.
- Tests: `npm run test:server` (node:test, covers pairing claim,
  auth, top/next ordering, approve, dismiss, empty queue).
- Proof helpers: `node scripts/make-pairing.mjs` (mirrors a bot DM)
  and `node scripts/seed-test-message.mjs "text"` (feeds the same
  ingest path the bot uses, for simulator proof without a human
  sender).

## Stubbed for later days

- Ranking and draft replies: cards are in arrival order; the API
  already returns `rank` and `draftReply` fields (null today) so
  Day 3's LLM triage slots in without an API change.
- Approve only flips status. The Day 4 write path (bot posts the
  reply into the chat) is deliberately NOT wired: nothing is posted
  to Telegram by approve/dismiss.
- Single-tenant: any paired user sees the shared watched queue.
  Per-user chat subscriptions are a later refinement.
- Simulator tap still arrives as eventType 1 (see
  SIMULATOR-NOTES.md); hardware re-verification still owed.
