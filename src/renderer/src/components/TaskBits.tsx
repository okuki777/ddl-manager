import type { CSSProperties } from 'react'
import { CheckCircle2, ChevronRight, Circle, Clock } from 'lucide-react'
import { formatDueLabel, isOverdue, priorityLabels, statusLabels } from '@shared/logic'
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
  const doneSubtasks = task.subtasks.filter((subtask) => subtask.done).length

  return (
    <div
      className={`task-row ${done ? 'is-done' : ''}`}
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
        aria-label={done ? '标记为未完成' : '标记为完成'}
        onClick={(event) => {
          event.stopPropagation()
          onToggleDone(task)
        }}
      >
        {done ? <CheckCircle2 size={20} /> : <Circle size={20} />}
      </button>

      <div className="task-main">
        <div className="task-title">{task.title}</div>
        <div className="task-meta">
          <CourseChip name={task.course_name} color={task.course_color} />
          <DueLabel task={task} />
          {task.priority === 'high' && !done ? <PriorityChip priority="high" /> : null}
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
