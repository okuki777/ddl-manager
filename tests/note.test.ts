import { describe, expect, it } from 'vitest'
import { getStickyNoteTasks } from '../src/shared/note'
import type { TaskStatus, TaskWithSubtasks } from '@shared/types'

function makeTask(
  id: number,
  title: string,
  dueAt: string | null,
  status: TaskStatus = 'todo'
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
    course_name: '数据库原理',
    course_color: null,
    repeat_target: null,
    repeat_remind_time: null,
    repeat_done: 0,
    repeat_last_checkin_date: null,
    subtasks: []
  }
}

describe('便签任务列表', () => {
  it('过滤已完成任务，并按截止时间从早到晚排列', () => {
    const tasks = [
      makeTask(1, '后天交', '2026-12-27T23:59'),
      makeTask(2, '明天交', '2026-12-26T12:00'),
      makeTask(3, '已完成', '2026-12-24T23:59', 'done'),
      makeTask(4, '大后天交', '2026-12-28T09:00', 'doing')
    ]

    const result = getStickyNoteTasks(tasks)
    expect(result.map((task) => task.id)).toEqual([2, 1, 4])
    expect(tasks.map((task) => task.id)).toEqual([1, 2, 3, 4])
  })

  it('没有截止时间或日期无效的任务排在最后，按 id 稳定排序', () => {
    const tasks = [
      makeTask(8, '无截止时间', null),
      makeTask(5, '截止时间坏掉', '不是日期'),
      makeTask(6, '最快截止', '2026-12-25T09:00'),
      makeTask(7, '无截止时间（更小的 id）', null),
      makeTask(2, '另一个坏日期', '2026-13-99T99:99')
    ]

    const result = getStickyNoteTasks(tasks)
    expect(result.map((task) => task.id)).toEqual([6, 2, 5, 7, 8])
  })

  it('同时保留 todo 与 doing 任务', () => {
    const tasks = [
      makeTask(1, '待开始', '2026-12-25T09:00', 'todo'),
      makeTask(2, '进行中', '2026-12-25T10:00', 'doing'),
      makeTask(3, '已完成', '2026-12-25T11:00', 'done')
    ]

    expect(getStickyNoteTasks(tasks).map((task) => task.status)).toEqual(['todo', 'doing'])
  })
})
