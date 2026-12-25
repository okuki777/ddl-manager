import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import {
  generatePassword,
  hashPassword,
  isValidUsername,
  normalizeUsername
} from './auth.mjs'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_device_id TEXT NOT NULL,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE (user_id, client_device_id)
  );
  CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);

  CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id);
  CREATE INDEX IF NOT EXISTS idx_tokens_device ON tokens(device_id);

  CREATE TABLE IF NOT EXISTS snapshots (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    data TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
    task_count INTEGER NOT NULL DEFAULT 0,
    done_count INTEGER NOT NULL DEFAULT 0,
    course_count INTEGER NOT NULL DEFAULT 0,
    notice_count INTEGER NOT NULL DEFAULT 0
  );
`

export function nowIso() {
  return new Date().toISOString()
}

export function openCloudDb(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec(SCHEMA)
  return db
}

/**
 * 确保管理员账号存在。
 * - 用户提供 DDL_ADMIN_PASSWORD 时，以该密码更新/创建管理员（方便本地启动和重置密码）。
 * - 未提供且已有管理员时保持原密码不变。
 * - 首次启动且未提供密码时生成一次性随机密码，由调用方打印到控制台。
 */
export function ensureAdmin(db, { username = 'admin', password } = {}) {
  const normalized = normalizeUsername(username)
  if (!isValidUsername(normalized)) {
    throw new Error('管理员用户名需要是 3~32 位的字母、数字、点、下划线、@ 或连字符')
  }
  if (password !== undefined && password !== null) {
    const problem = validateAdminPassword(password)
    if (problem) throw new Error(problem)
  }

  const existing = db.prepare('SELECT id, username, role FROM users WHERE username = ? COLLATE NOCASE').get(normalized)
  if (existing && existing.role !== 'admin') {
    throw new Error(`用户名 ${normalized} 已被普通用户占用，无法用作管理员`)
  }

  if (existing) {
    if (password !== undefined && password !== null) {
      const { salt, hash } = hashPassword(password)
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, existing.id)
      return { id: Number(existing.id), username: existing.username, created: false, generatedPassword: null }
    }
    return { id: Number(existing.id), username: existing.username, created: false, generatedPassword: null }
  }

  // 已有其他管理员且本次没有提供密码：不新增一个无人知道密码的管理员账号。
  const adminCount = Number(db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count)
  if (adminCount > 0 && (password === undefined || password === null)) {
    const first = db.prepare("SELECT id, username FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get()
    return { id: Number(first.id), username: first.username, created: false, generatedPassword: null }
  }

  const generatedPassword = password === undefined || password === null ? generatePassword() : null
  const actualPassword = password ?? generatedPassword
  const { salt, hash } = hashPassword(actualPassword)
  const result = db
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, password_salt, role, created_at)
       VALUES (?, '管理员', ?, ?, 'admin', ?)`
    )
    .run(normalized, hash, salt, nowIso())
  return {
    id: Number(result.lastInsertRowid),
    username: normalized,
    created: true,
    generatedPassword
  }
}

function validateAdminPassword(password) {
  if (typeof password !== 'string' || password.length < 8) return '管理员密码至少需要 8 个字符'
  if (password.length > 128) return '管理员密码不能超过 128 个字符'
  return null
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore rollback failure
    }
    throw error
  }
}
