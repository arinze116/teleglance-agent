// Creates a pairing code for a test user, mirroring what the bot does when
// that user DMs it /pair. Usage: node scripts/make-pairing.mjs [telegramId]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, upsertUser, createPairingCode } from '../server/db.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const db = openDb(process.env.TELEGLANCE_DB || path.join(root, 'data', 'teleglance.sqlite'))
const id = process.argv[2] || '424242'
upsertUser(db, { id, username: 'simuser', first_name: 'Sim' })
console.log(createPairingCode(db, id))
