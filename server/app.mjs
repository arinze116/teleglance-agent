import http from 'node:http'
import { claimPairingCode, userForToken, topCard, setStatus } from './db.mjs'

const cardJson = (row) => row ? {
  id: row.id, sender: row.sender_name || 'Unknown', chat: row.chat_title || row.telegram_chat_id,
  text: row.text, receivedAt: row.received_at, status: row.status,
  // Day 3 slots: ranking + draft reply will populate these fields.
  rank: null, draftReply: null,
} : null

const attempts = new Map()
function rateLimited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 30
  const list = (attempts.get(ip) || []).filter((t) => now - t < win)
  list.push(now); attempts.set(ip, list)
  return list.length > max
}

export function createApp(db) {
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
      const m = p.match(/^\/api\/cards\/(\d+)\/(approve|dismiss)$/)
      if (req.method === 'POST' && m) {
        const ok = setStatus(db, Number(m[1]), m[2] === 'approve' ? 'approved' : 'dismissed')
        if (!ok) return send(404, { error: 'card_not_pending' })
        return send(200, { ok: true, next: cardJson(topCard(db)) })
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
