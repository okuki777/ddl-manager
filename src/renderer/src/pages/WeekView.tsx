import dayjs from 'dayjs'
import { CalendarRange, CheckCircle2, Plus, Sparkles } from 'lucide-react'
import { detectConflicts } from '@shared/conflicts'
import {
  endOfWeek,
  isOverdue,
  sortTasks,
  startOfWeek,
  summarize,
  weekDays
} from '@shared/logic'
import type { TaskWithSubtasks } from '@shared/types'
import { ConflictList } from '../components/ConflictList'

interface WeekViewProps {
  tasks: TaskWithSubtasks[]
  dailyMinutes: number
  onOpenTask: (id: number) => void
  onSmart: () => void
  onNewTask: () => void
}

export function WeekView({ tasks, dailyMinutes, onOpenTask, onSmart, onNewTask }: WeekViewProps) {
  const now = dayjs()
  const days = weekDays(now)
  const conflicts = detectConflicts(tasks, dailyMinutes, now)
  const summary = summarize(tasks, now)
  const weekStart = startOfWeek(now).format('YYYY-MM-DD')
  const weekEnd = endOfWeek(now).format('YYYY-MM-DD')
  const outsideWeekCount = tasks.filter((task) => {
    if (!task.due_at) return true
    const date = dayjs(task.due_at).format('YYYY-MM-DD')
    return date < weekStart || date > weekEnd
  }).length
  const rangeLabel = `${startOfWeek(now).format('M月D日')} — ${endOfWeek(now).format('M月D日')}`

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">一周计划</div>
          <h1 className="page-title">这一周的截止日期</h1>
          <p className="page-sub">
            {rangeLabel} · 本周到期 {summary.week} 项 · 已逾期 {summary.overdue} 项
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onSmart}>
            <Sparkles size={16} />
            智能录入
          </button>
        </div>
      </header>

      {tasks.length === 0 ? (
        <div className="onboarding card">
          <div className="onboarding-art">
            <CalendarRange size={32} />
          </div>
          <h2>这周还没有任务</h2>
          <p>把课程通知粘到「智能录入」，AI 会拆出步骤和截止时间；也可以先手动新建一个。</p>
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
      ) : (
        <>
          {conflicts.length > 0 ? (
            <section className="card card-pad conflict-card">
              <div className="section-head">
                <div>
                  <h2>冲突与风险</h2>
                  <p className="section-sub">
                    按截止时间与每天可投入 {dailyMinutes} 分钟估算，规则在本地运行
                  </p>
                </div>
              </div>
              <ConflictList conflicts={conflicts} />
            </section>
          ) : (
            <div className="week-clear">
              <CheckCircle2 size={16} />
              这一周没有发现时间冲突。按计划推进就好。
            </div>
          )}

          <section className="card card-pad week-card">
            <div className="week-list">
              {days.map((day) => {
                const dayTasks = sortTasks(
                  tasks.filter(
                    (task) => task.due_at && dayjs(task.due_at).format('YYYY-MM-DD') === day.date
                  )
                )
                return (
                  <div
                    key={day.date}
                    className={`week-day ${day.isToday ? 'is-today' : ''} ${day.isPast ? 'is-past' : ''}`}
                  >
                    <div className="week-day-head">
                      <div className="week-day-label">
                        <span className="week-day-weekday">{day.weekday}</span>
                        <span className="week-day-date">{day.label}</span>
                      </div>
                      {day.isToday ? <span className="today-pill">今天</span> : null}
                    </div>
                    <div className="week-day-tasks">
                      {dayTasks.length === 0 ? (
                        <span className="week-empty">没有截止任务</span>
                      ) : (
                        dayTasks.map((task) => {
                          const done = task.status === 'done'
                          const overdue = isOverdue(task, now)
                          const doneSubtasks = task.subtasks.filter((item) => item.done).length
                          return (
                            <button
                              key={task.id}
                              type="button"
                              className={`week-task ${done ? 'is-done' : ''} ${overdue ? 'is-overdue' : ''}`}
                              onClick={() => onOpenTask(task.id)}
                            >
                              <span className="week-task-dot" />
                              <span className="week-task-title">{task.title}</span>
                              {task.course_name ? (
                                <span className="week-task-course">{task.course_name}</span>
                              ) : null}
                              {task.has_time && task.due_at ? (
                                <span className="week-task-time">
                                  {dayjs(task.due_at).format('HH:mm')}
                                </span>
                              ) : null}
                              {task.subtasks.length > 0 ? (
                                <span className="week-task-sub">
                                  {doneSubtasks}/{task.subtasks.length}
                                </span>
                              ) : null}
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          {outsideWeekCount > 0 ? (
            <p className="week-undated">
              另外还有 {outsideWeekCount} 个任务的截止日期不在本周（或没有截止日期），可到任务列表查看。
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}
