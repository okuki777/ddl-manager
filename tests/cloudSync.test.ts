import dayjs from 'dayjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CloudSyncManager, type CloudDataStore } from '../src/main/cloudSync'
import { createDbService, openDatabase } from '../src/main/db'
import type { BackupData, BackupTask } from '@shared/types'

class MemoryStore implements CloudDataStore {
  data: BackupData

  constructor(data: BackupData) {
    this.data = structuredClone(data)
  }

  exportBackup(): BackupData {
    return structuredClone(this.data)
  }

  importBackup(data: BackupData): void {
    this.data = structuredClone(data)
  }
}

function makeTask(title: string): BackupTask {
  return {
    title,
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
    subtasks: []
  }
}

function backupWith(tasks: BackupTask[]): BackupData {
  return {
    format: 'ddl-manager-backup',
    version: 1,
    exportedAt: '2026-12-25T09:00:00.000Z',
    courses: [
      {
        name: '数据库原理',
        teacher: '王老师',
        color: '#5B5BF5',
        archived: 0,
        created_at: '2026-12-20T00:00:00.000Z'
      }
    ],
    notices: [],
    tasks,
    settings: { apiBase: 'http://127.0.0.1:8787', model: 'test-model', dailyMinutes: 120 }
  }
}

function appendTask(store: MemoryStore, title: string): void {
  store.data.tasks.push(makeTask(title))
}

function emptyBackup(): BackupData {
  return {
    format: 'ddl-manager-backup',
    version: 1,
    exportedAt: '2026-12-25T09:00:00.000Z',
    courses: [],
    notices: [],
    tasks: [],
    settings: { apiBase: 'http://127.0.0.1:8787', model: 'test-model', dailyMinutes: 120 }
  }
}

describe('cloud sync manager', () => {
  let dir: string
  let app: { url: string; close: () => Promise<void> } | null = null
  let base = ''

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddl-cloud-sync-test-'))
    const serverModulePath = path.resolve('cloud/src/server.mjs')
    const module = (await import(/* @vite-ignore */ pathToFileURL(serverModulePath).href)) as {
      startServer: (options: {
        host: string
        port: number
        dbPath: string
        adminUsername: string
        adminPassword: string
        registrationEnabled: boolean
        logger: { log: () => void; warn: () => void; error: () => void }
      }) => Promise<{ url: string; close: () => Promise<void> }>
    }
    app = await module.startServer({
      host: '127.0.0.1',
      port: 0,
      dbPath: path.join(dir, 'cloud.db'),
      adminUsername: 'admin',
      adminPassword: 'AdminTest123',
      registrationEnabled: true,
      logger: { log: () => {}, warn: () => {}, error: () => {} }
    })
    base = app.url
  }, 20_000)

  afterAll(async () => {
    if (app) await app.close()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  })

  it('registers an account, uploads local data, and another device pulls it', async () => {
    const storeA = new MemoryStore(backupWith([makeTask('任务 A')]))
    const managerA = new CloudSyncManager({
      configPath: path.join(dir, 'a.json'),
      store: storeA,
      deviceName: '电脑 A',
      platform: 'win32'
    })
    const registered = await managerA.register({
      serverUrl: base,
      username: 'alice',
      password: 'alicePass123',
      displayName: 'Alice'
    })
    expect(registered.kind).toBe('pushed')
    expect(registered.state.loggedIn).toBe(true)
    expect(registered.state.username).toBe('alice')
    expect(registered.state.displayName).toBe('Alice')
    expect(registered.state.baseRevision).toBe(1)
    expect(registered.message).toContain('账号创建成功')
    expect(registered.message).toContain('上传到云端')

    const storeB = new MemoryStore(emptyBackup())
    const managerB = new CloudSyncManager({
      configPath: path.join(dir, 'b.json'),
      store: storeB,
      deviceName: '电脑 B',
      platform: 'win32'
    })
    const loggedIn = await managerB.login({
      serverUrl: base,
      username: 'alice',
      password: 'alicePass123'
    })
    expect(loggedIn.kind).toBe('pulled')
    expect(loggedIn.state.loggedIn).toBe(true)
    expect(loggedIn.state.baseRevision).toBe(1)
    expect(storeB.data.tasks.map((task) => task.title)).toEqual(['任务 A'])
    expect(storeB.data.courses.map((course) => course.name)).toEqual(['数据库原理'])
    expect(loggedIn.message).toContain('登录成功')
    expect(loggedIn.message).toContain('下载')
  })

  it('keeps a reloaded device baseline and reports up-to-date', async () => {
    const store = new MemoryStore(backupWith([makeTask('任务 A')]))
    const storePath = path.join(dir, 'reload-store.json')
    fs.writeFileSync(storePath, JSON.stringify(store.exportBackup()), 'utf-8')
    const manager = new CloudSyncManager({
      configPath: path.join(dir, 'reload.json'),
      store,
      deviceName: '电脑 R',
      platform: 'win32'
    })
    const login = await manager.login({ serverUrl: base, username: 'alice', password: 'alicePass123' })
    expect(login.kind).toBe('up-to-date')

    const reloadedStore = new MemoryStore(JSON.parse(fs.readFileSync(storePath, 'utf-8')) as BackupData)
    const reloaded = new CloudSyncManager({
      configPath: path.join(dir, 'reload.json'),
      store: reloadedStore,
      deviceName: '电脑 R',
      platform: 'win32'
    })
    const result = await reloaded.syncNow()
    expect(result.kind).toBe('up-to-date')
    expect(result.state.loggedIn).toBe(true)
  })

  it('detects both-sided changes and supports pull-remote and push-local conflict resolution', async () => {
    const storeA = new MemoryStore(backupWith([makeTask('任务 A')]))
    const managerA = new CloudSyncManager({
      configPath: path.join(dir, 'c-a.json'),
      store: storeA,
      deviceName: '电脑 A2',
      platform: 'win32'
    })
    const registerResult = await managerA.register({
      serverUrl: base,
      username: 'bob',
      password: 'bobPass123'
    })
    expect(registerResult.kind).toBe('pushed')

    const storeB = new MemoryStore(emptyBackup())
    const managerB = new CloudSyncManager({
      configPath: path.join(dir, 'c-b.json'),
      store: storeB,
      deviceName: '电脑 B2',
      platform: 'win32'
    })
    const loginResult = await managerB.login({
      serverUrl: base,
      username: 'bob',
      password: 'bobPass123'
    })
    expect(loginResult.kind).toBe('pulled')

    // A 上传任务 B；B 在拉取前先本地新增任务 C，随后同步 → 冲突。
    appendTask(storeA, '任务 B')
    const pushedByA = await managerA.syncNow()
    expect(pushedByA.kind).toBe('pushed')
    expect(pushedByA.state.baseRevision).toBe(2)

    appendTask(storeB, '任务 C')
    const conflict = await managerB.syncNow()
    expect(conflict.kind).toBe('conflict')
    expect(conflict.state.needsResolution).toBe(true)
    expect(conflict.state.baseRevision).toBe(1)
    expect(conflict.conflict?.localTaskCount).toBe(2)
    expect(conflict.conflict?.serverTaskCount).toBe(2)
    expect(conflict.conflict?.serverRevision).toBe(2)

    const resolved = await managerB.resolveConflict('pull-remote')
    expect(resolved.kind).toBe('pulled')
    expect(resolved.state.needsResolution).toBe(false)
    expect(resolved.state.baseRevision).toBe(2)
    expect(storeB.data.tasks.map((task) => task.title)).toEqual(['任务 A', '任务 B'])

    appendTask(storeB, '任务 D')
    const pushedByB = await managerB.syncNow()
    expect(pushedByB.kind).toBe('pushed')
    expect(pushedByB.state.baseRevision).toBe(3)

    const pulledByA = await managerA.syncNow()
    expect(pulledByA.kind).toBe('pulled')
    expect(storeA.data.tasks.map((task) => task.title)).toEqual(['任务 A', '任务 B', '任务 D'])
  })

  it('treats a fresh device with local data joining an existing account as a conflict and can overwrite the server', async () => {
    const store = new MemoryStore(backupWith([makeTask('本地任务')]))
    const manager = new CloudSyncManager({
      configPath: path.join(dir, 'fresh-device.json'),
      store,
      deviceName: '新电脑',
      platform: 'win32'
    })
    const result = await manager.login({ serverUrl: base, username: 'alice', password: 'alicePass123' })
    expect(result.kind).toBe('conflict')
    expect(result.state.loggedIn).toBe(true)
    expect(result.state.needsResolution).toBe(true)
    expect(result.conflict?.localHasData).toBe(true)
    expect(result.conflict?.serverHasData).toBe(true)

    const resolved = await manager.resolveConflict('push-local')
    expect(resolved.kind).toBe('pushed')
    expect(resolved.state.needsResolution).toBe(false)

    const storeOther = new MemoryStore(backupWith([makeTask('任务 A')]))
    const other = new CloudSyncManager({
      configPath: path.join(dir, 'observer.json'),
      store: storeOther,
      deviceName: '观察电脑',
      platform: 'win32'
    })
    const login = await other.login({ serverUrl: base, username: 'alice', password: 'alicePass123' })
    expect(login.kind).toBe('conflict') // 另一台有本地数据的账号也需要先解决首次冲突
    const pulled = await other.resolveConflict('pull-remote')
    expect(pulled.kind).toBe('pulled')
    expect(storeOther.data.tasks.map((task) => task.title)).toEqual(['本地任务'])
  })

  it('synchronizes real SQLite databases while preserving device-local secrets and reminder settings', async () => {
    const dbA = openDatabase(path.join(dir, 'device-a.db'))
    const dbB = openDatabase(path.join(dir, 'device-b.db'))
    try {
      const serviceA = createDbService(dbA)
      const serviceB = createDbService(dbB)
      serviceA.saveSettings({
        apiKey: 'device-a-secret-key',
        apiBase: 'https://api.example.test',
        model: 'shared-model',
        dailyMinutes: 60
      })
      serviceB.saveSettings({
        apiKey: 'device-b-local-key',
        remindersEnabled: false,
        reminderLeadMinutes: 30
      })
      serviceA.createTask({
        title: '真实数据库任务',
        courseName: '数据库原理',
        dueAt: '2026-12-29T23:59',
        hasTime: true,
        priority: 'high',
        status: 'todo',
        note: '真实数据库备注',
        deliverables: ['实验报告'],
        subtasks: [{ title: '第一步', est_minutes: 30, done: false }]
      })
      const repeatTask = serviceA.createTask({
        title: '校园跑',
        courseName: '体育',
        dueAt: '2099-01-14T23:59',
        hasTime: false,
        priority: 'medium',
        status: 'todo',
        note: null,
        deliverables: [],
        subtasks: [],
        repeatTarget: 3,
        repeatRemindTime: '20:00'
      })
      const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD')
      serviceA.checkInTask(repeatTask.id, yesterday)

      const managerA = new CloudSyncManager({
        configPath: path.join(dir, 'device-a.json'),
        store: serviceA,
        deviceName: '真实电脑 A',
        platform: 'win32'
      })
      const registered = await managerA.register({
        serverUrl: base,
        username: 'dana',
        password: 'danaPass123'
      })
      expect(registered.kind).toBe('pushed')

      const managerB = new CloudSyncManager({
        configPath: path.join(dir, 'device-b.json'),
        store: serviceB,
        deviceName: '真实电脑 B',
        platform: 'win32'
      })
      const loggedIn = await managerB.login({
        serverUrl: base,
        username: 'dana',
        password: 'danaPass123'
      })
      expect(loggedIn.kind).toBe('pulled')

      const tasksOnB = serviceB.listTasks()
      expect(tasksOnB.map((task) => task.title)).toEqual(['真实数据库任务', '校园跑'])
      expect(tasksOnB[0].note).toBe('真实数据库备注')
      expect(tasksOnB[0].subtasks[0].title).toBe('第一步')
      expect(tasksOnB[0].deliverables).toEqual(['实验报告'])
      const repeatOnB = tasksOnB.find((task) => task.title === '校园跑')
      expect(repeatOnB).toMatchObject({
        repeat_target: 3,
        repeat_remind_time: '20:00',
        repeat_done: 1,
        repeat_last_checkin_date: yesterday,
        status: 'doing'
      })
      expect(serviceB.getModelConfig().apiKey).toBe('device-b-local-key')
      expect(serviceB.getSettingsView().remindersEnabled).toBe(false)
      expect(serviceB.getSettingsView().reminderLeadMinutes).toBe(30)
      expect(serviceB.getSettingsView().dailyMinutes).toBe(60)
      expect(serviceB.getSettingsView().model).toBe('shared-model')

      serviceB.setTaskStatus(tasksOnB[0].id, 'done')
      if (!repeatOnB) throw new Error('B 上没有同步到周期任务')
      serviceB.checkInTask(repeatOnB.id)
      const pushedByB = await managerB.syncNow()
      expect(pushedByB.kind).toBe('pushed')
      const pulledByA = await managerA.syncNow()
      expect(pulledByA.kind).toBe('pulled')
      expect(serviceA.listTasks()[0].status).toBe('done')
      const repeatOnA = serviceA.listTasks().find((task) => task.title === '校园跑')
      expect(repeatOnA).toMatchObject({
        repeat_done: 2,
        repeat_last_checkin_date: dayjs().format('YYYY-MM-DD'),
        status: 'doing'
      })
      expect(serviceA.getModelConfig().apiKey).toBe('device-a-secret-key')
      expect(serviceA.getSettingsView().remindersEnabled).toBe(true)

      expect((await managerA.syncNow()).kind).toBe('up-to-date')
      expect((await managerB.syncNow()).kind).toBe('up-to-date')
    } finally {
      dbA.close()
      dbB.close()
    }
  })

  it('clears local session state when the token is no longer accepted', async () => {
    const configPath = path.join(dir, 'invalid-token.json')
    const store = new MemoryStore(backupWith([]))
    const manager = new CloudSyncManager({
      configPath,
      store,
      deviceName: '电脑 T',
      platform: 'win32'
    })
    const login = await manager.login({ serverUrl: base, username: 'alice', password: 'alicePass123' })
    expect(login.state.loggedIn).toBe(true)

    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>
    config.token = 'not-a-valid-token'
    fs.writeFileSync(configPath, JSON.stringify(config), 'utf-8')

    const broken = new CloudSyncManager({
      configPath,
      store,
      deviceName: '电脑 T',
      platform: 'win32'
    })
    const result = await broken.syncNow()
    expect(result.kind).toBe('error')
    expect(result.state.loggedIn).toBe(false)
    expect(result.message).toContain('登录已失效')
  })
})
