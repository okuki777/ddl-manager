import dayjs from 'dayjs'
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Clock,
  ListTodo,
  Plus,
  Sparkles
} from 'lucide-react'
import { upcomingWorkload } from '@shared/conflicts'
import { isOpen, priorityLabels, summarize } from '@shared/logic'
import type { Course, Priority, TaskStatus, TaskWithSubtasks } from '@shared/types'
import { CourseChip } from '../components/TaskBits'
import type { TaskFilter } from '../view'

interface StatsPageProps {
  tasks: TaskWithSubtasks[]
  courses: Course[]
  dailyMinutes: number
  onNewTask: () => void
  onSmart: () => void
  onShowTasks: (filter: TaskFilter) => void
}

function formatHours(minutes: number): string {
  if (minutes <= 0) return '0'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = minutes / 60
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} 小时`
}

const STATUS_ROWS: { key: TaskStatus; label: string }[] = [
  { key: 'todo', label: '待开始' },
  { key: 'doing', label: '进行中' },
  { key: 'done', label: '已完成' }
]

const PRIORITIES: Priority[] = ['high', 'medium', 'low']

export function StatsPage({
  tasks,
  courses,
  dailyMinutes,
  onNewTask,
  onSmart,
  onShowTasks
}: StatsPageProps) {
  const now = dayjs()

  if (tasks.length === 0) {
    return (
      <div className="page">
        <header className="page-head">
          <div>
            <div className="eyebrow">统计</div>
            <h1 className="page-title">把进度看清楚</h1>
            <p className="page-sub">数据全部来自本机任务，不会上传，也不会调用 AI。</p>
          </div>
        </header>
        <div className="onboarding card">
          <div className="onboarding-art">
            <BarChart3 size={32} />
          </div>
          <h2>还没有可以统计的任务</h2>
          <p>先新建一个任务，或者粘贴一条课程通知，完成情况、课程进度和未来 7 天的预计投入就会出现在这里。</p>
          <div className="onboarding-actions">
            <button type="button" className="btn btn-primary" onClick={onSmart}>
              <Sparkles size={16} />
              智能录入
            </button>
            <button type="button" className="btn btn-secondary" onClick={onNewTask}>
              <Plus size={16} />
              新建任务
            </button>
          </div>
        </div>
      </div>
    )
  }

  const summary = summarize(tasks, now)
  const rate = tasks.length > 0 ? summary.done / tasks.length : 0
  const ratePct = Math.round(rate * 100)
  const openTasks = tasks.filter(isOpen)
  const statusCounts: Record<TaskStatus, number> = {
    todo: tasks.filter((task) => task.status === 'todo').length,
    doing: tasks.filter((task) => task.status === 'doing').length,
    done: summary.done
  }
  const priorityCounts: Record<Priority, number> = {
    high: openTasks.filter((task) => task.priority === 'high').length,
    medium: openTasks.filter((task) => task.priority === 'medium').length,
    low: openTasks.filter((task) => task.priority === 'low').length
  }

  const courseStats = courses
    .map((course) => {
      const courseTasks = tasks.filter((task) => task.course_id === course.id)
      const done = courseTasks.filter((task) => task.status === 'done').length
      return { course, total: courseTasks.length, done, open: courseTasks.length - done }
    })
    .filter((item) => item.total > 0)
    .sort((a, b) => b.open - a.open || b.total - a.total)

  const workload = upcomingWorkload(tasks, now, 7)
  const maxMinutes = Math.max(dailyMinutes, ...workload.map((day) => day.minutes), 1)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">统计</div>
          <h1 className="page-title">把进度看清楚</h1>
          <p className="page-sub">数据全部来自本机任务，不会上传，也不会调用 AI。</p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onSmart}>
            <Sparkles size={16} />
            智能录入
          </button>
        </div>
      </header>

      <div className="stat-grid">
        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('all')}
          title="查看待办任务"
        >
          <div className="stat-icon">
            <ListTodo size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.open}</div>
            <div className="stat-label">待办中</div>
          </div>
        </button>
        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('done')}
          title="查看已完成任务"
        >
          <div className="stat-icon tone-green">
            <CheckCircle2 size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.done}</div>
            <div className="stat-label">已完成</div>
          </div>
        </button>
        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('overdue')}
          title="查看逾期任务"
        >
          <div className="stat-icon tone-amber">
            <AlertTriangle size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.overdue}</div>
            <div className="stat-label">已逾期</div>
          </div>
        </button>
        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('week')}
          title="查看本周到期任务"
        >
          <div className="stat-icon tone-cyan">
            <CalendarDays size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.week}</div>
            <div className="stat-label">本周到期</div>
          </div>
        </button>
      </div>

      <div className="stats-grid">
        <section className="card card-pad stats-card">
          <div className="section-head">
            <div>
              <h2>完成情况</h2>
              <p className="section-sub">完成率、状态分布与待办优先级</p>
            </div>
          </div>

          <div className="completion-row">
            <div
              className="donut"
              style={{
                background: `conic-gradient(var(--primary) 0 ${rate * 360}deg, #edf0f7 ${rate * 360}deg 360deg)`
              }}
              role="img"
              aria-label={`完成率 ${ratePct}%`}
            >
              <div className="donut-inner">
                <strong>{ratePct}%</strong>
                <span>完成率</span>
              </div>
            </div>

            <div className="status-list">
              {STATUS_ROWS.map((row) => (
                <div className="status-stat-row" key={row.key}>
                  <span className={`status-dot dot-${row.key}`} />
                  <span className="status-stat-label">{row.label}</span>
                  <strong>{statusCounts[row.key]}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="priority-summary">
            <span className="priority-summary-label">待办优先级</span>
            <div className="chip-row">
              {PRIORITIES.map((priority) => (
                <span className={`chip priority-${priority}`} key={priority}>
                  {priorityLabels[priority]} {priorityCounts[priority]}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="card card-pad stats-card">
          <div className="section-head">
            <div>
              <h2>按课程完成情况</h2>
              <p className="section-sub">每门课的完成进度</p>
            </div>
          </div>

          {courseStats.length === 0 ? (
            <p className="muted">给任务填上课程名，这里会按课程汇总。</p>
          ) : (
            <div className="stats-course-list">
              {courseStats.map(({ course, total, done, open }) => (
                <div className="stats-course" key={course.id}>
                  <div className="stats-course-head">
                    <CourseChip name={course.name} color={course.color} />
                    <span className="stats-course-count">
                      {done}/{total}
                    </span>
                  </div>
                  <div className="progress-track sm">
                    <div
                      className="progress-fill"
                      style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
                    />
                  </div>
                  <div className="stats-course-foot">
                    {open > 0 ? `${open} 项待办` : '全部完成'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-pad stats-card stats-wide">
          <div className="section-head">
            <div>
              <h2>未来 7 天预计投入</h2>
              <p className="section-sub">
                按未完成子任务的估时计算；每天可投入约 {formatHours(dailyMinutes)}，超过的日期会标红
              </p>
            </div>
          </div>

          <div className="workload-chart">
            {workload.map((day) => {
              const height = day.minutes > 0 ? Math.max(5, Math.round((day.minutes / maxMinutes) * 100)) : 0
              const isOver = day.minutes > dailyMinutes
              return (
                <div className="workload-day" key={day.date}>
                  <div className={`workload-minutes ${isOver ? 'is-over' : ''}`}>
                    {day.minutes > 0 ? formatHours(day.minutes) : '—'}
                  </div>
                  <div className="workload-track">
                    <div
                      className={`workload-bar ${isOver ? 'is-over' : ''} ${day.minutes === 0 ? 'is-empty' : ''}`}
                      style={{ height: `${height}%` }}
                    />
                  </div>
                  <div className={`workload-label ${day.isToday ? 'is-today' : ''}`}>
                    <strong>{day.isToday ? '今天' : day.weekday}</strong>
                    <span>{day.label}</span>
                  </div>
                </div>
              )
            })}
          </div>
          <p className="workload-note">
            <Clock size={13} />
            没有任何截止任务的日子显示为「—」。估时来自子任务，没填估时的子任务按 60 分钟估算。
          </p>
        </section>
      </div>
    </div>
  )
}
