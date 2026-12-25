import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReminderManager } from '../src/main/reminders'
import type { DbService } from '../src/main/db'
import type { ReminderItem, SettingsView, TaskWithSubtasks } from '@shared/types'

function repeatTask(overrides: Partial<TaskWithSubtasks> = {}): TaskWithSubtasks {
  return {
    id: 1,
    course_id: null,
    notice_id: null,
    title: '校园跑',
    due_at: '2027-01-14T23:59',
    has_time: 0,
    priority: 'medium',
    status: 'todo',
    deliverables: [],
    note: null,
    created_at: '2026-12-25T18:31:00',
    updated_at: '2026-12-25T18:31:00',
    course_name: null,
    course_color: null,
    repeat_target: 15,
    repeat_remind_time: '20:00',
    repeat_done: 0,
    repeat_last_checkin_date: null,
    subtasks: [],
    ...overrides
  }
}

function makeFakeService(tasks: TaskWithSubtasks[], fired: Set<string> = new Set()) {
  const settings: SettingsView = {
    apiBase: 'http://localhost',
    model: 'mock',
    apiKeySet: true,
    apiKeyLast4: 'test',
    dailyMinutes: 120,
    remindersEnabled: true,
    reminderLeadMinutes: 60,
    autoStart: false
  }
  const service = {
    getSettingsView: () => settings,
    listTasks: () => tasks,
    hasReminderFired: (key: string) => fired.has(key),
    logReminder: (key: string) => {
      fired.add(key)
    }
  }
  return { service: service as unknown as DbService, fired }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('每日打卡提醒调度', () => {
  it('到点才提醒，同一天只提醒一次，第二天继续提醒', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 26, 19, 59, 0))
    const task = repeatTask()
    const { service, fired } = makeFakeService([task])
    const shown: ReminderItem[][] = []
    const manager = new ReminderManager(service, (reminders) => {
      shown.push(reminders)
      return true
    })

    expect(manager.checkNow()).toEqual([])

    vi.setSystemTime(new Date(2026, 11, 26, 20, 0, 0))
    const first = manager.checkNow()
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({
      kind: 'repeat',
      key: 'repeat:1:2026-12-26',
      repeatDone: 0,
      repeatTarget: 15
    })
    expect(fired.has('repeat:1:2026-12-26')).toBe(true)
    expect(manager.checkNow()).toEqual([])

    vi.setSystemTime(new Date(2026, 11, 27, 20, 0, 0))
    const second = manager.checkNow()
    expect(second).toHaveLength(1)
    expect(second[0]).toMatchObject({ key: 'repeat:1:2026-12-27' })
    expect(shown).toHaveLength(2)
  })

  it('当天已经打卡后不再提醒', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 26, 20, 0, 0))
    const task = repeatTask({ repeat_last_checkin_date: '2026-12-26' })
    const { service } = makeFakeService([task])
    const showReminders = vi.fn(() => true)
    const manager = new ReminderManager(service, showReminders)

    expect(manager.checkNow()).toEqual([])
    expect(showReminders).not.toHaveBeenCalled()
  })
})
