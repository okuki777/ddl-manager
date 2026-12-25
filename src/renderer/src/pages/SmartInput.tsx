import { useRef, useState } from 'react'
import {
  AlertTriangle,
  FileText,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Trash2
} from 'lucide-react'
import {
  DEFAULT_REPEAT_REMIND_TIME,
  MAX_REPEAT_TARGET,
  MIN_REPEAT_TARGET,
  REPEAT_REMIND_TIME_RE
} from '@shared/repeat'
import type {
  Course,
  ParseNoticeResult,
  ParsedNotice,
  Priority,
  SettingsView,
  SubtaskInput,
  TaskInput,
  TaskWithSubtasks
} from '@shared/types'

interface SmartInputProps {
  tasks: TaskWithSubtasks[]
  courses: Course[]
  settings: SettingsView | null
  onSave: (input: TaskInput, id?: number) => Promise<boolean>
  onGoSettings: () => void
  onManual: (rawText: string) => void
}

type SmartErrorKind = NonNullable<ParseNoticeResult['error']>['kind'] | 'request'

interface DraftSubtask {
  key: number
  title: string
  minutes: string
}

interface Draft {
  title: string
  courseName: string
  dueDate: string
  dueTime: string
  priority: Priority
  deliverablesText: string
  notes: string
  subtasks: DraftSubtask[]
  confidence: number
  dateEvidence: string | null
  missingFields: string[]
  repeatEnabled: boolean
  repeatTarget: string
  repeatRemindTime: string
}

const SAMPLE_NOTICE = `【数据库原理】各位同学：课程大作业要求提交设计报告、源码压缩包和 5 分钟演示视频，下下周五 23:59 前交到学习通。可以两人一组完成，验收时需要现场演示。请各组长汇总后提交，逾期不再补交。`

const FIELD_LABELS: Record<string, string> = {
  title: '标题',
  course_name: '课程',
  due_at: '截止时间',
  has_time: '具体时间',
  deliverables: '交付物',
  subtasks: '子任务',
  repeat_target: '周期次数'
}

function friendlyError(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/,
      ''
    )
    return message || fallback
  }
  return fallback
}

function buildDraft(data: ParsedNotice): Draft {
  return {
    title: data.title,
    courseName: data.course_name ?? '',
    dueDate: data.due_at ? data.due_at.slice(0, 10) : '',
    dueTime: data.due_at && data.has_time ? data.due_at.slice(11, 16) : '',
    priority: 'medium',
    deliverablesText: data.deliverables.join('、'),
    notes: data.notes ?? '',
    subtasks: data.subtasks.map((subtask, index) => ({
      key: index,
      title: subtask.title,
      minutes: String(subtask.est_minutes)
    })),
    confidence: data.confidence,
    dateEvidence: data.date_evidence,
    missingFields: data.missing_fields,
    repeatEnabled: data.repeat_target !== null,
    repeatTarget: data.repeat_target !== null ? String(data.repeat_target) : '',
    repeatRemindTime: DEFAULT_REPEAT_REMIND_TIME
  }
}

function splitDeliverables(value: string): string[] {
  return value
    .split(/[，,、\n；;]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function SmartInput({
  tasks,
  courses,
  settings,
  onSave,
  onGoSettings,
  onManual
}: SmartInputProps) {
  const [text, setText] = useState('')
  const [parsing, setParsing] = useState(false)
  const [errorKind, setErrorKind] = useState<SmartErrorKind | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [noticeId, setNoticeId] = useState<number | undefined>(undefined)
  const [targetTaskId, setTargetTaskId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const nextKey = useRef(0)
  const aiRepeatDefaults = useRef({
    repeatEnabled: false,
    repeatTarget: '',
    repeatRemindTime: DEFAULT_REPEAT_REMIND_TIME
  })

  async function handleParse(): Promise<void> {
    const raw = text.trim()
    if (!raw) {
      setErrorKind('request')
      setErrorMessage('先粘贴一条课程通知再解析。')
      return
    }
    if (!settings?.apiKeySet) {
      setErrorKind('config')
      setErrorMessage('还没有配置 API Key，请先到「设置」里填写后再试。')
      return
    }

    setParsing(true)
    setErrorKind(null)
    setErrorMessage(null)
    setDraft(null)
    setNoticeId(undefined)
    setTargetTaskId(null)
    setSaveError(null)

    try {
      const result = await window.api.parseNotice(raw)
      if (result.ok && result.data) {
        const nextDraft = buildDraft(result.data)
        nextKey.current = nextDraft.subtasks.length
        aiRepeatDefaults.current = {
          repeatEnabled: nextDraft.repeatEnabled,
          repeatTarget: nextDraft.repeatTarget,
          repeatRemindTime: nextDraft.repeatRemindTime
        }
        setDraft(nextDraft)
        setNoticeId(result.noticeId)
      } else {
        setErrorKind(result.error?.kind ?? 'unknown')
        setErrorMessage(result.error?.message ?? '没能解析这条通知')
        setNoticeId(result.noticeId)
      }
    } catch (error) {
      setErrorKind('request')
      setErrorMessage(friendlyError(error, '解析请求失败'))
    } finally {
      setParsing(false)
    }
  }

  function updateDraft(patch: Partial<Draft>): void {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous))
  }

  function addSubtask(): void {
    setDraft((previous) =>
      previous
        ? {
            ...previous,
            subtasks: [
              ...previous.subtasks,
              { key: nextKey.current++, title: '', minutes: '' }
            ]
          }
        : previous
    )
  }

  function updateSubtask(key: number, patch: Partial<DraftSubtask>): void {
    setDraft((previous) =>
      previous
        ? {
            ...previous,
            subtasks: previous.subtasks.map((subtask) =>
              subtask.key === key ? { ...subtask, ...patch } : subtask
            )
          }
        : previous
    )
  }

  function removeSubtask(key: number): void {
    setDraft((previous) =>
      previous
        ? { ...previous, subtasks: previous.subtasks.filter((subtask) => subtask.key !== key) }
        : previous
    )
  }

  function resetInput(): void {
    setText('')
    setDraft(null)
    setNoticeId(undefined)
    setTargetTaskId(null)
    setErrorKind(null)
    setErrorMessage(null)
    setSaveError(null)
  }

  function handleTargetChange(value: string): void {
    if (!value) {
      setTargetTaskId(null)
      const defaults = aiRepeatDefaults.current
      setDraft((previous) =>
        previous ? { ...previous, ...defaults } : previous
      )
      return
    }
    const id = Number(value)
    const target = tasks.find((task) => task.id === id)
    if (!target) return
    setTargetTaskId(id)
    const repeatPatch =
      target.repeat_target !== null
        ? {
            repeatEnabled: true,
            repeatTarget: String(target.repeat_target),
            repeatRemindTime: target.repeat_remind_time ?? DEFAULT_REPEAT_REMIND_TIME
          }
        : aiRepeatDefaults.current
    // 更新已有任务时沿用原来的优先级；周期任务沿用该任务已有的打卡设置。
    setDraft((previous) =>
      previous
        ? {
            ...previous,
            priority: target.priority,
            ...repeatPatch
          }
        : previous
    )
  }

  async function handleSave(): Promise<void> {
    if (!draft) return
    setSaveError(null)

    const cleanTitle = draft.title.trim()
    if (!cleanTitle) {
      setSaveError('请填写任务标题。')
      return
    }
    if (!draft.dueDate) {
      setSaveError('没有识别到截止日期，请先补上日期再保存。')
      return
    }

    const targetTask =
      targetTaskId !== null ? tasks.find((task) => task.id === targetTaskId) : undefined
    if (targetTaskId !== null && !targetTask) {
      setSaveError('要更新的任务已经不存在，请重新选择保存方式。')
      return
    }

    let repeatTargetValue: number | null = null
    if (draft.repeatEnabled) {
      const parsed = Number(draft.repeatTarget.trim())
      if (!Number.isInteger(parsed) || parsed < MIN_REPEAT_TARGET || parsed > MAX_REPEAT_TARGET) {
        setSaveError(
          `周期任务的目标次数需要是 ${MIN_REPEAT_TARGET}~${MAX_REPEAT_TARGET} 之间的整数。`
        )
        return
      }
      if (!REPEAT_REMIND_TIME_RE.test(draft.repeatRemindTime)) {
        setSaveError('请选择每日提醒时间。')
        return
      }
      repeatTargetValue = parsed
    }

    const cleanedSubtasks: SubtaskInput[] = []
    for (const item of draft.subtasks) {
      const cleanSubtaskTitle = item.title.trim()
      if (!cleanSubtaskTitle) continue
      let minutes: number | null = null
      if (item.minutes.trim() !== '') {
        const parsed = Number(item.minutes)
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
          setSaveError(`子任务「${cleanSubtaskTitle}」的估时需要是 1~1440 之间的整数分钟。`)
          return
        }
        minutes = parsed
      }
      cleanedSubtasks.push({ title: cleanSubtaskTitle, est_minutes: minutes, done: false })
    }

    const input: TaskInput = {
      title: cleanTitle,
      courseName: draft.courseName.trim(),
      dueAt: `${draft.dueDate}T${draft.dueTime || '23:59'}`,
      hasTime: Boolean(draft.dueTime),
      priority: draft.priority,
      status: targetTask?.status ?? 'todo',
      note: draft.notes.trim() || null,
      deliverables: splitDeliverables(draft.deliverablesText),
      subtasks: cleanedSubtasks,
      noticeId: noticeId ?? null,
      repeatTarget: repeatTargetValue,
      repeatRemindTime: repeatTargetValue === null ? null : draft.repeatRemindTime
    }

    setSaving(true)
    const ok = await onSave(input, targetTaskId ?? undefined)
    setSaving(false)
    if (!ok) setSaveError('保存失败，请稍后重试。')
  }

  const errorTitle =
    errorKind === 'config'
      ? '还没有配置 AI'
      : errorKind === 'network'
        ? '网络连接失败'
        : errorKind === 'parse'
          ? '这次没能看懂通知'
          : '解析没有成功'

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">智能录入</div>
          <h1 className="page-title">粘贴通知，AI 帮你拆成任务</h1>
          <p className="page-sub">
            识别截止时间、课程和交付物，再拆成带估时的步骤。保存前都能修改，不会自动写入。
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-secondary" onClick={onGoSettings}>
            <Settings size={15} />
            AI 设置
          </button>
        </div>
      </header>

      <section className="card card-pad smart-input-card">
        <div className="section-head">
          <div>
            <h2>
              <FileText size={16} className="heading-icon" />
              粘贴课程通知
            </h2>
            <p className="section-sub">老师的群通知、作业要求、考试安排都可以。</p>
          </div>
          <button
            type="button"
            className="link-btn"
            onClick={() => setText(SAMPLE_NOTICE)}
            disabled={parsing}
          >
            填入示例通知
          </button>
        </div>

        {!settings?.apiKeySet ? (
          <div className="inline-alert">
            <AlertTriangle size={15} />
            <span>还没有配置 API Key，去「设置」填写后才能使用 AI 解析。</span>
            <button type="button" className="link-btn" onClick={onGoSettings}>
              去设置
            </button>
          </div>
        ) : null}

        <textarea
          className="input textarea notice-textarea"
          rows={7}
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={8000}
          disabled={parsing}
          placeholder="例如：&#10;【数据库原理】各位同学：课程大作业要求提交设计报告、源码压缩包和 5 分钟演示视频，下下周五 23:59 前交到学习通……"
        />

        <div className="smart-actions">
          <span className="char-count">{text.trim().length}/8000</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={resetInput}
            disabled={parsing || (!text && !draft && !errorMessage)}
          >
            清空
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleParse()}
            disabled={parsing || !text.trim()}
          >
            {parsing ? (
              <>
                <span className="spinner spinner-light" />
                AI 正在读通知…
              </>
            ) : (
              <>
                <Sparkles size={16} />
                开始解析
              </>
            )}
          </button>
        </div>

        <p className="smart-note">
          解析结果会先显示在下方确认页，点「确认保存」才会创建任务；解析失败时原文会保留在输入框里。
        </p>
      </section>

      {errorMessage ? (
        <div className="parse-error" role="alert">
          <div className="parse-error-head">
            <AlertTriangle size={17} />
            <strong>{errorTitle}</strong>
          </div>
          <p>{errorMessage}</p>
          <div className="parse-error-actions">
            {errorKind === 'config' ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onGoSettings}>
                <Settings size={14} />
                去设置
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void handleParse()}
                disabled={parsing}
              >
                <RotateCcw size={14} />
                重试
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onManual(text)}
            >
              改为手动填写
            </button>
          </div>
        </div>
      ) : null}

      {draft ? (
        <section className="card card-pad confirm-card">
          <div className="section-head">
            <div>
              <h2>
                <Sparkles size={16} className="heading-icon" />
                确认解析结果
              </h2>
              <p className="section-sub">AI 只负责识别和拆解，保存前请你核对下面的内容。</p>
            </div>
            <span className={`confidence ${draft.confidence < 0.7 ? 'is-low' : ''}`}>
              AI 把握 {Math.round(draft.confidence * 100)}%
            </span>
          </div>

          {draft.dateEvidence ? (
            <p className="ai-evidence">时间依据：原文里写着「{draft.dateEvidence}」</p>
          ) : null}

          {draft.missingFields.length > 0 || draft.confidence < 0.7 ? (
            <div className="ai-warning">
              {draft.missingFields.length > 0 ? (
                <span>
                  AI 没找到：
                  {draft.missingFields.map((field) => FIELD_LABELS[field] ?? field).join('、')}
                  ，请补充。
                </span>
              ) : null}
              {draft.confidence < 0.7 ? <span>AI 对这条通知的把握一般，请重点核对。</span> : null}
            </div>
          ) : null}

          <div className="form-grid">
            <label className="field field-wide">
              <span className="label">保存方式</span>
              <select
                className="input select"
                value={targetTaskId ?? ''}
                onChange={(event) => handleTargetChange(event.target.value)}
              >
                <option value="">新建任务</option>
                {tasks
                  .filter((task) => task.status !== 'done')
                  .map((task) => (
                    <option key={task.id} value={task.id}>
                      更新已有任务：{task.title}
                    </option>
                  ))}
              </select>
              <span className="hint">
                {targetTaskId !== null
                  ? '会用本次解析的内容更新所选任务的标题、课程、截止时间、优先级、周期设置、交付物、备注和子任务；普通任务状态保持原来的状态，周期任务状态由打卡进度决定。'
                  : '也可以选择把这条通知更新到已有的任务上（例如老师改期）。'}
              </span>
            </label>

            <label className="field field-wide">
              <span className="label">
                任务标题 <em>*</em>
              </span>
              <input
                className="input"
                value={draft.title}
                onChange={(event) => updateDraft({ title: event.target.value })}
                maxLength={120}
              />
            </label>

            <label className="field">
              <span className="label">课程</span>
              <input
                className="input"
                list="smart-course-options"
                value={draft.courseName}
                onChange={(event) => updateDraft({ courseName: event.target.value })}
                placeholder="选择已有课程，或输入新课程名"
              />
              <datalist id="smart-course-options">
                {courses.map((course) => (
                  <option key={course.id} value={course.name} />
                ))}
              </datalist>
            </label>

            <label className="field">
              <span className="label">优先级</span>
              <select
                className="input select"
                value={draft.priority}
                onChange={(event) => updateDraft({ priority: event.target.value as Priority })}
              >
                <option value="high">高优先级</option>
                <option value="medium">中优先级</option>
                <option value="low">低优先级</option>
              </select>
            </label>

            <div className="field">
              <span className="label">
                截止日期 <em>*</em>
              </span>
              <div className="date-row">
                <input
                  className="input"
                  type="date"
                  value={draft.dueDate}
                  onChange={(event) => updateDraft({ dueDate: event.target.value })}
                  aria-label="截止日期"
                />
                <input
                  className="input"
                  type="time"
                  value={draft.dueTime}
                  onChange={(event) => updateDraft({ dueTime: event.target.value })}
                  aria-label="截止时间（可选）"
                />
              </div>
              <span className="hint">只填日期时按当天 23:59 处理</span>
            </div>

            <label className="field">
              <span className="label">交付物</span>
              <input
                className="input"
                value={draft.deliverablesText}
                onChange={(event) => updateDraft({ deliverablesText: event.target.value })}
                placeholder="多个交付物用顿号或逗号分隔"
              />
              <span className="hint">例如 实验报告、源码压缩包、演示视频</span>
            </label>

            <label className="check-row field-wide">
              <input
                type="checkbox"
                checked={draft.repeatEnabled}
                onChange={(event) => updateDraft({ repeatEnabled: event.target.checked })}
              />
              <span>
                <strong>
                  <Repeat size={14} className="heading-icon" />
                  周期任务（每天最多打卡一次）
                </strong>
                <span className="hint">
                  AI 从“完成15次校园跑”这类表述中识别出周期任务；勾选后每天只能打卡一次，点满目标次数才自动结束。识别不准时可以在下方改正。
                </span>
              </span>
            </label>

            {draft.repeatEnabled ? (
              <>
                <label className="field">
                  <span className="label">目标次数</span>
                  <input
                    className="input"
                    type="number"
                    min={MIN_REPEAT_TARGET}
                    max={MAX_REPEAT_TARGET}
                    step={1}
                    value={draft.repeatTarget}
                    onChange={(event) => updateDraft({ repeatTarget: event.target.value })}
                    placeholder="例如 15"
                  />
                  <span className="hint">需要完成的总次数（{MIN_REPEAT_TARGET}~{MAX_REPEAT_TARGET}）</span>
                </label>
                <label className="field">
                  <span className="label">每日提醒时间</span>
                  <input
                    className="input"
                    type="time"
                    value={draft.repeatRemindTime}
                    onChange={(event) => updateDraft({ repeatRemindTime: event.target.value })}
                  />
                  <span className="hint">每天到这个时间如果还没打卡，就提醒一次</span>
                </label>
              </>
            ) : null}

            <label className="field field-wide">
              <span className="label">备注</span>
              <textarea
                className="input textarea"
                rows={2}
                value={draft.notes}
                onChange={(event) => updateDraft({ notes: event.target.value })}
                maxLength={1000}
                placeholder="AI 补充的注意事项，或你自己的备注"
              />
            </label>
          </div>

          <div className="ai-subtasks">
            <div className="section-head">
              <div>
                <h2>拆解步骤</h2>
                <p className="section-sub">AI 给出的步骤和估时，可以修改或删除</p>
              </div>
              <button type="button" className="link-btn" onClick={addSubtask}>
                <Plus size={15} />
                添加子任务
              </button>
            </div>

            {draft.subtasks.length === 0 ? (
              <p className="muted">这条通知没有拆出子任务，可以直接保存，或手动添加。</p>
            ) : (
              draft.subtasks.map((subtask, index) => (
                <div className="subtask-edit-row ai-row" key={subtask.key}>
                  <span className="step-index">{index + 1}</span>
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
              ))
            )}
          </div>

          {saveError ? (
            <div className="form-error" role="alert">
              {saveError}
            </div>
          ) : null}

          <div className="editor-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDraft(null)
                setNoticeId(undefined)
                setTargetTaskId(null)
                setSaveError(null)
              }}
              disabled={saving}
            >
              放弃结果
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              <Save size={15} />
              {saving
                ? '保存中…'
                : targetTaskId !== null
                  ? '确认更新任务'
                  : '确认保存为任务'}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
