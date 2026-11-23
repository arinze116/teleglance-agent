# DoraHacks submission fields: ready to paste

Event: Heads Up: Even Realities Hackathon. Deadline: Sun 29 Nov 2026,
20:59 WAT. Repo flips public and this is submitted from Arinze's signed-in
DoraHacks account. That is the only step not done by the build.

- **Project name:** TeleGlance Agent
- **Tagline:** Your Telegram, handled in glances. One card, the reply already written.
- **Tracks:** 01 Messaging and News (Telegram); 04 AI Assistants and Work
- **Repository:** https://github.com/arinze116/teleglance-agent (flip to public at submission)
- **Demo video:** <paste YouTube link after upload>
- **Live demo:** Public app link https://node1.taild90918.ts.net:10000/
  with the bot https://t.me/teleglancebot (DM the bot, /pair, open the
  app link with #code= and your code). Judges can run the whole loop
  themselves: channels auto-reply, groups are approve-first from the
  app. Also packaged for Even G2 via Even Hub; simulator walkthrough
  in the demo video.

## Description (paste)

TeleGlance Agent watches the Telegram groups and chats you choose, ranks
what actually needs you, and writes the reply for you.

A Telegram bot (@teleglancebot) receives messages from your groups and
forwards. A Node.js backend ranks every message the moment it arrives
using Gemini: needs-a-reply, worth-knowing, or noise. Needs-a-reply
messages get a short drafted reply in your voice. Noise never reaches you.

On the Even G2 glasses you see one card at a time, inside the 576x288
budget: the most important message, its rank, and the reply already
written. A first tap arms the send and a second tap posts the reply into
the chat. Scroll for the next card; double-tap to dismiss. When nothing needs
you, the glasses show the assistant brief instead: how much was filtered
as noise and how much you handled.

Channels can also answer themselves: auto-reply is on by default for
channels, so a needs-a-reply channel post gets its drafted reply posted
automatically, marked as auto-sent in the record so it never reads as a
human approval. Groups stay approve-first from the glasses, and
/auto on or /auto off changes the behaviour per chat. Judges can test
the whole loop hands-off in a channel, or approve-first in a group.

Existing glasses messaging apps show you everything and need a desktop
running. TeleGlance is native Telegram Bot API, needs no desktop, and the
AI does the triage and the drafting.

Honest limits, stated up front: replies post from the bot account (a Bot
API limit); G2 apps are foreground-only, so TeleGlance is built around
"open the app and everything is already triaged"; and the simulator's
input events differ from the SDK enum, which the code handles and the
README documents, with hardware re-verification still owed.

## What to check before submitting

- [ ] Repo flipped to public; README renders; no secrets in history
      (.env was never committed; verified in the build log).
- [ ] Demo video uploaded (public or unlisted per DoraHacks rules) and
      the link pasted above.
- [ ] Tracks 01 and 04 selected.
- [ ] Submit well before 20:59 WAT, screenshot the confirmation.
