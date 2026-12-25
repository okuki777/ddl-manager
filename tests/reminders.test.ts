import { describe, expect, it } from 'vitest'
import { formatMinutesLeft, getReminderCandidates, reminderRemainingText } from '../src/shared/reminders'
import type { TaskStatus, TaskWithSubtasks } from '@shared/types'

function makeTask(
  id: number,
  title: string,
  dueAt: string | null,
  status: TaskStatus = 'todo',
  courseName: string | null = '数据库原理'
): TaskWithSubtasks {
  return {
    id,
    course_id: null,
    notice_id: null,
    title,
    due_at: dueAt,
    has_time: 1,
    priority: 'medium',
    status,
    deliverables: [],
    note: null,
    created_at: '',
    updated_at: '',
    course_name: courseName,
    course_color: null,
    repeat_target: null,
    repeat_remind_time: null,
    repeat_done: 0,
    repeat_last_checkin_date: null,
    subtasks: []
  }
}

describe('截止提醒候选任务', () => {
  const now = new Date(2026, 11, 25, 12, 0, 0)

  it('只包含进入提前窗口、未完成且在逾期宽限期内的任务', () => {
    const tasks = [
      makeTask(1, '半小时后截止', '2026-12-25T12:30'),
      makeTask(2, '还没到提醒时间', '2026-12-25T14:00'),
      makeTask(3, '刚刚逾期', '2026-12-25T10:30'),
      makeTask(4, '逾期超过 24 小时', '2026-12-23T12:00'),
      makeTask(5, '已完成', '2026-12-25T12:30', 'done'),
      makeTask(6, '没有截止时间', null),
      makeTask(7, '恰好到达提醒时间', '2026-12-25T13:00')
    ]

    const result = getReminderCandidates(tasks, now, 60)

    expect(result.map((item) => item.taskId)).toEqual([3, 1, 7])
    expect(result.map((item) => item.key)).toEqual([
      '3:2026-12-25T10:30',
      '1:2026-12-25T12:30',
      '7:2026-12-25T13:00'
    ])
    expect(result[0]).toMatchObject({ overdue: true, courseName: '数据库原理' })
    expect(result[1]).toMatchObject({ overdue: false, minutesLeft: 30 })
    expect(result[2]).toMatchObject({ overdue: false, minutesLeft: 60 })
  })

  it('改变了截止时间会产生新的提醒 key', () => {
    const original = getReminderCandidates(
      [makeTask(1, '任务', '2026-12-25T12:30')],
      now,
      60
    )[0]
    const moved = getReminderCandidates(
      [makeTask(1, '任务', '2026-12-25T12:45')],
      now,
      60
    )[0]
    expect(original.key).not.toBe(moved.key)
  })
})

describe('提醒文案', () => {
  it('把分钟数格式化成中文时间', () => {
    expect(formatMinutesLeft(0)).toBe('不到 1 分钟')
    expect(formatMinutesLeft(15)).toBe('15 分钟')
    expect(formatMinutesLeft(60)).toBe('1 小时')
    expect(formatMinutesLeft(125)).toBe('2 小时 5 分钟')
    expect(formatMinutesLeft(1440)).toBe('1 天')
    expect(formatMinutesLeft(1500)).toBe('1 天 1 小时')
  })

  it('区分即将截止和已逾期', () => {
    const base = {
      kind: 'deadline' as const,
      key: '1:x',
      taskId: 1,
      title: '任务',
      courseName: null,
      dueAt: '2026-12-25T12:30',
      minutesLeft: 30,
      overdue: false
    }
    expect(reminderRemainingText(base)).toBe('还有 30 分钟')
    expect(reminderRemainingText({ ...base, minutesLeft: -90, overdue: true })).toBe(
      '已逾期 1 小时 30 分钟'
    )
  })
})
