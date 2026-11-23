import { upsertUser, createPairingCode, ingestMessage, getKv, setKv } from './db.mjs'

const api = (token, method) => `https://api.telegram.org/bot${token}/${method}`

async function call(token, method, body) {
  const r = await fetch(api(token, method), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await r.json().catch(() => null)
  if (!j || !j.ok) throw new Error(`telegram ${method} failed`)
  return j.result
}

export async function sendMessage(token, chatId, text) {
  return call(token, 'sendMessage', { chat_id: chatId, text })
}

// Handles one Telegram update. Returns a short action tag for logging/tests.
export async function handleUpdate(db, token, update) {
  const msg = update.message || update.channel_post
  if (!msg) return 'ignored'
  const chat = msg.chat
  const from = msg.from || null
  const text = msg.text || msg.caption || ''
  const isPrivate = chat.type === 'private'

  if (isPrivate && from) {
    upsertUser(db, from)
    if (!text || text.startsWith('/start') || text.startsWith('/pair')) {
      const code = createPairingCode(db, from.id)
      await sendMessage(token, chat.id,
        `Your TeleGlance pairing code is ${code}\n\nEnter it in the TeleGlance glasses app. It expires in 10 minutes.`)
      return 'pairing-code-sent'
    }
    // A DM that is not a command is treated as a forwarded/watched message.
    ingestMessage(db, { chatId: chat.id, messageId: msg.message_id, senderId: from.id,
      senderName: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username,
      chatTitle: 'Direct message', text })
    await sendMessage(token, chat.id, 'Saved to TeleGlance. Open the glasses app to review it.')
    return 'dm-saved'
  }

  if (!text) return 'ignored'
  ingestMessage(db, { chatId: chat.id, messageId: msg.message_id,
    senderId: from ? from.id : null,
    senderName: from ? ([from.first_name, from.last_name].filter(Boolean).join(' ') || from.username) : (msg.author_signature || 'Channel'),
    chatTitle: chat.title || String(chat.id), text })
  return 'group-saved'
}

export function startPolling(db, token, log = console) {
  let stopped = false
  ;(async () => {
    let offset = Number(getKv(db, 'tg_offset') || 0)
    while (!stopped) {
      try {
        const updates = await call(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'channel_post'] })
        for (const u of updates) {
          offset = u.update_id + 1
          setKv(db, 'tg_offset', offset)
          try { await handleUpdate(db, token, u) } catch (e) { log.error('[bot] update failed:', e.message) }
        }
      } catch (e) {
        log.error('[bot] polling error:', e.message)
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
  })()
  return () => { stopped = true }
}
