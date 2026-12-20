import { afterEach, describe, expect, it } from 'vitest'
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
      dailyMinutes: 120
    })

    const saved = service.saveSettings({
      apiBase: 'http://127.0.0.1:18765/v1/',
      model: 'mock',
      apiKey: 'sk-test-123456',
      dailyMinutes: 90
    })
    expect(saved).toEqual({
      apiBase: 'http://127.0.0.1:18765/v1',
      model: 'mock',
      apiKeySet: true,
      apiKeyLast4: '3456',
      dailyMinutes: 90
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
  })
})
