import { useEffect, useState } from 'react'
import dayjs from 'dayjs'
import { ArrowLeft, Pencil, Repeat, Trash2 } from 'lucide-react'
import {
  formatDueLabel,
  priorityLabels,
  remainingEstimateMinutes,
  subtaskProgress
} from '@shared/logic'
import {
  formatRepeatProgress,
  isCheckedInOn,
  isRepeatTask,
  localDateString,
  sanitizeRepeatRemindTime
} from '@shared/repeat'
import type { Notice, TaskWithSubtasks } from '@shared/types'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { CourseChip, StatusBadge } from '../components/TaskBits'

interface TaskDetailProps {
  task: TaskWithSubtasks
  onBack: () => void
  onEdit: () => void
  onDelete: (id: number) => Promise<boolean>
  onToggleStatus: (task: TaskWithSubtasks) => void
  onCheckInToday: (task: TaskWithSubtasks) => void
  onUndoTodayCheckIn: (task: TaskWithSubtasks) => void
  onToggleSubtask: (subtaskId: number, done: boolean) => void
}

function formatMinutes(minutes: number): string {
  if (minutes <= 0) return '0 分钟'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

export function TaskDetail({
  task,
  onBack,
  onEdit,
  onDelete,
  onToggleStatus,
  onCheckInToday,
  onUndoTodayCheckIn,
  onToggleSubtask
}: TaskDetailProps) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => {
    let active = true
    if (!task.notice_id) {
      setNotice(null)
      return
    }
    window.api
      .getNotice(task.notice_id)
      .then((value) => {
        if (active) setNotice(value)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [task.notice_id])

  const done = task.status === 'done'
  const repeat = isRepeatTask(task)
  const repeatTarget = task.repeat_target ?? 0
  const checkedToday = repeat && isCheckedInOn(task, localDateString())
  const repeatRatio = repeatTarget > 0 ? Math.min(1, task.repeat_done / repeatTarget) : 0
  const progress = subtaskProgress(task.subtasks)
  const remainingMinutes = remainingEstimateMinutes(task.subtasks)

  async function handleDelete(): Promise<void> {
    setDeleting(true)
    const ok = await onDelete(task.id)
    if (!ok) {
      setDeleting(false)
      setConfirming(false)
    }
  }

  return (
    <div className="page">
      <button type="button" className="back-link" onClick={onBack}>
        <ArrowLeft size={15} />
        返回任务列表
      </button>

      <section className="card card-pad">
        <div className="detail-head">
          <div>
            <div className="detail-title-row">
              <CourseChip name={task.course_name} color={task.course_color} />
              <StatusBadge status={task.status} />
            </div>
            <h1 className="detail-title">{task.title}</h1>
          </div>
        </div>

        <div className="meta-grid">
          <div>
            <span>截止时间</span>
            <strong>{formatDueLabel(task.due_at, task.has_time)}</strong>
          </div>
          <div>
            <span>优先级</span>
            <strong>{priorityLabels[task.priority]}</strong>
          </div>
          <div>
            <span>创建于</span>
            <strong>{dayjs(task.created_at).format('M月D日 HH:mm')}</strong>
          </div>
          <div>
            <span>最近更新</span>
            <strong>{dayjs(task.updated_at).format('M月D日 HH:mm')}</strong>
          </div>
        </div>

        {repeat ? (
          <div className="detail-section repeat-detail">
            <div className="section-head">
              <h2>每日打卡</h2>
              <span className="section-count">
                {formatRepeatProgress(task.repeat_done, repeatTarget)}
              </span>
            </div>
            <div className="repeat-meta-row">
              <span className="chip">
                <Repeat size={12} />
                每天最多一次
              </span>
              <span className="chip">
                {sanitizeRepeatRemindTime(task.repeat_remind_time)} 提醒
              </span>
              {task.repeat_last_checkin_date ? (
                <span className="muted">
                  最近打卡 {dayjs(task.repeat_last_checkin_date).format('M月D日')}
                </span>
              ) : null}
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.round(repeatRatio * 100)}%` }}
              />
            </div>
            <p className="muted">
              {done
                ? '已达到目标次数，周期任务自动结束。'
                : checkedToday
                  ? '今天已经打卡，明天可以再打一次。'
                  : `每天最多打卡一次，点满 ${repeatTarget} 次后自动结束；每天 ${sanitizeRepeatRemindTime(task.repeat_remind_time)} 提醒你。`}
            </p>
            <div className="repeat-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onCheckInToday(task)}
                disabled={done || checkedToday}
              >
                {done ? '已完成目标' : checkedToday ? '今日已打卡' : '今日打卡 +1'}
              </button>
              {checkedToday ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onUndoTodayCheckIn(task)}
                >
                  撤销今日打卡
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {task.deliverables.length > 0 ? (
          <div className="detail-section">
            <h3>交付物</h3>
            <div className="chip-row">
              {task.deliverables.map((item) => (
                <span className="chip" key={item}>
                  {item}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {task.note ? (
          <div className="detail-section">
            <h3>备注</h3>
            <div className="detail-note">{task.note}</div>
          </div>
        ) : null}

        <div className="detail-section">
          <div className="section-head">
            <h2>子任务</h2>
            <span className="section-count">
              {progress.done}/{progress.total}
            </span>
          </div>

          {task.subtasks.length === 0 ? (
            <p className="muted">
              还没有拆分步骤。点「编辑任务」把大任务拆成几步，会更容易开始。
            </p>
          ) : (
            <>
              <div className="subtask-list">
                {task.subtasks.map((subtask) => (
                  <label
                    key={subtask.id}
                    className={`subtask-row ${subtask.done ? 'is-done' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(subtask.done)}
                      onChange={(event) => onToggleSubtask(subtask.id, event.target.checked)}
                    />
                    <span className="subtask-title">{subtask.title}</span>
                    <span className="subtask-min">
                      {subtask.est_minutes ? formatMinutes(subtask.est_minutes) : '未估时'}
                    </span>
                  </label>
                ))}
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round(progress.ratio * 100)}%` }}
                />
              </div>
              <p className="muted">
                {progress.done === progress.total
                  ? '子任务全部完成。'
                  : `剩余预计约 ${formatMinutes(remainingMinutes)}。`}
              </p>
            </>
          )}
        </div>

        {notice ? (
          <details className="source-notice">
            <summary>查看来源通知（AI 解析）</summary>
            <pre>{notice.raw_text}</pre>
            {notice.parse_status !== 'ok' ? (
              <p className="source-note">当时 AI 只识别出了部分字段，请以你修改后的任务内容为准。</p>
            ) : null}
          </details>
        ) : null}

        <div className="detail-actions">
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            返回
          </button>
          <div className="spacer" />
          <button
            type="button"
            className="btn btn-danger-ghost"
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={15} />
            删除
          </button>
          {!repeat ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onToggleStatus(task)}
            >
              {done ? '恢复为待办' : '标记完成'}
            </button>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={onEdit}>
            <Pencil size={15} />
            编辑任务
          </button>
        </div>
      </section>

      {confirming ? (
        <ConfirmDialog
          title="删除这个任务？"
          description={`「${task.title}」以及它的 ${task.subtasks.length} 个子任务会从本机移除，无法恢复。`}
          busy={deleting}
          onCancel={() => {
            if (!deleting) setConfirming(false)
          }}
          onConfirm={() => void handleDelete()}
        />
      ) : null}
    </div>
  )
}
