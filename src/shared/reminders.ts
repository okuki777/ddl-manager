import type { DeadlineReminder, TaskWithSubtasks } from './types'

/** 超过截止时间这么久之后不再补发提醒，避免刚开启功能时被很久以前的任务刷屏。 */
export const REMINDER_OVERDUE_GRACE_MS = 24 * 60 * 60 * 1000

/** 右下角悬浮提醒的展示时长。 */
export const REMINDER_TOAST_DURATION_MS = 8000

/**
 * 计算当前时刻应该提醒的任务。
 * - 只看未完成、有截止时间的任务；
 * - 提醒时刻 = 截止时间 - 提前分钟数；
 * - 提醒时刻已过、且没有超过截止后 24 小时的任务会被返回；
 * - 同一个任务 + 同一个截止时间对应一个固定的 key，用于持久化去重。
 */
export function getReminderCandidates(
  tasks: TaskWithSubtasks[],
  now: Date,
  leadMinutes: number
): DeadlineReminder[] {
  const nowMs = now.getTime()
  const leadMs = Math.max(0, Math.round(leadMinutes)) * 60_000
  const result: DeadlineReminder[] = []

  for (const task of tasks) {
    if (task.status === 'done' || !task.due_at) continue
    const dueMs = new Date(task.due_at).getTime()
    if (!Number.isFinite(dueMs)) continue
    if (nowMs < dueMs - leadMs) continue
    if (nowMs > dueMs + REMINDER_OVERDUE_GRACE_MS) continue

    const minutesLeft = Math.round((dueMs - nowMs) / 60_000)
    result.push({
      key: `${task.id}:${task.due_at}`,
      taskId: task.id,
      title: task.title,
      courseName: task.course_name,
      dueAt: task.due_at,
      minutesLeft,
      overdue: nowMs > dueMs
    })
  }

  return result.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
}

/** 把剩余分钟数格式化成“2 小时 15 分钟”这样的中文文案。 */
export function formatMinutesLeft(minutes: number): string {
  if (minutes <= 0) return '不到 1 分钟'
  if (minutes >= 1440) {
    const days = Math.floor(minutes / 1440)
    const hours = Math.floor((minutes % 1440) / 60)
    return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`
  }
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest > 0 ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`
  }
  return `${minutes} 分钟`
}

export function reminderRemainingText(reminder: DeadlineReminder): string {
  const amount = formatMinutesLeft(Math.abs(reminder.minutesLeft))
  return reminder.overdue ? `已逾期 ${amount}` : `还有 ${amount}`
}
