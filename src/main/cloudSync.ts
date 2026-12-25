import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parseBackupJson } from '../shared/backup'
import type {
  BackupData,
  CloudConflictInfo,
  CloudConflictStrategy,
  CloudEvent,
  CloudLoginInput,
  CloudRegisterInput,
  CloudState,
  CloudSyncKind,
  CloudSyncReason,
  CloudSyncResult
} from '../shared/types'

export const DEFAULT_CLOUD_SERVER_URL = 'http://127.0.0.1:8787'
const REQUEST_TIMEOUT_MS = 15_000
const AUTO_SYNC_INTERVAL_MS = 30_000
const AUTO_SYNC_FIRST_DELAY_MS = 4_000
const RESULT_KINDS: CloudSyncKind[] = ['pushed', 'pulled', 'up-to-date', 'conflict', 'error']

export interface CloudDataStore {
  exportBackup(): BackupData
  importBackup(data: BackupData): unknown
}

export interface CloudSyncManagerOptions {
  configPath: string
  store: CloudDataStore
  deviceName: string
  platform: string
  onEvent?: (event: CloudEvent) => void
}

interface CloudConfigFile {
  serverUrl: string
  token: string | null
  username: string | null
  displayName: string | null
  deviceId: string
  baseRevision: number
  baseHash: string | null
  autoSync: boolean
  lastSyncAt: string | null
  lastMessage: string | null
  lastResultKind: CloudSyncKind | null
  needsResolution: boolean
}

interface AuthUser {
  id: number
  username: string
  displayName: string
  role: string
  disabled: boolean
}

interface AuthResponse {
  token: string
  expiresAt: string
  user: AuthUser
  device?: {
    id?: number
    clientDeviceId: string
    name: string
    platform: string
  }
}

interface SyncStatusResponse {
  revision: number
  updatedAt: string | null
  sha256: string | null
}

interface SyncPullResponse extends SyncStatusResponse {
  data: unknown | null
}

interface SyncPushResponse {
  revision: number
  updatedAt: string
  sha256?: string
  summary?: {
    taskCount: number
    doneCount: number
    courseCount: number
    noticeCount: number
  }
}

interface SyncParsedPull {
  revision: number
  updatedAt: string | null
  data: BackupData | null
}

class CloudHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'CloudHttpError'
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function defaultConfig(): CloudConfigFile {
  return {
    serverUrl: DEFAULT_CLOUD_SERVER_URL,
    token: null,
    username: null,
    displayName: null,
    deviceId: '',
    baseRevision: 0,
    baseHash: null,
    autoSync: true,
    lastSyncAt: null,
    lastMessage: null,
    lastResultKind: null,
    needsResolution: false
  }
}

function normalizeServerUrl(raw: string): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('服务器地址格式不正确，例如 http://127.0.0.1:8787')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('服务器地址需要以 http:// 或 https:// 开头')
  }
  if (url.username || url.password) {
    throw new Error('服务器地址不能包含用户名或密码')
  }
  if (url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('服务器地址只填写协议、主机和端口，例如 http://127.0.0.1:8787')
  }
  return url.origin.replace(/\/+$/, '')
}

function describeError(error: unknown): string {
  if (error instanceof CloudHttpError) return error.message
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      return '连接同步服务器超时，请检查服务器地址或网络。'
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket/i.test(error.message)) {
      return '无法连接同步服务器，请确认服务器已启动且地址可访问。'
    }
    if (error.message) return error.message
  }
  return '同步失败，请稍后重试。'
}

function taskCountOf(data: BackupData): number {
  return data.tasks.length
}

function hasContent(data: BackupData): boolean {
  return data.tasks.length > 0 || data.courses.length > 0 || data.notices.length > 0
}

function canonicalBackup(data: BackupData): unknown {
  const normalizedCourses = data.courses
    .map((course) => ({
      name: course.name,
      teacher: course.teacher ?? null,
      color: course.color,
      archived: course.archived,
      created_at: course.created_at
    }))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))

  const normalizedNotices = data.notices.map((notice) => ({
    raw_text: notice.raw_text,
    parsed_json: notice.parsed_json,
    parse_status: notice.parse_status,
    model: notice.model,
    error_message: notice.error_message,
    created_at: notice.created_at
  }))

  const normalizedTasks = data.tasks
    .map((task) => {
      const base = {
        title: task.title,
        courseName: task.courseName,
        due_at: task.due_at,
        has_time: task.has_time,
        priority: task.priority,
        status: task.status,
        deliverables: task.deliverables,
        note: task.note,
        created_at: task.created_at,
        updated_at: task.updated_at,
        noticeIndex: task.noticeIndex,
        subtasks: task.subtasks.map((subtask) => ({
          title: subtask.title,
          est_minutes: subtask.est_minutes,
          done: subtask.done,
          order_no: subtask.order_no
        }))
      }
      if (task.repeat_target === null || task.repeat_target === undefined) {
        // 普通任务不加入周期字段，保持升级前后云同步哈希兼容。
        return base
      }
      return {
        ...base,
        repeat_target: task.repeat_target,
        repeat_remind_time: task.repeat_remind_time ?? null,
        repeat_checkins: [...(task.repeat_checkins ?? [])].sort()
      }
    })
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))

  return {
    courses: normalizedCourses,
    notices: normalizedNotices,
    tasks: normalizedTasks,
    settings: {
      apiBase: data.settings.apiBase,
      model: data.settings.model,
      dailyMinutes: data.settings.dailyMinutes
    }
  }
}

function hashBackup(data: BackupData): string {
  return createHash('sha256').update(JSON.stringify(canonicalBackup(data))).digest('hex')
}

function parseRemoteBackup(data: unknown): BackupData {
  if (data === null || data === undefined || typeof data !== 'object') {
    throw new Error('云端没有可用的数据快照。')
  }
  const parsed = parseBackupJson(JSON.stringify(data))
  if (!parsed.ok) {
    throw new Error(`云端快照格式不正确：${parsed.errors[0] ?? '未知错误'}`)
  }
  return parsed.data
}

export class CloudSyncManager {
  private config: CloudConfigFile
  private readonly configPath: string
  private readonly store: CloudDataStore
  private readonly deviceName: string
  private readonly platform: string
  private readonly onEvent?: (event: CloudEvent) => void
  private syncing = false
  private autoTimer: ReturnType<typeof setInterval> | null = null
  private firstAutoTimer: ReturnType<typeof setTimeout> | null = null
  private lastAutoEventKey: string | null = null

  constructor(options: CloudSyncManagerOptions) {
    this.configPath = options.configPath
    this.store = options.store
    this.deviceName = options.deviceName || '未命名设备'
    this.platform = options.platform || 'unknown'
    this.onEvent = options.onEvent
    this.config = this.loadConfig()
  }

  getState(): CloudState {
    return {
      serverUrl: this.config.serverUrl,
      loggedIn: Boolean(this.config.token && this.config.username),
      username: this.config.username,
      displayName: this.config.displayName,
      deviceName: this.deviceName,
      autoSync: this.config.autoSync,
      baseRevision: this.config.baseRevision,
      lastSyncAt: this.config.lastSyncAt,
      lastMessage: this.config.lastMessage,
      lastResultKind: this.config.lastResultKind,
      needsResolution: this.config.needsResolution
    }
  }

  setAutoSync(enabled: boolean): CloudState {
    this.config.autoSync = Boolean(enabled)
    this.saveConfig()
    return this.getState()
  }

  startAutoSync(): void {
    if (!this.autoTimer) {
      this.autoTimer = setInterval(() => {
        void this.runAutoSync()
      }, AUTO_SYNC_INTERVAL_MS)
      this.autoTimer.unref?.()
    }
    if (!this.firstAutoTimer) {
      this.firstAutoTimer = setTimeout(() => {
        this.firstAutoTimer = null
        void this.runAutoSync()
      }, AUTO_SYNC_FIRST_DELAY_MS)
      this.firstAutoTimer.unref?.()
    }
  }

  dispose(): void {
    if (this.autoTimer) clearInterval(this.autoTimer)
    if (this.firstAutoTimer) clearTimeout(this.firstAutoTimer)
    this.autoTimer = null
    this.firstAutoTimer = null
  }

  async login(input: CloudLoginInput): Promise<CloudSyncResult> {
    try {
      const serverUrl = normalizeServerUrl(input.serverUrl)
      const username = String(input.username ?? '').trim()
      const password = String(input.password ?? '')
      if (!username || !password) throw new Error('请填写用户名和密码。')
      const previous = {
        serverUrl: this.config.serverUrl,
        username: this.config.username,
        token: this.config.token
      }
      const deviceId = this.ensureDeviceId()
      const auth = await this.request<AuthResponse>('POST', '/api/auth/login', serverUrl, {
        body: {
          username,
          password,
          deviceId,
          deviceName: this.deviceName,
          platform: this.platform
        }
      })
      const sameAccount = Boolean(
        previous.token &&
          previous.username &&
          previous.serverUrl === serverUrl &&
          previous.username.toLowerCase() === auth.user.username.toLowerCase()
      )
      this.config.serverUrl = serverUrl
      this.config.token = auth.token
      this.config.username = auth.user.username
      this.config.displayName = auth.user.displayName
      this.config.deviceId = deviceId
      if (!sameAccount) {
        this.config.baseRevision = 0
        this.config.baseHash = null
      }
      this.config.needsResolution = false
      this.saveConfig()
      return await this.syncNowInternal('auth', '登录成功')
    } catch (error) {
      return this.authFailure(describeError(error))
    }
  }

  async register(input: CloudRegisterInput): Promise<CloudSyncResult> {
    try {
      const serverUrl = normalizeServerUrl(input.serverUrl)
      const username = String(input.username ?? '').trim()
      const password = String(input.password ?? '')
      if (!username || !password) throw new Error('请填写用户名和密码。')
      const deviceId = this.ensureDeviceId()
      const displayName = String(input.displayName ?? '').trim()
      const auth = await this.request<AuthResponse>('POST', '/api/auth/register', serverUrl, {
        body: {
          username,
          password,
          ...(displayName ? { displayName } : {}),
          deviceId,
          deviceName: this.deviceName,
          platform: this.platform
        }
      })
      this.config.serverUrl = serverUrl
      this.config.token = auth.token
      this.config.username = auth.user.username
      this.config.displayName = auth.user.displayName
      this.config.deviceId = deviceId
      this.config.baseRevision = 0
      this.config.baseHash = null
      this.config.needsResolution = false
      this.saveConfig()
      return await this.syncNowInternal('auth', '账号创建成功')
    } catch (error) {
      return this.authFailure(describeError(error))
    }
  }

  async logout(): Promise<CloudState> {
    const token = this.config.token
    const serverUrl = this.config.serverUrl
    if (token) {
      try {
        await this.request('POST', '/api/auth/logout', serverUrl, { token })
      } catch {
        // 退出登录以清理本机会话为主；服务器不可达时仍然退出。
      }
    }
    this.clearAuth()
    this.config.lastSyncAt = null
    this.config.lastMessage = null
    this.config.lastResultKind = null
    this.saveConfig()
    return this.getState()
  }

  async syncNow(): Promise<CloudSyncResult> {
    return this.syncNowInternal('manual')
  }

  async resolveConflict(strategy: CloudConflictStrategy): Promise<CloudSyncResult> {
    if (!this.isLoggedIn()) return this.authFailure('请先登录云同步账号。')
    if (this.syncing) return this.busyResult()
    this.syncing = true
    try {
      if (strategy === 'pull-remote') {
        const remote = await this.pullRemote(this.config.token!, this.config.serverUrl)
        if (!remote.data) throw new Error('云端还没有可用的数据快照，无法用云端覆盖本机。')
        this.store.importBackup(remote.data)
        this.config.baseRevision = remote.revision
        this.config.baseHash = hashBackup(this.store.exportBackup())
        this.config.needsResolution = false
        return this.makeResult('pulled', '已用云端数据覆盖本机。', 'manual')
      }
      const local = this.store.exportBackup()
      const status = await this.getStatus(this.config.token!, this.config.serverUrl)
      let pushed: SyncPushResponse
      try {
        pushed = await this.pushSnapshot(this.config.token!, this.config.serverUrl, status.revision, local)
      } catch (error) {
        if (error instanceof CloudHttpError && error.code === 'sync_conflict') {
          const info = await this.conflictInfoBestEffort(local, status.revision, status.updatedAt)
          return this.makeResult(
            'conflict',
            '云端刚被其他设备更新，请重新决定以哪边为准。',
            'manual',
            undefined,
            info
          )
        }
        throw error
      }
      this.config.baseRevision = pushed.revision
      this.config.baseHash = hashBackup(local)
      this.config.needsResolution = false
      return this.makeResult('pushed', `已用本机数据覆盖云端（第 ${pushed.revision} 版）。`, 'manual')
    } catch (error) {
      if (error instanceof CloudHttpError && error.status === 401) {
        this.clearAuth()
        return this.makeResult('error', '登录已失效，请重新登录。', 'manual')
      }
      return this.makeResult('error', describeError(error), 'manual')
    } finally {
      this.syncing = false
    }
  }

  private async runAutoSync(): Promise<void> {
    if (
      !this.isLoggedIn() ||
      !this.config.autoSync ||
      this.config.needsResolution ||
      this.syncing
    ) {
      return
    }
    const result = await this.syncNowInternal('auto')
    if (result.kind === 'up-to-date') {
      this.lastAutoEventKey = null
      return
    }
    const key = `${result.kind}:${result.message}`
    if (result.kind === 'error' && this.lastAutoEventKey === key) return
    this.lastAutoEventKey = key
    this.onEvent?.({
      kind: result.kind,
      message: result.message,
      dataChanged: result.kind === 'pulled',
      source: 'auto'
    })
  }

  private async syncNowInternal(
    reason: CloudSyncReason,
    authPrefix?: string
  ): Promise<CloudSyncResult> {
    if (!this.isLoggedIn()) {
      return this.authFailure('请先登录云同步账号。')
    }
    if (this.syncing) return this.busyResult()
    this.syncing = true
    try {
      const token = this.config.token!
      const status = await this.getStatus(token, this.config.serverUrl)
      const local = this.store.exportBackup()
      const localHash = hashBackup(local)
      const localHasData = hasContent(local)
      const localTaskCount = taskCountOf(local)

      if (status.revision === 0) {
        const pushed = await this.pushSnapshot(token, this.config.serverUrl, 0, local)
        this.config.baseRevision = pushed.revision
        this.config.baseHash = localHash
        return this.makeResult(
          'pushed',
          `已把本机数据上传到云端（第 ${pushed.revision} 版）。`,
          reason,
          authPrefix
        )
      }

      if (this.config.baseHash === null) {
        const remote = await this.pullRemote(token, this.config.serverUrl)
        if (!remote.data) {
          throw new Error('云端没有可用的数据快照，请稍后重试。')
        }
        const remoteHash = hashBackup(remote.data)
        if (remoteHash === localHash) {
          this.config.baseRevision = remote.revision
          this.config.baseHash = localHash
          return this.makeResult('up-to-date', '云端与本机数据已一致。', reason, authPrefix)
        }
        if (!localHasData) {
          this.store.importBackup(remote.data)
          this.config.baseRevision = remote.revision
          this.config.baseHash = hashBackup(this.store.exportBackup())
          return this.makeResult(
            'pulled',
            `已从云端下载数据（第 ${remote.revision} 版）。`,
            reason,
            authPrefix
          )
        }
        const conflict = this.buildConflictInfo({
          serverRevision: status.revision,
          serverUpdatedAt: status.updatedAt,
          serverTaskCount: taskCountOf(remote.data),
          serverHasData: true,
          localTaskCount,
          localHasData
        })
        return this.makeResult(
          'conflict',
          '本机与云端都有数据，请选择以云端为准或以本机为准。',
          reason,
          authPrefix,
          conflict
        )
      }

      if (status.revision < this.config.baseRevision) {
        const info = await this.conflictInfoBestEffort(local, status.revision, status.updatedAt)
        return this.makeResult(
          'conflict',
          '云端版本与上次同步记录不一致，请选择以云端为准或以本机为准。',
          reason,
          authPrefix,
          info
        )
      }

      if (status.revision > this.config.baseRevision) {
        if (localHash === this.config.baseHash) {
          const remote = await this.pullRemote(token, this.config.serverUrl)
          if (!remote.data) throw new Error('云端没有可用的数据快照，请稍后重试。')
          this.store.importBackup(remote.data)
          this.config.baseRevision = remote.revision
          this.config.baseHash = hashBackup(this.store.exportBackup())
          return this.makeResult(
            'pulled',
            `已从云端下载数据（第 ${remote.revision} 版）。`,
            reason,
            authPrefix
          )
        }
        const info = await this.conflictInfoBestEffort(local, status.revision, status.updatedAt)
        return this.makeResult(
          'conflict',
          '云端有新的同步版本，本机也有未同步修改，请选择以云端为准或以本机为准。',
          reason,
          authPrefix,
          info
        )
      }

      if (localHash === this.config.baseHash) {
        return this.makeResult('up-to-date', '本机没有新的修改，云端也没有更新。', reason, authPrefix)
      }

      const pushed = await this.pushSnapshot(
        token,
        this.config.serverUrl,
        status.revision,
        local
      )
      this.config.baseRevision = pushed.revision
      this.config.baseHash = localHash
      return this.makeResult(
        'pushed',
        `已把本机修改上传到云端（第 ${pushed.revision} 版）。`,
        reason,
        authPrefix
      )
    } catch (error) {
      if (error instanceof CloudHttpError && error.status === 401) {
        this.clearAuth()
        return this.makeResult('error', '登录已失效，请重新登录。', reason, authPrefix)
      }
      if (error instanceof CloudHttpError && error.code === 'sync_conflict') {
        const local = this.store.exportBackup()
        const status = await this.getStatusBestEffort(this.config.serverUrl)
        const info = await this.conflictInfoBestEffort(
          local,
          status?.revision ?? this.config.baseRevision,
          status?.updatedAt ?? null
        )
        return this.makeResult(
          'conflict',
          '云端在同步过程中被另一台设备更新了，请重新选择以哪边为准。',
          reason,
          authPrefix,
          info
        )
      }
      return this.makeResult('error', describeError(error), reason, authPrefix)
    } finally {
      this.syncing = false
    }
  }

  private makeResult(
    kind: CloudSyncKind,
    coreMessage: string,
    reason: CloudSyncReason,
    authPrefix?: string,
    conflict?: CloudConflictInfo
  ): CloudSyncResult {
    let message = coreMessage
    if (authPrefix) {
      if (kind === 'error') message = `${authPrefix}，但同步失败：${coreMessage}`
      else if (kind === 'conflict') message = `${authPrefix}，但${coreMessage}`
      else message = `${authPrefix}，${coreMessage}`
    }
    this.config.lastResultKind = kind
    this.config.lastMessage = message
    if (kind === 'conflict') {
      this.config.needsResolution = true
    } else if (kind === 'pushed' || kind === 'pulled' || kind === 'up-to-date') {
      this.config.needsResolution = false
      this.config.lastSyncAt = nowIso()
    }
    if (!(reason === 'auto' && kind === 'up-to-date')) this.saveConfig()
    const result: CloudSyncResult = { kind, message, state: this.getState() }
    if (conflict) result.conflict = conflict
    return result
  }

  private authFailure(message: string): CloudSyncResult {
    return { kind: 'error', message, state: this.getState() }
  }

  private busyResult(): CloudSyncResult {
    return { kind: 'error', message: '正在同步，请稍候。', state: this.getState() }
  }

  private buildConflictInfo(input: {
    serverRevision: number
    serverUpdatedAt: string | null
    serverTaskCount: number
    serverHasData: boolean
    localTaskCount: number
    localHasData: boolean
  }): CloudConflictInfo {
    return {
      serverRevision: input.serverRevision,
      serverUpdatedAt: input.serverUpdatedAt,
      serverTaskCount: input.serverTaskCount,
      serverHasData: input.serverHasData,
      localTaskCount: input.localTaskCount,
      localHasData: input.localHasData
    }
  }

  private async conflictInfoBestEffort(
    local: BackupData,
    serverRevision: number,
    serverUpdatedAt: string | null
  ): Promise<CloudConflictInfo> {
    let serverTaskCount = 0
    let serverHasData = false
    try {
      const remote = await this.pullRemote(this.config.token!, this.config.serverUrl)
      serverHasData = Boolean(remote.data)
      serverTaskCount = remote.data ? taskCountOf(remote.data) : 0
    } catch {
      serverHasData = serverRevision > 0
    }
    return this.buildConflictInfo({
      serverRevision,
      serverUpdatedAt,
      serverTaskCount,
      serverHasData,
      localTaskCount: taskCountOf(local),
      localHasData: hasContent(local)
    })
  }

  private async getStatus(token: string, serverUrl: string): Promise<SyncStatusResponse> {
    return this.request<SyncStatusResponse>('GET', '/api/sync/status', serverUrl, { token })
  }

  private async getStatusBestEffort(serverUrl: string): Promise<SyncStatusResponse | null> {
    try {
      return await this.getStatus(this.config.token ?? '', serverUrl)
    } catch {
      return null
    }
  }

  private async pullRemote(token: string, serverUrl: string): Promise<SyncParsedPull> {
    const remote = await this.request<SyncPullResponse>('GET', '/api/sync/pull', serverUrl, { token })
    const data = remote.data === null ? null : parseRemoteBackup(remote.data)
    return { revision: remote.revision, updatedAt: remote.updatedAt, data }
  }

  private async pushSnapshot(
    token: string,
    serverUrl: string,
    baseRevision: number,
    data: BackupData
  ): Promise<SyncPushResponse> {
    return this.request<SyncPushResponse>('POST', '/api/sync/push', serverUrl, {
      token,
      body: { baseRevision, data }
    })
  }

  private async request<T>(
    method: 'GET' | 'POST',
    apiPath: string,
    serverUrl: string,
    options: { token?: string; body?: unknown } = {}
  ): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const headers: Record<string, string> = {}
      if (options.body !== undefined) headers['Content-Type'] = 'application/json'
      if (options.token) headers.Authorization = `Bearer ${options.token}`
      const response = await fetch(`${serverUrl}${apiPath}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      })
      const text = await response.text()
      let payload: unknown = null
      if (text) {
        try {
          payload = JSON.parse(text)
        } catch {
          payload = null
        }
      }
      if (!response.ok) {
        const record = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
        const errorRecord =
          record?.error !== null && typeof record?.error === 'object'
            ? (record.error as Record<string, unknown>)
            : null
        const code = typeof errorRecord?.code === 'string' ? errorRecord.code : 'http_error'
        const message =
          typeof errorRecord?.message === 'string'
            ? errorRecord.message
            : `同步服务器返回错误（HTTP ${response.status}）`
        throw new CloudHttpError(response.status, code, message)
      }
      return payload as T
    } finally {
      clearTimeout(timer)
    }
  }

  private isLoggedIn(): boolean {
    return Boolean(this.config.token && this.config.username)
  }

  private ensureDeviceId(): string {
    if (!this.config.deviceId) this.config.deviceId = randomUUID()
    return this.config.deviceId
  }

  private clearAuth(): void {
    this.config.token = null
    this.config.username = null
    this.config.displayName = null
    this.config.baseRevision = 0
    this.config.baseHash = null
    this.config.needsResolution = false
  }

  private loadConfig(): CloudConfigFile {
    const base = defaultConfig()
    if (!this.configPath) return base
    let parsed: unknown
    try {
      parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'))
    } catch {
      return base
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return base
    const raw = parsed as Record<string, unknown>
    if (typeof raw.serverUrl === 'string' && raw.serverUrl) base.serverUrl = raw.serverUrl
    if (typeof raw.token === 'string' || raw.token === null) base.token = raw.token
    if (typeof raw.username === 'string' || raw.username === null) base.username = raw.username
    if (typeof raw.displayName === 'string' || raw.displayName === null) {
      base.displayName = raw.displayName
    }
    if (typeof raw.deviceId === 'string') base.deviceId = raw.deviceId
    if (typeof raw.baseRevision === 'number' && Number.isInteger(raw.baseRevision)) {
      base.baseRevision = Math.max(0, raw.baseRevision)
    }
    if (typeof raw.baseHash === 'string' || raw.baseHash === null) base.baseHash = raw.baseHash
    if (typeof raw.autoSync === 'boolean') base.autoSync = raw.autoSync
    if (typeof raw.lastSyncAt === 'string' || raw.lastSyncAt === null) base.lastSyncAt = raw.lastSyncAt
    if (typeof raw.lastMessage === 'string' || raw.lastMessage === null) {
      base.lastMessage = raw.lastMessage
    }
    if (
      typeof raw.lastResultKind === 'string' &&
      RESULT_KINDS.includes(raw.lastResultKind as CloudSyncKind)
    ) {
      base.lastResultKind = raw.lastResultKind as CloudSyncKind
    }
    if (typeof raw.needsResolution === 'boolean') base.needsResolution = raw.needsResolution
    return base
  }

  private saveConfig(): void {
    if (!this.configPath) return
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), {
        encoding: 'utf-8',
        mode: 0o600
      })
    } catch (error) {
      // 同步配置写不进去时，至少不要把已经成功的登录或同步在内存里回滚。
      console.error('[cloud-sync] 无法写入云同步配置：', error)
    }
  }
}
