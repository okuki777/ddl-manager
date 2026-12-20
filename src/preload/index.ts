import { contextBridge, ipcRenderer } from 'electron'
import type { DdlApi } from '../shared/api'

const api: DdlApi = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  listCourses: () => ipcRenderer.invoke('courses:list'),
  listTasks: () => ipcRenderer.invoke('tasks:list'),
  getTask: (id) => ipcRenderer.invoke('tasks:get', id),
  createTask: (input) => ipcRenderer.invoke('tasks:create', input),
  updateTask: (id, input) => ipcRenderer.invoke('tasks:update', id, input),
  deleteTask: (id) => ipcRenderer.invoke('tasks:delete', id),
  setTaskStatus: (id, status) => ipcRenderer.invoke('tasks:setStatus', id, status),
  setSubtaskDone: (id, done) => ipcRenderer.invoke('subtasks:setDone', id, done),
  loadSampleData: () => ipcRenderer.invoke('data:loadSample')
}

contextBridge.exposeInMainWorld('api', api)
