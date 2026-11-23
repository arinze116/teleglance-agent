import { upsertUser, createPairingCode, ingestMessage, setTriage, getKv, setKv, setChatOwner, chatOwner, getMessage, setStatus, revertStatus, setDelivery, setAutoSent, autoReplyEnabled, setAutoReply } from './db.mjs'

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

export async function getChatMember(token, chatId, userId) {
  return call(token, 'getChatMember', { chat_id: chatId, user_id: Number(userId) })
}

// Parse a /auto command: "/auto", "/auto on", "/auto off", and the DM form
// "/auto <chatId> on|off". Returns null when the text is not a /auto command.
export function parseAutoCommand(text) {
  const m = String(text || '').trim().match(/^\/auto(?:@\w+)?(?:\s+(-?\d+))?(?:\s+(on|off))?\s*$/i)
  if (!m) return null
  return { chatIdArg: m[1] || null, arg: m[2] ? m[2].toLowerCase() : null }
}

// Handles one Telegram update. Returns a short action tag for logging/tests.
// opts.triage(msg) -> {rank, draftReply, source}: when provided, every saved
// message is triaged once at ingest (Day 3).
// opts.sendMessage(token, chatId, text, replyToMessageId): injectable sender
// (tests mock Telegram delivery). opts.isAdmin(chatId, userId) -> boolean:
// injectable group-admin check for the /auto permission rule.
export async function handleUpdate(db, token, update, opts = {}) {
  const msg = update.message || update.channel_post
  if (!msg) return 'ignored'
  const isChannelPost = Boolean(update.channel_post)
  const chat = msg.chat
  const from = msg.from || null
  const text = msg.text || msg.caption || ''
  const isPrivate = chat.type === 'private'
  const send = opts.sendMessage || sendMessage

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

  // Auto-reply: when this chat has auto-reply on and the saved message was
  // triaged needs-a-reply with a draft, post the draft without waiting for
  // a glasses approval. The card is claimed first (atomic status flip), so
  // it can never be posted twice; on delivery failure the claim is reverted
  // and the card stays pending for manual approval. A successful auto-post
  // is marked auto_sent so it never reads as a human approval.
  const tryAutoReply = async (id) => {
    const row = getMessage(db, id)
    if (!row || row.status !== 'pending') return false
    if (row.rank !== 'needs-a-reply' || !row.draft_reply) return false
    if (!autoReplyEnabled(db, chat.id, chat.type)) return false
    if (!setStatus(db, id, 'approved')) return false
    try {
      if (isChannelPost) {
        // Channel posts cannot be threaded without a discussion group:
        // the draft goes out as a channel post from the bot.
        await send(token, chat.id, row.draft_reply)
      } else {
        try { await send(token, chat.id, row.draft_reply, msg.message_id) }
        catch { await send(token, chat.id, row.draft_reply) }
      }
      setDelivery(db, id, 'sent')
      setAutoSent(db, id)
      return true
    } catch {
      setDelivery(db, id, 'failed', 'telegram_delivery_failed')
      revertStatus(db, id, 'approved')
      return false
    }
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

  // --- /auto command -------------------------------------------------------
  // In a group: the chat's recorded owner or a group admin may toggle.
  // In a channel: only admins can post at all, so a /auto command arriving
  // as a channel post is itself admin proof. In a DM: "/auto on|off" sets
  // the DM chat itself; "/auto <chatId> on|off" sets a chat the user owns
  // (an unowned chat is claimed by the toggling user, first owner wins).
  // Commands are never ingested as cards.
  const autoCmd = parseAutoCommand(text)
  if (autoCmd && (isChannelPost || chat.type === 'group' || chat.type === 'supergroup' || isPrivate)) {
    const stateText = (chatId, chatType) =>
      `TeleGlance auto-reply is ${autoReplyEnabled(db, chatId, chatType) ? 'ON' : 'OFF'} for this chat. Channels default to ON, groups and DMs to OFF. Send /auto on or /auto off to change it.`
    if (isChannelPost) {
      if (autoCmd.arg) setAutoReply(db, chat.id, autoCmd.arg === 'on', null)
      await send(token, chat.id, stateText(chat.id, chat.type))
      return 'auto-command'
    }
    if (!from) return 'ignored'
    if (isPrivate) {
      upsertUser(db, from)
      setChatOwner(db, chat.id, from.id)
      const targetId = autoCmd.chatIdArg || String(chat.id)
      const owner = chatOwner(db, targetId)
      if (owner !== null && owner !== String(from.id)) {
        await send(token, chat.id, 'That chat belongs to another paired user, so you cannot change its auto-reply setting.')
        return 'auto-command-denied'
      }
      if (autoCmd.arg) {
        if (owner === null && autoCmd.chatIdArg) setChatOwner(db, targetId, from.id)
        setAutoReply(db, targetId, autoCmd.arg === 'on', from.id)
        await send(token, chat.id, `Auto-reply is now ${autoCmd.arg.toUpperCase()} for chat ${targetId}.`)
      } else {
        await send(token, chat.id,
          `${stateText(chat.id, chat.type)}\n\nTo set one of your groups from here, send /auto <chatId> on or off. To set a channel, post /auto on or /auto off inside the channel (only channel admins can post, so the command is its own proof).`)
      }
      return 'auto-command'
    }
    // Group / supergroup.
    let allowed = chatOwner(db, chat.id) === String(from.id)
    if (!allowed && opts.isAdmin) {
      try { allowed = Boolean(await opts.isAdmin(chat.id, from.id)) } catch { allowed = false }
    }
    if (!allowed) {
      await send(token, chat.id, 'Only the chat owner or a group admin can change the TeleGlance auto-reply setting.')
      return 'auto-command-denied'
    }
    if (autoCmd.arg) setAutoReply(db, chat.id, autoCmd.arg === 'on', from.id)
    await send(token, chat.id, stateText(chat.id, chat.type))
    return 'auto-command'
  }

  if (isPrivate && from) {
    upsertUser(db, from)
    setChatOwner(db, chat.id, from.id)
    if (!text || text.startsWith('/start') || text.startsWith('/pair')) {
      const code = createPairingCode(db, from.id)
      await send(token, chat.id,
        `Your TeleGlance pairing code is ${code}\n\nEnter it in the TeleGlance glasses app. It expires in 10 minutes.`)
      return 'pairing-code-sent'
    }
    // A DM that is not a command is treated as a forwarded/watched message.
    const id = await save({ chatId: chat.id, messageId: msg.message_id, senderId: from.id,
      senderName: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username,
      chatTitle: 'Direct message', text })
    if (await tryAutoReply(id)) return 'auto-replied'
    await send(token, chat.id, 'Saved to TeleGlance. Open the glasses app to review it.')
    return 'dm-saved'
  }

  if (!text) return 'ignored'
  const id = await save({ chatId: chat.id, messageId: msg.message_id,
    senderId: from ? from.id : null,
    senderName: from ? ([from.first_name, from.last_name].filter(Boolean).join(' ') || from.username) : (msg.author_signature || 'Channel'),
    chatTitle: chat.title || String(chat.id), text })
  if (await tryAutoReply(id)) return 'auto-replied'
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
