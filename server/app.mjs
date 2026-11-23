import http from 'node:http'
import { claimPairingCode, userForToken, topCard, setStatus, getMessage, setDelivery, briefCounts } from './db.mjs'

const cardJson = (row) => row ? {
  id: row.id, sender: row.sender_name || 'Unknown', chat: row.chat_title || row.telegram_chat_id,
  text: row.text, receivedAt: row.received_at, status: row.status,
  rank: row.rank || null, draftReply: row.draft_reply || null,
  deliveryStatus: row.delivery_status || null,
} : null

const attempts = new Map()
function rateLimited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 30
  const list = (attempts.get(ip) || []).filter((t) => now - t < win)
  list.push(now); attempts.set(ip, list)
  return list.length > max
}

// opts.sendReply(chatId, text, replyToMessageId) -> Promise (Day 4 write path).
// Injected so tests can mock Telegram delivery.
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
        return send(200, { token: out.token })
      }

      const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      const userId = userForToken(db, auth)
      if (!userId) return send(401, { error: 'unauthorized' })

      if (req.method === 'GET' && p === '/api/cards/top') return send(200, { card: cardJson(topCard(db)) })
      if (req.method === 'GET' && p === '/api/cards/next') {
        const after = Number(url.searchParams.get('after') || 0)
        if (!Number.isInteger(after) || after < 0) return send(400, { error: 'invalid_after' })
        return send(200, { card: cardJson(topCard(db, after)) })
      }
      if (req.method === 'GET' && p === '/api/brief') return send(200, { brief: briefCounts(db) })

      const m = p.match(/^\/api\/cards\/(\d+)\/(approve|dismiss)$/)
      if (req.method === 'POST' && m) {
        const id = Number(m[1])
        if (m[2] === 'dismiss') {
          const ok = setStatus(db, id, 'dismissed')
          if (!ok) return send(404, { error: 'card_not_pending' })
          return send(200, { ok: true, next: cardJson(topCard(db)) })
        }
        // Approve: if a draft reply exists and a sender is wired, the bot
        // posts it to the originating chat first. A failed post keeps the
        // card pending and records the failure; the card never vanishes.
        const row = getMessage(db, id)
        if (!row || row.status !== 'pending') return send(404, { error: 'card_not_pending' })
        if (row.draft_reply && opts.sendReply) {
          try {
            await opts.sendReply(row.telegram_chat_id, row.draft_reply, row.telegram_message_id)
            setDelivery(db, id, 'sent')
          } catch {
            setDelivery(db, id, 'failed', 'telegram_delivery_failed')
            return send(502, { error: 'delivery_failed', card: cardJson(getMessage(db, id)) })
          }
        } else if (row.draft_reply) {
          setDelivery(db, id, 'skipped_no_sender')
        }
        const ok = setStatus(db, id, 'approved')
        if (!ok) return send(404, { error: 'card_not_pending' })
        return send(200, { ok: true, delivered: row.draft_reply ? true : false, next: cardJson(topCard(db)) })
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
