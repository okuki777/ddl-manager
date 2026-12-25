import dayjs from 'dayjs'
import {
  AlertTriangle,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Inbox,
  Plus,
  Repeat
} from 'lucide-react'
import { detectConflicts } from '@shared/conflicts'
import { isOpen, sortTasks, summarize } from '@shared/logic'
import { isCheckedInOn, isRepeatTask, localDateString } from '@shared/repeat'
import type { Course, TaskWithSubtasks } from '@shared/types'
import { ConflictList } from '../components/ConflictList'
import { EmptyState } from '../components/EmptyState'
import { CourseChip, TaskRow } from '../components/TaskBits'
import type { TaskFilter } from '../view'

interface DashboardProps {
  tasks: TaskWithSubtasks[]
  courses: Course[]
  loading: boolean
  dailyMinutes: number
  onNewTask: () => void
  onLoadSample: () => void | Promise<void>
  onOpenTask: (id: number) => void
  onToggleDone: (task: TaskWithSubtasks) => void
  onShowTasks: (filter: TaskFilter) => void
  onShowWeek: () => void
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function Dashboard({
  tasks,
  courses,
  loading,
  dailyMinutes,
  onNewTask,
  onLoadSample,
  onOpenTask,
  onToggleDone,
  onShowTasks,
  onShowWeek
}: DashboardProps) {
  const now = dayjs()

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

  const summary = summarize(tasks)
  const conflicts = detectConflicts(tasks, dailyMinutes, now)
  const today = localDateString()
  const repeatTasks = sortTasks(tasks.filter((task) => isOpen(task) && isRepeatTask(task))).sort(
    (a, b) => Number(isCheckedInOn(a, today)) - Number(isCheckedInOn(b, today))
  )
  const openTasks = sortTasks(tasks.filter((task) => isOpen(task) && !isRepeatTask(task)))
  const courseStats = courses
    .map((course) => {
      const courseTasks = tasks.filter((task) => task.course_id === course.id)
      const done = courseTasks.filter((task) => task.status === 'done').length
      return { course, total: courseTasks.length, done, open: courseTasks.length - done }
    })
    .filter((item) => item.total > 0)
    .sort((a, b) => b.open - a.open || b.total - a.total)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">
            {now.format('YYYY年M月D日')} · 周{WEEKDAYS[now.day()]}
          </div>
          <h1 className="page-title">今天，先做哪一件事？</h1>
          <p className="page-sub">把截止日期变成看得见的下一步。</p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onNewTask}>
            <Plus size={16} />
            新建任务
          </button>
        </div>
      </header>

      <div className="stat-grid">
        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('today')}
          title="查看今天到期的任务"
        >
          <div className="stat-icon">
            <CalendarDays size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.today}</div>
            <div className="stat-label">今日到期</div>
          </div>
        </button>

        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('week')}
          title="查看本周到期的任务"
        >
          <div className="stat-icon tone-cyan">
            <CalendarRange size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.week}</div>
            <div className="stat-label">本周到期</div>
          </div>
        </button>

        <button
          type="button"
          className="stat-card stat-button"
          onClick={() => onShowTasks('overdue')}
          title="查看已逾期的任务"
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
          onClick={() => onShowTasks('done')}
          title="查看已完成的任务"
        >
          <div className="stat-icon tone-green">
            <CheckCircle2 size={19} />
          </div>
          <div>
            <div className="stat-value">{summary.done}</div>
            <div className="stat-label">已完成</div>
          </div>
        </button>
      </div>

      {conflicts.length > 0 ? (
        <section className="card card-pad conflict-card">
          <div className="section-head">
            <div>
              <h2>时间冲突提醒</h2>
              <p className="section-sub">由本地规则按截止时间和估时计算，不消耗 AI 调用</p>
            </div>
            <button type="button" className="link-btn" onClick={onShowWeek}>
              查看一周计划
              <ChevronRight size={15} />
            </button>
          </div>
          <ConflictList conflicts={conflicts} />
        </section>
      ) : null}

      {repeatTasks.length > 0 ? (
        <section className="card card-pad daily-checkin-card">
          <div className="section-head">
            <div>
              <h2>
                <Repeat size={16} className="heading-icon" />
                每日打卡
              </h2>
              <p className="section-sub">每天最多完成一次，达到目标次数后自动结束</p>
            </div>
          </div>
          <div className="task-list">
            {repeatTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onOpen={onOpenTask}
                onToggleDone={onToggleDone}
              />
            ))}
          </div>
        </section>
      ) : null}

      {tasks.length === 0 ? (
        <div className="onboarding card">
          <div className="onboarding-art">
            <Inbox size={34} />
          </div>
          <h2>从第一条截止日期开始</h2>
          <p>
            把课程通知或作业截止日期记下来，任务就会出现在这里。不用再反复翻聊天记录、截图和备忘录。
          </p>
          <div className="onboarding-actions">
            <button type="button" className="btn btn-primary" onClick={onNewTask}>
              <Plus size={16} />
              新建第一个任务
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void onLoadSample()}>
              载入示例数据
            </button>
          </div>
        </div>
      ) : (
        <div className="dash-grid">
          <section className="card card-pad">
            <div className="section-head">
              <div>
                <h2>接下来要做</h2>
                <p className="section-sub">按截止时间排序的待办</p>
              </div>
              <button type="button" className="link-btn" onClick={() => onShowTasks('all')}>
                查看全部
                <ChevronRight size={15} />
              </button>
            </div>

            {openTasks.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 size={24} />}
                title={repeatTasks.length > 0 ? '常规待办都清空了' : '待办都清空了'}
                description={
                  repeatTasks.length > 0
                    ? '每天的打卡任务在上方的「每日打卡」里，完成后会自动结束；也可以新建一个任务。'
                    : '今天的任务都完成了。可以新建一个任务，或者休息一下。'
                }
              />
            ) : (
              <div className="task-list">
                {openTasks.slice(0, 6).map((task) => (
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

          <aside className="card card-pad">
            <div className="section-head">
              <div>
                <h2>课程进度</h2>
                <p className="section-sub">按课程汇总的任务完成情况</p>
              </div>
            </div>

            {courseStats.length === 0 ? (
              <p className="muted">给任务填上课程名，这里会按课程汇总。</p>
            ) : (
              <div className="course-stat-list">
                {courseStats.map(({ course, total, done, open }) => (
                  <div className="course-stat" key={course.id}>
                    <div className="course-stat-head">
                      <CourseChip name={course.name} color={course.color} />
                      <span className="course-stat-count">
                        {done}/{total}
                      </span>
                    </div>
                    <div className="progress-track sm">
                      <div
                        className="progress-fill"
                        style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
                      />
                    </div>
                    <div className="course-stat-foot">
                      {open > 0 ? `${open} 项待办` : '全部完成'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}
