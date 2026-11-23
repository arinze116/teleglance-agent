import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash } from 'node:crypto'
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
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
  `)
  return db
}

export const hash = (s) => createHash('sha256').update(String(s)).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')
export const newPairingCode = () => String(Math.floor(100000 + Math.random() * 900000))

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

export function claimPairingCode(db, code) {
  if (!/^\d{6}$/.test(String(code || ''))) return null
  const row = db.prepare('SELECT * FROM pairing_codes WHERE code_hash=?').get(hash(code))
  if (!row || row.used_at || row.expires_at < Date.now()) return null
  db.prepare('UPDATE pairing_codes SET used_at=? WHERE code_hash=?').run(Date.now(), hash(code))
  const token = newToken()
  db.prepare('INSERT INTO sessions(token_hash, telegram_user_id, created_at) VALUES(?,?,?)')
    .run(hash(token), row.telegram_user_id, Date.now())
  return { token, telegramUserId: row.telegram_user_id }
}

export function userForToken(db, token) {
  if (!token) return null
  const row = db.prepare('SELECT telegram_user_id FROM sessions WHERE token_hash=?').get(hash(token))
  return row ? row.telegram_user_id : null
}

export function ingestMessage(db, m) {
  const info = db.prepare(`INSERT INTO messages(telegram_chat_id, telegram_message_id, sender_id, sender_name, chat_title, text, received_at)
    VALUES(?,?,?,?,?,?,?)`).run(
    String(m.chatId), m.messageId != null ? String(m.messageId) : null,
    m.senderId != null ? String(m.senderId) : null, m.senderName || null,
    m.chatTitle || null, String(m.text).slice(0, 4000), m.receivedAt || new Date().toISOString())
  return Number(info.lastInsertRowid)
}

export function topCard(db, afterId = 0) {
  return db.prepare(`SELECT * FROM messages WHERE status='pending' AND id>? ORDER BY id ASC LIMIT 1`).get(afterId) || null
}
export function setStatus(db, id, status) {
  const info = db.prepare(`UPDATE messages SET status=?, status_changed_at=? WHERE id=? AND status='pending'`)
    .run(status, new Date().toISOString(), id)
  return info.changes > 0
}
export function getKv(db, k) { const r = db.prepare('SELECT value FROM kv WHERE key=?').get(k); return r ? r.value : null }
export function setKv(db, k, v) { db.prepare('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)) }
