import dayjs from 'dayjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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

function repeatInput(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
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
    repeatRemindTime: '19:30',
    ...overrides
  }
}

const pastDate = (daysAgo: number): string =>
  dayjs().subtract(daysAgo, 'day').format('YYYY-MM-DD')

describe('周期打卡任务', () => {
  it('创建时会成为未完成的周期任务，状态由打卡次数决定', () => {
    const { service } = setup()
    const created = service.createTask(repeatInput({ status: 'done' }))

    expect(created).toMatchObject({
      repeat_target: 3,
      repeat_remind_time: '19:30',
      repeat_done: 0,
      repeat_last_checkin_date: null,
      status: 'todo'
    })
  })

  it('每天只能打卡一次，达到目标次数后自动完成', () => {
    const { service } = setup()
    const task = service.createTask(repeatInput())
    const firstDay = pastDate(2)
    const secondDay = pastDate(1)

    expect(service.checkInTask(task.id, firstDay)).toMatchObject({
      repeat_done: 1,
      status: 'doing'
    })
    expect(() => service.checkInTask(task.id, firstDay)).toThrow('今天已经打卡过了')
    expect(service.checkInTask(task.id, secondDay)).toMatchObject({
      repeat_done: 2,
      status: 'doing'
    })

    const completed = service.checkInTask(task.id)
    expect(completed).toMatchObject({
      repeat_done: 3,
      status: 'done',
      repeat_last_checkin_date: dayjs().format('YYYY-MM-DD')
    })
    expect(() => service.checkInTask(task.id)).toThrow('这个周期任务已经完成')
    expect(() => service.setTaskStatus(task.id, 'todo')).toThrow('周期任务不能直接修改状态')
  })

  it('只能撤销今天的打卡，撤销后任务重新打开', () => {
    const { service } = setup()
    const task = service.createTask(repeatInput({ repeatTarget: 2 }))
    const yesterday = pastDate(1)

    service.checkInTask(task.id, yesterday)
    expect(service.checkInTask(task.id)).toMatchObject({ repeat_done: 2, status: 'done' })
    expect(service.undoCheckIn(task.id)).toMatchObject({
      repeat_done: 1,
      status: 'doing',
      repeat_last_checkin_date: yesterday
    })
    expect(() => service.undoCheckIn(task.id)).toThrow('今天还没有打卡')
    expect(service.checkInTask(task.id)).toMatchObject({ repeat_done: 2, status: 'done' })

    const normal = service.createTask(repeatInput({ title: '普通任务', repeatTarget: null, repeatRemindTime: null }))
    expect(() => service.checkInTask(normal.id)).toThrow('不是周期打卡任务')
    expect(() => service.undoCheckIn(normal.id)).toThrow('不是周期打卡任务')
  })

  it('修改目标次数会重新计算状态；关闭周期模式会清空打卡历史', () => {
    const { service } = setup()
    const task = service.createTask(repeatInput())
    service.checkInTask(task.id, pastDate(2))
    service.checkInTask(task.id, pastDate(1))

    const lowered = service.updateTask(task.id, repeatInput({ repeatTarget: 2 }))
    expect(lowered).toMatchObject({ repeat_target: 2, repeat_done: 2, status: 'done' })

    const raised = service.updateTask(task.id, repeatInput({ repeatTarget: 5 }))
    expect(raised).toMatchObject({ repeat_target: 5, repeat_done: 2, status: 'doing' })

    const normal = service.updateTask(
      task.id,
      repeatInput({ repeatTarget: null, repeatRemindTime: null, status: 'todo' })
    )
    expect(normal).toMatchObject({
      repeat_target: null,
      repeat_remind_time: null,
      repeat_done: 0,
      status: 'todo'
    })
    expect(() => service.checkInTask(task.id)).toThrow('不是周期打卡任务')
  })

  it('备份并恢复后保留周期设置和打卡历史', () => {
    const { service } = setup()
    const task = service.createTask(repeatInput({ repeatTarget: 3 }))
    service.checkInTask(task.id, pastDate(2))
    service.checkInTask(task.id, pastDate(1))

    const backup = service.exportBackup()
    const exportedTask = backup.tasks.find((item) => item.title === '校园跑')
    expect(exportedTask?.repeat_target).toBe(3)
    expect(exportedTask?.repeat_checkins).toHaveLength(2)

    service.clearAllData()
    service.importBackup(backup)

    const restored = service.listTasks().find((item) => item.title === '校园跑')
    expect(restored).toMatchObject({
      repeat_target: 3,
      repeat_remind_time: '19:30',
      repeat_done: 2,
      status: 'doing',
      repeat_last_checkin_date: pastDate(1)
    })
    if (!restored) return
    expect(service.checkInTask(restored.id)).toMatchObject({
      repeat_done: 3,
      status: 'done'
    })
  })
})

describe('周期任务数据迁移', () => {
  it('把旧的“完成15次校园跑”任务转成周期任务，普通任务保持不变', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ddl-manager-repeat-migrate-'))
    const file = path.join(directory, 'app.db')
    let initial: AppDatabase | null = null
    let upgraded: AppDatabase | null = null
    try {
      initial = openDatabase(file)
      const initialService = createDbService(initial)
      const legacy = initialService.createTask(
        repeatInput({
          title: '1月14日前完成15次校园跑',
          dueAt: '2099-01-14T23:59',
          status: 'done',
          repeatTarget: null,
          repeatRemindTime: null
        })
      )
      const normal = initialService.createTask(
        repeatInput({
          title: '普通作业',
          dueAt: '2099-02-01T23:59',
          status: 'done',
          repeatTarget: null,
          repeatRemindTime: null
        })
      )

      initial.exec('DROP TABLE task_checkins')
      initial.exec('ALTER TABLE tasks DROP COLUMN repeat_remind_time')
      initial.exec('ALTER TABLE tasks DROP COLUMN repeat_target')
      initial.pragma('user_version = 2')
      initial.close()
      initial = null

      upgraded = openDatabase(file)
      expect(upgraded.pragma('user_version', { simple: true })).toBe(3)
      const service = createDbService(upgraded)
      expect(service.getTask(legacy.id)).toMatchObject({
        repeat_target: 15,
        repeat_remind_time: '20:00',
        repeat_done: 0,
        status: 'todo'
      })
      expect(service.getTask(normal.id)).toMatchObject({
        repeat_target: null,
        status: 'done'
      })
    } finally {
      for (const db of [upgraded, initial]) {
        try {
          db?.close()
        } catch {
          // 已经关闭时忽略
        }
      }
      fs.rmSync(directory, { recursive: true, force: true })
    }
  })
})
