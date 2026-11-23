// Backfills chat_owners for chats ingested before per-user scoping existed,
// using only evidence already stored in the DB (see backfillChatOwners in
// server/db.mjs for the inference rules). Idempotent: first owner wins, so
// re-running only fills gaps and never transfers ownership.
// Usage: node scripts/backfill-chat-owners.mjs [--dry-run]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, backfillChatOwners } from '../server/db.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const db = openDb(process.env.TELEGLANCE_DB || path.join(root, 'data', 'teleglance.sqlite'))
const dryRun = process.argv.includes('--dry-run')

db.exec('BEGIN')
try {
  const results = backfillChatOwners(db)
  for (const r of results) {
    const owner = r.owner ? ` owner=${r.owner}` : ''
    const basis = r.basis ? ` (${r.basis})` : ''
    console.log(`${r.outcome.padEnd(14)} chat=${r.chatId}${owner}${basis}`)
  }
  if (dryRun) {
    db.exec('ROLLBACK')
    console.log('dry run: no changes written')
  } else {
    db.exec('COMMIT')
    console.log('backfill committed')
  }
} catch (e) {
  db.exec('ROLLBACK')
  throw e
}
