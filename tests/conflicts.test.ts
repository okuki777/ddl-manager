import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'
import {
  detectConflicts,
  remainingMinutesForTask,
  upcomingWorkload
} from '@shared/conflicts'
import type { Subtask, TaskStatus, TaskWithSubtasks } from '@shared/types'

const NOW = dayjs('2026-12-20T12:00:00') // 周日

function makeSubtask(id: number, taskId: number, estMinutes: number | null, done = false): Subtask {
  return {
    id,
    task_id: taskId,
    title: `步骤 ${id}`,
    est_minutes: estMinutes,
    done: done ? 1 : 0,
    order_no: id
  }
}

function makeTask(
  id: number,
  title: string,
  dueAt: string | null,
  options: { status?: TaskStatus; subtasks?: Subtask[] } = {}
): TaskWithSubtasks {
  return {
    id,
    course_id: null,
    notice_id: null,
    title,
    due_at: dueAt,
    has_time: 0,
    priority: 'medium',
    status: options.status ?? 'todo',
    deliverables: [],
    note: null,
    created_at: '2026-12-01T09:00:00',
    updated_at: '2026-12-01T09:00:00',
    course_name: null,
    course_color: null,
    repeat_target: null,
    repeat_remind_time: null,
    repeat_done: 0,
    repeat_last_checkin_date: null,
    subtasks: options.subtasks ?? []
  }
}

describe('单任务剩余用时', () => {
  it('任务完成后剩余为 0；没有子任务按 60 分钟估', () => {
    expect(remainingMinutesForTask(makeTask(1, '完成', null, { status: 'done' }))).toBe(0)
    expect(remainingMinutesForTask(makeTask(2, '无子任务', null))).toBe(60)
    expect(
      remainingMinutesForTask(
        makeTask(3, '有子任务', null, {
          subtasks: [makeSubtask(1, 3, 30), makeSubtask(2, 3, null)]
        })
      )
    ).toBe(90)
  })
})

describe('同一天到期的冲突', () => {
  it('两个未完成任务同日到期会提示，已完成的那个不算', () => {
    const tasks = [
      makeTask(1, '数据库作业', '2026-12-22T23:59:00', {
        subtasks: [makeSubtask(1, 1, 60)]
      }),
      makeTask(2, '英语展示', '2026-12-22T10:00:00', {
        subtasks: [makeSubtask(2, 2, 60)]
      }),
      makeTask(3, '已完成的阅读', '2026-12-22T23:59:00', {
        status: 'done',
        subtasks: [makeSubtask(3, 3, 60, true)]
      })
    ]

    const conflicts = detectConflicts(tasks, 120, NOW)
    const sameDay = conflicts.filter((conflict) => conflict.type === 'same_day')
    expect(sameDay).toHaveLength(1)
    expect(sameDay[0]).toMatchObject({
      date: '2026-12-22',
      taskIds: [1, 2],
      severity: 'warning'
    })
    expect(sameDay[0].title).toContain('2 个任务同时到期')
    // 需要的 120 分钟远低于可投入时间，不产生工时风险
    expect(conflicts.some((conflict) => conflict.type === 'workload')).toBe(false)
  })

  it('同一天三个任务时冲突等级为 danger', () => {
    const tasks = [1, 2, 3].map((id) =>
      makeTask(id, `任务 ${id}`, '2026-12-22T23:59:00', {
        subtasks: [makeSubtask(id, id, 30)]
      })
    )
    const sameDay = detectConflicts(tasks, 240, NOW).filter((c) => c.type === 'same_day')
    expect(sameDay[0].severity).toBe('danger')
  })
})

describe('工时风险', () => {
  it('截止今天需要的时长超过可投入时间时为 danger', () => {
    const tasks = [
      makeTask(1, '今天要交的报告', '2026-12-20T23:59:00', {
        subtasks: [makeSubtask(1, 1, 200)]
      })
    ]
    const conflicts = detectConflicts(tasks, 120, NOW)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({
      type: 'workload',
      severity: 'danger',
      date: '2026-12-20'
    })
    expect(conflicts[0].detail).toContain('3 小时 20 分钟')
    expect(conflicts[0].detail).toContain('2 小时')
  })

  it('超过 80% 但不超过 100% 时为 warning', () => {
    const tasks = [
      makeTask(1, '明天要交的报告', '2026-12-21T23:59:00', {
        subtasks: [makeSubtask(1, 1, 200)]
      })
    ]
    // 2 天 × 120 分钟 = 240；需要 200，超过 192（80%）但不超过 240
    const conflicts = detectConflicts(tasks, 120, NOW)
    const workload = conflicts.find((conflict) => conflict.type === 'workload')
    expect(workload?.severity).toBe('warning')
  })

  it('逾期的任务也计入后续截止日前的累计需求', () => {
    const tasks = [
      makeTask(1, '逾期的作业', '2026-12-19T23:59:00', {
        subtasks: [makeSubtask(1, 1, 90)]
      }),
      makeTask(2, '大作业', '2026-12-25T23:59:00', {
        subtasks: [makeSubtask(2, 2, 450)]
      })
    ]
    // 12 月 25 日前可投入 6 天 × 60 = 360；需求 90 + 450 = 540
    const conflicts = detectConflicts(tasks, 60, NOW)
    const workload = conflicts.find((conflict) => conflict.type === 'workload')
    expect(workload).toBeDefined()
    expect(workload?.severity).toBe('danger')
    expect(workload?.taskIds).toEqual([1, 2])
  })

  it('没有截止时间的任务不参与冲突计算', () => {
    const tasks = [
      makeTask(1, '没有截止时间', null, { subtasks: [makeSubtask(1, 1, 600)] })
    ]
    expect(detectConflicts(tasks, 120, NOW)).toEqual([])
  })
})

describe('未来 7 天预计投入', () => {
  it('按天汇总未完成任务剩余估时，已完成和无截止时间的不计入', () => {
    const tasks = [
      makeTask(1, '今天任务一', '2026-12-20T23:59:00', {
        subtasks: [makeSubtask(1, 1, 60)]
      }),
      makeTask(2, '今天任务二', '2026-12-20T10:00:00', {
        subtasks: [makeSubtask(2, 2, 30), makeSubtask(3, 2, null)]
      }),
      makeTask(3, '明天已完成', '2026-12-21T23:59:00', {
        status: 'done',
        subtasks: [makeSubtask(4, 3, 100)]
      }),
      makeTask(4, '四天后', '2026-12-24T23:59:00', {
        subtasks: [makeSubtask(5, 4, 45)]
      }),
      makeTask(5, '没有截止时间', null, {
        subtasks: [makeSubtask(6, 5, 90)]
      })
    ]

    const days = upcomingWorkload(tasks, NOW, 7)
    expect(days).toHaveLength(7)
    expect(days[0]).toMatchObject({ date: '2026-12-20', minutes: 150, isToday: true })
    expect(days[1].minutes).toBe(0)
    expect(days[4]).toMatchObject({ date: '2026-12-24', minutes: 45 })
    expect(days[6].date).toBe('2026-12-26')
  })
})
