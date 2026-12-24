import { Notification } from 'electron'
import dayjs from 'dayjs'
import { getReminderCandidates, reminderRemainingText } from '../shared/reminders'
import type { DeadlineReminder, ReminderTestResult } from '../shared/types'
import type { DbService } from './db'

const CHECK_INTERVAL_MS = 30_000
const STARTUP_DELAY_MS = 1500

function formatDue(dueAt: string): string {
  return dayjs(dueAt).format('M月D日 HH:mm')
}

/** 生成系统通知的标题与正文；拆出来方便以后单测和调整文案。 */
export function buildNotificationContent(reminders: DeadlineReminder[]): {
  title: string
  body: string
} {
  if (reminders.length === 1) {
    const reminder = reminders[0]
    const course = reminder.courseName ? `（${reminder.courseName}）` : ''
    return {
      title: 'DDL 管家 · 截止提醒',
      body: `${reminder.title}${course}\n${formatDue(reminder.dueAt)} 截止 · ${reminderRemainingText(reminder)}`
    }
  }

  const shown = reminders
    .slice(0, 3)
    .map((reminder) => `${reminder.title}${reminder.overdue ? '（已逾期）' : ''}`)
  const extra = reminders.length > 3 ? `\n另有 ${reminders.length - 3} 个任务即将截止` : ''
  return {
    title: `DDL 管家 · ${reminders.length} 个截止提醒`,
    body: `${shown.join('\n')}${extra}`
  }
}

/**
 * 截止提醒管理器：
 * - 每 30 秒检查一次未完成任务的截止时间；
 * - 命中提醒时间后通过回调通知渲染进程显示应用内弹窗；
 * - 同时发出 Windows 系统通知（从通知区域滑出）；
 * - 提醒记录写入数据库，同一个任务 + 截止时间只提醒一次；
 * - 不创建额外的桌面窗口，只复用主窗口和系统通知区域。
 */
export class ReminderManager {
  private timer: NodeJS.Timeout | null = null
  private startupTimer: NodeJS.Timeout | null = null
  private readonly notifications = new Set<Notification>()

  constructor(
    private readonly service: DbService,
    private readonly onReminders: (reminders: DeadlineReminder[]) => void,
    private readonly onClick: () => void,
    private readonly fallbackNotify?: (title: string, body: string) => boolean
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
  checkNow(): DeadlineReminder[] {
    const settings = this.service.getSettingsView()
    if (!settings.remindersEnabled) return []

    const due = getReminderCandidates(
      this.service.listTasks(),
      new Date(),
      settings.reminderLeadMinutes
    ).filter((reminder) => !this.service.hasReminderFired(reminder.key))

    if (due.length === 0) return []

    for (const reminder of due) {
      this.service.logReminder(reminder.key, reminder.taskId)
    }
    this.onReminders(due)
    this.notify(due)
    return due
  }

  /** 发送一条测试提醒：同时走应用内弹窗与系统通知。 */
  test(): ReminderTestResult {
    const sample: DeadlineReminder[] = [
      {
        key: `test:${Date.now()}`,
        taskId: -1,
        title: '测试任务：数据库大作业',
        courseName: '数据库原理',
        dueAt: dayjs().add(2, 'hour').format('YYYY-MM-DDTHH:mm'),
        minutesLeft: 120,
        overdue: false
      }
    ]
    this.onReminders(sample)
    const supported = this.notify(sample)
    return { ok: true, supported }
  }

  private notify(reminders: DeadlineReminder[]): boolean {
    const { title, body } = buildNotificationContent(reminders)

    try {
      if (Notification.isSupported()) {
        const notification = new Notification({ title, body })
        this.notifications.add(notification)
        const cleanup = (): void => {
          this.notifications.delete(notification)
        }
        notification.on('click', () => {
          cleanup()
          this.onClick()
        })
        notification.on('close', cleanup)
        notification.on('failed', () => {
          cleanup()
          // Windows 上系统通知可能因未安装快捷方式、被系统策略禁用等原因失败，
          // 此时退回到通知区域的托盘气泡提醒。
          this.fallbackNotify?.(title, body)
        })
        notification.show()
        return true
      }
    } catch {
      // 继续尝试托盘气泡
    }

    try {
      return this.fallbackNotify ? this.fallbackNotify(title, body) : false
    } catch {
      return false
    }
  }
}
