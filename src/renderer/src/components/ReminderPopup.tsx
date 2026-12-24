import dayjs from 'dayjs'
import { ArrowRight, BellRing, Clock, X } from 'lucide-react'
import { reminderRemainingText } from '@shared/reminders'
import type { DeadlineReminder } from '@shared/types'

interface ReminderPopupProps {
  reminders: DeadlineReminder[]
  onDismiss: () => void
  onOpenTask: (taskId: number) => void
}

/**
 * 应用内截止提醒弹窗。
 * 系统通知在后台由主进程发出；这个弹窗在主窗口可见时提供更完整的任务信息。
 */
export function ReminderPopup({ reminders, onDismiss, onOpenTask }: ReminderPopupProps) {
  if (reminders.length === 0) return null

  return (
    <div className="reminder-overlay" role="dialog" aria-modal="true" aria-label="截止提醒">
      <section className="reminder-card">
        <div className="reminder-head">
          <div className="reminder-icon">
            <BellRing size={20} />
          </div>
          <div className="reminder-heading">
            <h2>{reminders.length === 1 ? '截止提醒' : `${reminders.length} 个任务即将截止`}</h2>
            <p>来自本机任务的截止时间提醒；关闭窗口后应用会留在通知区域继续提醒。</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭提醒" onClick={onDismiss}>
            <X size={16} />
          </button>
        </div>

        <div className="reminder-list">
          {reminders.map((reminder) => (
            <div className="reminder-item" key={reminder.key}>
              <div className="reminder-item-main">
                <div className="reminder-title">{reminder.title}</div>
                <div className="reminder-meta">
                  {reminder.courseName ? (
                    <span className="reminder-course">{reminder.courseName}</span>
                  ) : null}
                  <span>
                    <Clock size={12} />
                    {dayjs(reminder.dueAt).format('M月D日 HH:mm')} 截止
                  </span>
                </div>
              </div>
              <div className="reminder-side">
                <span className={`reminder-remaining ${reminder.overdue ? 'is-overdue' : ''}`}>
                  {reminderRemainingText(reminder)}
                </span>
                {reminder.taskId > 0 ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenTask(reminder.taskId)}
                  >
                    查看任务
                    <ArrowRight size={13} />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div className="reminder-actions">
          <span className="reminder-note">
            {reminders.some((reminder) => reminder.taskId > 0)
              ? '同一任务的同一截止时间只会提醒一次。'
              : '这是一条测试提醒。'}
          </span>
          <button type="button" className="btn btn-primary" onClick={onDismiss}>
            知道了
          </button>
        </div>
      </section>
    </div>
  )
}
