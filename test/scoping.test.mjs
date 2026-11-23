import { test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, upsertUser, claimPairingCode, createPairingCode, ingestMessage, setTriage, setChatOwner } from '../server/db.mjs'
import { createApp } from '../server/app.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-scope-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))
let server, base, tokOwner, tokOther, ownedId, openId

before(async () => {
  upsertUser(db, { id: 111, first_name: 'Owner' })
  upsertUser(db, { id: 222, first_name: 'Other' })
  tokOwner = claimPairingCode(db, createPairingCode(db, 111)).token
  tokOther = claimPairingCode(db, createPairingCode(db, 222)).token

  setChatOwner(db, -2001, 111) // group the owner brought the bot to
  ownedId = ingestMessage(db, { chatId: -2001, messageId: 1, senderId: 9, senderName: 'Ada', chatTitle: 'Owned Group', text: 'Owner-only question?' })
  setTriage(db, ownedId, 'needs-a-reply', 'Answer for owner group.', 'test')
  openId = ingestMessage(db, { chatId: -2002, messageId: 2, senderId: 9, senderName: 'Ada', chatTitle: 'Unowned Chat', text: 'Anyone-visible note?' })
  setTriage(db, openId, 'needs-a-reply', 'Answer for unowned chat.', 'test')

  server = createApp(db)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const call = async (method, p, tok) => {
  const r = await fetch(base + p, { method, headers: { authorization: `Bearer ${tok}` } })
  return { status: r.status, json: await r.json() }
}

test('another paired user cannot see, approve, or dismiss a card from an owned chat', async () => {
  const top = await call('GET', '/api/cards/top', tokOther)
  assert.equal(top.json.card.id, openId, 'other user sees only the unowned chat card')
  const ap = await call('POST', `/api/cards/${ownedId}/approve`, tokOther)
  assert.equal(ap.status, 404)
  const dis = await call('POST', `/api/cards/${ownedId}/dismiss`, tokOther)
  assert.equal(dis.status, 404)
  const brief = await call('GET', '/api/brief', tokOther)
  assert.equal(brief.json.brief.pending, 1, 'brief counts only visible chats')
})

test('the owner sees their chat first and can act on it', async () => {
  const top = await call('GET', '/api/cards/top', tokOwner)
  assert.equal(top.json.card.id, ownedId)
  const ap = await call('POST', `/api/cards/${ownedId}/approve`, tokOwner)
  assert.equal(ap.status, 200)
  const top2 = await call('GET', '/api/cards/top', tokOwner)
  assert.equal(top2.json.card.id, openId, 'unowned chat remains visible to the owner too')
})
