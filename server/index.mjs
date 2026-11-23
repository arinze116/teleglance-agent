import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb } from './db.mjs'
import { createApp } from './app.mjs'
import { startPolling } from './bot.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envPath = path.join(root, '.env')
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}
const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) { console.error('[teleglance] TELEGRAM_BOT_TOKEN missing'); process.exit(1) }

const db = openDb(process.env.TELEGLANCE_DB || path.join(root, 'data', 'teleglance.sqlite'))
const port = Number(process.env.PORT || 8787)
createApp(db).listen(port, '127.0.0.1', () => console.log(`[teleglance] api on 127.0.0.1:${port}`))
startPolling(db, token)
console.log('[teleglance] bot polling started')
