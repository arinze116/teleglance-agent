import { upsertUser, createPairingCode, ingestMessage, setTriage, getKv, setKv, setChatOwner } from './db.mjs'

const api = (token, method) => `https://api.telegram.org/bot${token}/${method}`

async function call(token, method, body) {
  const r = await fetch(api(token, method), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await r.json().catch(() => null)
  if (!j || !j.ok) {
    const err = new Error(`telegram ${method} failed: ${(j && j.description) || r.status}`)
    err.telegram = j || { httpStatus: r.status }
    throw err
  }
  return j.result
}

export async function sendMessage(token, chatId, text, replyToMessageId = null) {
  const body = { chat_id: chatId, text }
  if (replyToMessageId) body.reply_parameters = { message_id: Number(replyToMessageId) }
  return call(token, 'sendMessage', body)
}

// Handles one Telegram update. Returns a short action tag for logging/tests.
// opts.triage(msg) -> {rank, draftReply, source}: when provided, every saved
// message is triaged once at ingest (Day 3).
export async function handleUpdate(db, token, update, opts = {}) {
  const msg = update.message || update.channel_post
  if (!msg) return 'ignored'
  const chat = msg.chat
  const from = msg.from || null
  const text = msg.text || msg.caption || ''
  const isPrivate = chat.type === 'private'

  const save = async (m) => {
    const id = ingestMessage(db, m)
    if (opts.triage) {
      try {
        const t = await opts.triage({ text: m.text, senderName: m.senderName, chatTitle: m.chatTitle })
        setTriage(db, id, t.rank, t.draftReply, t.source)
      } catch { /* triage failure never blocks intake */ }
    }
    return id
  }

  // Ownership: the user who brought the bot to a chat owns that chat for
  // card scoping. Telegram reports a bot being added via new_chat_members
  // on a normal message update, with `from` set to the user who added it.
  const botId = String(token).split(':')[0]
  if (from && Array.isArray(msg.new_chat_members) &&
      msg.new_chat_members.some((u) => String(u.id) === botId)) {
    setChatOwner(db, chat.id, from.id)
  }
  if (from && (msg.group_chat_created || msg.supergroup_chat_created)) {
    setChatOwner(db, chat.id, from.id)
  }

  if (isPrivate && from) {
    upsertUser(db, from)
    setChatOwner(db, chat.id, from.id)
    if (!text || text.startsWith('/start') || text.startsWith('/pair')) {
      const code = createPairingCode(db, from.id)
      await sendMessage(token, chat.id,
        `Your TeleGlance pairing code is ${code}\n\nEnter it in the TeleGlance glasses app. It expires in 10 minutes.`)
      return 'pairing-code-sent'
    }
    // A DM that is not a command is treated as a forwarded/watched message.
    await save({ chatId: chat.id, messageId: msg.message_id, senderId: from.id,
      senderName: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username,
      chatTitle: 'Direct message', text })
    await sendMessage(token, chat.id, 'Saved to TeleGlance. Open the glasses app to review it.')
    return 'dm-saved'
  }

  if (!text) return 'ignored'
  await save({ chatId: chat.id, messageId: msg.message_id,
    senderId: from ? from.id : null,
    senderName: from ? ([from.first_name, from.last_name].filter(Boolean).join(' ') || from.username) : (msg.author_signature || 'Channel'),
    chatTitle: chat.title || String(chat.id), text })
  return 'group-saved'
}

export function startPolling(db, token, log = console, opts = {}) {
  let stopped = false
  ;(async () => {
    let offset = Number(getKv(db, 'tg_offset') || 0)
    while (!stopped) {
      try {
        const updates = await call(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'channel_post'] })
        for (const u of updates) {
          offset = u.update_id + 1
          setKv(db, 'tg_offset', offset)
          try { await handleUpdate(db, token, u, opts) } catch (e) { log.error('[bot] update failed:', e.message) }
        }
      } catch (e) {
        log.error('[bot] polling error:', e.message)
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
  })()
  return () => { stopped = true }
}
