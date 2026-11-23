// One-off operator proof for the auto-reply path: fires the automatic post
// for ONE already-ingested pending message, exactly once, using the same
// claim-then-send discipline as the live bot (claim first, revert on
// failure, mark auto_sent on success). Used on 23 Nov 2026 for message
// row 10, the first real channel post, which arrived before the feature
// shipped and so sat pending. Usage: node scripts/prove-auto-reply.mjs <id>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, getMessage, setStatus, revertStatus, setDelivery, setAutoSent, autoReplyEnabled } from '../server/db.mjs'
import { sendMessage } from '../server/bot.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
}
const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) { console.error('TELEGRAM_BOT_TOKEN missing'); process.exit(1) }

const id = Number(process.argv[2])
if (!Number.isInteger(id) || id <= 0) { console.error('usage: prove-auto-reply.mjs <message-id>'); process.exit(1) }

const db = openDb(process.env.TELEGLANCE_DB || path.join(root, 'data', 'teleglance.sqlite'))
const row = getMessage(db, id)
if (!row) { console.error(`message ${id} not found`); process.exit(1) }
if (row.status !== 'pending') { console.log(`message ${id}: status is '${row.status}', not pending; nothing to do`); process.exit(0) }
if (row.rank !== 'needs-a-reply' || !row.draft_reply) { console.error(`message ${id}: not auto-eligible (rank=${row.rank}, draft=${row.draft_reply ? 'yes' : 'no'})`); process.exit(1) }
// The proof target is a channel row; channels default to auto-reply ON.
if (!autoReplyEnabled(db, row.telegram_chat_id, 'channel')) { console.error(`message ${id}: auto-reply is OFF for chat ${row.telegram_chat_id}`); process.exit(1) }
if (!setStatus(db, id, 'approved')) { console.error(`message ${id}: claim failed (already handled)`); process.exit(1) }
try {
  const sent = await sendMessage(token, row.telegram_chat_id, row.draft_reply)
  setDelivery(db, id, 'sent')
  setAutoSent(db, id)
  console.log(`message ${id}: auto-reply posted to chat ${row.telegram_chat_id}, telegram message_id ${sent && sent.message_id}`)
} catch (e) {
  setDelivery(db, id, 'failed', 'telegram_delivery_failed')
  revertStatus(db, id, 'approved')
  console.error(`message ${id}: auto-reply send failed (${e.message}); card reverted to pending`)
  process.exit(1)
}
const after = getMessage(db, id)
console.log(`message ${id}: status=${after.status} delivery_status=${after.delivery_status} auto_sent=${after.auto_sent}`)
