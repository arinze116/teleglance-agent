import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomInt, createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function openDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      telegram_user_id TEXT PRIMARY KEY,
      username TEXT,
      first_name TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pairing_codes (
      code_hash TEXT PRIMARY KEY,
      telegram_user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      telegram_user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_chat_id TEXT NOT NULL,
      telegram_message_id TEXT,
      sender_id TEXT,
      sender_name TEXT,
      chat_title TEXT,
      text TEXT NOT NULL,
      received_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','dismissed')),
      status_changed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS chat_owners (
      telegram_chat_id TEXT PRIMARY KEY,
      telegram_user_id TEXT NOT NULL,
      linked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
  `)
  // Day 3/4 migration: triage + delivery columns (idempotent).
  const cols = db.prepare(`PRAGMA table_info(messages)`).all().map((r) => r.name)
  const add = (name, type) => { if (!cols.includes(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`) }
  add('rank', 'TEXT')
  add('draft_reply', 'TEXT')
  add('triage_source', 'TEXT')
  add('delivery_status', 'TEXT')
  add('delivery_error', 'TEXT')
  // Sessions expire (30 days). Migration for DBs created before expiry existed.
  const scols = db.prepare(`PRAGMA table_info(sessions)`).all().map((r) => r.name)
  if (!scols.includes('expires_at')) {
    db.exec(`ALTER TABLE sessions ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0`)
    // Existing sessions get a bounded life from their creation date instead
    // of being killed outright by the upgrade.
    db.prepare('UPDATE sessions SET expires_at = created_at + ? WHERE expires_at = 0').run(30 * 24 * 60 * 60 * 1000)
  }
  return db
}

export const hash = (s) => createHash('sha256').update(String(s)).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')
// Pairing codes come from the CSPRNG: a 6-digit code is the only barrier
// between a stranger and a pairing, so Math.random() is not good enough.
export const newPairingCode = () => String(randomInt(100000, 1000000))

export function upsertUser(db, u) {
  db.prepare(`INSERT INTO users(telegram_user_id, username, first_name, created_at)
    VALUES(?,?,?,?) ON CONFLICT(telegram_user_id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name`)
    .run(String(u.id), u.username || null, u.first_name || null, new Date().toISOString())
}

export function createPairingCode(db, telegramUserId, ttlMs = 10 * 60 * 1000) {
  const code = newPairingCode()
  const now = Date.now()
  db.prepare('DELETE FROM pairing_codes WHERE telegram_user_id=?').run(String(telegramUserId))
  db.prepare('INSERT INTO pairing_codes(code_hash, telegram_user_id, expires_at) VALUES(?,?,?)')
    .run(hash(code), String(telegramUserId), now + ttlMs)
  return code
}

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

export function claimPairingCode(db, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return null
  const row = db.prepare('SELECT * FROM pairing_codes WHERE code_hash=?').get(hash(code))
  if (!row || row.used_at || row.expires_at < Date.now()) return null
  db.prepare('UPDATE pairing_codes SET used_at=? WHERE code_hash=?').run(Date.now(), hash(code))
  const token = newToken()
  const now = Date.now()
  db.prepare('INSERT INTO sessions(token_hash, telegram_user_id, created_at, expires_at) VALUES(?,?,?,?)')
    .run(hash(token), row.telegram_user_id, now, now + SESSION_TTL_MS)
  return { token, telegramUserId: row.telegram_user_id }
}

export function userForToken(db, token) {
  if (!token) return null
  const row = db.prepare('SELECT telegram_user_id, expires_at FROM sessions WHERE token_hash=?').get(hash(token))
  if (!row) return null
  // Sessions minted before expiry existed carry expires_at = 0; treat them
  // as expired so every live session has a bounded lifetime.
  if (!row.expires_at || row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token))
    return null
  }
  return row.telegram_user_id
}

export function ingestMessage(db, m) {
  const info = db.prepare(`INSERT INTO messages(telegram_chat_id, telegram_message_id, sender_id, sender_name, chat_title, text, received_at)
    VALUES(?,?,?,?,?,?,?)`).run(
    String(m.chatId), m.messageId != null ? String(m.messageId) : null,
    m.senderId != null ? String(m.senderId) : null, m.senderName || null,
    m.chatTitle || null, String(m.text).slice(0, 4000), m.receivedAt || new Date().toISOString())
  return Number(info.lastInsertRowid)
}

export function setTriage(db, id, rank, draftReply, source) {
  db.prepare('UPDATE messages SET rank=?, draft_reply=?, triage_source=? WHERE id=?')
    .run(rank, draftReply || null, source || null, id)
}

export function getMessage(db, id) {
  return db.prepare('SELECT * FROM messages WHERE id=?').get(id) || null
}

// --- Chat ownership (per-user scoping) -------------------------------------
// A chat becomes owned by the Telegram user who brought the bot to it: the
// user who added the bot to a group, or the user in a DM. Ownership is
// recorded once (first owner wins) and never silently transferred.
// A paired user sees a card only if the chat is theirs, or if the chat has
// no recorded owner. Unowned chats exist where Telegram does not identify
// who added the bot (channel posts carry no user), and in rows ingested
// before ownership existed. That fallback is a documented limit, not a
// silent one: see README, Honest limits.
export function setChatOwner(db, chatId, telegramUserId) {
  if (telegramUserId == null) return
  db.prepare('INSERT OR IGNORE INTO chat_owners(telegram_chat_id, telegram_user_id, linked_at) VALUES(?,?,?)')
    .run(String(chatId), String(telegramUserId), new Date().toISOString())
}
export function chatOwner(db, chatId) {
  const r = db.prepare('SELECT telegram_user_id FROM chat_owners WHERE telegram_chat_id=?').get(String(chatId))
  return r ? r.telegram_user_id : null
}
export function canSeeChat(db, chatId, telegramUserId) {
  if (telegramUserId == null) return true
  const owner = chatOwner(db, chatId)
  return owner === null || owner === String(telegramUserId)
}

const RANK_ORDER = `CASE rank WHEN 'needs-a-reply' THEN 0 WHEN 'worth-knowing' THEN 1 ELSE 2 END`

// Pending cards in display order: needs-a-reply first, then worth-knowing,
// then untriaged; FIFO (oldest first) inside each rank. Noise never
// surfaces. When a user is given, only cards from chats visible to them.
export function orderedPending(db, telegramUserId = null) {
  return db.prepare(`SELECT m.* FROM messages m
    LEFT JOIN chat_owners o ON o.telegram_chat_id = m.telegram_chat_id
    WHERE m.status='pending' AND (m.rank IS NULL OR m.rank != 'noise')
      AND (? IS NULL OR o.telegram_user_id IS NULL OR o.telegram_user_id = ?)
    ORDER BY ${RANK_ORDER}, m.id ASC LIMIT 500`).all(
      telegramUserId == null ? null : String(telegramUserId),
      telegramUserId == null ? null : String(telegramUserId))
}

export function topCard(db, afterId = 0, telegramUserId = null) {
  const rows = orderedPending(db, telegramUserId)
  if (!afterId) return rows[0] || null
  const i = rows.findIndex((r) => r.id === Number(afterId))
  if (i === -1) return rows[0] || null
  return rows[i + 1] || null
}

// Undo a status flip (used when delivery fails after an approve claimed
// the card: the card returns to pending, nothing silently vanishes).
export function revertStatus(db, id, fromStatus) {
  const info = db.prepare(`UPDATE messages SET status='pending', status_changed_at=? WHERE id=? AND status=?`)
    .run(new Date().toISOString(), id, fromStatus)
  return info.changes > 0
}
export function setStatus(db, id, status) {
  const info = db.prepare(`UPDATE messages SET status=?, status_changed_at=? WHERE id=? AND status='pending'`)
    .run(status, new Date().toISOString(), id)
  return info.changes > 0
}
export function setDelivery(db, id, deliveryStatus, error = null) {
  db.prepare('UPDATE messages SET delivery_status=?, delivery_error=? WHERE id=?')
    .run(deliveryStatus, error, id)
}

// Track 04 brief: what the assistant filtered and what still needs the user.
export function briefCounts(db, telegramUserId = null) {
  // Same visibility rule as the card queue: a user's brief counts only the
  // chats they can see.
  const vis = `FROM messages m LEFT JOIN chat_owners o ON o.telegram_chat_id = m.telegram_chat_id
    WHERE (? IS NULL OR o.telegram_user_id IS NULL OR o.telegram_user_id = ?)`
  const u = telegramUserId == null ? null : String(telegramUserId)
  const one = (cond) => Number(db.prepare(`SELECT COUNT(*) c ${vis} AND ${cond}`).get(u, u).c || 0)
  return {
    pending: one(`m.status='pending' AND (m.rank IS NULL OR m.rank != 'noise')`),
    needsReply: one(`m.status='pending' AND m.rank='needs-a-reply'`),
    worthKnowing: one(`m.status='pending' AND m.rank='worth-knowing'`),
    noiseFiltered: one(`m.rank='noise'`),
    handled: one(`m.status IN ('approved','dismissed')`),
  }
}
export function getKv(db, k) { const r = db.prepare('SELECT value FROM kv WHERE key=?').get(k); return r ? r.value : null }
export function setKv(db, k, v) { db.prepare('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)) }
