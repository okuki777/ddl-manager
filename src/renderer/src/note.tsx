import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import dayjs from 'dayjs'
import {
  Check,
  CheckCheck,
  LoaderCircle,
  Maximize2,
  RefreshCw,
  X
} from 'lucide-react'
import { getStickyNoteTasks } from '@shared/note'
import {
  formatRepeatProgress,
  isCheckedInOn,
  isRepeatTask,
  localDateString
} from '@shared/repeat'
import type { TaskWithSubtasks } from '@shared/types'
import './note.css'

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || '操作失败'
}

interface DueInfo {
  label: string
  overdue: boolean
  today: boolean
}

function getDueInfo(task: TaskWithSubtasks): DueInfo {
  if (!task.due_at) return { label: '未设截止', overdue: false, today: false }
  const due = dayjs(task.due_at)
  if (!due.isValid()) return { label: '截止日期无效', overdue: false, today: false }

  const now = dayjs()
  const overdue = due.isBefore(now)
  const today = due.isSame(now, 'day')
  const time = task.has_time ? ` ${due.format('HH:mm')}` : ''

  let label: string
  if (today) {
    label = `今天${time}`
  } else if (due.year() === now.year()) {
    label = `${due.format('M月D日')}${time}`
  } else {
    label = `${due.format('YYYY年M月D日')}${time}`
  }
  if (overdue) label = `已逾期 · ${label}`

  return { label, overdue, today }
}

function NoteApp() {
  const [tasks, setTasks] = useState<TaskWithSubtasks[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [completingId, setCompletingId] = useState<number | null>(null)
  const [today, setToday] = useState(localDateString)
  const draggingRef = useRef(false)
  const [dragging, setDragging] = useState(false)

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    setDragging(true)
    window.api.noteDragStart()
  }

  const moveDrag = (): void => {
    if (draggingRef.current) window.api.noteDragMove()
  }

  const finishDrag = (event?: ReactPointerEvent<HTMLElement>, releaseCapture = true): void => {
    if (!draggingRef.current) return
    draggingRef.current = false
    setDragging(false)
    window.api.noteDragEnd()
    if (event && releaseCapture && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const load = useCallback(async () => {
    try {
      const all = await window.api.listTasks()
      setTasks(getStickyNoteTasks(all))
      setError(null)
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const off = window.api.onCloudEvent((event) => {
      if (event.dataChanged) void load()
    })
    return off
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = localDateString()
      if (current !== today) {
        setToday(current)
        void load()
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [load, today])

  const completeTask = async (task: TaskWithSubtasks): Promise<void> => {
    if (completingId !== null) return
    setCompletingId(task.id)
    setError(null)
    try {
      if (isRepeatTask(task)) {
        await window.api.checkInTask(task.id)
      } else {
        await window.api.setTaskStatus(task.id, 'done')
      }
      await load()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setCompletingId(null)
    }
  }

  const restore = (): void => window.api.noteAction('restore')
  const hide = (): void => window.api.noteAction('hide')

  return (
    <div className="note-shell">
      <div className="note-paper">
        <header
          className={`note-header${dragging ? ' is-dragging' : ''}`}
          title="按住标题栏可移动便签"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={(event) => finishDrag(event)}
          onPointerCancel={(event) => finishDrag(event)}
          onLostPointerCapture={() => finishDrag(undefined, false)}
        >
          <div className="note-brand">
            <span className="note-brand-icon">
              <CheckCheck size={18} />
            </span>
            <div className="note-brand-text">
              <strong>DDL 便签</strong>
              <span>{tasks ? `${tasks.length} 项未完成` : '正在读取待办…'}</span>
            </div>
          </div>
          <div className="note-header-actions">
            <button
              type="button"
              className="note-restore"
              onClick={restore}
              title="还原 DDL 管家主窗口"
            >
              <Maximize2 size={13} />
              还原
            </button>
            <button
              type="button"
              className="note-icon-button"
              onClick={hide}
              aria-label="隐藏便签"
              title="隐藏便签（应用留在通知区域）"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {tasks !== null && error ? (
          <div className="note-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} aria-label="重新读取任务">
              <RefreshCw size={13} />
              重试
            </button>
          </div>
        ) : null}

        <section className="note-list" aria-label="未完成任务">
          {tasks === null && error ? (
            <div className="note-state note-state-error">
              <span className="note-state-icon">
                <RefreshCw size={22} />
              </span>
              <strong>读取任务失败</strong>
              <p>{error}</p>
              <button type="button" className="note-retry" onClick={() => void load()}>
                重新读取
              </button>
            </div>
          ) : null}

          {tasks === null && !error ? (
            <div className="note-state">
              <LoaderCircle size={24} className="note-spin" />
              <p>正在读取待办…</p>
            </div>
          ) : null}

          {tasks !== null && tasks.length === 0 ? (
            <div className="note-state">
              <span className="note-state-icon">
                <CheckCheck size={24} />
              </span>
              <strong>没有未完成任务</strong>
              <p>需要添加新任务时，点「还原」回到主窗口。</p>
            </div>
          ) : null}

          {tasks?.map((task) => {
            const due = getDueInfo(task)
            const completing = completingId === task.id
            const repeat = isRepeatTask(task)
            const checkedToday = repeat && isCheckedInOn(task, today)
            return (
              <article className="note-task" key={task.id}>
                <button
                  type="button"
                  className={`note-check ${completing ? 'is-completing' : ''} ${
                    checkedToday ? 'is-checked-today' : ''
                  }`}
                  role="checkbox"
                  aria-checked={checkedToday}
                  aria-label={
                    repeat
                      ? checkedToday
                        ? `今日已打卡：${task.title}`
                        : `周期任务打卡：${task.title}`
                      : `完成任务：${task.title}`
                  }
                  title={
                    repeat
                      ? checkedToday
                        ? '今天已经打卡，明天可以再打一次'
                        : `今日打卡（${formatRepeatProgress(task.repeat_done, task.repeat_target ?? 0)}）`
                      : '标记为已完成'
                  }
                  disabled={completingId !== null || checkedToday}
                  onClick={() => void completeTask(task)}
                >
                  {completing ? <LoaderCircle size={13} className="note-spin" /> : <Check size={13} />}
                </button>
                <div className="note-task-main">
                  <div className="note-task-title" title={task.title}>
                    {task.title}
                  </div>
                  <div className="note-task-meta">
                    {task.course_name ? (
                      <span className="note-course" title={task.course_name}>
                        {task.course_name}
                      </span>
                    ) : null}
                    {repeat && task.repeat_target !== null ? (
                      <span
                        className={`note-repeat ${checkedToday ? 'is-checked-today' : ''}`}
                        title={checkedToday ? '今天已经打卡，明天可以再打一次' : '每天最多打卡一次'}
                      >
                        {formatRepeatProgress(task.repeat_done, task.repeat_target)}
                        {checkedToday ? ' · 今日已打卡' : ' · 今日未打卡'}
                      </span>
                    ) : null}
                    <span
                      className={`note-due ${
                        due.overdue ? 'is-overdue' : due.today ? 'is-today' : ''
                      }`}
                    >
                      {due.label}
                    </span>
                  </div>
                </div>
              </article>
            )
          })}
        </section>

        <footer className="note-footer">拖动顶部移动 · 点圆圈完成/打卡 · 不遮挡其他窗口</footer>
      </div>
    </div>
  )
}

createRoot(document.getElementById('note-root')!).render(<NoteApp />)
