import type {
  AppInfo,
  Course,
  DeadlineReminder,
  ExportDataResult,
  ImportDataResult,
  Notice,
  ParseNoticeResult,
  ReminderTestResult,
  SettingsInput,
  SettingsView,
  TaskInput,
  TaskStatus,
  TaskWithSubtasks
} from './types'

/**
 * 主进程暴露给渲染进程的全部能力。
 * 渲染进程不能直接访问文件系统或数据库，只能通过这里的白名单方法。
 */
export interface DdlApi {
  getAppInfo(): Promise<AppInfo>
  listCourses(): Promise<Course[]>
  listTasks(): Promise<TaskWithSubtasks[]>
  getTask(id: number): Promise<TaskWithSubtasks | null>
  createTask(input: TaskInput): Promise<TaskWithSubtasks>
  updateTask(id: number, input: TaskInput): Promise<TaskWithSubtasks>
  deleteTask(id: number): Promise<void>
  setTaskStatus(id: number, status: TaskStatus): Promise<void>
  setSubtaskDone(id: number, done: boolean): Promise<void>
  loadSampleData(): Promise<{ ok: boolean; message?: string }>

  // v0.2：AI 录入与设置
  getSettings(): Promise<SettingsView>
  saveSettings(input: SettingsInput): Promise<SettingsView>
  parseNotice(text: string): Promise<ParseNoticeResult>
  getNotice(id: number): Promise<Notice | null>

  // v0.3：数据管理
  exportData(): Promise<ExportDataResult>
  importData(): Promise<ImportDataResult>
  clearAllData(): Promise<{ ok: boolean }>

  // v0.4：截止提醒
  /** 注册主进程推送的截止提醒；由于主窗口会长期存在，只需注册一次。 */
  onDeadlineReminders(callback: (reminders: DeadlineReminder[]) => void): void
  sendTestReminder(): Promise<ReminderTestResult>
}
