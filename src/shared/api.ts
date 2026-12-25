import type {
  AppInfo,
  CloudConflictStrategy,
  CloudEvent,
  CloudLoginInput,
  CloudRegisterInput,
  CloudState,
  CloudSyncResult,
  Course,
  ExportDataResult,
  ImportDataResult,
  NoteAction,
  Notice,
  ParseNoticeResult,
  ReminderTestResult,
  ReminderToastPayload,
  SettingsInput,
  SettingsView,
  TaskInput,
  TaskStatus,
  TaskWithSubtasks,
  ToastAction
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
  /** 周期任务：完成今天的打卡一次；满目标次数后任务自动结束。 */
  checkInTask(id: number): Promise<TaskWithSubtasks>
  /** 周期任务：撤销今天的打卡。 */
  undoTodayCheckIn(id: number): Promise<TaskWithSubtasks>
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

  // v0.4：截止提醒（独立的非聚焦悬浮窗口）
  /** 悬浮提醒窗口注册数据回调；只需注册一次。 */
  onToastData(callback: (payload: ReminderToastPayload) => void): void
  toastAction(action: ToastAction): Promise<void>
  sendTestReminder(): Promise<ReminderTestResult>

  // v0.5：最小化后的便签窗口
  /** 便签窗口请求还原主窗口，或把便签收起；使用单向消息，窗口可以立即销毁。 */
  noteAction(action: NoteAction): void
  /** 便签窗口拖动：主进程在 start 时记录光标相对窗口的偏移，move 时跟随光标移动，end 时吸附回工作区并保存位置。 */
  noteDragStart(): void
  noteDragMove(): void
  noteDragEnd(): void

  // v0.6：多电脑云同步（账号密码 + 自建后台）
  getCloudState(): Promise<CloudState>
  loginCloud(input: CloudLoginInput): Promise<CloudSyncResult>
  registerCloud(input: CloudRegisterInput): Promise<CloudSyncResult>
  logoutCloud(): Promise<CloudState>
  syncCloudNow(): Promise<CloudSyncResult>
  resolveCloudConflict(strategy: CloudConflictStrategy): Promise<CloudSyncResult>
  setCloudAutoSync(enabled: boolean): Promise<CloudState>
  /** 订阅自动同步事件；返回取消订阅函数。 */
  onCloudEvent(callback: (event: CloudEvent) => void): () => void
}
