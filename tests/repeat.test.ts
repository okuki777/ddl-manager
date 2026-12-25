import { describe, expect, it } from 'vitest'
import { getReminderCandidates, getRepeatReminderCandidates } from '@shared/reminders'
import {
  inferRepeatTargetFromText,
  isRepeatReminderDue,
  sanitizeRepeatRemindTime,
  sanitizeRepeatTarget
} from '@shared/repeat'
import type { TaskStatus, TaskWithSubtasks } from '@shared/types'

function makeTask(overrides: Partial<TaskWithSubtasks> = {}): TaskWithSubtasks {
  return {
    id: 1,
    course_id: null,
    notice_id: null,
    title: '校园跑',
    due_at: '2027-01-14T23:59',
    has_time: 0,
    priority: 'medium',
    status: 'todo' as TaskStatus,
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

describe('周期任务识别与校验', () => {
  it('从“完成15次校园跑”中识别目标次数', () => {
    expect(inferRepeatTargetFromText('1月14日前完成15次校园跑')).toBe(15)
    expect(inferRepeatTargetFromText('累计打卡20次')).toBe(20)
    expect(inferRepeatTargetFromText('第三次作业')).toBeNull()
    expect(inferRepeatTargetFromText('普通作业')).toBeNull()
  })

  it('目标次数与每日提醒时间有边界校验和默认值', () => {
    expect(sanitizeRepeatTarget(15)).toBe(15)
    expect(sanitizeRepeatTarget('15')).toBe(15)
    expect(sanitizeRepeatTarget(1)).toBeNull()
    expect(sanitizeRepeatTarget(1000)).toBeNull()
    expect(sanitizeRepeatTarget('abc')).toBeNull()
    expect(sanitizeRepeatRemindTime('08:30')).toBe('08:30')
    expect(sanitizeRepeatRemindTime('25:00')).toBe('20:00')
    expect(sanitizeRepeatRemindTime(null)).toBe('20:00')
  })
})

describe('周期任务每日提醒', () => {
  it('到了每日提醒时间才会触发，已打卡或已完成时不触发', () => {
    expect(isRepeatReminderDue(makeTask(), new Date(2026, 11, 26, 19, 59, 0))).toBe(false)
    expect(isRepeatReminderDue(makeTask(), new Date(2026, 11, 26, 20, 0, 0))).toBe(true)
    expect(
      isRepeatReminderDue(
        makeTask({ repeat_last_checkin_date: '2026-12-26' }),
        new Date(2026, 11, 26, 21, 0, 0)
      )
    ).toBe(false)
    expect(isRepeatReminderDue(makeTask({ status: 'done' }), new Date(2026, 11, 26, 20, 0, 0))).toBe(
      false
    )
    expect(
      isRepeatReminderDue(
        makeTask({ repeat_last_checkin_date: '2026-12-26' }),
        new Date(2026, 11, 27, 20, 0, 0)
      )
    ).toBe(true)
    expect(isRepeatReminderDue(makeTask({ repeat_target: null }), new Date(2026, 11, 26, 20, 0, 0))).toBe(
      false
    )
  })

  it('支持自定义每日提醒时间', () => {
    const task = makeTask({ repeat_remind_time: '08:30' })
    expect(isRepeatReminderDue(task, new Date(2026, 11, 26, 8, 29, 0))).toBe(false)
    expect(isRepeatReminderDue(task, new Date(2026, 11, 26, 8, 30, 0))).toBe(true)
  })

  it('周期任务生成独立的每日提醒，普通截止提醒会自动跳过它', () => {
    const repeat = makeTask({ id: 7, repeat_done: 3, course_name: '体育' })
    const normal = makeTask({
      id: 8,
      title: '普通作业',
      due_at: '2026-12-26T23:30',
      repeat_target: null,
      repeat_remind_time: null,
      repeat_done: 0,
      repeat_last_checkin_date: null
    })
    const now = new Date(2026, 11, 26, 22, 30, 0)

    expect(getReminderCandidates([repeat], now, 60)).toEqual([])
    expect(getReminderCandidates([normal], now, 60)).toHaveLength(1)

    const reminders = getRepeatReminderCandidates([repeat], now)
    expect(reminders).toHaveLength(1)
    expect(reminders[0]).toMatchObject({
      kind: 'repeat',
      key: 'repeat:7:2026-12-26',
      taskId: 7,
      title: '校园跑',
      courseName: '体育',
      repeatDone: 3,
      repeatTarget: 15,
      reminderTime: '20:00',
      date: '2026-12-26',
      overdue: false
    })
  })

  it('当天已打卡后不再生成本日的每日提醒', () => {
    const now = new Date(2026, 11, 26, 20, 30, 0)
    expect(
      getRepeatReminderCandidates(
        [makeTask({ repeat_last_checkin_date: '2026-12-26' })],
        now
      )
    ).toEqual([])
  })

  it('过了截止日期仍每天提醒，直到完成目标次数', () => {
    const overdueTask = makeTask({
      due_at: '2027-01-14T23:59',
      repeat_done: 14,
      repeat_last_checkin_date: '2027-01-14'
    })
    const dayOne = getRepeatReminderCandidates([overdueTask], new Date(2027, 0, 15, 20, 0, 0))
    const dayTwo = getRepeatReminderCandidates([overdueTask], new Date(2027, 0, 16, 20, 0, 0))
    expect(dayOne).toHaveLength(1)
    expect(dayOne[0]).toMatchObject({
      key: 'repeat:1:2027-01-15',
      date: '2027-01-15',
      overdue: true
    })
    expect(dayTwo[0].key).toBe('repeat:1:2027-01-16')
    expect(
      getRepeatReminderCandidates(
        [{ ...overdueTask, status: 'done', repeat_done: 15 }],
        new Date(2027, 0, 15, 20, 0, 0)
      )
    ).toEqual([])
  })
})
