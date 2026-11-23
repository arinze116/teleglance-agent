import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  openDb, ingestMessage, setTriage, setStatus, topCard, orderedPending,
  newPairingCode, createPairingCode, claimPairingCode, userForToken,
  setChatOwner, chatOwner, canSeeChat, hash,
} from '../server/db.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-db-test-'))
const db = openDb(path.join(dir, 'test.sqlite'))

const add = (text, rank) => {
  const id = ingestMessage(db, { chatId: -3001, messageId: id_seq++, senderId: 1, senderName: 'S', chatTitle: 'G', text })
  if (rank) setTriage(db, id, rank, rank === 'needs-a-reply' ? 'draft' : null, 'test')
  return id
}
let id_seq = 1

test('topCard orders by priority: needs-a-reply, worth-knowing, untriaged; FIFO within rank; noise hidden', () => {
  const wk = add('Standup moved to 10am.', 'worth-knowing')
  const nr1 = add('Can you confirm the venue?', 'needs-a-reply')
  const nr2 = add('Please send the invoice?', 'needs-a-reply')
  const un = add('Untriaged note.')
  const noise = add('lol nice', 'noise')

  assert.equal(topCard(db).id, nr1, 'needs-a-reply beats earlier worth-knowing')
  // next navigation follows display order, not raw id order
  assert.equal(topCard(db, nr1).id, nr2, 'FIFO within needs-a-reply')
  assert.equal(topCard(db, nr2).id, wk, 'worth-knowing after needs-a-reply')
  assert.equal(topCard(db, wk).id, un, 'untriaged last')
  assert.equal(topCard(db, un), null, 'noise never surfaces')

  setStatus(db, nr1, 'approved'); setStatus(db, nr2, 'approved')
  assert.equal(topCard(db).id, wk)
  setStatus(db, wk, 'dismissed'); setStatus(db, un, 'dismissed')
  assert.equal(topCard(db), null)
  assert.equal(orderedPending(db).length, 0)
  assert.ok(noise)
})

test('pairing codes are 6-digit strings across the full range', () => {
  for (let i = 0; i < 500; i++) {
    const c = newPairingCode()
    assert.match(c, /^\d{6}$/)
    const n = Number(c)
    assert.ok(n >= 100000 && n <= 999999)
  }
})

test('sessions expire: a session past its expiry is rejected and deleted', () => {
  const code = createPairingCode(db, 4242)
  const out = claimPairingCode(db, code)
  assert.ok(out && out.token)
  assert.equal(userForToken(db, out.token), '4242')
  db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(Date.now() - 1000, hash(out.token))
  assert.equal(userForToken(db, out.token), null)
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(hash(out.token))
  assert.equal(row, undefined, 'expired session row is removed')
})

test('chat ownership: first owner wins; visibility follows ownership', () => {
  setChatOwner(db, -4001, 111)
  setChatOwner(db, -4001, 222)
  assert.equal(chatOwner(db, -4001), '111')
  assert.equal(canSeeChat(db, -4001, 111), true)
  assert.equal(canSeeChat(db, -4001, 222), false)
  assert.equal(canSeeChat(db, -4999, 222), true, 'unowned chats stay visible (documented limit)')
  assert.equal(chatOwner(db, -4999), null)
})
