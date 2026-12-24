import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import dayjs from 'dayjs'
import { DUE_FORMAT } from '../shared/logic'
import type {
  BackupCourse,
  BackupData,
  BackupNotice,
  BackupTask,
  Course,
  Notice,
  ParseStatus,
  Priority,
  SettingsInput,
  SettingsView,
  Subtask,
  SubtaskInput,
  Task,
  TaskInput,
  TaskStatus,
  TaskWithSubtasks
} from '../shared/types'

export type AppDatabase = Database.Database

const COLORS = ['#5B5BF5', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#14B8A6']

const DEFAULT_API_BASE = 'https://api.deepseek.com'
const DEFAULT_MODEL = 'deepseek-chat'
const DEFAULT_DAILY_MINUTES = 120
const DEFAULT_REMINDER_LEAD_MINUTES = 60
const MIN_REMINDER_LEAD_MINUTES = 5
const MAX_REMINDER_LEAD_MINUTES = 4320

export interface CourseInput {
  id?: number
  name: string
  teacher?: string | null
  color?: string | null
  archived?: boolean
}

export interface NoticeInput {
  rawText: string
  parsedJson: string | null
  parseStatus: ParseStatus
  model: string | null
  errorMessage: string | null
}

export interface ModelConfig {
  apiBase: string
  model: string
  apiKey: string
}

export interface DbService {
  listCourses(): Course[]
  saveCourse(input: CourseInput): Course
  listTasks(): TaskWithSubtasks[]
  getTask(id: number): TaskWithSubtasks | null
  createTask(input: TaskInput): TaskWithSubtasks
  updateTask(id: number, input: TaskInput): TaskWithSubtasks
  deleteTask(id: number): void
  setTaskStatus(id: number, status: TaskStatus): void
  setSubtaskDone(id: number, done: boolean): void
  loadSampleData(): { ok: boolean; message?: string }
  getSetting(key: string, fallback: string): string
  setSetting(key: string, value: string): void
  createNotice(input: NoticeInput): number
  getNotice(id: number): Notice | null
  getModelConfig(): ModelConfig
  getSettingsView(): SettingsView
  saveSettings(input: SettingsInput): SettingsView
  hasReminderFired(key: string): boolean
  logReminder(key: string, taskId: number): void
  exportBackup(): BackupData
  importBackup(data: BackupData): { courses: number; tasks: number; notices: number }
  clearAllData(): void
}

interface TaskRow {
  id: number
  course_id: number | null
  notice_id: number | null
  title: string
  due_at: string | null
  has_time: number
  priority: Priority
  status: TaskStatus
  deliverables: string
  note: string | null
  created_at: string
  updated_at: string
  course_name: string | null
  course_color: string | null
}

const TASK_SELECT = `
  SELECT t.id, t.course_id, t.notice_id, t.title, t.due_at, t.has_time,
         t.priority, t.status, t.deliverables, t.note, t.created_at, t.updated_at,
         c.name AS course_name, c.color AS course_color
  FROM tasks t
  LEFT JOIN courses c ON c.id = t.course_id
`

function nowText(): string {
  return dayjs().format('YYYY-MM-DDTHH:mm:ss')
}

function normalizeMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const minutes = Math.round(value)
  if (minutes <= 0) return null
  return Math.min(Math.max(minutes, 1), 1440)
}

function normalizeDeliverables(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
}

function normalizePriority(value: unknown): Priority {
  return value === 'high' || value === 'low' || value === 'medium' ? value : 'medium'
}

function normalizeStatus(value: unknown): TaskStatus {
  return value === 'todo' || value === 'doing' || value === 'done' ? value : 'todo'
}

function parseDeliverables(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return normalizeDeliverables(parsed)
  } catch {
    return []
  }
}

function mapTask(row: TaskRow): Task {
  return {
    ...row,
    deliverables: parseDeliverables(row.deliverables)
  }
}

export function openDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

function migrate(db: AppDatabase): void {
  const version = db.pragma('user_version', { simple: true }) as number
  if (version < 1) {
    const apply = db.transaction(() => {
    db.exec(`
      CREATE TABLE courses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        teacher TEXT,
        color TEXT NOT NULL DEFAULT '#5B5BF5',
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE notices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        raw_text TEXT NOT NULL,
        parsed_json TEXT,
        parse_status TEXT NOT NULL DEFAULT 'failed',
        model TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
        notice_id INTEGER REFERENCES notices(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        due_at TEXT,
        has_time INTEGER NOT NULL DEFAULT 0,
        priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
        status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
        deliverables TEXT NOT NULL DEFAULT '[]',
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_tasks_due ON tasks(due_at);

      CREATE TABLE subtasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        est_minutes INTEGER,
        done INTEGER NOT NULL DEFAULT 0,
        order_no INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX idx_subtasks_task ON subtasks(task_id);

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)
      db.pragma('user_version = 1')
    })
    apply()
  }

  ensureReminderLogTable(db)
}

function ensureReminderLogTable(db: AppDatabase): void {
  const version = db.pragma('user_version', { simple: true }) as number
  if (version >= 2) return
  const apply = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS reminder_log (
        reminder_key TEXT PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        fired_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_reminder_log_task ON reminder_log(task_id);
    `)
    db.pragma('user_version = 2')
  })
  apply()
}

function sampleTasks(): TaskInput[] {
  const at = (offsetDays: number, time = '23:59'): string =>
    `${dayjs().add(offsetDays, 'day').format('YYYY-MM-DD')}T${time}`

  const base = {
    courseName: '',
    hasTime: false,
    priority: 'medium' as Priority,
    status: 'todo' as TaskStatus,
    note: null,
    deliverables: [] as string[],
    subtasks: [] as SubtaskInput[]
  }

  return [
    {
      ...base,
      title: '数据库第三章作业',
      courseName: '数据库原理',
      dueAt: at(2),
      subtasks: [
        { title: '阅读第三章教材', est_minutes: 30, done: true },
        { title: '完成课后习题 3-5、3-7', est_minutes: 60 }
      ]
    },
    {
      ...base,
      title: '数据库大作业：设计与实现',
      courseName: '数据库原理',
      dueAt: at(5),
      priority: 'high',
      note: '需要提交实验报告、源码压缩包和演示视频。',
      deliverables: ['实验报告', '源码压缩包', '演示视频'],
      subtasks: [
        { title: '完成表结构设计', est_minutes: 120 },
        { title: '实现并调试核心功能', est_minutes: 240 },
        { title: '写报告并录制演示视频', est_minutes: 90 }
      ]
    },
    {
      ...base,
      title: '英语课堂展示',
      courseName: '英语听说',
      dueAt: at(3, '10:00'),
      hasTime: true,
      subtasks: [
        { title: '写 3 分钟英文讲稿', est_minutes: 45 },
        { title: '对着镜子练习两遍', est_minutes: 30 }
      ]
    },
    {
      ...base,
      title: '高数第七章作业',
      courseName: '高等数学',
      dueAt: at(-1),
      priority: 'high',
      subtasks: [{ title: '完成第七节课后习题', est_minutes: 90 }]
    },
    {
      ...base,
      title: '思修读书报告',
      courseName: '思想道德与法治',
      dueAt: at(5),
      priority: 'low',
      subtasks: [
        { title: '精读指定章节', est_minutes: 45 },
        { title: '写 1500 字读书报告', est_minutes: 120 }
      ]
    },
    {
      ...base,
      title: '英语单词打卡',
      courseName: '英语听说',
      dueAt: at(-2),
      status: 'done',
      subtasks: [
        { title: '背完本周单词表', est_minutes: 20, done: true },
        { title: '完成自测', est_minutes: 10, done: true }
      ]
    }
  ]
}

export function createDbService(db: AppDatabase): DbService {
  const listCoursesStmt = db.prepare(
    `SELECT id, name, teacher, color, archived, created_at
     FROM courses WHERE archived = 0 ORDER BY name COLLATE NOCASE`
  )
  const getCourseStmt = db.prepare(
    `SELECT id, name, teacher, color, archived, created_at FROM courses WHERE id = ?`
  )
  const findCourseByNameStmt = db.prepare(
    `SELECT id FROM courses WHERE name = ? AND archived = 0`
  )
  const countCoursesStmt = db.prepare(`SELECT COUNT(*) AS count FROM courses`)
  const insertCourseStmt = db.prepare(
    `INSERT INTO courses (name, teacher, color, archived, created_at) VALUES (?, ?, ?, ?, ?)`
  )
  const updateCourseStmt = db.prepare(
    `UPDATE courses SET name = ?, teacher = ?, color = ?, archived = ? WHERE id = ?`
  )

  const taskSelectByIdStmt = db.prepare(`${TASK_SELECT} WHERE t.id = ?`)
  const listTasksStmt = db.prepare(
    `${TASK_SELECT} ORDER BY (t.due_at IS NULL) ASC, t.due_at ASC, t.id DESC`
  )
  const listSubtasksStmt = db.prepare(
    `SELECT id, task_id, title, est_minutes, done, order_no
     FROM subtasks ORDER BY task_id ASC, order_no ASC, id ASC`
  )
  const listSubtasksByTaskStmt = db.prepare(
    `SELECT id, task_id, title, est_minutes, done, order_no
     FROM subtasks WHERE task_id = ? ORDER BY order_no ASC, id ASC`
  )
  const insertSubtaskStmt = db.prepare(
    `INSERT INTO subtasks (task_id, title, est_minutes, done, order_no) VALUES (?, ?, ?, ?, ?)`
  )
  const deleteSubtasksByTaskStmt = db.prepare(`DELETE FROM subtasks WHERE task_id = ?`)
  const setSubtaskDoneStmt = db.prepare(`UPDATE subtasks SET done = ? WHERE id = ?`)
  const getSubtaskStmt = db.prepare(`SELECT id, task_id FROM subtasks WHERE id = ?`)

  const insertTaskStmt = db.prepare(
    `INSERT INTO tasks
       (course_id, notice_id, title, due_at, has_time, priority, status, deliverables, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const updateTaskStmt = db.prepare(
    `UPDATE tasks SET
       course_id = ?, notice_id = ?, title = ?, due_at = ?, has_time = ?,
       priority = ?, status = ?, deliverables = ?, note = ?, updated_at = ?
     WHERE id = ?`
  )
  const deleteTaskStmt = db.prepare(`DELETE FROM tasks WHERE id = ?`)
  const setTaskStatusStmt = db.prepare(
    `UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`
  )
  const touchTaskStmt = db.prepare(`UPDATE tasks SET updated_at = ? WHERE id = ?`)
  const countTasksStmt = db.prepare(`SELECT COUNT(*) AS count FROM tasks`)

  const getSettingStmt = db.prepare(`SELECT value FROM settings WHERE key = ?`)
  const setSettingStmt = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  )

  const insertNoticeStmt = db.prepare(
    `INSERT INTO notices (raw_text, parsed_json, parse_status, model, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  const getNoticeStmt = db.prepare(
    `SELECT id, raw_text, parsed_json, parse_status, model, error_message, created_at
     FROM notices WHERE id = ?`
  )

  const exportCoursesStmt = db.prepare(
    `SELECT name, teacher, color, archived, created_at FROM courses ORDER BY id`
  )
  const exportNoticesStmt = db.prepare(
    `SELECT id, raw_text, parsed_json, parse_status, model, error_message, created_at
     FROM notices ORDER BY id`
  )
  const insertNoticeFullStmt = db.prepare(
    `INSERT INTO notices (raw_text, parsed_json, parse_status, model, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  const deleteSubtasksStmt = db.prepare(`DELETE FROM subtasks`)
  const deleteTasksStmt = db.prepare(`DELETE FROM tasks`)
  const deleteNoticesStmt = db.prepare(`DELETE FROM notices`)
  const deleteCoursesStmt = db.prepare(`DELETE FROM courses`)
  const deleteSettingsStmt = db.prepare(`DELETE FROM settings`)

  const hasReminderFiredStmt = db.prepare(`SELECT 1 FROM reminder_log WHERE reminder_key = ?`)
  const logReminderStmt = db.prepare(
    `INSERT OR REPLACE INTO reminder_log (reminder_key, task_id, fired_at) VALUES (?, ?, ?)`
  )
  const deleteReminderLogStmt = db.prepare(`DELETE FROM reminder_log`)
  const deleteRemindersByTaskStmt = db.prepare(`DELETE FROM reminder_log WHERE task_id = ?`)

  function listCourses(): Course[] {
    return listCoursesStmt.all() as Course[]
  }

  function resolveCourseId(name: string): number | null {
    const clean = (name ?? '').trim()
    if (!clean) return null
    const existing = findCourseByNameStmt.get(clean) as { id: number } | undefined
    if (existing) return existing.id
    const count = (countCoursesStmt.get() as { count: number }).count
    const color = COLORS[count % COLORS.length]
    const result = insertCourseStmt.run(clean, null, color, 0, nowText())
    return Number(result.lastInsertRowid)
  }

  function saveCourse(input: CourseInput): Course {
    const name = (input.name ?? '').trim()
    if (!name) throw new Error('课程名称不能为空')
    if (input.id) {
      const existing = getCourseStmt.get(input.id) as Course | undefined
      if (!existing) throw new Error('课程不存在')
      const color = input.color?.trim() || existing.color
      updateCourseStmt.run(
        name,
        input.teacher?.trim() || null,
        color,
        input.archived ? 1 : 0,
        input.id
      )
      return getCourseStmt.get(input.id) as Course
    }
    const count = (countCoursesStmt.get() as { count: number }).count
    const color = input.color?.trim() || COLORS[count % COLORS.length]
    const result = insertCourseStmt.run(name, input.teacher?.trim() || null, color, 0, nowText())
    return getCourseStmt.get(Number(result.lastInsertRowid)) as Course
  }

  function subtasksForTask(taskId: number): Subtask[] {
    return listSubtasksByTaskStmt.all(taskId) as Subtask[]
  }

  function getTask(id: number): TaskWithSubtasks | null {
    const row = taskSelectByIdStmt.get(id) as TaskRow | undefined
    if (!row) return null
    return { ...mapTask(row), subtasks: subtasksForTask(row.id) }
  }

  function listTasks(): TaskWithSubtasks[] {
    const rows = listTasksStmt.all() as TaskRow[]
    const subtasks = listSubtasksStmt.all() as Subtask[]
    const grouped = new Map<number, Subtask[]>()
    for (const subtask of subtasks) {
      const list = grouped.get(subtask.task_id) ?? []
      list.push(subtask)
      grouped.set(subtask.task_id, list)
    }
    return rows.map((row) => ({ ...mapTask(row), subtasks: grouped.get(row.id) ?? [] }))
  }

  function validateTaskInput(input: TaskInput): {
    title: string
    dueAt: string | null
    hasTime: number
    deliverables: string[]
    subtasks: SubtaskInput[]
  } {
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (!title) throw new Error('任务标题不能为空')

    let dueAt: string | null = null
    let hasTime = 0
    if (input.dueAt) {
      const due = dayjs(input.dueAt)
      if (!due.isValid()) throw new Error('截止时间格式不正确')
      dueAt = due.format(DUE_FORMAT)
      hasTime = input.hasTime ? 1 : 0
    }

    const deliverables = normalizeDeliverables(input.deliverables)
    const subtasks = (Array.isArray(input.subtasks) ? input.subtasks : [])
      .map((subtask) => ({
        title: typeof subtask.title === 'string' ? subtask.title.trim() : '',
        est_minutes: normalizeMinutes(subtask.est_minutes),
        done: Boolean(subtask.done)
      }))
      .filter((subtask) => subtask.title.length > 0)

    return { title, dueAt, hasTime, deliverables, subtasks }
  }

  function insertSubtasks(taskId: number, subtasks: SubtaskInput[]): void {
    subtasks.forEach((subtask, index) => {
      insertSubtaskStmt.run(
        taskId,
        subtask.title,
        normalizeMinutes(subtask.est_minutes),
        subtask.done ? 1 : 0,
        index
      )
    })
  }

  const createTaskTx = db.transaction((input: TaskInput): number => {
    const normalized = validateTaskInput(input)
    const courseId = resolveCourseId(input.courseName)
    const now = nowText()
    const result = insertTaskStmt.run(
      courseId,
      input.noticeId ?? null,
      normalized.title,
      normalized.dueAt,
      normalized.hasTime,
      normalizePriority(input.priority),
      normalizeStatus(input.status),
      JSON.stringify(normalized.deliverables),
      input.note?.trim() || null,
      now,
      now
    )
    const taskId = Number(result.lastInsertRowid)
    insertSubtasks(taskId, normalized.subtasks)
    return taskId
  })

  function createTask(input: TaskInput): TaskWithSubtasks {
    const id = createTaskTx(input)
    const task = getTask(id)
    if (!task) throw new Error('创建任务失败')
    return task
  }

  const updateTaskTx = db.transaction((id: number, input: TaskInput): void => {
    const existing = taskSelectByIdStmt.get(id) as TaskRow | undefined
    if (!existing) throw new Error('任务不存在')
    const normalized = validateTaskInput(input)
    const courseId = resolveCourseId(input.courseName)
    updateTaskStmt.run(
      courseId,
      input.noticeId ?? existing.notice_id,
      normalized.title,
      normalized.dueAt,
      normalized.hasTime,
      normalizePriority(input.priority),
      normalizeStatus(input.status),
      JSON.stringify(normalized.deliverables),
      input.note?.trim() || null,
      nowText(),
      id
    )
    deleteSubtasksByTaskStmt.run(id)
    insertSubtasks(id, normalized.subtasks)
    if (normalizeStatus(input.status) === 'done') deleteRemindersByTaskStmt.run(id)
  })

  function updateTask(id: number, input: TaskInput): TaskWithSubtasks {
    updateTaskTx(id, input)
    const task = getTask(id)
    if (!task) throw new Error('任务不存在')
    return task
  }

  function deleteTask(id: number): void {
    const result = deleteTaskStmt.run(id)
    if (result.changes === 0) throw new Error('任务不存在')
  }

  function setTaskStatus(id: number, status: TaskStatus): void {
    const normalized = normalizeStatus(status)
    const result = setTaskStatusStmt.run(normalized, nowText(), id)
    if (result.changes === 0) throw new Error('任务不存在')
    if (normalized === 'done') deleteRemindersByTaskStmt.run(id)
  }

  function setSubtaskDone(id: number, done: boolean): void {
    const result = setSubtaskDoneStmt.run(done ? 1 : 0, id)
    if (result.changes === 0) throw new Error('子任务不存在')
    const subtask = getSubtaskStmt.get(id) as { id: number; task_id: number }
    touchTaskStmt.run(nowText(), subtask.task_id)
  }

  function loadSampleData(): { ok: boolean; message?: string } {
    const count = (countTasksStmt.get() as { count: number }).count
    if (count > 0) {
      return { ok: false, message: '当前已有任务，示例数据只会在空清单时载入。' }
    }
    const seed = db.transaction(() => {
      for (const task of sampleTasks()) createTask(task)
    })
    seed()
    return { ok: true }
  }

  function getSetting(key: string, fallback: string): string {
    const row = getSettingStmt.get(key) as { value: string | null } | undefined
    return row?.value ?? fallback
  }

  function setSetting(key: string, value: string): void {
    setSettingStmt.run(key, value)
  }

  function createNotice(input: NoticeInput): number {
    const result = insertNoticeStmt.run(
      input.rawText,
      input.parsedJson,
      input.parseStatus,
      input.model,
      input.errorMessage,
      nowText()
    )
    return Number(result.lastInsertRowid)
  }

  function getNotice(id: number): Notice | null {
    return (getNoticeStmt.get(id) as Notice | undefined) ?? null
  }

  function getModelConfig(): ModelConfig {
    return {
      apiBase: getSetting('apiBase', DEFAULT_API_BASE),
      model: getSetting('model', DEFAULT_MODEL),
      apiKey: getSetting('apiKey', '')
    }
  }

  function getSettingsView(): SettingsView {
    const config = getModelConfig()
    const daily = Math.round(Number(getSetting('dailyMinutes', String(DEFAULT_DAILY_MINUTES))))
    const lead = Math.round(
      Number(getSetting('reminderLeadMinutes', String(DEFAULT_REMINDER_LEAD_MINUTES)))
    )
    const key = config.apiKey
    return {
      apiBase: config.apiBase,
      model: config.model,
      apiKeySet: Boolean(key),
      apiKeyLast4: key ? key.slice(-4) : null,
      dailyMinutes:
        Number.isFinite(daily) && daily >= 30 && daily <= 720 ? daily : DEFAULT_DAILY_MINUTES,
      remindersEnabled: getSetting('remindersEnabled', '1') !== '0',
      reminderLeadMinutes:
        Number.isFinite(lead) && lead >= MIN_REMINDER_LEAD_MINUTES && lead <= MAX_REMINDER_LEAD_MINUTES
          ? lead
          : DEFAULT_REMINDER_LEAD_MINUTES,
      // autoStart 由主进程结合系统登录项状态覆盖
      autoStart: false
    }
  }

  function saveSettings(input: SettingsInput): SettingsView {
    if (input.apiBase !== undefined) {
      const apiBase = input.apiBase.trim().replace(/\/+$/, '')
      if (!/^https?:\/\/\S+$/i.test(apiBase)) {
        throw new Error('API 地址需要以 http:// 或 https:// 开头')
      }
      setSetting('apiBase', apiBase)
    }
    if (input.model !== undefined) {
      const model = input.model.trim()
      if (!model) throw new Error('模型名不能为空')
      setSetting('model', model)
    }
    if (input.dailyMinutes !== undefined) {
      const daily = Math.round(Number(input.dailyMinutes))
      if (!Number.isFinite(daily) || daily < 30 || daily > 720) {
        throw new Error('每天可投入时间需要在 30~720 分钟之间')
      }
      setSetting('dailyMinutes', String(daily))
    }
    if (input.apiKey !== undefined) {
      const key = input.apiKey.trim()
      // 留空表示不修改已保存的 Key
      if (key) setSetting('apiKey', key)
    }
    if (input.remindersEnabled !== undefined) {
      setSetting('remindersEnabled', input.remindersEnabled ? '1' : '0')
    }
    if (input.reminderLeadMinutes !== undefined) {
      const lead = Math.round(Number(input.reminderLeadMinutes))
      if (!Number.isFinite(lead) || lead < MIN_REMINDER_LEAD_MINUTES || lead > MAX_REMINDER_LEAD_MINUTES) {
        throw new Error(
          `提前提醒时间需要在 ${MIN_REMINDER_LEAD_MINUTES}~${MAX_REMINDER_LEAD_MINUTES} 分钟之间`
        )
      }
      setSetting('reminderLeadMinutes', String(lead))
    }
    return getSettingsView()
  }

  function hasReminderFired(key: string): boolean {
    return Boolean(hasReminderFiredStmt.get(key))
  }

  function logReminder(key: string, taskId: number): void {
    logReminderStmt.run(key, taskId, nowText())
  }

  function exportBackup(): BackupData {
    const courses = exportCoursesStmt.all() as BackupCourse[]
    const noticeRows = exportNoticesStmt.all() as (BackupNotice & { id: number })[]
    const noticeIndexById = new Map<number, number>()
    const notices: BackupNotice[] = noticeRows.map((row, index) => {
      noticeIndexById.set(row.id, index)
      return {
        raw_text: row.raw_text,
        parsed_json: row.parsed_json,
        parse_status: row.parse_status,
        model: row.model,
        error_message: row.error_message,
        created_at: row.created_at
      }
    })

    const taskRows = listTasksStmt.all() as TaskRow[]
    const subtasks = listSubtasksStmt.all() as Subtask[]
    const subtaskGroups = new Map<number, Subtask[]>()
    for (const subtask of subtasks) {
      const list = subtaskGroups.get(subtask.task_id) ?? []
      list.push(subtask)
      subtaskGroups.set(subtask.task_id, list)
    }

    const tasks: BackupTask[] = taskRows.map((row) => ({
      title: row.title,
      courseName: row.course_name,
      due_at: row.due_at,
      has_time: row.has_time,
      priority: row.priority,
      status: row.status,
      deliverables: parseDeliverables(row.deliverables),
      note: row.note,
      created_at: row.created_at,
      updated_at: row.updated_at,
      noticeIndex: row.notice_id !== null ? (noticeIndexById.get(row.notice_id) ?? null) : null,
      subtasks: (subtaskGroups.get(row.id) ?? []).map((item) => ({
        title: item.title,
        est_minutes: item.est_minutes,
        done: item.done,
        order_no: item.order_no
      }))
    }))

    const settings = getSettingsView()
    return {
      format: 'ddl-manager-backup',
      version: 1,
      exportedAt: nowText(),
      courses,
      notices,
      tasks,
      settings: {
        apiBase: settings.apiBase,
        model: settings.model,
        dailyMinutes: settings.dailyMinutes
      }
    }
  }

  function importBackup(data: BackupData): { courses: number; tasks: number; notices: number } {
    const run = db.transaction(() => {
      // 保留本机 API Key 与提醒设置；备份文件不包含它们
      const existingApiKey = getSetting('apiKey', '')
      const existingRemindersEnabled = getSetting('remindersEnabled', '1')
      const existingReminderLead = getSetting(
        'reminderLeadMinutes',
        String(DEFAULT_REMINDER_LEAD_MINUTES)
      )

      deleteReminderLogStmt.run()
      deleteSubtasksStmt.run()
      deleteTasksStmt.run()
      deleteNoticesStmt.run()
      deleteCoursesStmt.run()
      deleteSettingsStmt.run()
      if (existingApiKey) setSettingStmt.run('apiKey', existingApiKey)
      setSettingStmt.run('remindersEnabled', existingRemindersEnabled)
      setSettingStmt.run('reminderLeadMinutes', existingReminderLead)

      const courseIdByName = new Map<string, number>()
      let courseCount = 0
      const ensureCourse = (
        name: string,
        teacher: string | null,
        color: string,
        archived: number,
        createdAt: string
      ): number => {
        const existing = courseIdByName.get(name)
        if (existing) return existing
        const result = insertCourseStmt.run(
          name,
          teacher,
          color || COLORS[courseCount % COLORS.length],
          archived ? 1 : 0,
          createdAt
        )
        const id = Number(result.lastInsertRowid)
        courseIdByName.set(name, id)
        courseCount += 1
        return id
      }

      for (const course of data.courses) {
        ensureCourse(course.name, course.teacher, course.color, course.archived, course.created_at)
      }

      const noticeIds: number[] = []
      for (const notice of data.notices) {
        const result = insertNoticeFullStmt.run(
          notice.raw_text,
          notice.parsed_json,
          notice.parse_status,
          notice.model,
          notice.error_message,
          notice.created_at
        )
        noticeIds.push(Number(result.lastInsertRowid))
      }

      let taskCount = 0
      for (const task of data.tasks) {
        const courseName = task.courseName?.trim() || null
        let courseId: number | null = null
        if (courseName) {
          courseId =
            courseIdByName.get(courseName) ??
            ensureCourse(courseName, null, COLORS[courseCount % COLORS.length], 0, nowText())
        }
        const noticeId =
          task.noticeIndex !== null && task.noticeIndex < noticeIds.length
            ? noticeIds[task.noticeIndex]
            : null
        const result = insertTaskStmt.run(
          courseId,
          noticeId,
          task.title.trim(),
          task.due_at,
          task.has_time,
          normalizePriority(task.priority),
          normalizeStatus(task.status),
          JSON.stringify(normalizeDeliverables(task.deliverables)),
          task.note,
          task.created_at,
          task.updated_at
        )
        const taskId = Number(result.lastInsertRowid)
        task.subtasks.forEach((subtask, index) => {
          insertSubtaskStmt.run(
            taskId,
            subtask.title.trim(),
            normalizeMinutes(subtask.est_minutes),
            subtask.done ? 1 : 0,
            subtask.order_no ?? index
          )
        })
        taskCount += 1
      }

      setSettingStmt.run('apiBase', data.settings.apiBase)
      setSettingStmt.run('model', data.settings.model)
      setSettingStmt.run('dailyMinutes', String(data.settings.dailyMinutes))

      return { courses: courseCount, tasks: taskCount, notices: noticeIds.length }
    })
    return run()
  }

  function clearAllData(): void {
    const clear = db.transaction(() => {
      deleteReminderLogStmt.run()
      deleteSubtasksStmt.run()
      deleteTasksStmt.run()
      deleteNoticesStmt.run()
      deleteCoursesStmt.run()
    })
    clear()
  }

  return {
    listCourses,
    saveCourse,
    listTasks,
    getTask,
    createTask,
    updateTask,
    deleteTask,
    setTaskStatus,
    setSubtaskDone,
    loadSampleData,
    getSetting,
    setSetting,
    createNotice,
    getNotice,
    getModelConfig,
    getSettingsView,
    saveSettings,
    hasReminderFired,
    logReminder,
    exportBackup,
    importBackup,
    clearAllData
  }
}
