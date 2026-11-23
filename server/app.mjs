import http from 'node:http'
import { claimPairingCode, userForToken, topCard, setStatus, revertStatus, getMessage, setDelivery, briefCounts, canSeeChat } from './db.mjs'

const cardJson = (row) => row ? {
  id: row.id, sender: row.sender_name || 'Unknown', chat: row.chat_title || row.telegram_chat_id,
  text: row.text, receivedAt: row.received_at, status: row.status,
  rank: row.rank || null, draftReply: row.draft_reply || null,
  deliveryStatus: row.delivery_status || null,
  autoSent: row.auto_sent ? true : false,
} : null

const attempts = new Map()
function rateLimited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 30
  const list = (attempts.get(ip) || []).filter((t) => now - t < win)
  list.push(now); attempts.set(ip, list)
  return list.length > max
}

// Sent by DM the moment a pairing code is successfully claimed in the app,
// so the user sees the acceptance back in Telegram (Arinze's demo flow:
// code, activate in the app, bot confirms in Telegram).
export const PAIRED_MESSAGE = "You're paired. Your glasses app is connected, and your cards will appear there. Add me to a group or channel as an admin and I'll start triaging."

// opts.sendReply(chatId, text, replyToMessageId) -> Promise (Day 4 write path).
// opts.notifyPaired(telegramUserId, text) -> Promise: pairing confirmation DM.
// Both injected so tests can mock Telegram delivery.
export function createApp(db, opts = {}) {
  return http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
    try {
      const url = new URL(req.url, 'http://localhost')
      const p = url.pathname
      if (req.method === 'GET' && p === '/health') return send(200, { ok: true })

      if (req.method === 'POST' && p === '/api/pair/claim') {
        if (rateLimited(req.socket.remoteAddress || '?')) return send(429, { error: 'too_many_attempts' })
        const body = await readJson(req)
        const out = claimPairingCode(db, body && body.code)
        if (!out) return send(401, { error: 'invalid_or_expired_code' })
        // Exactly once per successful claim: claimPairingCode only succeeds
        // on the first, unexpired use of a code (used_at gate), and failed
        // or repeated claims return above, so this DM can never spam.
        // A failed DM must not fail the claim itself: the pairing is done.
        if (opts.notifyPaired) {
          try { await opts.notifyPaired(out.telegramUserId, PAIRED_MESSAGE) }
          catch (e) { console.error('[teleglance] pairing confirmation DM failed:', e.message) }
        }
        return send(200, { token: out.token })
      }

      const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      const userId = userForToken(db, auth)
      if (!userId) return send(401, { error: 'unauthorized' })

      if (req.method === 'GET' && p === '/api/cards/top') return send(200, { card: cardJson(topCard(db, 0, userId)) })
      if (req.method === 'GET' && p === '/api/cards/next') {
        const after = Number(url.searchParams.get('after') || 0)
        if (!Number.isInteger(after) || after < 0) return send(400, { error: 'invalid_after' })
        return send(200, { card: cardJson(topCard(db, after, userId)) })
      }
      if (req.method === 'GET' && p === '/api/brief') return send(200, { brief: briefCounts(db, userId) })

      const m = p.match(/^\/api\/cards\/(\d+)\/(approve|dismiss)$/)
      if (req.method === 'POST' && m) {
        const id = Number(m[1])
        const existing = getMessage(db, id)
        // A card from a chat owned by another paired user is invisible to
        // this user: same 404 as a missing or handled card, nothing leaks.
        if (!existing || !canSeeChat(db, existing.telegram_chat_id, userId)) {
          return send(404, { error: 'card_not_pending' })
        }
        if (m[2] === 'dismiss') {
          const ok = setStatus(db, id, 'dismissed')
          if (!ok) return send(404, { error: 'card_not_pending' })
          return send(200, { ok: true, next: cardJson(topCard(db, 0, userId)) })
        }
        // Approve: claim the card first (status flip is atomic), so two
        // concurrent approves cannot both post the reply. If the post then
        // fails, the claim is reverted: the card returns to pending with
        // the failure recorded, and never vanishes.
        const claimed = setStatus(db, id, 'approved')
        if (!claimed) return send(404, { error: 'card_not_pending' })
        const row = getMessage(db, id)
        if (row.draft_reply && opts.sendReply) {
          try {
            await opts.sendReply(row.telegram_chat_id, row.draft_reply, row.telegram_message_id)
            setDelivery(db, id, 'sent')
          } catch {
            setDelivery(db, id, 'failed', 'telegram_delivery_failed')
            revertStatus(db, id, 'approved')
            return send(502, { error: 'delivery_failed', card: cardJson(getMessage(db, id)) })
          }
        } else if (row.draft_reply) {
          setDelivery(db, id, 'skipped_no_sender')
        }
        return send(200, { ok: true, delivered: row.draft_reply ? true : false, next: cardJson(topCard(db, 0, userId)) })
      }
      return send(404, { error: 'not_found' })
    } catch {
      return send(500, { error: 'internal_error' })
    }
  })
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => { data += c; if (data.length > 16384) reject(new Error('too large')) })
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}) } catch { resolve({}) } })
    req.on('error', reject)
  })
}
