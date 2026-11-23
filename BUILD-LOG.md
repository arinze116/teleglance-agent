# TeleGlance build log

## Day 1 (23 Nov): scaffold and first input
Official minimal template, SDK 0.0.14, app renders in the simulator and a
tap increments a counter. Simulator input quirk discovered and documented
in SIMULATOR-NOTES.md (tap arrives as eventType 1, not CLICK_EVENT 0).

## Day 2 (23 Nov, a day early): backend v1
Node 22 server with zero runtime dependencies: Telegram long-polling
intake, SQLite store, pairing codes (DM the bot, get a code), card API
(top / next / approve / dismiss) on 127.0.0.1:8797 under PM2. Glasses app
reads real cards; tap approves. 4 API tests. Pairing later proven live by
Arinze himself: he DM'd @teleglancebot and received a real code.

## Day 3 (23 Nov, continuous run): LLM triage and drafts
- `server/triage.mjs`: Gemini `gemini-flash-lite-latest` ranks each
  message once at ingest (needs-a-reply / worth-knowing / noise) and
  drafts replies for needs-a-reply. One retry on 503 (observed live:
  flash-lite intermittently returns 503 under demand spikes); a heuristic
  fallback keeps intake running and the triage source is stored per
  message, so a heuristic rank is never dressed up as a model rank.
- DB migration adds rank, draft_reply, triage_source, delivery columns.
  Noise-ranked messages never surface as cards.
- Card UI shows the rank and the drafted reply inside the 420-character
  budget, with the gesture footer. Gestures: tap = approve, scroll down =
  next, double-tap = dismiss. The SDK has no long-press event, so
  dismiss moved to double-tap (documented, was planned for long-press).
- Real-model proof: three seeded messages triaged live, all source
  "gemini", including the draft "Checking on that now, will let you know
  shortly." for a venue-confirmation question. Simulator screenshot of
  the card with its draft captured.
- Tests: 13 passing (7 API + 6 triage, LLM mocked in tests).

## Day 4 (23 Nov, continuous run): the write path end to end
- Approve now posts the drafted reply into the originating chat via the
  bot. Delivery outcome is stored on the message (sent / failed). A
  failed post returns 502, keeps the card pending, and records the
  failure; the card never silently vanishes (covered by tests).
- Reply-link fallback: if Telegram rejects replying to the original
  message (deleted or forwarded), the reply is resent as a plain message.
- Live proof against Arinze's own DM (chat id on file): a DM entered
  through the bot's ingest path, Gemini ranked it needs-a-reply and
  drafted "Yes, the demo session is still on for today." Approving the
  card through the API posted that reply into his DM from @teleglancebot;
  the database records status approved, delivery sent.
- Group-origin proof: approving a card for the seeded test group returned
  Telegram's own verdict, "Bad Request: chat not found" (the seeded group
  id is not a real group the bot belongs to). The failure path behaved as
  designed: card kept, delivery marked failed. A real-group delivery is
  the same code path as the proven DM delivery.

## Day 5 (23 Nov, continuous run): polish, Track 04 brief, freeze
- `GET /api/brief` plus the empty-state brief on the glasses: "Filtered
  as noise: N. Handled: M." That summary is the Track 04 assistant
  surface: the assistant reports what it handled for you.
- States covered and screenshotted or tested: loading, not-paired,
  pairing rejected, backend unreachable, empty queue with brief,
  delivery failed (card kept, "Tap retries"), no-more-cards.
- FEATURE FREEZE from here: fixes only, no new features.

## Day 6 package (23 Nov, continuous run): submission readiness
- Full README with architecture, setup, and honest limits (bot-account
  attribution, foreground-only, simulator quirk, hardware caveat).
- `SUBMISSION-FIELDS.md`: ready-to-paste DoraHacks fields.
- Demo video (max 3 min) produced from real simulator captures and the
  real backend proof.
- Repo stays PRIVATE. The flip to public and the DoraHacks submission
  need Arinze's signed-in session and are the only steps left, due Sun
  29 Nov 2026, 20:59 WAT.

## Production readiness spot-check
- No secrets in git: `.env` is gitignored and untracked (verified);
  history contains no token or key. Keys live only in the server `.env`
  (chmod 600).
- Backend binds 127.0.0.1 only; pairing claim is rate-limited; session
  tokens and pairing codes stored SHA-256 hashed; API errors are generic
  codes; message text is length-capped at ingest; JSON bodies capped.
- Rollback: every phase is a separate commit on main; PM2 restarts the
  previous build from the previous commit in one step.
