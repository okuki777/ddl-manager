import type { AppInfo, Course, TaskInput, TaskStatus, TaskWithSubtasks } from './types'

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
}
