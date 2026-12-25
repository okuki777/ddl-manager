import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  ensureAdmin,
  nowIso,
  openCloudDb,
  withTransaction
} from './db.mjs'
import {
  hashPassword,
  hashToken,
  isValidUsername,
  issueToken,
  normalizeUsername,
  validatePassword,
  verifyPassword
} from './auth.mjs'

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url))
const CLOUD_DIR = path.resolve(SERVER_DIR, '..')
const DEFAULT_ADMIN_DIR = path.join(CLOUD_DIR, 'admin')
const DEFAULT_DB_PATH = path.join(CLOUD_DIR, 'data', 'cloud.db')

const USER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000
const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_TASK_PREVIEW = 100
const ADMIN_STATIC_CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(body)
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } })
}

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function integerOrZero(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

async function readJson(req) {
  const chunks = []
  let size = 0
  let tooLarge = false
  await new Promise((resolve, reject) => {
    req.on('data', (chunk) => {
      if (tooLarge) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', resolve)
    req.on('error', reject)
  })
  if (tooLarge) throw new HttpError(413, 'payload_too_large', '同步数据过大，无法保存')
  if (chunks.length === 0) throw new HttpError(400, 'invalid_json', '请求体不能为空')
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体不是合法的 JSON')
  }
  if (!asRecord(parsed)) throw new HttpError(400, 'invalid_request', '请求体需要是 JSON 对象')
  return parsed
}

function parseAuthorization(req) {
  const header = req.headers.authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(header)
  return match ? match[1].trim() : null
}

function userView(row) {
  return {
    id: integerOrZero(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    role: String(row.role),
    disabled: Boolean(row.disabled),
    createdAt: String(row.created_at),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null
  }
}

function deviceView(row) {
  return {
    id: integerOrZero(row.id),
    clientDeviceId: String(row.client_device_id),
    name: String(row.name),
    platform: String(row.platform),
    createdAt: String(row.created_at),
    lastSeenAt: String(row.last_seen_at)
  }
}

function authenticate(req, db) {
  const token = parseAuthorization(req)
  if (!token) throw new HttpError(401, 'unauthorized', '请先登录')
  const tokenHash = hashToken(token)
  const row = db
    .prepare(
      `SELECT t.id AS token_id, t.user_id, t.device_id, t.expires_at,
              u.username, u.display_name, u.role, u.disabled
       FROM tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash)
  if (!row) throw new HttpError(401, 'unauthorized', '登录已失效，请重新登录')
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
    db.prepare('DELETE FROM tokens WHERE id = ?').run(row.token_id)
    throw new HttpError(401, 'unauthorized', '登录已过期，请重新登录')
  }
  if (row.disabled) throw new HttpError(403, 'account_disabled', '账号已被停用，请联系管理员')
  const now = nowIso()
  db.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?').run(now, row.token_id)
  if (row.device_id !== null && row.device_id !== undefined) {
    db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, row.device_id)
  }
  return {
    tokenId: integerOrZero(row.token_id),
    userId: integerOrZero(row.user_id),
    deviceId: row.device_id === null || row.device_id === undefined ? null : integerOrZero(row.device_id),
    user: userView(row)
  }
}

function requireAdmin(req, db) {
  const auth = authenticate(req, db)
  if (auth.user.role !== 'admin') throw new HttpError(403, 'forbidden', '需要管理员权限')
  return auth
}

function requireUser(req, db) {
  const auth = authenticate(req, db)
  if (auth.user.role !== 'user') throw new HttpError(403, 'forbidden', '管理员账号不能用于同步')
  return auth
}

function issueSession(db, { userId, role, deviceId }) {
  const token = issueToken()
  const now = Date.now()
  const ttl = role === 'admin' ? ADMIN_SESSION_TTL_MS : USER_SESSION_TTL_MS
  const expiresAt = new Date(now + ttl).toISOString()
  db.prepare('DELETE FROM tokens WHERE expires_at <= ?').run(new Date(now).toISOString())
  db.prepare(
    `INSERT INTO tokens (token_hash, user_id, device_id, created_at, expires_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(hashToken(token), userId, deviceId ?? null, new Date(now).toISOString(), expiresAt, null)
  return { token, expiresAt }
}

function normalizeDevice(body) {
  const rawId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
  const clientDeviceId = (rawId || crypto.randomUUID()).slice(0, 128)
  const rawName = typeof body.deviceName === 'string' ? body.deviceName.trim() : ''
  const name = (rawName || '未命名设备').slice(0, 80)
  const rawPlatform = typeof body.platform === 'string' ? body.platform.trim() : ''
  const platform = (rawPlatform || 'unknown').slice(0, 32)
  return { clientDeviceId, name, platform }
}

function upsertDevice(db, userId, device) {
  const existing = db
    .prepare('SELECT id FROM devices WHERE user_id = ? AND client_device_id = ?')
    .get(userId, device.clientDeviceId)
  const now = nowIso()
  if (existing) {
    db.prepare(
      'UPDATE devices SET name = ?, platform = ?, last_seen_at = ? WHERE id = ?'
    ).run(device.name, device.platform, now, existing.id)
    return integerOrZero(existing.id)
  }
  const result = db
    .prepare(
      `INSERT INTO devices (user_id, client_device_id, name, platform, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, device.clientDeviceId, device.name, device.platform, now, now)
  return Number(result.lastInsertRowid)
}

function validateDisplayName(body, username) {
  const raw = typeof body.displayName === 'string' ? body.displayName.trim() : ''
  const displayName = raw || username
  if (displayName.length > 60) {
    throw new HttpError(400, 'validation_error', '昵称不能超过 60 个字符')
  }
  return displayName
}

function registrationBodyCheck(body) {
  const username = normalizeUsername(body.username)
  if (!isValidUsername(username)) {
    throw new HttpError(
      400,
      'validation_error',
      '用户名需要是 3~32 位的字母、数字、点、下划线、@ 或连字符'
    )
  }
  const passwordProblem = validatePassword(body.password)
  if (passwordProblem) throw new HttpError(400, 'validation_error', passwordProblem)
  return username
}

function publicSessionPayload({ token, expiresAt, user, device }) {
  return {
    token,
    expiresAt,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      disabled: user.disabled,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt ?? null
    },
    ...(device ? { device } : {})
  }
}

function validateSnapshot(data) {
  if (!asRecord(data)) throw new HttpError(400, 'invalid_snapshot', '同步数据格式不正确')
  if (data.format !== 'ddl-manager-backup' || data.version !== 1) {
    throw new HttpError(400, 'invalid_snapshot', '同步数据需要是 DDL 管家备份格式（version 1）')
  }
  for (const key of ['courses', 'notices', 'tasks']) {
    const list = data[key]
    if (!Array.isArray(list) || list.some((item) => !asRecord(item))) {
      throw new HttpError(400, 'invalid_snapshot', `同步数据的 ${key} 字段格式不正确`)
    }
  }
  if (!asRecord(data.settings)) {
    throw new HttpError(400, 'invalid_snapshot', '同步数据的 settings 字段格式不正确')
  }
  const settings = data.settings
  // API Key 等设备本地密钥不进入云端；这里只保留备份格式里本来就允许的三个非敏感字段。
  const safeData = {
    format: 'ddl-manager-backup',
    version: 1,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : nowIso(),
    courses: data.courses,
    notices: data.notices,
    tasks: data.tasks,
    settings: {
      apiBase: typeof settings.apiBase === 'string' ? settings.apiBase : '',
      model: typeof settings.model === 'string' ? settings.model : '',
      dailyMinutes: Number.isFinite(Number(settings.dailyMinutes)) ? Number(settings.dailyMinutes) : 120
    }
  }
  const doneCount = safeData.tasks.filter((task) => task.status === 'done').length
  return {
    safeData,
    summary: {
      taskCount: safeData.tasks.length,
      doneCount,
      courseCount: safeData.courses.length,
      noticeCount: safeData.notices.length
    }
  }
}

function snapshotPreview(snapshot) {
  if (!snapshot || !snapshot.data) return null
  let data
  try {
    data = JSON.parse(String(snapshot.data))
  } catch {
    return null
  }
  const tasks = Array.isArray(data.tasks) ? data.tasks : []
  const courses = Array.isArray(data.courses) ? data.courses : []
  const settings = asRecord(data.settings) ? data.settings : {}
  return {
    tasks: tasks.slice(0, MAX_TASK_PREVIEW).map((task) => ({
      title: typeof task.title === 'string' ? task.title : '',
      courseName: typeof task.courseName === 'string' ? task.courseName : null,
      status: typeof task.status === 'string' ? task.status : 'todo',
      dueAt: typeof task.due_at === 'string' ? task.due_at : null,
      priority: typeof task.priority === 'string' ? task.priority : 'medium',
      subtaskCount: Array.isArray(task.subtasks) ? task.subtasks.length : 0
    })),
    tasksTruncated: tasks.length > MAX_TASK_PREVIEW,
    taskCount: tasks.length,
    courses: courses.slice(0, MAX_TASK_PREVIEW).map((course) => ({
      name: typeof course.name === 'string' ? course.name : '',
      teacher: typeof course.teacher === 'string' ? course.teacher : null,
      archived: Boolean(course.archived)
    })),
    coursesTruncated: courses.length > MAX_TASK_PREVIEW,
    courseCount: courses.length,
    settings: {
      apiBase: typeof settings.apiBase === 'string' ? settings.apiBase : '',
      model: typeof settings.model === 'string' ? settings.model : '',
      dailyMinutes: Number.isFinite(Number(settings.dailyMinutes)) ? Number(settings.dailyMinutes) : 120
    }
  }
}

function adminUserListItem(row) {
  return {
    id: integerOrZero(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    disabled: Boolean(row.disabled),
    createdAt: String(row.created_at),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    deviceCount: integerOrZero(row.device_count),
    sync:
      row.sync_revision === null || row.sync_revision === undefined
        ? null
        : {
            revision: integerOrZero(row.sync_revision),
            updatedAt: String(row.sync_updated_at),
            taskCount: integerOrZero(row.task_count),
            doneCount: integerOrZero(row.done_count),
            courseCount: integerOrZero(row.course_count),
            noticeCount: integerOrZero(row.notice_count)
          }
  }
}

function listAdminUsers(db, { q = '', status = 'all', limit = 20, offset = 0 } = {}) {
  const where = ["u.role = 'user'"]
  const params = []
  const query = q.trim()
  if (query) {
    where.push('(instr(lower(u.username), lower(?)) > 0 OR instr(lower(u.display_name), lower(?)) > 0)')
    params.push(query, query)
  }
  if (status === 'active') where.push('u.disabled = 0')
  else if (status === 'disabled') where.push('u.disabled = 1')
  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = integerOrZero(
    db.prepare(`SELECT COUNT(*) AS count FROM users u ${whereSql}`).get(...params).count
  )
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.disabled, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM devices d WHERE d.user_id = u.id) AS device_count,
              s.revision AS sync_revision, s.updated_at AS sync_updated_at,
              s.task_count AS task_count, s.done_count AS done_count,
              s.course_count AS course_count, s.notice_count AS notice_count
       FROM users u
       LEFT JOIN snapshots s ON s.user_id = u.id
       ${whereSql}
       ORDER BY COALESCE(s.updated_at, u.last_login_at, u.created_at) DESC, u.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset)
  return { total, items: rows.map(adminUserListItem) }
}

async function handleApi(req, res, url, ctx) {
  const { db, registrationEnabled } = ctx
  const method = req.method || 'GET'
  const pathname = url.pathname

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'ddl-cloud', time: nowIso() })
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    if (!registrationEnabled) {
      throw new HttpError(403, 'registration_disabled', '当前服务器已关闭注册')
    }
    const body = await readJson(req)
    const username = registrationBodyCheck(body)
    const displayName = validateDisplayName(body, username)
    const device = normalizeDevice(body)
    const password = hashPassword(String(body.password))
    const duplicate = db
      .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
      .get(username)
    if (duplicate) throw new HttpError(409, 'username_taken', '这个用户名已经被使用')
    const session = withTransaction(db, () => {
      const result = db
        .prepare(
          `INSERT INTO users (username, display_name, password_hash, password_salt, role, created_at, last_login_at)
           VALUES (?, ?, ?, ?, 'user', ?, ?)`
        )
        .run(username, displayName, password.hash, password.salt, nowIso(), nowIso())
      const userId = Number(result.lastInsertRowid)
      const deviceId = upsertDevice(db, userId, device)
      const issued = issueSession(db, { userId, role: 'user', deviceId })
      const row = db
        .prepare('SELECT id, username, display_name, role, disabled, created_at, last_login_at FROM users WHERE id = ?')
        .get(userId)
      return {
        ...issued,
        user: userView(row),
        device: { ...device, id: deviceId }
      }
    })
    return sendJson(res, 201, publicSessionPayload(session))
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJson(req)
    const username = normalizeUsername(body.username)
    const password = typeof body.password === 'string' ? body.password : ''
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(username)
    if (!row || row.role !== 'user' || !verifyPassword(password, row.password_salt, row.password_hash)) {
      throw new HttpError(401, 'invalid_credentials', '用户名或密码错误')
    }
    if (row.disabled) throw new HttpError(403, 'account_disabled', '账号已被停用，请联系管理员')
    const device = normalizeDevice(body)
    const session = withTransaction(db, () => {
      const userId = integerOrZero(row.id)
      const deviceId = upsertDevice(db, userId, device)
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId)
      const issued = issueSession(db, { userId, role: 'user', deviceId })
      const fresh = db
        .prepare('SELECT id, username, display_name, role, disabled, created_at, last_login_at FROM users WHERE id = ?')
        .get(userId)
      return { ...issued, user: userView(fresh), device: { ...device, id: deviceId } }
    })
    return sendJson(res, 200, publicSessionPayload(session))
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    const body = await readJson(req)
    const username = normalizeUsername(body.username)
    const password = typeof body.password === 'string' ? body.password : ''
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
      .get(username)
    if (!row || row.role !== 'admin' || !verifyPassword(password, row.password_salt, row.password_hash)) {
      throw new HttpError(401, 'invalid_credentials', '管理员用户名或密码错误')
    }
    if (row.disabled) throw new HttpError(403, 'account_disabled', '管理员账号已被停用')
    const userId = integerOrZero(row.id)
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId)
    const issued = issueSession(db, { userId, role: 'admin', deviceId: null })
    const fresh = db
      .prepare('SELECT id, username, display_name, role, disabled, created_at, last_login_at FROM users WHERE id = ?')
      .get(userId)
    return sendJson(res, 200, publicSessionPayload({ ...issued, user: userView(fresh) }))
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const auth = authenticate(req, db)
    return sendJson(res, 200, { user: publicUser(auth.user) })
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const auth = authenticate(req, db)
    db.prepare('DELETE FROM tokens WHERE id = ?').run(auth.tokenId)
    return sendJson(res, 200, { ok: true })
  }

  if (method === 'GET' && pathname === '/api/devices') {
    const auth = requireUser(req, db)
    const rows = db
      .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC, id DESC')
      .all(auth.userId)
    return sendJson(res, 200, {
      devices: rows.map((row) => ({
        ...deviceView(row),
        isCurrent: auth.deviceId !== null && integerOrZero(row.id) === auth.deviceId
      }))
    })
  }

  if (method === 'GET' && pathname === '/api/sync/status') {
    const auth = requireUser(req, db)
    const snapshot = db
      .prepare('SELECT revision, updated_at, sha256 FROM snapshots WHERE user_id = ?')
      .get(auth.userId)
    return sendJson(res, 200, {
      revision: snapshot ? integerOrZero(snapshot.revision) : 0,
      updatedAt: snapshot ? String(snapshot.updated_at) : null,
      sha256: snapshot ? String(snapshot.sha256) : null
    })
  }

  if (method === 'GET' && pathname === '/api/sync/pull') {
    const auth = requireUser(req, db)
    const snapshot = db
      .prepare('SELECT revision, updated_at, sha256, data FROM snapshots WHERE user_id = ?')
      .get(auth.userId)
    if (!snapshot) {
      return sendJson(res, 200, { revision: 0, updatedAt: null, sha256: null, data: null })
    }
    let data = null
    try {
      data = JSON.parse(String(snapshot.data))
    } catch {
      throw new HttpError(500, 'snapshot_corrupt', '云端快照损坏，请联系管理员')
    }
    return sendJson(res, 200, {
      revision: integerOrZero(snapshot.revision),
      updatedAt: String(snapshot.updated_at),
      sha256: String(snapshot.sha256),
      data
    })
  }

  if (method === 'POST' && pathname === '/api/sync/push') {
    const auth = requireUser(req, db)
    const body = await readJson(req)
    const baseRevision = Number(body.baseRevision)
    if (!Number.isInteger(baseRevision) || baseRevision < 0) {
      throw new HttpError(400, 'invalid_revision', 'baseRevision 需要是非负整数')
    }
    const { safeData, summary } = validateSnapshot(body.data)
    const serialized = JSON.stringify(safeData)
    const sha256 = crypto.createHash('sha256').update(serialized).digest('hex')
    const result = withTransaction(db, () => {
      const existing = db
        .prepare('SELECT revision, updated_at FROM snapshots WHERE user_id = ?')
        .get(auth.userId)
      const currentRevision = existing ? integerOrZero(existing.revision) : 0
      if (baseRevision !== currentRevision) {
        return {
          conflict: true,
          serverRevision: currentRevision,
          serverUpdatedAt: existing ? String(existing.updated_at) : null
        }
      }
      const revision = currentRevision + 1
      const updatedAt = nowIso()
      db.prepare(
        `INSERT INTO snapshots (user_id, revision, data, sha256, updated_at, updated_by_device_id,
                                task_count, done_count, course_count, notice_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           revision = excluded.revision,
           data = excluded.data,
           sha256 = excluded.sha256,
           updated_at = excluded.updated_at,
           updated_by_device_id = excluded.updated_by_device_id,
           task_count = excluded.task_count,
           done_count = excluded.done_count,
           course_count = excluded.course_count,
           notice_count = excluded.notice_count`
      ).run(
        auth.userId,
        revision,
        serialized,
        sha256,
        updatedAt,
        auth.deviceId,
        summary.taskCount,
        summary.doneCount,
        summary.courseCount,
        summary.noticeCount
      )
      return { revision, updatedAt, sha256, summary }
    })
    if (result.conflict) {
      return sendJson(res, 409, {
        error: {
          code: 'sync_conflict',
          message: '云端数据已经更新，请重新同步后再试'
        },
        serverRevision: result.serverRevision,
        serverUpdatedAt: result.serverUpdatedAt
      })
    }
    return sendJson(res, 200, {
      revision: result.revision,
      updatedAt: result.updatedAt,
      sha256: result.sha256,
      summary: result.summary
    })
  }

  if (method === 'GET' && pathname === '/api/admin/overview') {
    requireAdmin(req, db)
    const userStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN disabled = 1 THEN 1 ELSE 0 END), 0) AS disabled
         FROM users WHERE role = 'user'`
      )
      .get()
    const deviceCount = db
      .prepare(
        `SELECT COUNT(*) AS count FROM devices d
         JOIN users u ON u.id = d.user_id WHERE u.role = 'user'`
      )
      .get()
    const snapshotStats = db
      .prepare(
        `SELECT COUNT(*) AS users,
                COALESCE(SUM(s.task_count), 0) AS tasks,
                COALESCE(SUM(s.done_count), 0) AS done_tasks,
                COALESCE(SUM(s.course_count), 0) AS courses,
                COALESCE(SUM(s.notice_count), 0) AS notices
         FROM snapshots s JOIN users u ON u.id = s.user_id WHERE u.role = 'user'`
      )
      .get()
    const recent = listAdminUsers(db, { limit: 5, offset: 0 }).items
    const totalUsers = integerOrZero(userStats.total)
    const disabledUsers = integerOrZero(userStats.disabled)
    return sendJson(res, 200, {
      stats: {
        totalUsers,
        activeUsers: totalUsers - disabledUsers,
        disabledUsers,
        totalDevices: integerOrZero(deviceCount.count),
        syncedUsers: integerOrZero(snapshotStats.users),
        totalTasks: integerOrZero(snapshotStats.tasks),
        doneTasks: integerOrZero(snapshotStats.done_tasks),
        totalCourses: integerOrZero(snapshotStats.courses),
        totalNotices: integerOrZero(snapshotStats.notices)
      },
      recentUsers: recent,
      generatedAt: nowIso()
    })
  }

  if (method === 'GET' && pathname === '/api/admin/users') {
    requireAdmin(req, db)
    const limitText = url.searchParams.get('limit')
    const offsetText = url.searchParams.get('offset')
    const limit = Math.min(
      100,
      Math.max(1, limitText !== null && Number.isFinite(Number(limitText)) ? Number(limitText) : 20)
    )
    const offset = Math.max(
      0,
      offsetText !== null && Number.isFinite(Number(offsetText)) ? Number(offsetText) : 0
    )
    const status = ['all', 'active', 'disabled'].includes(url.searchParams.get('status') || '')
      ? url.searchParams.get('status')
      : 'all'
    const result = listAdminUsers(db, {
      q: (url.searchParams.get('q') || '').slice(0, 100),
      status,
      limit,
      offset
    })
    return sendJson(res, 200, { ...result, limit, offset })
  }

  if (method === 'GET' && pathname === '/api/admin/devices') {
    requireAdmin(req, db)
    const rows = db
      .prepare(
        `SELECT d.id, d.client_device_id, d.name, d.platform, d.created_at, d.last_seen_at,
                u.id AS user_id, u.username, u.display_name
         FROM devices d JOIN users u ON u.id = d.user_id
         WHERE u.role = 'user'
         ORDER BY d.last_seen_at DESC, d.id DESC LIMIT 500`
      )
      .all()
    return sendJson(res, 200, {
      devices: rows.map((row) => ({
        ...deviceView(row),
        user: {
          id: integerOrZero(row.user_id),
          username: String(row.username),
          displayName: String(row.display_name)
        }
      }))
    })
  }

  const statusMatch = /^\/api\/admin\/users\/(\d+)\/status$/.exec(pathname)
  if (method === 'PATCH' && statusMatch) {
    requireAdmin(req, db)
    const userId = Number(statusMatch[1])
    const body = await readJson(req)
    if (typeof body.disabled !== 'boolean') {
      throw new HttpError(400, 'invalid_request', 'disabled 需要是布尔值')
    }
    const target = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(userId)
    if (!target) throw new HttpError(404, 'user_not_found', '用户不存在')
    const revokedTokens = withTransaction(db, () => {
      db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(body.disabled ? 1 : 0, userId)
      if (body.disabled) {
        return Number(db.prepare('DELETE FROM tokens WHERE user_id = ?').run(userId).changes)
      }
      return 0
    })
    return sendJson(res, 200, { ok: true, disabled: body.disabled, revokedTokens })
  }

  const passwordMatch = /^\/api\/admin\/users\/(\d+)\/password$/.exec(pathname)
  if (method === 'POST' && passwordMatch) {
    requireAdmin(req, db)
    const userId = Number(passwordMatch[1])
    const body = await readJson(req)
    const problem = validatePassword(body.password)
    if (problem) throw new HttpError(400, 'validation_error', problem)
    const target = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(userId)
    if (!target) throw new HttpError(404, 'user_not_found', '用户不存在')
    const { salt, hash } = hashPassword(String(body.password))
    const revokedTokens = withTransaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, userId)
      return Number(db.prepare('DELETE FROM tokens WHERE user_id = ?').run(userId).changes)
    })
    return sendJson(res, 200, { ok: true, revokedTokens })
  }

  const userMatch = /^\/api\/admin\/users\/(\d+)$/.exec(pathname)
  if (method === 'GET' && userMatch) {
    requireAdmin(req, db)
    const userId = Number(userMatch[1])
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.disabled, u.created_at, u.last_login_at,
                s.revision AS sync_revision, s.updated_at AS sync_updated_at, s.sha256 AS sync_sha256,
                s.updated_by_device_id, s.task_count, s.done_count, s.course_count, s.notice_count, s.data
         FROM users u LEFT JOIN snapshots s ON s.user_id = u.id
         WHERE u.id = ? AND u.role = 'user'`
      )
      .get(userId)
    if (!row) throw new HttpError(404, 'user_not_found', '用户不存在')
    const devices = db
      .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC, id DESC')
      .all(userId)
    return sendJson(res, 200, {
      user: {
        id: integerOrZero(row.id),
        username: String(row.username),
        displayName: String(row.display_name),
        disabled: Boolean(row.disabled),
        createdAt: String(row.created_at),
        lastLoginAt: row.last_login_at ? String(row.last_login_at) : null
      },
      devices: devices.map(deviceView),
      sync:
        row.sync_revision === null || row.sync_revision === undefined
          ? null
          : {
              revision: integerOrZero(row.sync_revision),
              updatedAt: String(row.sync_updated_at),
              sha256: String(row.sync_sha256),
              updatedByDeviceId: row.updated_by_device_id === null ? null : integerOrZero(row.updated_by_device_id),
              taskCount: integerOrZero(row.task_count),
              doneCount: integerOrZero(row.done_count),
              courseCount: integerOrZero(row.course_count),
              noticeCount: integerOrZero(row.notice_count)
            },
      preview: snapshotPreview(row)
    })
  }

  if (method === 'DELETE' && userMatch) {
    requireAdmin(req, db)
    const userId = Number(userMatch[1])
    const target = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'user'").get(userId)
    if (!target) throw new HttpError(404, 'user_not_found', '用户不存在')
    db.prepare('DELETE FROM users WHERE id = ?').run(userId)
    return sendJson(res, 200, { ok: true })
  }

  throw new HttpError(404, 'not_found', '接口不存在')
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    disabled: user.disabled,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt
  }
}

function serveAdmin(req, res, pathname, adminDir) {
  const method = req.method || 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    sendError(res, 405, 'method_not_allowed', '不支持的请求方法')
    return
  }
  let relative
  try {
    relative = decodeURIComponent(pathname.slice('/admin'.length))
  } catch {
    sendJson(res, 400, { error: { code: 'bad_path', message: '路径格式错误' } })
    return
  }
  if (relative === '' || relative === '/') relative = '/index.html'
  const root = path.resolve(adminDir)
  let target = path.resolve(root, `.${relative}`)
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    sendError(res, 403, 'forbidden', '禁止访问该路径')
    return
  }
  let content
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html')
    content = fs.readFileSync(target)
  } catch {
    sendError(res, 404, 'not_found', '页面不存在')
    return
  }
  const ext = path.extname(target).toLowerCase()
  const type = MIME_TYPES[ext] || 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': content.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': ADMIN_STATIC_CSP
  })
  res.end(method === 'HEAD' ? undefined : content)
}

function createHandler({ db, registrationEnabled, adminDir, logger }) {
  return async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      const pathname = url.pathname
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, url, { db, registrationEnabled })
        return
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/' || pathname === '/admin')) {
        res.writeHead(302, { Location: '/admin/', 'Cache-Control': 'no-store' })
        res.end()
        return
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/admin/')) {
        serveAdmin(req, res, pathname, adminDir)
        return
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/favicon.ico') {
        res.writeHead(204, { 'Cache-Control': 'public, max-age=3600' })
        res.end()
        return
      }
      sendError(res, 404, 'not_found', '页面不存在')
    } catch (error) {
      if (res.headersSent) {
        try {
          res.destroy()
        } catch {
          // ignore
        }
        return
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message)
        return
      }
      logger?.error?.('[ddl-cloud] request failed:', error)
      sendError(res, 500, 'internal_error', '服务器内部错误')
    }
  }
}

export async function startServer(options = {}) {
  const {
    host = '127.0.0.1',
    port = 8787,
    dbPath = DEFAULT_DB_PATH,
    adminUsername = 'admin',
    adminPassword,
    registrationEnabled = true,
    adminDir = DEFAULT_ADMIN_DIR,
    logger = console
  } = options
  const db = openCloudDb(dbPath)
  let admin
  try {
    admin = ensureAdmin(db, { username: adminUsername, password: adminPassword })
  } catch (error) {
    db.close()
    throw error
  }
  if (admin.generatedPassword) {
    logger?.warn?.(
      `[ddl-cloud] 已创建管理员 ${admin.username}，初始密码：${admin.generatedPassword}（请用 DDL_ADMIN_PASSWORD 固定密码或尽快更换）`
    )
  } else if (admin.created) {
    logger?.log?.(`[ddl-cloud] 已创建管理员 ${admin.username}（密码来自 DDL_ADMIN_PASSWORD）`)
  }
  const handler = createHandler({ db, registrationEnabled, adminDir, logger })
  const server = http.createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error)
    server.once('error', onError)
    server.listen(port, host, () => {
      server.off('error', onError)
      resolve()
    })
  })
  const address = server.address()
  const actualPort = address && typeof address === 'object' ? address.port : port
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const url = `http://${displayHost}:${actualPort}`
  return {
    server,
    db,
    host,
    port: actualPort,
    url,
    admin,
    close: async () => {
      const closed = new Promise((resolve) => server.close(() => resolve()))
      server.closeAllConnections?.()
      await closed
      db.close()
    }
  }
}

async function main() {
  const portText = process.env.DDL_CLOUD_PORT ?? '8787'
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DDL_CLOUD_PORT 需要是 1~65535 的整数')
  }
  const host = process.env.DDL_CLOUD_HOST || '127.0.0.1'
  const dbPath = process.env.DDL_CLOUD_DB || DEFAULT_DB_PATH
  const adminUsername = process.env.DDL_ADMIN_USERNAME || 'admin'
  const adminPassword = process.env.DDL_ADMIN_PASSWORD || undefined
  const registrationEnabled = process.env.DDL_DISABLE_REGISTRATION !== '1'
  const started = await startServer({
    host,
    port,
    dbPath,
    adminUsername,
    adminPassword,
    registrationEnabled
  })
  console.log(`[ddl-cloud] 数据文件：${dbPath}`)
  console.log(`[ddl-cloud] 管理后台：${started.url}/admin/`)
  console.log(`[ddl-cloud] 管理员账号：${started.admin.username}`)
  console.log(`[ddl-cloud] 用户同步 API：${started.url}/api/`)
  if (adminPassword) {
    console.log('[ddl-cloud] 管理员密码来自 DDL_ADMIN_PASSWORD 环境变量')
  } else if (started.admin.generatedPassword) {
    console.log('[ddl-cloud] 首次启动的管理员密码见上方警告；也可用 DDL_ADMIN_PASSWORD 重置')
  }
  const shutDown = async () => {
    try {
      await started.close()
    } finally {
      process.exit(0)
    }
  }
  process.once('SIGINT', () => void shutDown())
  process.once('SIGTERM', () => void shutDown())
}

const invokedDirectly =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (invokedDirectly) {
  main().catch((error) => {
    console.error('[ddl-cloud] 启动失败：', error?.message || error)
    process.exit(1)
  })
}
