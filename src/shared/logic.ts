import dayjs, { type Dayjs } from 'dayjs'
import type { Priority, Task, TaskStatus } from './types'

export const DUE_FORMAT = 'YYYY-MM-DDTHH:mm'

export function startOfWeek(now: Dayjs = dayjs()): Dayjs {
  // dayjs: 周日为 0，这里按周一为一周的开始
  const diff = (now.day() + 6) % 7
  return now.subtract(diff, 'day').startOf('day')
}

export function endOfWeek(now: Dayjs = dayjs()): Dayjs {
  return startOfWeek(now).add(7, 'day').subtract(1, 'millisecond')
}

type TaskTiming = Pick<Task, 'due_at' | 'status'>

export function isOpen(task: Pick<Task, 'status'>): boolean {
  return task.status !== 'done'
}

export function isOverdue(task: TaskTiming, now: Dayjs = dayjs()): boolean {
  if (!task.due_at || task.status === 'done') return false
  return dayjs(task.due_at).isBefore(now)
}

export function isDueToday(task: TaskTiming, now: Dayjs = dayjs()): boolean {
  if (!task.due_at || task.status === 'done') return false
  return dayjs(task.due_at).isSame(now, 'day')
}

/** 今天 00:00 到本周日 23:59:59 之间到期，且未完成。 */
export function isDueThisWeek(task: TaskTiming, now: Dayjs = dayjs()): boolean {
  if (!task.due_at || task.status === 'done') return false
  const due = dayjs(task.due_at)
  return !due.isBefore(now.startOf('day')) && !due.isAfter(endOfWeek(now))
}

export interface TaskSummary {
  open: number
  today: number
  week: number
  overdue: number
  done: number
}

export function summarize(tasks: TaskTiming[], now: Dayjs = dayjs()): TaskSummary {
  const result: TaskSummary = { open: 0, today: 0, week: 0, overdue: 0, done: 0 }
  for (const task of tasks) {
    if (task.status === 'done') {
      result.done += 1
      continue
    }
    result.open += 1
    if (isOverdue(task, now)) result.overdue += 1
    if (isDueToday(task, now)) result.today += 1
    if (isDueThisWeek(task, now)) result.week += 1
  }
  return result
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 }

export function priorityRank(priority: Priority): number {
  return PRIORITY_RANK[priority] ?? 1
}

export function sortTasks<T extends Pick<Task, 'status' | 'due_at' | 'priority' | 'updated_at'>>(
  tasks: T[]
): T[] {
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'done' ? 1 : 0
    const bDone = b.status === 'done' ? 1 : 0
    if (aDone !== bDone) return aDone - bDone
    if (a.due_at && b.due_at) {
      const diff = dayjs(a.due_at).valueOf() - dayjs(b.due_at).valueOf()
      if (diff !== 0) return diff
    } else if (a.due_at) {
      return -1
    } else if (b.due_at) {
      return 1
    }
    const p = priorityRank(a.priority) - priorityRank(b.priority)
    if (p !== 0) return p
    return dayjs(b.updated_at).valueOf() - dayjs(a.updated_at).valueOf()
  })
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function formatDueLabel(
  dueAt: string | null,
  hasTime: boolean | number,
  now: Dayjs = dayjs()
): string {
  if (!dueAt) return '时间待确认'
  const due = dayjs(dueAt)
  const timePart = hasTime ? ` ${due.format('HH:mm')}` : ''
  const dayDiff = due.startOf('day').diff(now.startOf('day'), 'day')
  if (dayDiff === 0) return `今天${timePart}`
  if (dayDiff === 1) return `明天${timePart}`
  if (dayDiff === -1) return `昨天${timePart}`
  const datePart = due.format(due.year() === now.year() ? 'M月D日' : 'YYYY年M月D日')
  if (dayDiff > 1 && dayDiff < 7) {
    return `${due.format('M月D日')} 周${WEEKDAYS[due.day()]}${timePart}`
  }
  return `${datePart} 周${WEEKDAYS[due.day()]}${timePart}`
}

export const priorityLabels: Record<Priority, string> = {
  high: '高优先级',
  medium: '中优先级',
  low: '低优先级'
}

export const statusLabels: Record<TaskStatus, string> = {
  todo: '待开始',
  doing: '进行中',
  done: '已完成'
}

export interface WeekDay {
  date: string
  label: string
  weekday: string
  isToday: boolean
  isPast: boolean
}

/** 当前自然周（周一至周日）的 7 天。 */
export function weekDays(now: Dayjs = dayjs()): WeekDay[] {
  const start = startOfWeek(now)
  return Array.from({ length: 7 }, (_, index) => {
    const day = start.add(index, 'day')
    return {
      date: day.format('YYYY-MM-DD'),
      label: day.format('M月D日'),
      weekday: `周${WEEKDAYS[day.day()]}`,
      isToday: day.isSame(now, 'day'),
      isPast: day.isBefore(now, 'day')
    }
  })
}

export interface SubtaskLike {
  done: number | boolean
  est_minutes: number | null
}

export function subtaskProgress(subtasks: SubtaskLike[]): { done: number; total: number; ratio: number } {
  const total = subtasks.length
  const done = subtasks.filter((s) => Boolean(s.done)).length
  return { done, total, ratio: total === 0 ? 0 : done / total }
}

/** 未完成子任务的预计剩余分钟数；未估时的按 fallback 分钟计算。 */
export function remainingEstimateMinutes(subtasks: SubtaskLike[], fallback = 60): number {
  return subtasks
    .filter((s) => !s.done)
    .reduce((sum, s) => sum + (s.est_minutes && s.est_minutes > 0 ? s.est_minutes : fallback), 0)
}
