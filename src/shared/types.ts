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
  key: string
  taskId: number
  title: string
  courseName: string | null
  dueAt: string
  minutesLeft: number
  overdue: boolean
}

export interface ReminderTestResult {
  ok: boolean
  supported: boolean
}

/** 传给独立悬浮提醒窗口的数据。 */
export interface ReminderToastPayload {
  reminder: DeadlineReminder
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
