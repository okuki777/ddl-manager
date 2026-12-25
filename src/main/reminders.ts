import dayjs from 'dayjs'
import { getReminderCandidates, getRepeatReminderCandidates } from '../shared/reminders'
import type { DeadlineReminder, ReminderItem, ReminderTestResult } from '../shared/types'
import type { DbService } from './db'

const CHECK_INTERVAL_MS = 30_000
const STARTUP_DELAY_MS = 1500

/**
 * 截止提醒调度器：
 * - 每 30 秒检查一次未完成任务的截止时间；
 * - 命中后交给 ToastManager 在屏幕右下角弹出类似 Steam 的悬浮提醒；
 * - 提醒记录写入数据库，同一个任务 + 截止时间只提醒一次。
 *
 * 它不会打开或遮挡主窗口，也不在前台抢占焦点。
 */
export class ReminderManager {
  private timer: NodeJS.Timeout | null = null
  private startupTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly service: DbService,
    private readonly showReminders: (reminders: ReminderItem[]) => boolean
  ) {}

  start(): void {
    if (this.timer) return
    this.startupTimer = setTimeout(() => this.checkNow(), STARTUP_DELAY_MS)
    this.timer = setInterval(() => this.checkNow(), CHECK_INTERVAL_MS)
  }

  stop(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** 立即检查一次，返回本次发出的提醒（便于测试和日志）。 */
  checkNow(): ReminderItem[] {
    const settings = this.service.getSettingsView()
    if (!settings.remindersEnabled) return []

    const now = new Date()
    const tasks = this.service.listTasks()
    const due = getReminderCandidates(tasks, now, settings.reminderLeadMinutes)
    const repeat = getRepeatReminderCandidates(tasks, now)
    const pending = [...due, ...repeat].filter(
      (reminder) => !this.service.hasReminderFired(reminder.key)
    )

    if (pending.length === 0) return []

    for (const reminder of pending) {
      this.service.logReminder(reminder.key, reminder.taskId)
    }
    this.showReminders(pending)
    return pending
  }

  /** 发送一条测试提醒：走与真实提醒完全相同的右下角悬浮窗。 */
  test(): ReminderTestResult {
    const sample: DeadlineReminder[] = [
      {
        kind: 'deadline',
        key: `test:${Date.now()}`,
        taskId: -1,
        title: '测试任务：数据库大作业',
        courseName: '数据库原理',
        dueAt: dayjs().add(2, 'hour').format('YYYY-MM-DDTHH:mm'),
        minutesLeft: 120,
        overdue: false
      }
    ]
    return { ok: true, supported: this.showReminders(sample) }
  }
}
