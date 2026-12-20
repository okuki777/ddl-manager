import dayjs, { type Dayjs } from 'dayjs'
import { isOpen, remainingEstimateMinutes } from './logic'
import type { TaskWithSubtasks } from './types'

export interface Conflict {
  id: string
  type: 'same_day' | 'workload'
  severity: 'warning' | 'danger'
  date: string
  taskIds: number[]
  title: string
  detail: string
}

/** 一个未完成任务还需要多少分钟；没有子任务时按 60 分钟估算。 */
export function remainingMinutesForTask(
  task: Pick<TaskWithSubtasks, 'status' | 'subtasks'>
): number {
  if (task.status === 'done') return 0
  if (task.subtasks.length === 0) return 60
  return remainingEstimateMinutes(task.subtasks)
}

export interface WorkloadDay {
  date: string
  label: string
  weekday: string
  minutes: number
  isToday: boolean
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六']

/** 从今天起未来若干天，每天到期的未完成任务预计剩余分钟数。 */
export function upcomingWorkload(
  tasks: TaskWithSubtasks[],
  now: Dayjs = dayjs(),
  days = 7
): WorkloadDay[] {
  const today = now.startOf('day')
  return Array.from({ length: days }, (_, index) => {
    const day = today.add(index, 'day')
    const date = day.format('YYYY-MM-DD')
    const minutes = tasks
      .filter(
        (task) =>
          isOpen(task) && task.due_at && dayjs(task.due_at).format('YYYY-MM-DD') === date
      )
      .reduce((sum, task) => sum + remainingMinutesForTask(task), 0)
    return {
      date,
      label: day.format('M月D日'),
      weekday: `周${WEEKDAY_NAMES[day.day()]}`,
      minutes,
      isToday: index === 0
    }
  })
}

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.max(0, Math.round(minutes))} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

/**
 * 纯规则冲突检测（不调用 AI）：
 * 1. 同一天到期的未完成任务 ≥ 2 个 → 截止日期冲突；
 * 2. 到某个截止日之前累计所需时间 > 同期可投入时间的 80% → 工时风险（超过 100% 为 danger）。
 * 可投入时间 = 每天可投入分钟数 × 从今天到截止日（含首尾）的天数。
 */
export function detectConflicts(
  tasks: TaskWithSubtasks[],
  dailyMinutes: number,
  now: Dayjs = dayjs()
): Conflict[] {
  const today = now.startOf('day')
  const conflicts: Conflict[] = []
  const openWithDue = tasks.filter(
    (task) => isOpen(task) && task.due_at && dayjs(task.due_at).isValid()
  )
  const dueDateOf = (task: TaskWithSubtasks): string => dayjs(task.due_at).format('YYYY-MM-DD')

  // 1) 同一天到期
  const byDate = new Map<string, TaskWithSubtasks[]>()
  for (const task of openWithDue) {
    const date = dueDateOf(task)
    if (dayjs(date).isBefore(today)) continue
    const group = byDate.get(date) ?? []
    group.push(task)
    byDate.set(date, group)
  }
  for (const [date, group] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (group.length < 2) continue
    conflicts.push({
      id: `same_day:${date}`,
      type: 'same_day',
      severity: group.length >= 3 ? 'danger' : 'warning',
      date,
      taskIds: group.map((task) => task.id),
      title: `${dayjs(date).format('M月D日')}有 ${group.length} 个任务同时到期`,
      detail: group.map((task) => task.title).join('、')
    })
  }

  // 2) 工时风险
  const futureDates = [...byDate.keys()].sort()
  for (const date of futureDates) {
    const daysAvailable = Math.max(1, dayjs(date).startOf('day').diff(today, 'day') + 1)
    const available = daysAvailable * dailyMinutes
    if (available <= 0) continue
    const contributing = openWithDue.filter((task) => dueDateOf(task) <= date)
    const need = contributing.reduce((sum, task) => sum + remainingMinutesForTask(task), 0)
    if (need <= available * 0.8) continue
    conflicts.push({
      id: `workload:${date}`,
      type: 'workload',
      severity: need > available ? 'danger' : 'warning',
      date,
      taskIds: contributing.map((task) => task.id),
      title: `截止 ${dayjs(date).format('M月D日')} 前可能来不及`,
      detail: `按已估时累计还需约 ${formatMinutes(need)}，这期间可投入约 ${formatMinutes(available)}`
    })
  }

  return conflicts
}
