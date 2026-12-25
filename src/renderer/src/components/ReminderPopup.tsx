import dayjs from 'dayjs'
import { BellRing, Repeat, X } from 'lucide-react'
import { reminderRemainingText } from '@shared/reminders'
import type { ReminderToastPayload } from '@shared/types'

interface ReminderPopupProps {
  payload: ReminderToastPayload
}

/**
 * 右下角悬浮提醒卡片。
 * 它被渲染在独立的无边框窗口里（见 main/toastManager.ts），
 * 不跟随主窗口显示，也不使用遮罩或模态框阻塞主窗口。
 */
export function ReminderPopup({ payload }: ReminderPopupProps) {
  const { reminder, pendingCount, durationMs } = payload
  const isRepeat = reminder.kind === 'repeat'

  const act = (action: 'view' | 'dismiss'): void => {
    void window.api.toastAction(action)
  }

  return (
    <div className="toast-shell">
      <div
        className={`toast ${reminder.overdue ? 'is-overdue' : ''} ${isRepeat ? 'is-repeat' : ''}`}
        role="button"
        tabIndex={-1}
        title="点击打开 DDL 管家"
        onClick={() => act('view')}
      >
        <div className="toast-icon">
          {isRepeat ? <Repeat size={19} /> : <BellRing size={19} />}
        </div>

        <div className="toast-content">
          <div className="toast-heading">
            <span>DDL 管家</span>
            <span className="toast-dot" />
            <span>{isRepeat ? '每日打卡' : '截止提醒'}</span>
          </div>
          <div className="toast-title">{reminder.title}</div>
          <div className="toast-meta">
            {reminder.courseName ? (
              <span className="toast-course">{reminder.courseName}</span>
            ) : null}
            {reminder.kind === 'repeat' ? (
              <>
                <span>已完成 {reminder.repeatDone}/{reminder.repeatTarget} 次</span>
                {reminder.dueAt ? (
                  <span className={reminder.overdue ? 'toast-overdue' : ''}>
                    目标 {dayjs(reminder.dueAt).format('M月D日')}
                    {reminder.overdue ? '（已过）' : ''}
                  </span>
                ) : (
                  <span>{reminder.reminderTime} 提醒</span>
                )}
              </>
            ) : (
              <>
                <span>{dayjs(reminder.dueAt).format('M月D日 HH:mm')} 截止</span>
                <span className={reminder.overdue ? 'toast-overdue' : ''}>
                  {reminderRemainingText(reminder)}
                </span>
              </>
            )}
            {pendingCount > 0 ? <span>还有 {pendingCount} 个</span> : null}
          </div>
        </div>

        <button
          type="button"
          className="toast-close"
          aria-label="关闭提醒"
          onClick={(event) => {
            event.stopPropagation()
            act('dismiss')
          }}
        >
          <X size={13} />
        </button>

        <div
          className="toast-progress"
          style={{ animationDuration: `${durationMs}ms` }}
          aria-hidden="true"
        />
      </div>
    </div>
  )
}
