import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startServer } from '../src/server.mjs'

const ADMIN_USERNAME = 'admin'
const ADMIN_PASSWORD = 'AdminTest123'

let dir
let app
let base
let aliceToken
let aliceId
let bobToken
let bobId
let adminToken

const silentLogger = { log() {}, warn() {}, error() {} }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddl-cloud-test-'))
  app = await startServer({
    host: '127.0.0.1',
    port: 0,
    dbPath: path.join(dir, 'cloud.db'),
    adminUsername: ADMIN_USERNAME,
    adminPassword: ADMIN_PASSWORD,
    registrationEnabled: true,
    logger: silentLogger
  })
  base = app.url
})

after(async () => {
  if (app) await app.close()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

async function request(pathname, { method = 'GET', token, body } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: response.status, headers: response.headers, json, text }
}

function snapshot(overrides = {}) {
  return {
    format: 'ddl-manager-backup',
    version: 1,
    exportedAt: '2026-12-25T09:00:00.000Z',
    courses: [
      { name: '数据库原理', teacher: '王老师', color: '#5B5BF5', archived: 0, created_at: '2026-12-20T00:00:00.000Z' }
    ],
    notices: [],
    tasks: [
      {
        title: '数据库第三章作业',
        courseName: '数据库原理',
        due_at: '2026-12-27T23:59',
        has_time: 0,
        priority: 'medium',
        status: 'todo',
        deliverables: [],
        note: null,
        created_at: '2026-12-20T00:00:00.000Z',
        updated_at: '2026-12-20T00:00:00.000Z',
        noticeIndex: null,
        subtasks: [{ title: '阅读教材', est_minutes: 30, done: 1, order_no: 0 }]
      }
    ],
    settings: { apiBase: 'https://api.example.test', model: 'demo-model', dailyMinutes: 90 },
    ...overrides
  }
}

async function register(username, password, deviceId, deviceName = 'Test PC') {
  const response = await request('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      password,
      displayName: username,
      deviceId,
      deviceName,
      platform: 'win32'
    }
  })
  assert.equal(response.status, 201, response.text)
  assert.ok(response.json.token)
  return response.json
}

async function login(username, password, deviceId = 'login-device') {
  return request('/api/auth/login', {
    method: 'POST',
    body: { username, password, deviceId, deviceName: 'Login PC', platform: 'win32' }
  })
}

test('serves the admin console and health check', async () => {
  const health = await request('/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.json.ok, true)

  const root = await fetch(`${base}/`, { redirect: 'manual' })
  assert.equal(root.status, 302)
  assert.equal(root.headers.get('location'), '/admin/')
  await root.text()

  const page = await request('/admin/')
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/)
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/)
  assert.match(page.text, /后台管理系统/)

  const css = await request('/admin/assets/admin.css')
  assert.equal(css.status, 200)
  assert.match(css.headers.get('content-type'), /text\/css/)
  const js = await request('/admin/assets/admin.js')
  assert.equal(js.status, 200)
  assert.match(js.headers.get('content-type'), /javascript/)

  const traversal = await request('/admin/..%2f..%2fpackage.json')
  assert.ok([400, 403, 404].includes(traversal.status))
})

test('registers users with validation and case-insensitive uniqueness', async () => {
  const invalidUsername = await request('/api/auth/register', {
    method: 'POST',
    body: { username: 'a', password: 'password123' }
  })
  assert.equal(invalidUsername.status, 400)

  const shortPassword = await request('/api/auth/register', {
    method: 'POST',
    body: { username: 'validname', password: 'short' }
  })
  assert.equal(shortPassword.status, 400)

  const alice = await register('alice', 'alicePass123', 'device-alice', 'Alice PC')
  aliceToken = alice.token
  aliceId = alice.user.id
  assert.equal(alice.user.username, 'alice')
  assert.equal(alice.user.role, 'user')
  assert.equal(alice.device.name, 'Alice PC')

  const duplicate = await request('/api/auth/register', {
    method: 'POST',
    body: { username: 'ALICE', password: 'anotherPass123' }
  })
  assert.equal(duplicate.status, 409)

  const bob = await register('bob', 'bobPass123', 'device-bob', 'Bob PC')
  bobToken = bob.token
  bobId = bob.user.id

  const wrongPassword = await login('alice', 'wrongPassword')
  assert.equal(wrongPassword.status, 401)
  assert.equal(wrongPassword.json.error.code, 'invalid_credentials')

  const okLogin = await login('alice', 'alicePass123', 'device-alice-2')
  assert.equal(okLogin.status, 200)
  assert.ok(okLogin.json.token)

  const me = await request('/api/auth/me', { token: aliceToken })
  assert.equal(me.status, 200)
  assert.equal(me.json.user.username, 'alice')

  const unauthenticated = await request('/api/sync/status')
  assert.equal(unauthenticated.status, 401)
})

test('sync push/pull enforces revisions and strips secrets from settings', async () => {
  const dataWithApiKey = snapshot()
  dataWithApiKey.settings.apiKey = 'should-never-be-stored'

  const initialStatus = await request('/api/sync/status', { token: aliceToken })
  assert.equal(initialStatus.status, 200)
  assert.deepEqual(initialStatus.json, { revision: 0, updatedAt: null, sha256: null })

  const emptyPull = await request('/api/sync/pull', { token: aliceToken })
  assert.equal(emptyPull.status, 200)
  assert.equal(emptyPull.json.data, null)

  const invalid = await request('/api/sync/push', {
    method: 'POST',
    token: aliceToken,
    body: { baseRevision: 0, data: { format: 'nope' } }
  })
  assert.equal(invalid.status, 400)

  const pushed = await request('/api/sync/push', {
    method: 'POST',
    token: aliceToken,
    body: { baseRevision: 0, data: dataWithApiKey }
  })
  assert.equal(pushed.status, 200)
  assert.equal(pushed.json.revision, 1)
  assert.equal(pushed.json.summary.taskCount, 1)
  assert.equal(pushed.json.summary.doneCount, 0)

  const pulled = await request('/api/sync/pull', { token: aliceToken })
  assert.equal(pulled.status, 200)
  assert.equal(pulled.json.revision, 1)
  assert.equal(pulled.json.data.tasks[0].title, '数据库第三章作业')
  assert.equal(pulled.json.data.settings.apiBase, 'https://api.example.test')
  assert.equal(Object.hasOwn(pulled.json.data.settings, 'apiKey'), false)

  const conflict = await request('/api/sync/push', {
    method: 'POST',
    token: aliceToken,
    body: { baseRevision: 0, data: dataWithApiKey }
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.error.code, 'sync_conflict')
  assert.equal(conflict.json.serverRevision, 1)

  const second = await request('/api/sync/push', {
    method: 'POST',
    token: aliceToken,
    body: {
      baseRevision: 1,
      data: snapshot({
        tasks: [
          ...snapshot().tasks,
          {
            ...snapshot().tasks[0],
            title: '数据库大作业',
            status: 'done'
          }
        ]
      })
    }
  })
  assert.equal(second.status, 200)
  assert.equal(second.json.revision, 2)
  assert.equal(second.json.summary.doneCount, 1)

  const devices = await request('/api/devices', { token: aliceToken })
  assert.equal(devices.status, 200)
  assert.equal(devices.json.devices.length, 2)
  assert.ok(devices.json.devices.some((device) => device.isCurrent))

  const bobStatus = await request('/api/sync/status', { token: bobToken })
  assert.equal(bobStatus.json.revision, 0)
})

test('admin login, overview, search, detail and devices APIs', async () => {
  const wrong = await request('/api/admin/login', {
    method: 'POST',
    body: { username: ADMIN_USERNAME, password: 'not-the-password' }
  })
  assert.equal(wrong.status, 401)

  const userOnAdminLogin = await request('/api/admin/login', {
    method: 'POST',
    body: { username: 'alice', password: 'alicePass123' }
  })
  assert.equal(userOnAdminLogin.status, 401)

  const adminLogin = await request('/api/admin/login', {
    method: 'POST',
    body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD }
  })
  assert.equal(adminLogin.status, 200)
  assert.equal(adminLogin.json.user.role, 'admin')
  adminToken = adminLogin.json.token

  const adminOnUserEndpoint = await request('/api/sync/status', { token: adminToken })
  assert.equal(adminOnUserEndpoint.status, 403)
  const userOnAdminEndpoint = await request('/api/admin/overview', { token: aliceToken })
  assert.equal(userOnAdminEndpoint.status, 403)

  const overview = await request('/api/admin/overview', { token: adminToken })
  assert.equal(overview.status, 200)
  assert.equal(overview.json.stats.totalUsers, 2)
  assert.equal(overview.json.stats.activeUsers, 2)
  assert.equal(overview.json.stats.totalDevices, 3)
  assert.equal(overview.json.stats.syncedUsers, 1)
  assert.equal(overview.json.stats.totalTasks, 2)
  assert.equal(overview.json.stats.doneTasks, 1)
  assert.equal(overview.json.recentUsers.length, 2)

  const allUsers = await request('/api/admin/users', { token: adminToken })
  assert.equal(allUsers.status, 200)
  assert.equal(allUsers.json.total, 2)
  assert.equal(allUsers.json.limit, 20)
  assert.equal(allUsers.json.items.length, 2)

  const search = await request('/api/admin/users?q=ali', { token: adminToken })
  assert.equal(search.json.total, 1)
  assert.equal(search.json.items[0].username, 'alice')

  const page = await request('/api/admin/users?limit=1&offset=1', { token: adminToken })
  assert.equal(page.json.total, 2)
  assert.equal(page.json.items.length, 1)

  const detail = await request(`/api/admin/users/${aliceId}`, { token: adminToken })
  assert.equal(detail.status, 200)
  assert.equal(detail.json.user.username, 'alice')
  assert.equal(detail.json.sync.revision, 2)
  assert.equal(detail.json.preview.taskCount, 2)
  assert.equal(detail.json.preview.tasks.length, 2)
  assert.equal(detail.json.preview.tasks[1].title, '数据库大作业')
  assert.equal(detail.json.preview.settings.apiKey, undefined)
  assert.equal(detail.json.devices.length, 2)

  const devices = await request('/api/admin/devices', { token: adminToken })
  assert.equal(devices.status, 200)
  assert.ok(devices.json.devices.length >= 3)
  assert.ok(devices.json.devices.some((device) => device.user.username === 'alice'))

  const adminDevicesForDisabled = await request(`/api/admin/users/${bobId}`, { token: adminToken })
  assert.equal(adminDevicesForDisabled.status, 200)
  assert.equal(adminDevicesForDisabled.json.sync, null)
  assert.equal(adminDevicesForDisabled.json.preview, null)
})

test('admin can disable/enable accounts and reset passwords', async () => {
  const disabled = await request(`/api/admin/users/${aliceId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { disabled: true }
  })
  assert.equal(disabled.status, 200)
  assert.equal(disabled.json.disabled, true)
  assert.ok(disabled.json.revokedTokens >= 1)

  const oldToken = await request('/api/sync/status', { token: aliceToken })
  assert.equal(oldToken.status, 401)

  const blockedLogin = await login('alice', 'alicePass123')
  assert.equal(blockedLogin.status, 403)
  assert.equal(blockedLogin.json.error.code, 'account_disabled')

  const disabledFilter = await request('/api/admin/users?status=disabled', { token: adminToken })
  assert.equal(disabledFilter.json.total, 1)
  assert.equal(disabledFilter.json.items[0].username, 'alice')

  const enabled = await request(`/api/admin/users/${aliceId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { disabled: false }
  })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.json.disabled, false)

  const relogin = await login('alice', 'alicePass123', 'device-after-enable')
  assert.equal(relogin.status, 200)
  const freshToken = relogin.json.token

  const reset = await request(`/api/admin/users/${aliceId}/password`, {
    method: 'POST',
    token: adminToken,
    body: { password: 'newAlicePass456' }
  })
  assert.equal(reset.status, 200)
  assert.ok(reset.json.revokedTokens >= 1)

  const oldTokenAfterReset = await request('/api/sync/status', { token: freshToken })
  assert.equal(oldTokenAfterReset.status, 401)

  const oldPasswordLogin = await login('alice', 'alicePass123')
  assert.equal(oldPasswordLogin.status, 401)
  const newPasswordLogin = await login('alice', 'newAlicePass456', 'device-new-password')
  assert.equal(newPasswordLogin.status, 200)
  aliceToken = newPasswordLogin.json.token

  const invalidReset = await request(`/api/admin/users/${aliceId}/password`, {
    method: 'POST',
    token: adminToken,
    body: { password: 'short' }
  })
  assert.equal(invalidReset.status, 400)
})

test('logout revokes the current token and admin can delete a user', async () => {
  const loggedOut = await request('/api/auth/logout', { method: 'POST', token: bobToken })
  assert.equal(loggedOut.status, 200)
  const afterLogout = await request('/api/sync/status', { token: bobToken })
  assert.equal(afterLogout.status, 401)

  const deleted = await request(`/api/admin/users/${bobId}`, { method: 'DELETE', token: adminToken })
  assert.equal(deleted.status, 200)
  const missing = await request(`/api/admin/users/${bobId}`, { token: adminToken })
  assert.equal(missing.status, 404)
  const bobLogin = await login('bob', 'bobPass123')
  assert.equal(bobLogin.status, 401)

  const selfDeleteAttempt = await request(`/api/admin/users/${aliceId}`, {
    method: 'DELETE',
    token: aliceToken
  })
  assert.equal(selfDeleteAttempt.status, 403)

  const adminOverview = await request('/api/admin/overview', { token: adminToken })
  assert.equal(adminOverview.json.stats.totalUsers, 1)
})
