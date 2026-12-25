import { useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Plus, Repeat, Trash2 } from 'lucide-react'
import {
  DEFAULT_REPEAT_REMIND_TIME,
  MAX_REPEAT_TARGET,
  MIN_REPEAT_TARGET,
  REPEAT_REMIND_TIME_RE
} from '@shared/repeat'
import type {
  Course,
  Priority,
  SubtaskInput,
  TaskInput,
  TaskStatus,
  TaskWithSubtasks
} from '@shared/types'

interface TaskEditorProps {
  task?: TaskWithSubtasks | null
  courses: Course[]
  initialNote?: string
  onCancel: () => void
  onSave: (input: TaskInput, id?: number) => Promise<boolean>
}

interface EditorSubtask {
  key: number
  title: string
  minutes: string
  done: boolean
}

export function TaskEditor({ task, courses, initialNote, onCancel, onSave }: TaskEditorProps) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [courseName, setCourseName] = useState(task?.course_name ?? '')
  const [dueDate, setDueDate] = useState(task?.due_at ? task.due_at.slice(0, 10) : '')
  const [dueTime, setDueTime] = useState(
    task?.due_at && task.has_time ? task.due_at.slice(11, 16) : ''
  )
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium')
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'todo')
  const [note, setNote] = useState(initialNote ?? task?.note ?? '')
  const [repeatEnabled, setRepeatEnabled] = useState(Boolean(task?.repeat_target))
  const [repeatTarget, setRepeatTarget] = useState(
    task?.repeat_target ? String(task.repeat_target) : ''
  )
  const [repeatRemindTime, setRepeatRemindTime] = useState(
    task?.repeat_remind_time ?? DEFAULT_REPEAT_REMIND_TIME
  )
  const [subtasks, setSubtasks] = useState<EditorSubtask[]>(() =>
    (task?.subtasks ?? []).map((subtask, index) => ({
      key: index,
      title: subtask.title,
      minutes: subtask.est_minutes ? String(subtask.est_minutes) : '',
      done: Boolean(subtask.done)
    }))
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const nextKey = useRef(subtasks.length)

  function addSubtask(): void {
    setSubtasks((previous) => [
      ...previous,
      { key: nextKey.current++, title: '', minutes: '', done: false }
    ])
  }

  function updateSubtask(key: number, patch: Partial<EditorSubtask>): void {
    setSubtasks((previous) =>
      previous.map((subtask) => (subtask.key === key ? { ...subtask, ...patch } : subtask))
    )
  }

  function removeSubtask(key: number): void {
    setSubtasks((previous) => previous.filter((subtask) => subtask.key !== key))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)

    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError('请填写任务标题。')
      return
    }
    if (dueTime && !dueDate) {
      setError('填写具体时间之前，请先选择日期。')
      return
    }

    let repeatTargetValue: number | null = null
    if (repeatEnabled) {
      const parsed = Number(repeatTarget.trim())
      if (!Number.isInteger(parsed) || parsed < MIN_REPEAT_TARGET || parsed > MAX_REPEAT_TARGET) {
        setError(`周期任务的目标次数需要是 ${MIN_REPEAT_TARGET}~${MAX_REPEAT_TARGET} 之间的整数。`)
        return
      }
      if (!REPEAT_REMIND_TIME_RE.test(repeatRemindTime)) {
        setError('请选择每日提醒时间。')
        return
      }
      repeatTargetValue = parsed
    }

    const cleanedSubtasks: SubtaskInput[] = []
    for (const item of subtasks) {
      const cleanSubtaskTitle = item.title.trim()
      if (!cleanSubtaskTitle) continue
      let minutes: number | null = null
      if (item.minutes.trim() !== '') {
        const parsed = Number(item.minutes)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
          setError(`子任务「${cleanSubtaskTitle}」的估时需要是 1~1440 之间的整数分钟。`)
          return
        }
        minutes = parsed
      }
      cleanedSubtasks.push({ title: cleanSubtaskTitle, est_minutes: minutes, done: item.done })
    }

    const input: TaskInput = {
      title: cleanTitle,
      courseName: courseName.trim(),
      dueAt: dueDate ? `${dueDate}T${dueTime || '23:59'}` : null,
      hasTime: Boolean(dueDate && dueTime),
      priority,
      status,
      note: note.trim() || null,
      deliverables: task?.deliverables ?? [],
      subtasks: cleanedSubtasks,
      noticeId: task?.notice_id ?? null,
      repeatTarget: repeatTargetValue,
      repeatRemindTime: repeatTargetValue === null ? null : repeatRemindTime
    }

    setSaving(true)
    const ok = await onSave(input, task?.id)
    setSaving(false)
    if (!ok) {
      setError('保存失败，请检查填写内容后重试。')
    }
  }

  return (
    <div className="page">
      <button type="button" className="back-link" onClick={onCancel}>
        <ArrowLeft size={15} />
        返回
      </button>

      <header className="page-head">
        <div>
          <div className="eyebrow">{task ? '编辑任务' : '新建任务'}</div>
          <h1 className="page-title">{task ? '把变化记下来' : '记下一个新的截止日期'}</h1>
          <p className="page-sub">
            {task
              ? '修改完成后，列表、进度和提醒都会跟着更新。'
              : '先把日期记下来，之后可以随时再补充步骤和备注。'}
          </p>
        </div>
      </header>

      <form className="editor-form" onSubmit={(event) => void handleSubmit(event)}>
        <section className="card card-pad form-card">
          <div className="section-head">
            <h2>基本信息</h2>
          </div>

          <div className="form-grid">
            <label className="field field-wide">
              <span className="label">
                任务标题 <em>*</em>
              </span>
              <input
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                placeholder="例如：数据库大作业：设计与实现"
                autoFocus
              />
            </label>

            <label className="field">
              <span className="label">课程（可选）</span>
              <input
                className="input"
                list="course-options"
                value={courseName}
                onChange={(event) => setCourseName(event.target.value)}
                placeholder="选择已有课程，或输入新课程名"
              />
              <datalist id="course-options">
                {courses.map((course) => (
                  <option key={course.id} value={course.name} />
                ))}
              </datalist>
              <span className="hint">输入新的课程名会自动创建课程</span>
            </label>

            <label className="field">
              <span className="label">优先级</span>
              <select
                className="input select"
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
              >
                <option value="high">高优先级</option>
                <option value="medium">中优先级</option>
                <option value="low">低优先级</option>
              </select>
            </label>

            <div className="field">
              <span className="label">截止日期（可留空）</span>
              <div className="date-row">
                <input
                  className="input"
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                  aria-label="截止日期"
                />
                <input
                  className="input"
                  type="time"
                  value={dueTime}
                  onChange={(event) => setDueTime(event.target.value)}
                  aria-label="截止时间（可选）"
                />
              </div>
              <span className="hint">只填日期时按当天 23:59 处理</span>
            </div>

            {repeatEnabled ? (
              <div className="field">
                <span className="label">状态</span>
                <div className="field-static">由打卡进度自动决定</div>
                <span className="hint">未打满前保持未完成，达到目标次数后自动结束</span>
              </div>
            ) : (
              <label className="field">
                <span className="label">状态</span>
                <select
                  className="input select"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as TaskStatus)}
                >
                  <option value="todo">待开始</option>
                  <option value="doing">进行中</option>
                  <option value="done">已完成</option>
                </select>
              </label>
            )}

            <label className="field field-wide">
              <span className="label">备注（可选）</span>
              <textarea
                className="input textarea"
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="提交要求、老师提醒、自己的思路…"
                maxLength={1000}
              />
            </label>
          </div>
        </section>

        <section className="card card-pad form-card">
          <div className="section-head">
            <div>
              <h2>
                <Repeat size={16} className="heading-icon" />
                周期打卡
              </h2>
              <p className="section-sub">适合“1月14日前完成15次校园跑”这类需要反复完成的任务</p>
            </div>
          </div>

          <label className="check-row">
            <input
              type="checkbox"
              checked={repeatEnabled}
              onChange={(event) => setRepeatEnabled(event.target.checked)}
            />
            <span>
              <strong>这是周期任务</strong>
              <span className="hint">
                每天最多打卡一次；点满目标次数后自动结束。每天到了提醒时间，如果还没打卡会弹出提醒。
              </span>
            </span>
          </label>

          {repeatEnabled ? (
            <div className="form-grid repeat-form-grid">
              <label className="field">
                <span className="label">目标次数</span>
                <input
                  className="input"
                  type="number"
                  min={MIN_REPEAT_TARGET}
                  max={MAX_REPEAT_TARGET}
                  step={1}
                  value={repeatTarget}
                  onChange={(event) => setRepeatTarget(event.target.value)}
                  placeholder="例如 15"
                />
                <span className="hint">
                  {task?.repeat_target
                    ? `当前已打卡 ${task.repeat_done}/${task.repeat_target} 次；修改目标次数会按已打卡次数重新计算状态。`
                    : `需要完成的总次数（${MIN_REPEAT_TARGET}~${MAX_REPEAT_TARGET}）`}
                </span>
              </label>

              <label className="field">
                <span className="label">每日提醒时间</span>
                <input
                  className="input"
                  type="time"
                  value={repeatRemindTime}
                  onChange={(event) => setRepeatRemindTime(event.target.value)}
                />
                <span className="hint">每天到这个时间如果还没打卡，就提醒一次</span>
              </label>
            </div>
          ) : null}
        </section>

        <section className="card card-pad form-card">
          <div className="section-head">
            <div>
              <h2>拆成步骤</h2>
              <p className="section-sub">把大任务拆小一点，会更容易开始</p>
            </div>
            <button type="button" className="link-btn" onClick={addSubtask}>
              <Plus size={15} />
              添加子任务
            </button>
          </div>

          {subtasks.length === 0 ? (
            <p className="muted">还没有子任务。每一步可以填一个预计用时（分钟）。</p>
          ) : (
            <div className="subtask-edit-list">
              {subtasks.map((subtask) => (
                <div className="subtask-edit-row" key={subtask.key}>
                  <input
                    type="checkbox"
                    checked={subtask.done}
                    onChange={(event) =>
                      updateSubtask(subtask.key, { done: event.target.checked })
                    }
                    aria-label="子任务是否完成"
                  />
                  <input
                    className="input"
                    value={subtask.title}
                    onChange={(event) =>
                      updateSubtask(subtask.key, { title: event.target.value })
                    }
                    placeholder="这一步要做什么？"
                    aria-label="子任务内容"
                    maxLength={120}
                  />
                  <input
                    className="input minutes-input"
                    type="number"
                    min={1}
                    max={1440}
                    value={subtask.minutes}
                    onChange={(event) =>
                      updateSubtask(subtask.key, { minutes: event.target.value })
                    }
                    placeholder="分钟"
                    aria-label="预计分钟数"
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => removeSubtask(subtask.key)}
                    aria-label="删除子任务"
                    title="删除子任务"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="editor-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? '保存中…' : task ? '保存修改' : '创建任务'}
          </button>
        </div>
      </form>
    </div>
  )
}
