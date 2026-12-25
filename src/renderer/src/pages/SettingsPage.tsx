import { useEffect, useState, type FormEvent } from 'react'
import {
  BellRing,
  Clock,
  Download,
  KeyRound,
  Save,
  Server,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react'
import type { SettingsInput, SettingsView } from '@shared/types'
import { CloudSyncPanel } from '../components/CloudSyncPanel'
import { ConfirmDialog } from '../components/ConfirmDialog'

const REMINDER_LEAD_OPTIONS = [
  { value: 15, label: '提前 15 分钟' },
  { value: 30, label: '提前 30 分钟' },
  { value: 60, label: '提前 1 小时' },
  { value: 120, label: '提前 2 小时' },
  { value: 180, label: '提前 3 小时' },
  { value: 720, label: '提前 12 小时' },
  { value: 1440, label: '提前 1 天' },
  { value: 2880, label: '提前 2 天' }
]

interface SettingsPageProps {
  settings: SettingsView | null
  onSave: (input: SettingsInput) => Promise<boolean>
  onDataChanged: () => Promise<void> | void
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

type DataMessage = { tone: 'success' | 'error'; text: string }

export function SettingsPage({ settings, onSave, onDataChanged }: SettingsPageProps) {
  const [apiBase, setApiBase] = useState(settings?.apiBase ?? '')
  const [model, setModel] = useState(settings?.model ?? '')
  const [apiKey, setApiKey] = useState('')
  const [dailyMinutes, setDailyMinutes] = useState(
    settings ? String(settings.dailyMinutes) : '120'
  )
  const [remindersEnabled, setRemindersEnabled] = useState(settings?.remindersEnabled ?? true)
  const [reminderLeadMinutes, setReminderLeadMinutes] = useState(
    settings?.reminderLeadMinutes ?? 60
  )
  const [autoStart, setAutoStart] = useState(settings?.autoStart ?? false)
  const [reminderTestMessage, setReminderTestMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [dataMessage, setDataMessage] = useState<DataMessage | null>(null)
  const [dataBusy, setDataBusy] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'import' | 'clear' | null>(null)

  useEffect(() => {
    if (!settings) return
    setApiBase(settings.apiBase)
    setModel(settings.model)
    setDailyMinutes(String(settings.dailyMinutes))
    setRemindersEnabled(settings.remindersEnabled)
    setReminderLeadMinutes(settings.reminderLeadMinutes)
    setAutoStart(settings.autoStart)
  }, [settings])

  if (!settings) {
    return (
      <div className="page">
        <div className="loading-block">
          <span className="spinner" />
          正在读取设置…
        </div>
      </div>
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setError(null)

    const base = apiBase.trim().replace(/\/+$/, '')
    if (!/^https?:\/\/\S+$/i.test(base)) {
      setError('API 地址需要以 http:// 或 https:// 开头，例如 https://api.deepseek.com')
      return
    }
    if (!model.trim()) {
      setError('请填写模型名，例如 deepseek-chat。')
      return
    }
    const daily = Number(dailyMinutes)
    if (!Number.isInteger(daily) || daily < 30 || daily > 720) {
      setError('每天可投入时间需要是 30~720 之间的整数分钟。')
      return
    }
    const lead = Number(reminderLeadMinutes)
    if (!Number.isInteger(lead) || lead < 5 || lead > 4320) {
      setError('提前提醒时间需要是 5~4320 之间的整数分钟。')
      return
    }

    const input: SettingsInput = {
      apiBase: base,
      model: model.trim(),
      dailyMinutes: daily,
      remindersEnabled,
      reminderLeadMinutes: lead,
      autoStart
    }
    if (apiKey.trim()) input.apiKey = apiKey.trim()

    setSaving(true)
    const ok = await onSave(input)
    setSaving(false)
    if (ok) {
      setApiKey('')
    } else {
      setError('保存设置失败，请稍后重试。')
    }
  }

  async function handleTestReminder(): Promise<void> {
    setReminderTestMessage(null)
    try {
      const result = await window.api.sendTestReminder()
      if (!result.ok) {
        setReminderTestMessage('测试提醒发送失败，请稍后重试。')
      } else if (result.supported) {
        setReminderTestMessage('测试提醒已发送：屏幕右下角会滑出悬浮提醒，不会抢焦点。')
      } else {
        setReminderTestMessage('测试提醒未能显示：悬浮提醒窗口不可用。')
      }
    } catch (error) {
      setReminderTestMessage(friendlyError(error, '发送测试提醒失败'))
    }
  }

  async function handleExport(): Promise<void> {
    setDataMessage(null)
    try {
      const result = await window.api.exportData()
      if (result.cancelled) return
      if (result.ok) {
        setDataMessage({ tone: 'success', text: `已导出到：${result.filePath}` })
      } else {
        setDataMessage({ tone: 'error', text: result.message ?? '导出失败' })
      }
    } catch (error) {
      setDataMessage({ tone: 'error', text: friendlyError(error, '导出失败') })
    }
  }

  async function handleConfirmData(): Promise<void> {
    if (!confirmAction) return
    setDataBusy(true)
    setDataMessage(null)
    try {
      if (confirmAction === 'import') {
        const result = await window.api.importData()
        if (result.cancelled) {
          setConfirmAction(null)
          return
        }
        if (!result.ok) {
          setDataMessage({ tone: 'error', text: result.message ?? '导入失败' })
          return
        }
        setDataMessage({
          tone: 'success',
          text: `导入完成：${result.imported?.courses ?? 0} 门课程、${result.imported?.tasks ?? 0} 个任务、${result.imported?.notices ?? 0} 条通知。`
        })
        await onDataChanged()
      } else {
        await window.api.clearAllData()
        setDataMessage({ tone: 'success', text: '已清空所有任务、课程和通知；设置与 API Key 保留。' })
        await onDataChanged()
      }
    } catch (error) {
      setDataMessage({
        tone: 'error',
        text: friendlyError(error, confirmAction === 'import' ? '导入失败' : '清空失败')
      })
    } finally {
      setDataBusy(false)
      setConfirmAction(null)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">设置</div>
          <h1 className="page-title">让 AI 读懂你的通知</h1>
          <p className="page-sub">
            填写模型服务、每天可投入的时间、提醒与启动选项；云同步为可选项，启用后会连接你填写的后台。
          </p>
        </div>
      </header>

      <form className="settings-form" onSubmit={(event) => void handleSubmit(event)}>
        <section className="card card-pad form-card">
          <div className="section-head">
            <div>
              <h2>
                <Sparkles size={16} className="heading-icon" />
                AI 服务
              </h2>
              <p className="section-sub">
                支持 OpenAI 兼容的 Chat Completions 接口
                <span className={`key-status ${settings.apiKeySet ? 'is-set' : ''}`}>
                  {settings.apiKeySet ? `已配置 Key（尾号 ${settings.apiKeyLast4 ?? '****'}）` : '尚未配置 Key'}
                </span>
              </p>
            </div>
          </div>

          <div className="form-grid">
            <label className="field field-wide">
              <span className="label">
                <Server size={14} className="label-icon" />
                API 地址
              </span>
              <input
                className="input"
                value={apiBase}
                onChange={(event) => setApiBase(event.target.value)}
                placeholder="https://api.deepseek.com"
                spellCheck={false}
              />
              <span className="hint">
                例如 DeepSeek：https://api.deepseek.com；通义千问：
                https://dashscope.aliyuncs.com/compatible-mode/v1
              </span>
            </label>

            <label className="field">
              <span className="label">模型名</span>
              <input
                className="input"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="deepseek-chat"
                spellCheck={false}
              />
              <span className="hint">例如 deepseek-chat、qwen-plus、gpt-4o-mini</span>
            </label>

            <label className="field">
              <span className="label">
                <KeyRound size={14} className="label-icon" />
                API Key
              </span>
              <input
                className="input"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={
                  settings.apiKeySet
                    ? `已保存（尾号 ${settings.apiKeyLast4 ?? '****'}），留空不修改`
                    : '粘贴你的 API Key'
                }
                autoComplete="off"
                spellCheck={false}
              />
              <span className="hint">
                Key 只保存在本机数据库，不会显示在界面上或写入日志；当前未加密，请勿在共享电脑上使用。
              </span>
            </label>
          </div>
        </section>

        <section className="card card-pad form-card">
          <div className="section-head">
            <div>
              <h2>
                <Clock size={16} className="heading-icon" />
                时间与精力
              </h2>
              <p className="section-sub">冲突检查会用这个数字估算你还有多少可投入的时间</p>
            </div>
          </div>

          <div className="form-grid">
            <label className="field">
              <span className="label">每天可投入分钟数</span>
              <input
                className="input"
                type="number"
                min={30}
                max={720}
                step={10}
                value={dailyMinutes}
                onChange={(event) => setDailyMinutes(event.target.value)}
              />
              <span className="hint">默认 120 分钟（2 小时），按天计算。</span>
            </label>
          </div>
        </section>

        <section className="card card-pad form-card">
          <div className="section-head">
            <div>
              <h2>
                <BellRing size={16} className="heading-icon" />
                启动与截止提醒
              </h2>
              <p className="section-sub">
                自启动时只驻留系统通知区域，不弹出桌面窗口；到点会在屏幕右下角滑出悬浮提醒，不抢占当前应用的焦点。
              </p>
            </div>
          </div>

          <div className="reminder-form">
            <label className="check-row">
              <input
                type="checkbox"
                checked={remindersEnabled}
                onChange={(event) => setRemindersEnabled(event.target.checked)}
              />
              <span>
                <strong>开启截止提醒</strong>
                <span className="hint">
                  开启后，关闭主窗口会隐藏到系统通知区域继续运行（右键托盘图标可退出）；到点会在屏幕右下角滑出类似 Steam 的悬浮提醒，不会挡住或打断你正在使用的应用。
                </span>
              </span>
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(event) => setAutoStart(event.target.checked)}
              />
              <span>
                <strong>随 Windows 登录自动启动</strong>
                <span className="hint">
                  登录后只在系统通知区域运行，不打开主窗口，也不在桌面保留窗口。
                </span>
              </span>
            </label>

            <div className="reminder-controls">
              <label className="field reminder-lead-field">
                <span className="label">提前多久提醒</span>
                <select
                  className="input select"
                  value={String(reminderLeadMinutes)}
                  onChange={(event) => setReminderLeadMinutes(Number(event.target.value))}
                  disabled={!remindersEnabled}
                >
                  {REMINDER_LEAD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <span className="hint">
                  同一任务的同一截止时间只提醒一次；修改截止时间或重新打开任务后会重新提醒。
                </span>
              </label>

              <div className="reminder-test">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleTestReminder()}
                >
                  <BellRing size={15} />
                  发送测试提醒
                </button>
                <span className="hint">测试右下角悬浮提醒；不会写入任务或提醒记录。</span>
              </div>
            </div>

            {reminderTestMessage ? (
              <p className="reminder-test-status" role="status">
                {reminderTestMessage}
              </p>
            ) : null}
          </div>
        </section>

        <CloudSyncPanel onDataChanged={onDataChanged} />

        <section className="card card-pad settings-explain">
          <h2>AI 在应用里做什么？</h2>
          <ol>
            <li>你粘贴一条课程通知，AI 负责识别任务标题、课程、截止时间、交付物，并把大任务拆成带估时的步骤。</li>
            <li>AI 的输出会先经过本地结构校验，校验不通过会重试一次；仍失败就保留原文，改为手动填写。</li>
            <li>只有你点「确认保存」后，任务才会写入本地数据库。AI 不会自动创建、修改或删除你的任务。</li>
          </ol>
        </section>

        <section className="card card-pad form-card data-card">
          <div className="section-head">
            <div>
              <h2>数据管理</h2>
              <p className="section-sub">备份、恢复或清空本机的课程、任务与通知</p>
            </div>
          </div>

          <div className="data-actions-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleExport()}
              disabled={dataBusy}
            >
              <Download size={15} />
              导出数据（JSON）
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setConfirmAction('import')}
              disabled={dataBusy}
            >
              <Upload size={15} />
              导入数据（JSON）
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost"
              onClick={() => setConfirmAction('clear')}
              disabled={dataBusy}
            >
              <Trash2 size={15} />
              清空数据
            </button>
          </div>

          <ul className="data-notes">
            <li>导出的备份包含课程、任务、子任务、通知和设置，<strong>不包含 API Key</strong>。</li>
            <li>导入会覆盖当前的课程、任务、子任务与通知，但会保留本机的 API Key。</li>
            <li>清空数据会删除所有课程、任务、子任务与通知，但保留设置与 API Key。</li>
          </ul>

          {dataMessage ? (
            <div className={`data-message ${dataMessage.tone === 'error' ? 'is-error' : 'is-success'}`} role="status">
              {dataMessage.text}
            </div>
          ) : null}
        </section>

        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="editor-actions">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Save size={15} />
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </form>

      {confirmAction === 'import' ? (
        <ConfirmDialog
          title="导入会覆盖当前数据"
          description="当前所有课程、任务、子任务与通知会被备份文件中的内容替换；本机 API Key 会保留。导入前建议先导出一份当前数据。"
          confirmLabel="选择文件并导入"
          busy={dataBusy}
          onCancel={() => {
            if (!dataBusy) setConfirmAction(null)
          }}
          onConfirm={() => void handleConfirmData()}
        />
      ) : null}

      {confirmAction === 'clear' ? (
        <ConfirmDialog
          title="清空所有任务和通知？"
          description="课程、任务、子任务和通知都会被删除且无法恢复；设置与 API Key 会保留。"
          confirmLabel="清空"
          busy={dataBusy}
          onCancel={() => {
            if (!dataBusy) setConfirmAction(null)
          }}
          onConfirm={() => void handleConfirmData()}
        />
      ) : null}
    </div>
  )
}
