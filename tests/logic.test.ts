import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'
import {
  endOfWeek,
  formatDueLabel,
  isDueThisWeek,
  isDueToday,
  isOverdue,
  remainingEstimateMinutes,
  sortTasks,
  startOfWeek,
  subtaskProgress,
  summarize,
  weekDays
} from '@shared/logic'
import type { Priority, TaskStatus } from '@shared/types'

// 2025-11-05 是周三
const NOW = dayjs('2025-11-05T12:00:00')

function timing(dueAt: string | null, status: TaskStatus = 'todo') {
  return { due_at: dueAt, status }
}

describe('周范围', () => {
  it('周一为一周的开始，周日为一周的结束', () => {
    expect(startOfWeek(NOW).format('YYYY-MM-DD')).toBe('2025-11-03')
    expect(endOfWeek(NOW).format('YYYY-MM-DD')).toBe('2025-11-09')
  })

  it('周日仍属于本周', () => {
    const sunday = dayjs('2025-11-09T10:00:00')
    expect(startOfWeek(sunday).format('YYYY-MM-DD')).toBe('2025-11-03')
  })

  it('一周视图返回周一到周日，并标记今天与过去的日期', () => {
    const days = weekDays(NOW)
    expect(days.map((day) => day.date)).toEqual([
      '2025-11-03',
      '2025-11-04',
      '2025-11-05',
      '2025-11-06',
      '2025-11-07',
      '2025-11-08',
      '2025-11-09'
    ])
    expect(days[2]).toMatchObject({ weekday: '周三', isToday: true, isPast: false })
    expect(days[0].isPast).toBe(true)
    expect(days[3].isPast).toBe(false)
  })
})

describe('截止时间判断', () => {
  it('未完成且已过截止时间算逾期', () => {
    expect(isOverdue(timing('2025-11-04T23:59:00'), NOW)).toBe(true)
    expect(isOverdue(timing('2025-11-05T18:00:00'), NOW)).toBe(false)
  })

  it('已完成的任务不算逾期，也不算今日/本周到期', () => {
    const done = timing('2025-11-04T23:59:00', 'done')
    expect(isOverdue(done, NOW)).toBe(false)
    expect(isDueToday(done, NOW)).toBe(false)
    expect(isDueThisWeek(done, NOW)).toBe(false)
  })

  it('今日到期：同一天内', () => {
    expect(isDueToday(timing('2025-11-05T23:59:00'), NOW)).toBe(true)
    expect(isDueToday(timing('2025-11-05T00:01:00'), NOW)).toBe(true)
    expect(isDueToday(timing('2025-11-06T00:00:00'), NOW)).toBe(false)
  })

  it('本周到期：从今天到本周日，不包含上周', () => {
    // 本周一已经过去，算逾期而非“本周”
    expect(isDueThisWeek(timing('2025-11-03T23:59:00'), NOW)).toBe(false)
    expect(isDueThisWeek(timing('2025-11-09T23:00:00'), NOW)).toBe(true)
    // 下周一不属于本周
    expect(isDueThisWeek(timing('2025-11-10T00:00:00'), NOW)).toBe(false)
  })
})

describe('summarize', () => {
  it('分别统计待办、今日、本周、逾期、已完成', () => {
    const tasks = [
      timing('2025-11-05T18:00:00'), // 今日 + 本周
      timing('2025-11-06T23:59:00'), // 本周
      timing('2025-11-04T23:59:00'), // 逾期
      timing('2025-11-10T23:59:00'), // 下周
      timing('2025-11-05T10:00:00', 'done') // 已完成
    ]
    expect(summarize(tasks, NOW)).toEqual({
      open: 4,
      today: 1,
      week: 2,
      overdue: 1,
      done: 1
    })
  })

  it('没有截止时间的任务也算待办，但不计入今日/本周/逾期', () => {
    expect(summarize([timing(null)], NOW)).toEqual({
      open: 1,
      today: 0,
      week: 0,
      overdue: 0,
      done: 0
    })
  })
})

describe('formatDueLabel', () => {
  it('显示今天、明天、昨天和具体日期', () => {
    expect(formatDueLabel('2025-11-05T18:30:00', true, NOW)).toBe('今天 18:30')
    expect(formatDueLabel('2025-11-06T23:59:00', false, NOW)).toBe('明天')
    expect(formatDueLabel('2025-11-04T09:00:00', true, NOW)).toBe('昨天 09:00')
  })

  it('一周内带星期，更远只带日期', () => {
    expect(formatDueLabel('2025-11-07T10:00:00', true, NOW)).toBe('11月7日 周五 10:00')
    expect(formatDueLabel('2025-11-20T10:00:00', true, NOW)).toBe('11月20日 周四 10:00')
  })

  it('没有截止时间返回时间待确认', () => {
    expect(formatDueLabel(null, false, NOW)).toBe('时间待确认')
  })
})

describe('sortTasks', () => {
  it('未完成在前，按截止时间升序，没有截止时间的排在最后', () => {
    interface Row {
      id: number
      status: TaskStatus
      due_at: string | null
      priority: Priority
      updated_at: string
    }
    const rows: Row[] = [
      { id: 1, status: 'done', due_at: '2025-11-01T10:00:00', priority: 'high', updated_at: '2025-11-01T10:00:00' },
      { id: 2, status: 'todo', due_at: null, priority: 'high', updated_at: '2025-11-01T10:00:00' },
      { id: 3, status: 'todo', due_at: '2025-11-07T10:00:00', priority: 'low', updated_at: '2025-11-01T10:00:00' },
      { id: 4, status: 'todo', due_at: '2025-11-06T10:00:00', priority: 'medium', updated_at: '2025-11-01T10:00:00' }
    ]
    expect(sortTasks(rows).map((row) => row.id)).toEqual([4, 3, 2, 1])
  })
})

describe('子任务统计', () => {
  it('计算完成比例和剩余分钟数', () => {
    const subtasks = [
      { done: 1, est_minutes: 30 },
      { done: 0, est_minutes: 60 },
      { done: 0, est_minutes: null }
    ]
    expect(subtaskProgress(subtasks)).toEqual({ done: 1, total: 3, ratio: 1 / 3 })
    // 未估时的按 60 分钟算
    expect(remainingEstimateMinutes(subtasks)).toBe(120)
  })
})
