import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createDbService, openDatabase, type AppDatabase, type DbService } from '../src/main/db'
import type { TaskInput } from '@shared/types'

interface TestContext {
  db: AppDatabase
  service: DbService
}

let context: TestContext | null = null

function setup(): TestContext {
  const db = openDatabase(':memory:')
  const service = createDbService(db)
  context = { db, service }
  return context
}

afterEach(() => {
  context?.db.close()
  context = null
})

function taskInput(partial: Partial<TaskInput> = {}): TaskInput {
  return {
    title: '数据库第三章作业',
    courseName: '数据库原理',
    dueAt: '2026-12-25T23:59',
    hasTime: false,
    priority: 'medium',
    status: 'todo',
    note: null,
    deliverables: [],
    subtasks: [],
    ...partial
  }
}

describe('数据库基础能力', () => {
  it('创建任务时自动创建课程并保存子任务', () => {
    const { service } = setup()
    const created = service.createTask(
      taskInput({
        title: '数据库大作业',
        priority: 'high',
        deliverables: ['实验报告', '源码'],
        subtasks: [
          { title: '设计表结构', est_minutes: 120 },
          { title: '写报告', est_minutes: 90 }
        ]
      })
    )

    expect(created.id).toBeGreaterThan(0)
    expect(created.title).toBe('数据库大作业')
    expect(created.course_name).toBe('数据库原理')
    expect(created.priority).toBe('high')
    expect(created.deliverables).toEqual(['实验报告', '源码'])
    expect(created.subtasks).toHaveLength(2)
    expect(created.subtasks[0].title).toBe('设计表结构')
    expect(service.listCourses()).toHaveLength(1)
    expect(service.listTasks()).toHaveLength(1)
  })

  it('相同课程名不会重复创建课程', () => {
    const { service } = setup()
    service.createTask(taskInput({ title: '任务一' }))
    service.createTask(taskInput({ title: '任务二', courseName: '数据库原理' }))
    expect(service.listCourses()).toHaveLength(1)
    expect(service.listTasks()).toHaveLength(2)
  })

  it('更新任务会替换子任务', () => {
    const { service } = setup()
    const created = service.createTask(
      taskInput({ subtasks: [{ title: '旧步骤', est_minutes: 30 }] })
    )
    const oldSubtaskId = created.subtasks[0].id

    const updated = service.updateTask(created.id, {
      ...taskInput({
        title: '更新后的标题',
        priority: 'low',
        subtasks: [{ title: '新步骤一', est_minutes: 20 }] as TaskInput['subtasks']
      })
    })

    expect(updated.title).toBe('更新后的标题')
    expect(updated.priority).toBe('low')
    expect(updated.subtasks).toHaveLength(1)
    expect(updated.subtasks[0].title).toBe('新步骤一')
    expect(updated.subtasks[0].id).not.toBe(oldSubtaskId)
  })

  it('子任务勾选会记录到数据库', () => {
    const { service } = setup()
    const created = service.createTask(
      taskInput({ subtasks: [{ title: '写报告', est_minutes: 60 }] })
    )
    const subtaskId = created.subtasks[0].id
    service.setSubtaskDone(subtaskId, true)
    const reloaded = service.getTask(created.id)
    expect(reloaded?.subtasks[0].done).toBe(1)
  })

  it('删除任务会级联删除子任务', () => {
    const { db, service } = setup()
    const created = service.createTask(
      taskInput({ subtasks: [{ title: '写报告', est_minutes: 60 }] })
    )
    service.deleteTask(created.id)
    const subtaskCount = db.prepare('SELECT COUNT(*) AS count FROM subtasks').get() as {
      count: number
    }
    expect(service.getTask(created.id)).toBeNull()
    expect(subtaskCount.count).toBe(0)
  })

  it('任务标题为空时拒绝创建', () => {
    const { service } = setup()
    expect(() => service.createTask(taskInput({ title: '   ' }))).toThrow('任务标题不能为空')
  })

  it('示例数据只在空清单时载入', () => {
    const { service } = setup()
    expect(service.loadSampleData()).toEqual({ ok: true })
    expect(service.listTasks()).toHaveLength(6)
    expect(service.listCourses()).toHaveLength(4)
    const second = service.loadSampleData()
    expect(second.ok).toBe(false)
  })

  it('设置项可读写，默认值由调用方提供', () => {
    const { service } = setup()
    expect(service.getSetting('model', 'deepseek-chat')).toBe('deepseek-chat')
    service.setSetting('model', 'test-model')
    expect(service.getSetting('model', 'deepseek-chat')).toBe('test-model')
  })
})

describe('数据库迁移', () => {
  it('从 v1 数据库升级会创建提醒记录表，并保留原有任务', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ddl-manager-migrate-'))
    const file = path.join(directory, 'app.db')
    try {
      const v1 = openDatabase(file)
      const v1Service = createDbService(v1)
      const task = v1Service.createTask(taskInput({ title: '升级前任务' }))
      v1.exec('DROP TABLE reminder_log')
      v1.pragma('user_version = 1')
      v1.close()

      const upgraded = openDatabase(file)
      expect(upgraded.pragma('user_version', { simple: true })).toBe(2)
      const upgradedService = createDbService(upgraded)
      expect(upgradedService.listTasks().map((item) => item.title)).toContain('升级前任务')

      const key = `${task.id}:${task.due_at}`
      expect(upgradedService.hasReminderFired(key)).toBe(false)
      upgradedService.logReminder(key, task.id)
      expect(upgradedService.hasReminderFired(key)).toBe(true)
      upgraded.close()
    } finally {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('通知与设置', () => {
  it('通知记录保存原文、解析结果与状态', () => {
    const { service } = setup()
    const id = service.createNotice({
      rawText: '下周五前交大作业',
      parsedJson: '{"title":"大作业"}',
      parseStatus: 'ok',
      model: 'mock-model',
      errorMessage: null
    })
    expect(id).toBeGreaterThan(0)
    expect(service.getNotice(id)).toMatchObject({
      raw_text: '下周五前交大作业',
      parsed_json: '{"title":"大作业"}',
      parse_status: 'ok',
      model: 'mock-model',
      error_message: null
    })
    expect(service.getNotice(99999)).toBeNull()
  })

  it('设置默认值正确，保存后不返回完整 Key', () => {
    const { service } = setup()
    expect(service.getSettingsView()).toEqual({
      apiBase: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKeySet: false,
      apiKeyLast4: null,
      dailyMinutes: 120,
      remindersEnabled: true,
      reminderLeadMinutes: 60,
      autoStart: false
    })

    const saved = service.saveSettings({
      apiBase: 'http://127.0.0.1:18765/v1/',
      model: 'mock',
      apiKey: 'sk-test-123456',
      dailyMinutes: 90,
      remindersEnabled: false,
      reminderLeadMinutes: 30
    })
    expect(saved).toEqual({
      apiBase: 'http://127.0.0.1:18765/v1',
      model: 'mock',
      apiKeySet: true,
      apiKeyLast4: '3456',
      dailyMinutes: 90,
      remindersEnabled: false,
      reminderLeadMinutes: 30,
      autoStart: false
    })
    expect('apiKey' in saved).toBe(false)

    // 留空 Key 表示不修改
    const kept = service.saveSettings({ apiKey: '' })
    expect(kept.apiKeySet).toBe(true)
    expect(kept.apiKeyLast4).toBe('3456')
    expect(service.getModelConfig().apiKey).toBe('sk-test-123456')
  })

  it('设置非法值时拒绝保存', () => {
    const { service } = setup()
    expect(() => service.saveSettings({ apiBase: 'ftp://example.com' })).toThrow('API 地址')
    expect(() => service.saveSettings({ model: '   ' })).toThrow('模型名')
    expect(() => service.saveSettings({ dailyMinutes: 10 })).toThrow('每天可投入时间')
    expect(() => service.saveSettings({ dailyMinutes: 1000 })).toThrow('每天可投入时间')
    expect(() => service.saveSettings({ reminderLeadMinutes: 1 })).toThrow('提前提醒时间')
    expect(() => service.saveSettings({ reminderLeadMinutes: 99999 })).toThrow('提前提醒时间')
  })
})

describe('截止提醒记录', () => {
  it('同一任务同一截止时间只记录一次；完成任务后清除该任务的提醒记录', () => {
    const { service } = setup()
    const task = service.createTask(taskInput())
    const key = `${task.id}:${task.due_at}`
    expect(service.hasReminderFired(key)).toBe(false)

    service.logReminder(key, task.id)
    expect(service.hasReminderFired(key)).toBe(true)

    service.setTaskStatus(task.id, 'done')
    expect(service.hasReminderFired(key)).toBe(false)
  })

  it('清空数据会清除提醒记录', () => {
    const { service } = setup()
    const task = service.createTask(taskInput())
    const key = `${task.id}:${task.due_at}`
    service.logReminder(key, task.id)
    service.clearAllData()
    expect(service.hasReminderFired(key)).toBe(false)
  })
})

describe('备份与恢复', () => {
  it('导出的备份不含 API Key，导入后可恢复任务、子任务、通知与设置', () => {
    const { service } = setup()
    service.loadSampleData()
    service.saveSettings({
      apiBase: 'http://127.0.0.1:18765/v1',
      model: 'mock-model',
      dailyMinutes: 90,
      apiKey: 'sk-should-not-leak'
    })
    const noticeId = service.createNotice({
      rawText: '测试通知原文',
      parsedJson: JSON.stringify({ title: '导入测试任务' }),
      parseStatus: 'ok',
      model: 'mock-model',
      errorMessage: null
    })
    service.createTask(
      taskInput({
        title: '导入测试任务',
        noticeId,
        deliverables: ['测试报告'],
        subtasks: [{ title: '写测试报告', est_minutes: 45 }]
      })
    )

    const backup = service.exportBackup()
    expect(backup.format).toBe('ddl-manager-backup')
    expect(backup.version).toBe(1)
    expect(backup.tasks).toHaveLength(7)
    expect(backup.notices).toHaveLength(1)
    expect(JSON.stringify(backup)).not.toContain('sk-should-not-leak')
    expect(backup.tasks.find((task) => task.title === '导入测试任务')?.noticeIndex).toBe(0)

    // 清空并改动设置，再导入备份
    service.clearAllData()
    expect(service.listTasks()).toHaveLength(0)
    expect(service.listCourses()).toHaveLength(0)
    service.saveSettings({
      apiBase: 'https://changed.example',
      model: 'changed-model',
      remindersEnabled: false,
      reminderLeadMinutes: 30
    })

    const imported = service.importBackup(backup)
    expect(imported).toEqual({ courses: 4, tasks: 7, notices: 1 })
    expect(service.listTasks()).toHaveLength(7)

    // 备份里的设置被恢复，API Key 保留本机的
    const settings = service.getSettingsView()
    expect(settings).toMatchObject({
      apiBase: 'http://127.0.0.1:18765/v1',
      model: 'mock-model',
      dailyMinutes: 90,
      apiKeySet: true,
      apiKeyLast4: 'leak',
      remindersEnabled: false,
      reminderLeadMinutes: 30
    })

    const restored = service.listTasks().find((task) => task.title === '导入测试任务')
    expect(restored?.deliverables).toEqual(['测试报告'])
    expect(restored?.subtasks).toHaveLength(1)
    expect(restored?.subtasks[0].est_minutes).toBe(45)
    expect(restored?.notice_id).not.toBeNull()
    expect(service.getNotice(restored!.notice_id!)).toMatchObject({ raw_text: '测试通知原文' })
  })

  it('清空数据保留设置；再次导出的通知引用仍然正确', () => {
    const { service } = setup()
    service.loadSampleData()
    service.saveSettings({ apiKey: 'sk-keep-me', model: 'keep-model' })
    service.clearAllData()

    expect(service.listTasks()).toHaveLength(0)
    expect(service.listCourses()).toHaveLength(0)
    expect(service.getSettingsView()).toMatchObject({
      model: 'keep-model',
      apiKeySet: true,
      apiKeyLast4: 'p-me'
    })

    service.createNotice({
      rawText: '再次导出测试',
      parsedJson: null,
      parseStatus: 'failed',
      model: 'keep-model',
      errorMessage: '没有找到 JSON 内容'
    })
    const backup = service.exportBackup()
    expect(backup.tasks).toHaveLength(0)
    expect(backup.notices).toHaveLength(1)
    expect(backup.courses).toHaveLength(0)
    expect(backup.settings.model).toBe('keep-model')
  })
})
