import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, chatOwner } from '../server/db.mjs'
import { handleUpdate } from '../server/bot.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-bot-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))
const TOKEN = '999000:FAKE-TEST-TOKEN'

test('channel_post is ingested through the same intake path as group messages', async () => {
  const update = {
    update_id: 1,
    channel_post: {
      message_id: 77,
      chat: { id: -100777, type: 'channel', title: 'Announce' },
      sender_chat: { id: -100777, type: 'channel', title: 'Announce' },
      text: 'Release day moved to Friday.',
    },
  }
  const tag = await handleUpdate(db, TOKEN, update)
  assert.equal(tag, 'group-saved')
  const row = db.prepare('SELECT * FROM messages WHERE telegram_chat_id=?').get('-100777')
  assert.ok(row, 'channel message stored')
  assert.equal(row.chat_title, 'Announce')
  assert.equal(row.text, 'Release day moved to Friday.')
  assert.equal(row.sender_name, 'Channel')
})

test('adding the bot to a group records the adding user as chat owner', async () => {
  const update = {
    update_id: 2,
    message: {
      message_id: 5,
      chat: { id: -555, type: 'group', title: 'Crew' },
      from: { id: 42, first_name: 'Owner' },
      new_chat_members: [{ id: 999000, is_bot: true, username: 'teleglancebot' }],
    },
  }
  await handleUpdate(db, TOKEN, update)
  assert.equal(chatOwner(db, -555), '42')
})

test('a plain group message is saved and triage hook runs at ingest', async () => {
  const seen = []
  const update = {
    update_id: 3,
    message: {
      message_id: 6,
      chat: { id: -555, type: 'group', title: 'Crew' },
      from: { id: 7, first_name: 'Ada' },
      text: 'Can you bring the keys tomorrow?',
    },
  }
  const tag = await handleUpdate(db, TOKEN, update, {
    triage: async (m) => { seen.push(m.text); return { rank: 'needs-a-reply', draftReply: 'Yes, 9am.', source: 'test' } },
  })
  assert.equal(tag, 'group-saved')
  assert.deepEqual(seen, ['Can you bring the keys tomorrow?'])
  const row = db.prepare('SELECT * FROM messages WHERE telegram_chat_id=? AND telegram_message_id=?').get('-555', '6')
  assert.equal(row.rank, 'needs-a-reply')
  assert.equal(row.draft_reply, 'Yes, 9am.')
})
