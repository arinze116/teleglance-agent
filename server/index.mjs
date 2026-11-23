import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb } from './db.mjs'
import { createApp } from './app.mjs'
import { startPolling, sendMessage, getChatMember } from './bot.mjs'
import { triageMessage } from './triage.mjs'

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
const port = Number(process.env.PORT || 8797)
// Day 4 write path: approving a card posts its drafted reply into the
// originating chat from the bot account (honest Bot API attribution).
// If Telegram rejects the reply link (original message deleted, or a
// forwarded DM whose id is not in that chat), retry as a plain message:
// the reply reaching the chat matters more than the thread link.
const sendReply = async (chatId, text, replyToMessageId) => {
  try {
    return await sendMessage(token, chatId, text, replyToMessageId)
  } catch (e) {
    console.error('[teleglance] reply-linked send failed, retrying plain:', e.message)
    return sendMessage(token, chatId, text)
  }
}
// Pairing confirmation: when a code is claimed in the app, DM the user who
// owned the code (a user's DM chat id is their user id).
const notifyPaired = async (telegramUserId, text) => { await sendMessage(token, telegramUserId, text) }
createApp(db, { sendReply, notifyPaired }).listen(port, '127.0.0.1', () => console.log(`[teleglance] api on 127.0.0.1:${port}`))
// /auto in a group is allowed for the recorded chat owner or a group
// admin; the admin half is checked live against Telegram.
const isAdmin = async (chatId, userId) => {
  const m = await getChatMember(token, chatId, userId)
  return Boolean(m) && (m.status === 'administrator' || m.status === 'creator')
}
startPolling(db, token, console, { triage: (m) => triageMessage(m), isAdmin })
console.log('[teleglance] bot polling started, triage:', process.env.GEMINI_API_KEY ? 'gemini' : 'heuristic-only')
