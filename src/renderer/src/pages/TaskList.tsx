import { useEffect, useMemo, useState } from 'react'
import { Inbox, Plus, Search } from 'lucide-react'
import { isDueThisWeek, isDueToday, isOpen, isOverdue, sortTasks } from '@shared/logic'
import type { TaskWithSubtasks } from '@shared/types'
import { EmptyState } from '../components/EmptyState'
import { TaskRow } from '../components/TaskBits'
import type { TaskFilter } from '../view'

interface TaskListProps {
  tasks: TaskWithSubtasks[]
  initialFilter?: TaskFilter
  loading: boolean
  onOpenTask: (id: number) => void
  onNewTask: () => void
  onToggleDone: (task: TaskWithSubtasks) => void
}

const FILTERS: { key: TaskFilter; label: string }[] = [
  { key: 'all', label: '待办' },
  { key: 'today', label: '今天' },
  { key: 'week', label: '本周' },
  { key: 'overdue', label: '逾期' },
  { key: 'done', label: '已完成' }
]

const EMPTY_COPY: Record<TaskFilter, { title: string; description: string }> = {
  all: { title: '还没有任务', description: '把第一个截止日期记下来吧，之后这里就是你的任务清单。' },
  today: { title: '今天没有到期的任务', description: '可以提前开始之后的任务，或者给自己留点余量。' },
  week: { title: '本周没有更多任务了', description: '本周剩余时间清清爽爽。' },
  overdue: { title: '没有逾期任务', description: '所有截止日期都还在掌控之中，继续保持。' },
  done: { title: '还没有已完成的任务', description: '完成一个任务后，它会出现在这里。' }
}

export function TaskList({
  tasks,
  initialFilter,
  loading,
  onOpenTask,
  onNewTask,
  onToggleDone
}: TaskListProps) {
  const [filter, setFilter] = useState<TaskFilter>(initialFilter ?? 'all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (initialFilter) setFilter(initialFilter)
  }, [initialFilter])

  const counts = useMemo<Record<TaskFilter, number>>(
    () => ({
      all: tasks.filter((task) => isOpen(task)).length,
      today: tasks.filter((task) => isDueToday(task)).length,
      week: tasks.filter((task) => isDueThisWeek(task)).length,
      overdue: tasks.filter((task) => isOverdue(task)).length,
      done: tasks.filter((task) => task.status === 'done').length
    }),
    [tasks]
  )

  const visibleTasks = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    const filtered = tasks.filter((task) => {
      if (filter === 'all') return isOpen(task)
      if (filter === 'today') return isDueToday(task)
      if (filter === 'week') return isDueThisWeek(task)
      if (filter === 'overdue') return isOverdue(task)
      return task.status === 'done'
    })
    const searched = normalizedQuery
      ? filtered.filter((task) =>
          [task.title, task.course_name ?? '', task.note ?? '']
            .join(' ')
            .toLowerCase()
            .includes(normalizedQuery)
        )
      : filtered
    return sortTasks(searched)
  }, [tasks, filter, query])

  if (loading) {
    return (
      <div className="page">
        <div className="loading-block">
          <span className="spinner" />
          正在读取本地数据…
        </div>
      </div>
    )
  }

  const hasQuery = query.trim().length > 0
  const copy = EMPTY_COPY[filter]

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">全部任务</div>
          <h1 className="page-title">任务清单</h1>
          <p className="page-sub">
            共 {tasks.length} 个任务，其中 {counts.all} 个待办。
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onNewTask}>
            <Plus size={16} />
            新建任务
          </button>
        </div>
      </header>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="任务筛选">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              className={`tab ${filter === item.key ? 'active' : ''}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
              <span className="tab-count">{counts[item.key]}</span>
            </button>
          ))}
        </div>

        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索任务、课程或备注"
            aria-label="搜索任务"
          />
        </div>
      </div>

      <section className="card card-pad">
        {visibleTasks.length === 0 ? (
          hasQuery ? (
            <EmptyState
              icon={<Search size={24} />}
              title="没有找到相关任务"
              description="换个关键词试试，或者清空搜索。"
              action={
                <button type="button" className="btn btn-secondary" onClick={() => setQuery('')}>
                  清空搜索
                </button>
              }
            />
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={<Inbox size={24} />}
              title={copy.title}
              description={copy.description}
              action={
                <button type="button" className="btn btn-primary" onClick={onNewTask}>
                  <Plus size={15} />
                  新建第一个任务
                </button>
              }
            />
          ) : (
            <EmptyState icon={<Inbox size={24} />} title={copy.title} description={copy.description} />
          )
        ) : (
          <div className="task-list">
            {visibleTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onOpen={onOpenTask}
                onToggleDone={onToggleDone}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
