import type { CSSProperties } from 'react'
import { CheckCircle2, ChevronRight, Circle, Clock, Repeat } from 'lucide-react'
import { formatDueLabel, isOverdue, priorityLabels, statusLabels } from '@shared/logic'
import {
  formatRepeatProgress,
  isCheckedInOn,
  isRepeatTask,
  localDateString
} from '@shared/repeat'
import type { Task, TaskWithSubtasks } from '@shared/types'

export function CourseChip({
  name,
  color
}: {
  name: string | null
  color?: string | null
}) {
  if (!name) return null
  const style = { '--chip-color': color || '#5B5BF5' } as CSSProperties
  return (
    <span className="chip course-chip" style={style}>
      <i className="chip-dot" />
      {name}
    </span>
  )
}

export function DueLabel({
  task
}: {
  task: Pick<Task, 'due_at' | 'has_time' | 'status'>
}) {
  const overdue = isOverdue(task)
  return (
    <span className={`due-label ${overdue ? 'is-overdue' : ''}`}>
      <Clock size={13} />
      {formatDueLabel(task.due_at, task.has_time)}
    </span>
  )
}

export function PriorityChip({ priority }: { priority: Task['priority'] }) {
  return <span className={`chip priority-${priority}`}>{priorityLabels[priority]}</span>
}

export function StatusBadge({ status }: { status: Task['status'] }) {
  return <span className={`badge status-${status}`}>{statusLabels[status]}</span>
}

interface TaskRowProps {
  task: TaskWithSubtasks
  onOpen: (id: number) => void
  onToggleDone: (task: TaskWithSubtasks) => void
}

export function TaskRow({ task, onOpen, onToggleDone }: TaskRowProps) {
  const done = task.status === 'done'
  const repeat = isRepeatTask(task)
  const checkedToday = repeat && isCheckedInOn(task, localDateString())
  const doneSubtasks = task.subtasks.filter((subtask) => subtask.done).length
  const repeatLabel =
    task.repeat_target !== null
      ? `今日打卡（${formatRepeatProgress(task.repeat_done, task.repeat_target)}）`
      : ''
  const checkLabel = repeat
    ? done
      ? '周期任务已完成'
      : checkedToday
        ? '今日已打卡'
        : repeatLabel
    : done
      ? '标记为未完成'
      : '标记为完成'
  const checkDisabled = repeat && (done || checkedToday)

  return (
    <div
      className={`task-row ${done ? 'is-done' : ''} ${
        checkedToday && !done ? 'is-checked-today' : ''
      }`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(task.id)
        }
      }}
    >
      <button
        type="button"
        className="task-check"
        aria-label={checkLabel}
        title={repeat ? checkLabel : undefined}
        disabled={checkDisabled}
        onClick={(event) => {
          event.stopPropagation()
          onToggleDone(task)
        }}
      >
        {done || checkedToday ? <CheckCircle2 size={20} /> : <Circle size={20} />}
      </button>

      <div className="task-main">
        <div className="task-title">{task.title}</div>
        <div className="task-meta">
          <CourseChip name={task.course_name} color={task.course_color} />
          <DueLabel task={task} />
          {task.priority === 'high' && !done ? <PriorityChip priority="high" /> : null}
          {repeat && task.repeat_target !== null ? (
            <span
              className={`task-repeat-progress ${checkedToday ? 'is-checked-today' : ''}`}
              title={checkedToday ? '今天已经打卡，明天可以再打一次' : '每天最多打卡一次'}
            >
              <Repeat size={12} />
              {formatRepeatProgress(task.repeat_done, task.repeat_target)}
              {checkedToday ? ' · 今日已打卡' : ' · 今日未打卡'}
            </span>
          ) : null}
          {task.subtasks.length > 0 ? (
            <span className="task-sub-progress">
              {doneSubtasks}/{task.subtasks.length} 步
            </span>
          ) : null}
        </div>
      </div>

      <ChevronRight className="task-chevron" size={18} />
    </div>
  )
}
