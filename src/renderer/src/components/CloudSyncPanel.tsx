import { useEffect, useState, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  Cloud,
  LogIn,
  LogOut,
  RefreshCw,
  UserPlus
} from 'lucide-react'
import type {
  CloudConflictInfo,
  CloudConflictStrategy,
  CloudState,
  CloudSyncResult
} from '@shared/types'
import { ConfirmDialog } from './ConfirmDialog'

const DEFAULT_SERVER_URL = 'http://127.0.0.1:8787'

interface CloudSyncPanelProps {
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

function formatTime(value: string | null): string {
  if (!value) return '尚未同步'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

type AuthMode = 'login' | 'register'
type BusyKind = 'auth' | 'sync' | 'logout' | 'autoSync' | 'resolve' | null
type MessageTone = 'success' | 'error'
type PanelMessage = { tone: MessageTone; text: string }

export function CloudSyncPanel({ onDataChanged }: CloudSyncPanelProps) {
  const [cloud, setCloud] = useState<CloudState | null>(null)
  const [mode, setMode] = useState<AuthMode>('login')
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState<BusyKind>(null)
  const [message, setMessage] = useState<PanelMessage | null>(null)
  const [conflict, setConflict] = useState<CloudConflictInfo | null>(null)
  const [pendingResolution, setPendingResolution] = useState<CloudConflictStrategy | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const state = await window.api.getCloudState()
        if (!active) return
        setCloud(state)
        setServerUrl(state.serverUrl)
        if (state.needsResolution) {
          setMessage({
            tone: 'error',
            text: state.lastMessage ?? '本机与云端都有数据，请选择以哪边为准。'
          })
        }
      } catch (error) {
        if (active) {
          setMessage({ tone: 'error', text: friendlyError(error, '读取云同步状态失败') })
        }
      }
    })()

    const off = window.api.onCloudEvent((event) => {
      if (!active) return
      void window.api
        .getCloudState()
        .then((next) => {
          if (!active) return
          setCloud(next)
          if (event.kind === 'conflict' || event.kind === 'error') {
            setConflict(null)
            setMessage({ tone: 'error', text: event.message })
          } else if (event.kind === 'pulled' || event.kind === 'pushed') {
            setMessage({ tone: 'success', text: event.message })
          }
        })
        .catch(() => {})
    })

    return () => {
      active = false
      off()
    }
  }, [])

  async function applyResult(result: CloudSyncResult, reloadOnPull: boolean): Promise<void> {
    setCloud(result.state)
    setConflict(result.kind === 'conflict' ? (result.conflict ?? null) : null)
    setMessage({
      tone: result.kind === 'error' || result.kind === 'conflict' ? 'error' : 'success',
      text: result.message
    })
    if (reloadOnPull && result.kind === 'pulled') {
      await onDataChanged()
    }
  }

  async function handleAuth(): Promise<void> {
    if (busy) return
    setBusy('auth')
    setMessage(null)
    setConflict(null)
    try {
      const payload = {
        serverUrl: serverUrl.trim(),
        username: username.trim(),
        password
      }
      const result =
        mode === 'login'
          ? await window.api.loginCloud(payload)
          : await window.api.registerCloud({ ...payload, displayName: displayName.trim() })
      await applyResult(result, true)
      if (result.state.loggedIn) {
        setPassword('')
        setDisplayName('')
      }
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyError(error, mode === 'login' ? '登录失败' : '注册失败') })
    } finally {
      setBusy(null)
    }
  }

  async function handleSync(): Promise<void> {
    if (busy) return
    setBusy('sync')
    setMessage(null)
    try {
      const result = await window.api.syncCloudNow()
      await applyResult(result, true)
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyError(error, '同步失败') })
    } finally {
      setBusy(null)
    }
  }

  async function handleLogout(): Promise<void> {
    if (busy) return
    setBusy('logout')
    setMessage(null)
    setConflict(null)
    try {
      const state = await window.api.logoutCloud()
      setCloud(state)
      setMessage({ tone: 'success', text: '已退出云同步账号，本机数据保持不变。' })
      setPassword('')
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyError(error, '退出登录失败') })
    } finally {
      setBusy(null)
    }
  }

  async function handleAutoSync(enabled: boolean): Promise<void> {
    if (busy) return
    setBusy('autoSync')
    try {
      const state = await window.api.setCloudAutoSync(enabled)
      setCloud(state)
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyError(error, '更新自动同步设置失败') })
    } finally {
      setBusy(null)
    }
  }

  async function handleResolve(): Promise<void> {
    if (!pendingResolution || busy) return
    setBusy('resolve')
    setMessage(null)
    try {
      const result = await window.api.resolveCloudConflict(pendingResolution)
      await applyResult(result, true)
    } catch (error) {
      setMessage({ tone: 'error', text: friendlyError(error, '处理同步冲突失败') })
    } finally {
      setBusy(null)
      setPendingResolution(null)
    }
  }

  function handleAuthKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
    event.preventDefault()
    if (!busy) void handleAuth()
  }

  const loggedIn = Boolean(cloud?.loggedIn)
  const conflictText = conflict
    ? `本机有 ${conflict.localTaskCount} 个任务；云端第 ${conflict.serverRevision} 版有 ${conflict.serverTaskCount} 个任务。`
    : '自动同步已暂停，等待你选择以哪边为准。'

  return (
    <section className="card card-pad form-card cloud-card" aria-label="多电脑云同步">
      <div className="section-head">
        <div>
          <h2>
            <Cloud size={16} className="heading-icon" />
            云同步（多台电脑）
          </h2>
          <p className="section-sub">
            登录同一个后台账号，让多台电脑互通课程、任务和基础设置。云端不保存 API Key 与提醒开关。
          </p>
        </div>
        {loggedIn ? <span className="cloud-badge">已连接</span> : null}
      </div>

      {message ? (
        <div
          className={`data-message ${message.tone === 'error' ? 'is-error' : 'is-success'}`}
          role="status"
        >
          {message.text}
        </div>
      ) : null}

      {!cloud ? (
        <p className="hint cloud-loading">正在读取云同步状态…</p>
      ) : cloud.loggedIn ? (
        <>
          <div className="cloud-account">
            <span className="cloud-avatar" aria-hidden="true">
              {Array.from(cloud.displayName || cloud.username || '?')[0]?.toUpperCase()}
            </span>
            <div className="cloud-account-info">
              <strong>{cloud.displayName || cloud.username}</strong>
              <span>
                @{cloud.username} · {cloud.serverUrl}
              </span>
              <span>本机设备：{cloud.deviceName}</span>
            </div>
          </div>

          <div className="cloud-meta-grid">
            <div className="cloud-meta-item">
              <span>上次同步</span>
              <strong>{formatTime(cloud.lastSyncAt)}</strong>
            </div>
            <div className="cloud-meta-item">
              <span>本机同步版本</span>
              <strong>{cloud.baseRevision > 0 ? `第 ${cloud.baseRevision} 版` : '尚未建立'}</strong>
            </div>
            <div className="cloud-meta-item">
              <span>自动同步</span>
              <strong>{cloud.autoSync ? '已开启' : '已关闭'}</strong>
            </div>
          </div>

          <label className="check-row cloud-autosync">
            <input
              type="checkbox"
              checked={cloud.autoSync}
              disabled={busy !== null}
              onChange={(event) => void handleAutoSync(event.target.checked)}
            />
            <span>
              <strong>自动同步</strong>
              <span className="hint">
                每 30 秒检查一次，发现云端更新会自动下载。若本机也有未同步修改，会暂停并让你选择，不会自动合并。
              </span>
            </span>
          </label>

          {cloud.needsResolution ? (
            <div className="cloud-conflict" role="alert">
              <AlertTriangle size={18} />
              <div>
                <strong>本机和云端的数据不一致</strong>
                <p>{conflictText}请选择以哪边为准；未被选中的一边会被覆盖。</p>
                <div className="cloud-conflict-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy !== null}
                    onClick={() => setPendingResolution('pull-remote')}
                  >
                    用云端覆盖本机
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy !== null}
                    onClick={() => setPendingResolution('push-local')}
                  >
                    用本机覆盖云端
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <div className="cloud-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleSync()}
              disabled={busy !== null}
            >
              <RefreshCw size={15} className={busy === 'sync' ? 'spin' : undefined} />
              {busy === 'sync' ? '同步中…' : '立即同步'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleLogout()}
              disabled={busy !== null}
            >
              <LogOut size={15} />
              退出云同步账号
            </button>
          </div>

          <ul className="data-notes cloud-notes">
            <li>同一账号的其它电脑会在下一次同步时获取这份数据；云端只保存课程、任务、通知与基础设置。</li>
            <li>API Key 和提醒开关只保存在各自电脑上，不会上传，也不会被云端数据覆盖。</li>
            <li>忘记密码时，需要管理员在后台重置；重置后所有电脑都需要重新登录。</li>
          </ul>
        </>
      ) : (
        <div onKeyDown={handleAuthKeyDown}>
          <div className="cloud-auth-tabs" role="tablist" aria-label="云同步账号">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`cloud-auth-tab${mode === 'login' ? ' is-active' : ''}`}
              onClick={() => setMode('login')}
              disabled={busy !== null}
            >
              <LogIn size={14} />
              登录已有账号
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`cloud-auth-tab${mode === 'register' ? ' is-active' : ''}`}
              onClick={() => setMode('register')}
              disabled={busy !== null}
            >
              <UserPlus size={14} />
              注册新账号
            </button>
          </div>

          <div className="form-grid">
            <label className="field field-wide">
              <span className="label">同步服务器地址</span>
              <input
                className="input"
                type="url"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                placeholder="http://127.0.0.1:8787"
                autoComplete="off"
                spellCheck={false}
                disabled={busy !== null}
              />
              <span className="hint">
                填写本机或你部署的 DDL 后台地址，例如 http://127.0.0.1:8787。只支持 http:// 或 https://。
              </span>
            </label>
            <label className="field">
              <span className="label">用户名</span>
              <input
                className="input"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="3~32 位字母、数字或 . _ - @"
                autoComplete="username"
                disabled={busy !== null}
              />
            </label>
            <label className="field">
              <span className="label">密码</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={mode === 'register' ? '至少 8 个字符' : '请输入密码'}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                disabled={busy !== null}
              />
            </label>
            {mode === 'register' ? (
              <label className="field field-wide">
                <span className="label">昵称（可选）</span>
                <input
                  className="input"
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="不填则使用用户名"
                  autoComplete="nickname"
                  disabled={busy !== null}
                />
              </label>
            ) : null}
          </div>

          <div className="cloud-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleAuth()}
              disabled={busy !== null}
            >
              {mode === 'login' ? <LogIn size={15} /> : <UserPlus size={15} />}
              {busy === 'auth'
                ? mode === 'login'
                  ? '登录并同步中…'
                  : '注册并同步中…'
                : mode === 'login'
                  ? '登录并同步'
                  : '注册并同步'}
            </button>
          </div>

          <ul className="data-notes cloud-notes">
            <li>注册后会自动把本机数据上传到云端；在另一台电脑上登录同一账号会自动下载。</li>
            <li>本机与云端都有未合并的修改时，同步会暂停并让你选择以哪边为准，不会自动合并。</li>
            <li>本机 API Key 和提醒开关不会上传；账号密码由桌面端本项目注册，管理员可在后台管理账号。</li>
          </ul>
        </div>
      )}

      {pendingResolution ? (
        <ConfirmDialog
          title={pendingResolution === 'pull-remote' ? '用云端覆盖本机？' : '用本机覆盖云端？'}
          description={
            pendingResolution === 'pull-remote'
              ? '本机当前的课程、任务、子任务、通知与基础设置会被云端快照替换；本机 API Key 和提醒设置会保留。此操作不会删除云端数据。'
              : '云端当前快照会被本机数据替换，其他电脑下次同步会收到这份数据；云端旧快照不会保留。'
          }
          confirmLabel={pendingResolution === 'pull-remote' ? '下载云端数据' : '上传本机数据'}
          busy={busy === 'resolve'}
          onCancel={() => {
            if (busy !== 'resolve') setPendingResolution(null)
          }}
          onConfirm={() => void handleResolve()}
        />
      ) : null}
    </section>
  )
}
