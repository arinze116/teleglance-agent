import { test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, ingestMessage, setChatOwner, chatOwner, backfillChatOwners } from '../server/db.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-backfill-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))

const msg = (chatId, senderId, text) =>
  ingestMessage(db, { chatId, messageId: 1, senderId, senderName: 'Sender', chatTitle: 'Chat', text })

before(() => {
  // A real paired user: has their own DM chat, and is the sole sender in a group.
  msg(7001, 7001, 'dm hello')
  msg(-3001, 7001, 'group question from the user who brought the bot')
  // A seeded fixture chat: sole sender, but that sender has no DM chat.
  msg(-3002, 424242, 'seeded fixture row')
  // A chat with no single identifiable sender.
  msg(-3003, 8001, 'one voice')
  msg(-3003, 8002, 'another voice')
  // A chat that already has an owner: backfill must not transfer it.
  msg(-3004, 7001, 'already owned group')
  setChatOwner(db, -3004, 9001)
})

after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('backfill infers owners only from unambiguous stored evidence', () => {
  const results = backfillChatOwners(db)
  const byChat = Object.fromEntries(results.map((r) => [r.chatId, r]))

  assert.equal(chatOwner(db, 7001), '7001', 'DM chat belongs to its user')
  assert.equal(byChat['7001'].outcome, 'backfilled')
  assert.equal(chatOwner(db, -3001), '7001', 'group belongs to its sole sender, a real paired user')
  assert.equal(chatOwner(db, -3002), null, 'seeded fixture chat stays unowned')
  assert.equal(byChat['-3002'].outcome, 'left-unowned')
  assert.equal(chatOwner(db, -3003), null, 'multi-sender chat stays unowned')
  assert.equal(chatOwner(db, -3004), '9001', 'existing owner is never transferred')
  assert.equal(byChat['-3004'].outcome, 'already-owned')
})

test('backfill is idempotent', () => {
  const before = db.prepare('SELECT * FROM chat_owners ORDER BY telegram_chat_id').all()
  const results = backfillChatOwners(db)
  const after = db.prepare('SELECT * FROM chat_owners ORDER BY telegram_chat_id').all()
  assert.deepEqual(after, before)
  assert.ok(results.every((r) => r.outcome !== 'backfilled'))
})
