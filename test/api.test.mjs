import { test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb, upsertUser, createPairingCode, ingestMessage, setTriage, getMessage } from '../server/db.mjs'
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

test('successful claim DMs the pairing confirmation exactly once; failed and repeated claims do not', async () => {
  const notes = []
  const srv = createApp(db, { notifyPaired: async (userId, text) => { notes.push([userId, text]) } })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const b = `http://127.0.0.1:${srv.address().port}`
  const post = async (code) => {
    const r = await fetch(b + '/api/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
    return r.status
  }
  try {
    upsertUser(db, { id: 777, username: 'pairer', first_name: 'Pair' })
    const code = createPairingCode(db, 777)
    assert.equal(await post('000000'), 401)
    assert.equal(notes.length, 0, 'failed claim sends no DM')
    assert.equal(await post(code), 200)
    assert.equal(notes.length, 1, 'successful claim sends exactly one DM')
    assert.equal(String(notes[0][0]), '777', 'DM goes to the user who owned the code')
    assert.match(notes[0][1], /You're paired/)
    assert.equal(await post(code), 401)
    assert.equal(notes.length, 1, 'repeated claim sends no second DM')
  } finally { srv.close() }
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

// ---- Day 3-5 additions: triage fields, delivery, brief ----

test('noise-ranked messages never surface as cards; rank and draft are exposed', async () => {
  const noiseId = ingestMessage(db, { chatId: -1001, messageId: 10, senderId: 444, senderName: 'Noise', chatTitle: 'Builders', text: 'lol nice' })
  setTriage(db, noiseId, 'noise', null, 'gemini')
  const realId = ingestMessage(db, { chatId: -1001, messageId: 11, senderId: 555, senderName: 'Chi', chatTitle: 'Builders', text: 'Can you confirm the venue for Saturday practice?' })
  setTriage(db, realId, 'needs-a-reply', 'Confirmed, I will be there.', 'gemini')
  const top = await call('GET', '/api/cards/top', null, token)
  assert.equal(top.json.card.id, realId)
  assert.equal(top.json.card.rank, 'needs-a-reply')
  assert.equal(top.json.card.draftReply, 'Confirmed, I will be there.')
  const brief = await call('GET', '/api/brief', null, token)
  assert.equal(brief.status, 200)
  assert.ok(brief.json.brief.noiseFiltered >= 1)
  assert.equal(brief.json.brief.needsReply, 1)
})

test('approve with a sender posts the draft and marks delivery sent', async () => {
  const sent = []
  const srv = createApp(db, { sendReply: async (chatId, text) => { sent.push([chatId, text]); return { message_id: 99 } } })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const b = `http://127.0.0.1:${srv.address().port}`
  const top = await (await fetch(b + '/api/cards/top', { headers: { authorization: `Bearer ${token}` } })).json()
  const r = await fetch(`${b}/api/cards/${top.card.id}/approve`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  const j = await r.json()
  assert.equal(r.status, 200)
  assert.equal(j.delivered, true)
  assert.deepEqual(sent, [['-1001', 'Confirmed, I will be there.']])
  assert.equal(getMessage(db, top.card.id).delivery_status, 'sent')
  assert.equal(getMessage(db, top.card.id).status, 'approved')
  srv.close()
})

test('failed delivery keeps the card pending and records the failure', async () => {
  const id = ingestMessage(db, { chatId: -1009, messageId: 12, senderId: 666, senderName: 'Dee', chatTitle: 'Far Group', text: 'Please send the invoice today?' })
  setTriage(db, id, 'needs-a-reply', 'I will send it shortly.', 'gemini')
  const srv = createApp(db, { sendReply: async () => { throw new Error('chat not found') } })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const b = `http://127.0.0.1:${srv.address().port}`
  const r = await fetch(`${b}/api/cards/${id}/approve`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  const j = await r.json()
  assert.equal(r.status, 502)
  assert.equal(j.error, 'delivery_failed')
  const row = getMessage(db, id)
  assert.equal(row.status, 'pending')
  assert.equal(row.delivery_status, 'failed')
  const top = await (await fetch(b + '/api/cards/top', { headers: { authorization: `Bearer ${token}` } })).json()
  assert.equal(top.card.id, id)
  srv.close()
})
