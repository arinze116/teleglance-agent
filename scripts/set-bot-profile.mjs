// Sets the @teleglancebot public profile through the Bot API (name, short
// and long descriptions, command list) and prints the values back from the
// get* calls for verification. The token is read from the project .env and
// never printed. The profile photo is NOT set here: the Bot API cannot set
// it; the owner sets it in BotFather with /setuserpic.
// Run: node scripts/set-bot-profile.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
}
const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) { console.error('TELEGRAM_BOT_TOKEN missing'); process.exit(1) }

const NAME = 'TeleGlance Agent'
const SHORT = 'TeleGlance triages your Telegram, drafts replies, and puts the one message that needs you on your G2 glasses.'
const DESCRIPTION = 'TeleGlance Agent triages your Telegram for the Even Realities G2 glasses. Add @teleglancebot to your groups and channels as an admin, and it ranks every message (needs a reply, worth knowing, or noise) and drafts the reply. DM the bot for a pairing code, then approve replies from your glasses: first tap arms the send, second tap posts it. Channels auto-reply by default so a channel never waits on you; groups stay approve-first. Send /auto on or /auto off in a chat to change that.'
const COMMANDS = [
  { command: 'start', description: 'Get a pairing code for the glasses app' },
  { command: 'pair', description: 'Get a pairing code for the glasses app' },
  { command: 'auto', description: 'Show or change auto-reply for a chat: /auto on, /auto off' },
]

if (SHORT.length > 120) { console.error(`short description too long: ${SHORT.length}/120`); process.exit(1) }
if (DESCRIPTION.length > 512) { console.error(`description too long: ${DESCRIPTION.length}/512`); process.exit(1) }
console.log(`lengths: short ${SHORT.length}/120, description ${DESCRIPTION.length}/512`)

async function call(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await r.json().catch(() => null)
  if (!j || !j.ok) throw new Error(`${method} failed: ${(j && j.description) || r.status}`)
  return j.result
}

console.log('setMyName:', await call('setMyName', { name: NAME }))
console.log('setMyShortDescription:', await call('setMyShortDescription', { short_description: SHORT }))
console.log('setMyDescription:', await call('setMyDescription', { description: DESCRIPTION }))
console.log('setMyCommands:', await call('setMyCommands', { commands: COMMANDS }))

const me = await call('getMe')
console.log('getMe: name =', JSON.stringify(me.first_name), '| username =', me.username)
const desc = await call('getMyDescription')
console.log('getMyDescription:', JSON.stringify(desc.description))
const short = await call('getMyShortDescription')
console.log('getMyShortDescription:', JSON.stringify(short.short_description))
const cmds = await call('getMyCommands')
console.log('getMyCommands:', JSON.stringify(cmds))
