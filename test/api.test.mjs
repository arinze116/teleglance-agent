import { test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, upsertUser, createPairingCode, ingestMessage } from '../server/db.mjs'
import { createApp } from '../server/app.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))
let server, base, token

before(async () => {
  upsertUser(db, { id: 111, username: 'tester', first_name: 'Test' })
  ingestMessage(db, { chatId: -1001, messageId: 1, senderId: 222, senderName: 'Ada', chatTitle: 'Builders', text: 'Can you review the demo script today?' })
  ingestMessage(db, { chatId: -1001, messageId: 2, senderId: 333, senderName: 'Bola', chatTitle: 'Builders', text: 'Standup moved to 10am tomorrow.' })
  server = createApp(db)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const call = async (method, p, body, tok) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json() }
}

test('pairing claim issues a session token; bad code rejected', async () => {
  const code = createPairingCode(db, 111)
  const bad = await call('POST', '/api/pair/claim', { code: '000000' })
  assert.equal(bad.status, 401)
  const ok = await call('POST', '/api/pair/claim', { code })
  assert.equal(ok.status, 200)
  token = ok.json.token
  assert.ok(token)
  const reuse = await call('POST', '/api/pair/claim', { code })
  assert.equal(reuse.status, 401)
})

test('cards require auth', async () => {
  const r = await call('GET', '/api/cards/top')
  assert.equal(r.status, 401)
})

test('top returns oldest pending; approve flips status and advances', async () => {
  const top = await call('GET', '/api/cards/top', null, token)
  assert.equal(top.json.card.sender, 'Ada')
  const next = await call('GET', '/api/cards/next?after=' + top.json.card.id, null, token)
  assert.equal(next.json.card.sender, 'Bola')
  const ap = await call('POST', `/api/cards/${top.json.card.id}/approve`, {}, token)
  assert.equal(ap.status, 200)
  assert.equal(ap.json.next.sender, 'Bola')
  const again = await call('POST', `/api/cards/${top.json.card.id}/approve`, {}, token)
  assert.equal(again.status, 404)
})

test('dismiss removes card; empty queue returns null card', async () => {
  const top = await call('GET', '/api/cards/top', null, token)
  const d = await call('POST', `/api/cards/${top.json.card.id}/dismiss`, {}, token)
  assert.equal(d.status, 200)
  const empty = await call('GET', '/api/cards/top', null, token)
  assert.equal(empty.json.card, null)
})
