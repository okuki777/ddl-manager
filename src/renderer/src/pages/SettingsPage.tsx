import { useEffect, useState, type FormEvent } from 'react'
import { Clock, KeyRound, Save, Server, Sparkles } from 'lucide-react'
import type { SettingsInput, SettingsView } from '@shared/types'

interface SettingsPageProps {
  settings: SettingsView | null
  onSave: (input: SettingsInput) => Promise<boolean>
}

export function SettingsPage({ settings, onSave }: SettingsPageProps) {
  const [apiBase, setApiBase] = useState(settings?.apiBase ?? '')
  const [model, setModel] = useState(settings?.model ?? '')
  const [apiKey, setApiKey] = useState('')
  const [dailyMinutes, setDailyMinutes] = useState(
    settings ? String(settings.dailyMinutes) : '120'
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!settings) return
    setApiBase(settings.apiBase)
    setModel(settings.model)
    setDailyMinutes(String(settings.dailyMinutes))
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

    const input: SettingsInput = {
      apiBase: base,
      model: model.trim(),
      dailyMinutes: daily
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

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">设置</div>
          <h1 className="page-title">让 AI 读懂你的通知</h1>
          <p className="page-sub">
            填写模型服务与每天可投入的时间。所有配置只保存在这台电脑上。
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
              <span className="hint">Key 只保存在本机数据库，不会显示在界面上或写入日志。</span>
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

        <section className="card card-pad settings-explain">
          <h2>AI 在应用里做什么？</h2>
          <ol>
            <li>你粘贴一条课程通知，AI 负责识别任务标题、课程、截止时间、交付物，并把大任务拆成带估时的步骤。</li>
            <li>AI 的输出会先经过本地结构校验，校验不通过会重试一次；仍失败就保留原文，改为手动填写。</li>
            <li>只有你点「确认保存」后，任务才会写入本地数据库。AI 不会自动创建、修改或删除你的任务。</li>
          </ol>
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
    </div>
  )
}
