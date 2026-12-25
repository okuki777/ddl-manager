export type Priority = 'high' | 'medium' | 'low'
export type TaskStatus = 'todo' | 'doing' | 'done'
export type ParseStatus = 'ok' | 'partial' | 'failed'

export interface Course {
  id: number
  name: string
  teacher: string | null
  color: string
  archived: number
  created_at: string
}

export interface Subtask {
  id: number
  task_id: number
  title: string
  est_minutes: number | null
  done: number
  order_no: number
}

export interface Task {
  id: number
  course_id: number | null
  notice_id: number | null
  title: string
  due_at: string | null
  has_time: number
  priority: Priority
  status: TaskStatus
  deliverables: string[]
  note: string | null
  created_at: string
  updated_at: string
  course_name: string | null
  course_color: string | null
  /** 周期任务的目标打卡次数；null 表示普通截止任务。 */
  repeat_target: number | null
  /** 每天提醒的时间（HH:mm）；非周期任务为 null。 */
  repeat_remind_time: string | null
  /** 已完成的周期打卡次数。 */
  repeat_done: number
  /** 最近一次打卡的本地日期（YYYY-MM-DD）。 */
  repeat_last_checkin_date: string | null
}

export interface TaskWithSubtasks extends Task {
  subtasks: Subtask[]
}

export interface Notice {
  id: number
  raw_text: string
  parsed_json: string | null
  parse_status: ParseStatus
  model: string | null
  error_message: string | null
  created_at: string
}

export interface SubtaskInput {
  title: string
  est_minutes: number | null
  done?: boolean
}

export interface TaskInput {
  title: string
  courseName: string
  dueAt: string | null
  hasTime: boolean
  priority: Priority
  status: TaskStatus
  note: string | null
  deliverables: string[]
  subtasks: SubtaskInput[]
  noticeId?: number | null
  /** 设置后成为周期打卡任务；每天最多打卡一次，达到次数自动完成。 */
  repeatTarget?: number | null
  /** 每日提醒时间（HH:mm）；未设置时默认 20:00。 */
  repeatRemindTime?: string | null
}

export interface ParsedNotice {
  title: string
  course_name: string | null
  due_at: string | null
  has_time: boolean
  date_evidence: string | null
  confidence: number
  deliverables: string[]
  subtasks: { title: string; est_minutes: number }[]
  missing_fields: string[]
  notes: string | null
  /** 例如“完成15次校园跑”识别出的目标次数；普通任务为 null。 */
  repeat_target: number | null
}

export interface ParseNoticeResult {
  noticeId?: number
  ok: boolean
  data?: ParsedNotice
  error?: {
    kind: 'config' | 'network' | 'parse' | 'unknown'
    message: string
  }
}

export interface AppInfo {
  version: string
  dbPath: string
}

export interface SettingsView {
  apiBase: string
  model: string
  apiKeySet: boolean
  apiKeyLast4: string | null
  dailyMinutes: number
  remindersEnabled: boolean
  reminderLeadMinutes: number
  autoStart: boolean
}

export interface SettingsInput {
  apiBase?: string
  model?: string
  apiKey?: string
  dailyMinutes?: number
  remindersEnabled?: boolean
  reminderLeadMinutes?: number
  autoStart?: boolean
}

export interface DeadlineReminder {
  kind: 'deadline'
  key: string
  taskId: number
  title: string
  courseName: string | null
  dueAt: string
  minutesLeft: number
  overdue: boolean
}

/** 周期任务的每日打卡提醒。 */
export interface RepeatReminder {
  kind: 'repeat'
  key: string
  taskId: number
  title: string
  courseName: string | null
  dueAt: string | null
  overdue: boolean
  repeatDone: number
  repeatTarget: number
  reminderTime: string
  date: string
}

export type ReminderItem = DeadlineReminder | RepeatReminder

export interface ReminderTestResult {
  ok: boolean
  supported: boolean
}

/** 传给独立悬浮提醒窗口的数据。 */
export interface ReminderToastPayload {
  reminder: ReminderItem
  pendingCount: number
  durationMs: number
}

export type ToastAction = 'view' | 'dismiss'

export type NoteAction = 'restore' | 'hide'

export interface BackupCourse {
  name: string
  teacher: string | null
  color: string
  archived: number
  created_at: string
}

export interface BackupNotice {
  raw_text: string
  parsed_json: string | null
  parse_status: ParseStatus
  model: string | null
  error_message: string | null
  created_at: string
}

export interface BackupSubtask {
  title: string
  est_minutes: number | null
  done: number
  order_no: number
}

export interface BackupTask {
  title: string
  courseName: string | null
  due_at: string | null
  has_time: number
  priority: Priority
  status: TaskStatus
  deliverables: string[]
  note: string | null
  created_at: string
  updated_at: string
  noticeIndex: number | null
  subtasks: BackupSubtask[]
  /** v0.7 新增；旧备份没有这些字段时按普通任务处理。 */
  repeat_target?: number | null
  repeat_remind_time?: string | null
  repeat_checkins?: string[]
}

export interface BackupSettings {
  apiBase: string
  model: string
  dailyMinutes: number
}

/** 导出的 JSON 备份。API Key 不会出现在备份中。 */
export interface BackupData {
  format: 'ddl-manager-backup'
  version: 1
  exportedAt: string
  courses: BackupCourse[]
  notices: BackupNotice[]
  tasks: BackupTask[]
  settings: BackupSettings
}

export interface ExportDataResult {
  ok: boolean
  cancelled?: boolean
  filePath?: string
  message?: string
}

export interface ImportDataResult {
  ok: boolean
  cancelled?: boolean
  message?: string
  imported?: { courses: number; tasks: number; notices: number }
}

/** 云同步结果类型；conflict 表示本机和云端都有尚未合并的修改。 */
export type CloudSyncKind = 'pushed' | 'pulled' | 'up-to-date' | 'conflict' | 'error'

export type CloudEventSource = 'auto' | 'auth'

export interface CloudState {
  serverUrl: string
  loggedIn: boolean
  username: string | null
  displayName: string | null
  deviceName: string
  autoSync: boolean
  baseRevision: number
  lastSyncAt: string | null
  lastMessage: string | null
  lastResultKind: CloudSyncKind | null
  needsResolution: boolean
}

export interface CloudConflictInfo {
  serverRevision: number
  serverUpdatedAt: string | null
  localTaskCount: number
  serverTaskCount: number
  localHasData: boolean
  serverHasData: boolean
}

export interface CloudSyncResult {
  kind: CloudSyncKind
  message: string
  state: CloudState
  conflict?: CloudConflictInfo
}

export interface CloudEvent {
  kind: CloudSyncKind
  message: string
  dataChanged: boolean
  source: CloudEventSource
}

export interface CloudLoginInput {
  serverUrl: string
  username: string
  password: string
}

export interface CloudRegisterInput extends CloudLoginInput {
  displayName?: string
}

export type CloudConflictStrategy = 'pull-remote' | 'push-local'

export type CloudSyncReason = 'manual' | 'auto' | 'auth'
