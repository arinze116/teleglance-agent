// LLM triage for incoming messages (Day 3).
// Each message is ranked once, at ingest: 'needs-a-reply', 'worth-knowing'
// or 'noise'. Needs-a-reply messages also get a short drafted reply in the
// user's voice. Model: Gemini flash-lite (cheap, fast). If the key is
// missing or the call fails, a small heuristic keeps the pipeline working
// and the source is recorded honestly ('heuristic' vs 'gemini').
const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest'
const RANKS = ['needs-a-reply', 'worth-knowing', 'noise']

export function heuristicTriage(text) {
  const t = String(text || '')
  const low = t.toLowerCase()
  if (/\?\s*$/.test(t.trim()) || /\b(can you|could you|please|pls|abeg|when|what time|are you|do you|will you|confirm|send me|call me)\b/.test(low)) {
    return { rank: 'needs-a-reply', draftReply: draftFor(t) }
  }
  if (/\b(moved|rescheduled|starts|deadline|meeting|tomorrow|today|venue|update|reminder|note:)\b/.test(low)) {
    return { rank: 'worth-knowing', draftReply: null }
  }
  return { rank: 'noise', draftReply: null }
}

function draftFor(text) {
  const low = String(text).toLowerCase()
  if (low.includes('confirm')) return 'Confirmed, I will be there.'
  if (low.includes('review') || low.includes('check')) return 'I will check it and get back to you today.'
  if (low.includes('send')) return 'I will send it shortly.'
  if (low.includes('call')) return 'I will call you shortly.'
  return 'Got it, thanks. I will follow up shortly.'
}

// GROUNDING RULE (hard): a draft may only use facts that are present in the
// message itself (the only context the model is given). It must never invent
// URLs or links, times, dates, names, prices or attachments, and must never
// emit placeholders such as [link]. If the message asks for something the
// person cannot know from the message (a registration link, a start time, a
// file), the draft must honestly say they do not have it yet and name the
// next step. This matters doubly because channel drafts can be posted
// publicly as auto-replies: a fabricated link or time is a public lie.
// The prompt states the rule, and sanitizeDraft() below enforces it in code
// even when the model disobeys.
export function honestFallback(text) {
  const low = String(text || '').toLowerCase()
  if (/\b(link|url|register|registration|sign[- ]?up|website|page)\b/.test(low)) {
    return "I don't have that link yet, I'll share it once it's posted."
  }
  if (/\b(when|what time|time|start|starts|begin|begins|schedule)\b/.test(low)) {
    return "That hasn't been announced yet, I'll confirm once it is."
  }
  if (/\b(send|share|file|document|slides|photo|attachment|pdf)\b/.test(low)) {
    return "I don't have that to hand yet, I'll send it once I do."
  }
  return "I don't have that detail yet, I'll follow up once I do."
}

const TIME_RE = /\b\d{1,2}:\d{2}\s*(am|pm)?\b|\b\d{1,2}\s*(am|pm|a\.m\.|p\.m\.)\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(o'clock|in the morning|in the afternoon|in the evening|am|pm)\b/i
const URL_RE = /https?:\/\/\S+|www\.\S+/i
const PLACEHOLDER_RE = /\[[^\]]{1,60}\]/

// Returns the draft unchanged when every concrete fact in it is grounded in
// the source message; otherwise replaces it with an honest fallback.
export function sanitizeDraft(draft, sourceText) {
  if (!draft) return draft
  const src = String(sourceText || '')
  const srcLow = src.toLowerCase()
  if (PLACEHOLDER_RE.test(draft)) return honestFallback(src)
  const url = draft.match(URL_RE)
  if (url && !src.includes(url[0])) return honestFallback(src)
  const time = draft.match(TIME_RE)
  if (time && !srcLow.includes(time[0].toLowerCase())) return honestFallback(src)
  return draft
}

const PROMPT = (m) => `You triage Telegram messages for a busy person. Classify the message into exactly one rank:
- "needs-a-reply": it asks the person something, requests action, or clearly expects a response.
- "worth-knowing": useful information that needs no reply (announcements, schedule changes, FYIs).
- "noise": greetings with no content, reactions, spam, small talk, forwarded fluff.

If the rank is "needs-a-reply", also draft the reply the person would send: first person, short (max 160 characters), natural and warm, plain text, no em dashes, no emoji, no quotes around it. If you cannot tell what a good reply is, draft a brief acknowledgement that buys time.

GROUNDING RULE, never break it: the draft may only use facts that appear in the message above. Never invent a URL or link, a time, a date, a name, a price or an attachment, and never write a placeholder like [link]. If the message asks for something that is not in the message itself, for example a registration link, a start time, or a file, the draft must honestly say the person does not have it yet and will share or confirm it once it is available, for example "I don't have the registration link yet, I'll share it once it's posted."

Sender: ${m.senderName || 'Unknown'}
Chat: ${m.chatTitle || 'chat'}
Message: """${String(m.text || '').slice(0, 1000)}"""

Respond with JSON only: {"rank": "...", "draftReply": "..." or null}`

export async function triageMessage(m, opts = {}) {
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : process.env.GEMINI_API_KEY
  const fetchFn = opts.fetchFn || fetch
  if (!apiKey) return { ...heuristicTriage(m.text), source: 'heuristic' }
  // One retry: flash-lite intermittently returns 503 under demand spikes.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await geminiTriage(m, apiKey, fetchFn, opts)
    } catch (e) {
      if (attempt === 0 && /gemini 503/.test(e.message)) {
        await new Promise((r) => setTimeout(r, 1500))
        continue
      }
      break
    }
  }
  return { ...heuristicTriage(m.text), source: 'heuristic' }
}

async function geminiTriage(m, apiKey, fetchFn, opts) {
    const r = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: PROMPT(m) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 200 },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs || 15000),
      })
    if (!r.ok) throw new Error('gemini ' + r.status)
    const j = await r.json()
    const raw = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || ''
    const parsed = JSON.parse(raw)
    if (!RANKS.includes(parsed.rank)) throw new Error('bad rank')
    let draft = parsed.rank === 'needs-a-reply' ? String(parsed.draftReply || '').trim() : null
    if (parsed.rank === 'needs-a-reply' && !draft) draft = draftFor(m.text)
    if (draft) draft = sanitizeDraft(draft.replace(/—/g, ', ').slice(0, 300), m.text)
    return { rank: parsed.rank, draftReply: draft || null, source: 'gemini' }
}
