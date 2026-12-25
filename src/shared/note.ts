import type { TaskWithSubtasks } from './types'

/**
 * 便签模式只保留未完成任务：
 * - 已完成任务不显示；
 * - 有截止时间的按截止时间升序排前面；
 * - 没有截止时间或截止时间无法解析的排到最后；
 * - 同一时间按任务 id 排序，保证多次刷新顺序稳定。
 */
export function getStickyNoteTasks(tasks: TaskWithSubtasks[]): TaskWithSubtasks[] {
  const dueValue = (task: TaskWithSubtasks): number => {
    if (!task.due_at) return Number.POSITIVE_INFINITY
    const time = Date.parse(task.due_at)
    return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY
  }

  return tasks
    .filter((task) => task.status !== 'done')
    .sort((a, b) => {
      const dueA = dueValue(a)
      const dueB = dueValue(b)
      if (dueA !== dueB) return dueA - dueB
      return a.id - b.id
    })
}
