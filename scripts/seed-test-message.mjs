// Simulates a Telegram group update through the same ingest path the bot
// uses, so the Day 2 simulator proof does not depend on a human sender.
// Usage: node scripts/seed-test-message.mjs "message text"
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, ingestMessage } from '../server/db.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const db = openDb(process.env.TELEGLANCE_DB || path.join(root, 'data', 'teleglance.sqlite'))
const text = process.argv[2] || 'Can you confirm the venue for Saturday practice?'
const id = ingestMessage(db, { chatId: -100200300, messageId: Date.now() % 100000,
  senderId: 424242, senderName: 'Chiamaka', chatTitle: 'TeleGlance Test Group', text })
console.log(`seeded message id=${id}`)
