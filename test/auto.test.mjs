import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, autoReplyEnabled, setChatOwner } from '../server/db.mjs'
import { handleUpdate, parseAutoCommand } from '../server/bot.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-auto-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))
const TOKEN = '999000:FAKE-TEST-TOKEN'

const needsReply = async () => ({ rank: 'needs-a-reply', draftReply: 'Draft reply here.', source: 'test' })
const worthKnowing = async () => ({ rank: 'worth-knowing', draftReply: null, source: 'test' })

function recorder(fail = false) {
  const calls = []
  const fn = async (token, chatId, text, replyTo = null) => {
    calls.push({ chatId: String(chatId), text, replyTo })
    if (fail) throw new Error('telegram down')
    return { message_id: 5000 + calls.length }
  }
  return { calls, fn }
}

const channelPost = (id, chatId, text) => ({
  update_id: id,
  channel_post: {
    message_id: id,
    chat: { id: chatId, type: 'channel', title: 'Chan' },
    sender_chat: { id: chatId, type: 'channel', title: 'Chan' },
    text,
  },
})
const groupMsg = (id, chatId, fromId, text) => ({
  update_id: id,
  message: {
    message_id: id,
    chat: { id: chatId, type: 'supergroup', title: 'Crew' },
    from: { id: fromId, first_name: 'User' + fromId },
    text,
  },
})
const rowFor = (chatId, messageId) =>
  db.prepare('SELECT * FROM messages WHERE telegram_chat_id=? AND telegram_message_id=?').get(String(chatId), String(messageId))

test('parseAutoCommand recognises the command forms and nothing else', () => {
  assert.deepEqual(parseAutoCommand('/auto'), { chatIdArg: null, arg: null })
  assert.deepEqual(parseAutoCommand('/auto on'), { chatIdArg: null, arg: 'on' })
  assert.deepEqual(parseAutoCommand('/auto@teleglancebot off'), { chatIdArg: null, arg: 'off' })
  assert.deepEqual(parseAutoCommand('/auto -100123 on'), { chatIdArg: '-100123', arg: 'on' })
  assert.equal(parseAutoCommand('auto on'), null)
  assert.equal(parseAutoCommand('/autonomous on'), null)
  assert.equal(parseAutoCommand('Can you confirm the auto is on?'), null)
})

test('channel post triaged needs-a-reply auto-posts its draft by default', async () => {
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, channelPost(101, -100901, 'Is the demo still on?'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'auto-replied')
  assert.equal(rec.calls.length, 1)
  assert.equal(rec.calls[0].chatId, '-100901')
  assert.equal(rec.calls[0].text, 'Draft reply here.')
  assert.equal(rec.calls[0].replyTo, null, 'channel auto-post is not threaded')
  const row = rowFor(-100901, 101)
  assert.equal(row.status, 'approved')
  assert.equal(row.delivery_status, 'sent')
  assert.equal(row.auto_sent, 1, 'auto-post is marked as automatic, never as a human approval')
})

test('channel worth-knowing post never auto-posts', async () => {
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, channelPost(102, -100901, 'Release moved to Friday.'), { triage: worthKnowing, sendMessage: rec.fn })
  assert.equal(tag, 'group-saved')
  assert.equal(rec.calls.length, 0)
  assert.equal(rowFor(-100901, 102).status, 'pending')
})

test('/auto off posted inside a channel disables its auto-reply, and the command is not a card', async () => {
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, channelPost(103, -100902, '/auto off'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'auto-command')
  assert.equal(rowFor(-100902, 103), undefined, 'command not ingested')
  assert.equal(autoReplyEnabled(db, -100902, 'channel'), false)
  const tag2 = await handleUpdate(db, TOKEN, channelPost(104, -100902, 'Is the demo still on?'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag2, 'group-saved')
  const row = rowFor(-100902, 104)
  assert.equal(row.status, 'pending')
  assert.equal(row.auto_sent, 0)
  assert.ok(rec.calls.every((c) => c.text !== 'Draft reply here.'), 'draft never posted while off')
})

test('group messages stay approve-first by default even when they need a reply', async () => {
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, groupMsg(105, -100903, 7, 'Can you confirm?'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'group-saved')
  assert.equal(rec.calls.length, 0)
  assert.equal(rowFor(-100903, 105).status, 'pending')
})

test('group owner can switch auto-reply on with /auto, and the next needy message auto-posts threaded', async () => {
  setChatOwner(db, -100904, 42)
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, groupMsg(106, -100904, 42, '/auto on'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'auto-command')
  assert.equal(rowFor(-100904, 106), undefined, 'command not ingested')
  assert.equal(autoReplyEnabled(db, -100904, 'supergroup'), true)
  const tag2 = await handleUpdate(db, TOKEN, groupMsg(107, -100904, 7, 'Can you confirm?'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag2, 'auto-replied')
  const post = rec.calls.find((c) => c.text === 'Draft reply here.')
  assert.ok(post, 'draft posted')
  assert.equal(post.replyTo, 107, 'group auto-reply threads to the original message')
  const row = rowFor(-100904, 107)
  assert.equal(row.status, 'approved')
  assert.equal(row.auto_sent, 1)
})

test('a group member who is neither owner nor admin cannot toggle /auto', async () => {
  setChatOwner(db, -100905, 42)
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, groupMsg(108, -100905, 7, '/auto on'), {
    triage: needsReply, sendMessage: rec.fn, isAdmin: async () => false,
  })
  assert.equal(tag, 'auto-command-denied')
  assert.equal(autoReplyEnabled(db, -100905, 'supergroup'), false)
})

test('a group admin who is not the recorded owner can toggle /auto', async () => {
  setChatOwner(db, -100906, 42)
  const rec = recorder()
  const tag = await handleUpdate(db, TOKEN, groupMsg(109, -100906, 7, '/auto on'), {
    triage: needsReply, sendMessage: rec.fn, isAdmin: async () => true,
  })
  assert.equal(tag, 'auto-command')
  assert.equal(autoReplyEnabled(db, -100906, 'supergroup'), true)
})

test('a failed auto-send leaves the card pending for manual approval, marked failed, never looped', async () => {
  const rec = recorder(true)
  const tag = await handleUpdate(db, TOKEN, channelPost(110, -100907, 'Is the demo still on?'), { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'group-saved')
  assert.equal(rec.calls.length, 1, 'exactly one send attempt')
  const row = rowFor(-100907, 110)
  assert.equal(row.status, 'pending')
  assert.equal(row.delivery_status, 'failed')
  assert.equal(row.auto_sent, 0)
})

test('a needs-a-reply with an empty draft never auto-posts', async () => {
  const rec = recorder()
  const noDraft = async () => ({ rank: 'needs-a-reply', draftReply: null, source: 'test' })
  const tag = await handleUpdate(db, TOKEN, channelPost(111, -100908, 'Hello?'), { triage: noDraft, sendMessage: rec.fn })
  assert.equal(tag, 'group-saved')
  assert.equal(rec.calls.length, 0)
  assert.equal(rowFor(-100908, 111).status, 'pending')
})

test('the owner can toggle a group from their bot DM with /auto <chatId> off', async () => {
  setChatOwner(db, -100909, 42)
  const rec = recorder()
  const dm = {
    update_id: 112,
    message: {
      message_id: 112,
      chat: { id: 42, type: 'private' },
      from: { id: 42, first_name: 'Owner' },
      text: '/auto -100909 on',
    },
  }
  const tag = await handleUpdate(db, TOKEN, dm, { triage: needsReply, sendMessage: rec.fn })
  assert.equal(tag, 'auto-command')
  assert.equal(autoReplyEnabled(db, -100909, 'supergroup'), true)
  assert.equal(rowFor(42, 112), undefined, 'DM command not ingested as a card')
})
