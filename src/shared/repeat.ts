import dayjs from 'dayjs'
import type { Task } from './types'

export const DEFAULT_REPEAT_REMIND_TIME = '20:00'
export const MIN_REPEAT_TARGET = 2
export const MAX_REPEAT_TARGET = 999
export const REPEAT_REMIND_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** 把表单/备份里的目标次数归一化；不合法时返回 null。 */
export function sanitizeRepeatTarget(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const target = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(target) || target < MIN_REPEAT_TARGET || target > MAX_REPEAT_TARGET) {
    return null
  }
  return target
}

/** 不合法或缺失的提醒时间回落为默认的 20:00。 */
export function sanitizeRepeatRemindTime(value: unknown): string {
  return typeof value === 'string' && REPEAT_REMIND_TIME_RE.test(value.trim())
    ? value.trim()
    : DEFAULT_REPEAT_REMIND_TIME
}

/**
 * 从“完成15次校园跑”“打卡20次”这类文字中提取目标次数。
 * 只识别明确的完成/打卡类数量，避免把“第三次作业”误判为周期任务。
 */
export function inferRepeatTargetFromText(text: string | null | undefined): number | null {
  if (!text) return null
  const match = text.match(/(?:完成|打卡|坚持|累计|记录)\s*(\d{1,3})\s*次/)
  if (!match) return null
  return sanitizeRepeatTarget(match[1])
}

export function isRepeatTask(
  task: Pick<Task, 'repeat_target'> | { repeat_target?: number | null }
): boolean {
  return typeof task.repeat_target === 'number' && task.repeat_target > 0
}

/** 按本机本地时区输出的日期，用于每日打卡的“同一天”判断。 */
export function localDateString(value: Date | string | number = new Date()): string {
  return dayjs(value).format('YYYY-MM-DD')
}

export function isCheckedInOn(
  task: Pick<Task, 'repeat_last_checkin_date'>,
  date: string
): boolean {
  return task.repeat_last_checkin_date === date
}

export function formatRepeatProgress(done: number, target: number): string {
  return `${done}/${target} 次`
}

/**
 * 周期任务的提醒时刻：每天到了 repeat_remind_time 之后都算到期，
 * 但当天已经打卡、或者任务已经完成时不再提醒。
 */
export function isRepeatReminderDue(
  task: Pick<
    Task,
    'status' | 'repeat_target' | 'repeat_remind_time' | 'repeat_last_checkin_date'
  >,
  now: Date
): boolean {
  if (task.status === 'done') return false
  if (!isRepeatTask(task)) return false
  const current = dayjs(now)
  const today = current.format('YYYY-MM-DD')
  if (task.repeat_last_checkin_date === today) return false
  const time = sanitizeRepeatRemindTime(task.repeat_remind_time)
  const [hour, minute] = time.split(':').map(Number)
  const remindAt = current.startOf('day').hour(hour).minute(minute).second(0).millisecond(0)
  return !current.isBefore(remindAt)
}
