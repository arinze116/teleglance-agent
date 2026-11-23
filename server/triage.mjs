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

const PROMPT = (m) => `You triage Telegram messages for a busy person. Classify the message into exactly one rank:
- "needs-a-reply": it asks the person something, requests action, or clearly expects a response.
- "worth-knowing": useful information that needs no reply (announcements, schedule changes, FYIs).
- "noise": greetings with no content, reactions, spam, small talk, forwarded fluff.

If the rank is "needs-a-reply", also draft the reply the person would send: first person, short (max 160 characters), natural and warm, plain text, no em dashes, no emoji, no quotes around it. If you cannot tell what a good reply is, draft a brief acknowledgement that buys time.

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
    if (draft) draft = draft.replace(/—/g, ', ').slice(0, 300)
    return { rank: parsed.rank, draftReply: draft || null, source: 'gemini' }
}
