// Phase 4 proof: the write path end to end, against the LIVE backend.
// 1. A DM "from Arinze" enters through the bot's own handleUpdate path
//    (ingest + real Gemini triage).
// 2. A pairing session for Arinze's user id claims via the live API.
// 3. Approving that card through the API makes @teleglancebot post the
//    drafted reply into his real DM (chat 8300718602). Telegram's own
//    response (message_id) is printed as the delivery receipt.
// 4. A group-origin card is approved too; Telegram's response (success or
//    its exact error) is recorded either way.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, createPairingCode, getMessage } from '../server/db.mjs'
import { handleUpdate } from '../server/bot.mjs'
import { triageMessage } from '../server/triage.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
}
const token = process.env.TELEGRAM_BOT_TOKEN
const db = openDb(path.join(root, 'data', 'teleglance.sqlite'))
const BASE = 'http://127.0.0.1:8797'
const ARINZE = 8300718602

const stamp = Date.now()
const dmUpdate = {
  update_id: 990000000 + (stamp % 100000),
  message: {
    message_id: 900000 + (stamp % 10000),
    date: Math.floor(Date.now() / 1000),
    from: { id: ARINZE, first_name: 'Christian.', username: 'chris_0x8' },
    chat: { id: ARINZE, type: 'private' },
    text: 'Can you confirm the TeleGlance demo session is still on for today?',
  },
}
console.log('ingest DM via bot path:', await handleUpdate(db, token, dmUpdate, { triage: (m) => triageMessage(m) }))
const rows = db.prepare(`SELECT id, rank, draft_reply, triage_source FROM messages WHERE telegram_chat_id=? ORDER BY id DESC LIMIT 1`).get(String(ARINZE))
console.log('triaged DM card:', JSON.stringify(rows))

const code = createPairingCode(db, ARINZE)
const claim = await fetch(BASE + '/api/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
const session = (await claim.json()).token
console.log('pairing claim status:', claim.status, 'session issued:', Boolean(session))
const auth = { authorization: `Bearer ${session}`, 'content-type': 'application/json' }

const ap = await fetch(`${BASE}/api/cards/${rows.id}/approve`, { method: 'POST', headers: auth, body: '{}' })
console.log('approve DM card:', ap.status, JSON.stringify(await ap.json()))
const after = getMessage(db, rows.id)
console.log('DM card after approve:', JSON.stringify({ status: after.status, delivery: after.delivery_status, error: after.delivery_error }))

// Group-origin attempt (the seeded test group id; Telegram's verdict recorded verbatim)
const gid = db.prepare(`INSERT INTO messages(telegram_chat_id, telegram_message_id, sender_id, sender_name, chat_title, text, received_at, rank, draft_reply, triage_source)
  VALUES('-100200300','777','424242','Chiamaka','TeleGlance Test Group','Please share the practice photos when you can.',?, 'needs-a-reply','I will share them today.','gemini')`).run(new Date().toISOString()).lastInsertRowid
const gp = await fetch(`${BASE}/api/cards/${Number(gid)}/approve`, { method: 'POST', headers: auth, body: '{}' })
console.log('approve group card:', gp.status, JSON.stringify(await gp.json()))
const grow = getMessage(db, Number(gid))
console.log('group card after approve:', JSON.stringify({ status: grow.status, delivery: grow.delivery_status, error: grow.delivery_error }))
console.log('PROOF DONE')
