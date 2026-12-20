import { ipcMain } from 'electron'
import type { TaskInput, TaskStatus } from '../shared/types'
import type { DbService } from './db'

export function registerIpc(
  service: DbService,
  info: { version: string; dbPath: string }
): void {
  ipcMain.handle('app:info', () => info)

  ipcMain.handle('courses:list', () => service.listCourses())

  ipcMain.handle('tasks:list', () => service.listTasks())
  ipcMain.handle('tasks:get', (_event, id: number) => service.getTask(id))
  ipcMain.handle('tasks:create', (_event, input: TaskInput) => service.createTask(input))
  ipcMain.handle('tasks:update', (_event, id: number, input: TaskInput) =>
    service.updateTask(id, input)
  )
  ipcMain.handle('tasks:delete', (_event, id: number) => service.deleteTask(id))
  ipcMain.handle('tasks:setStatus', (_event, id: number, status: TaskStatus) =>
    service.setTaskStatus(id, status)
  )
  ipcMain.handle('subtasks:setDone', (_event, id: number, done: boolean) =>
    service.setSubtaskDone(id, done)
  )

  ipcMain.handle('data:loadSample', () => service.loadSampleData())
}
