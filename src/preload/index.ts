import { contextBridge, ipcRenderer } from 'electron'
import type { DdlApi } from '../shared/api'
import type { CloudEvent, ReminderToastPayload } from '../shared/types'

// 悬浮提醒窗口可能在 React 注册回调之前就收到主进程数据；先在 preload 里缓存一条，
// 等窗口登记回调后立即补发，避免第一条提醒丢失。
let pendingToastPayload: ReminderToastPayload | null = null
let toastDataCallback: ((payload: ReminderToastPayload) => void) | null = null

ipcRenderer.on('toast:data', (_event, payload: ReminderToastPayload) => {
  if (toastDataCallback) {
    toastDataCallback(payload)
  } else {
    pendingToastPayload = payload
  }
})

const api: DdlApi = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  listCourses: () => ipcRenderer.invoke('courses:list'),
  listTasks: () => ipcRenderer.invoke('tasks:list'),
  getTask: (id) => ipcRenderer.invoke('tasks:get', id),
  createTask: (input) => ipcRenderer.invoke('tasks:create', input),
  updateTask: (id, input) => ipcRenderer.invoke('tasks:update', id, input),
  deleteTask: (id) => ipcRenderer.invoke('tasks:delete', id),
  setTaskStatus: (id, status) => ipcRenderer.invoke('tasks:setStatus', id, status),
  checkInTask: (id) => ipcRenderer.invoke('tasks:checkIn', id),
  undoTodayCheckIn: (id) => ipcRenderer.invoke('tasks:undoCheckIn', id),
  setSubtaskDone: (id, done) => ipcRenderer.invoke('subtasks:setDone', id, done),
  loadSampleData: () => ipcRenderer.invoke('data:loadSample'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (input) => ipcRenderer.invoke('settings:save', input),
  parseNotice: (text) => ipcRenderer.invoke('ai:parseNotice', text),
  getNotice: (id) => ipcRenderer.invoke('notices:get', id),

  exportData: () => ipcRenderer.invoke('data:export'),
  importData: () => ipcRenderer.invoke('data:import'),
  clearAllData: () => ipcRenderer.invoke('data:clearAll'),

  onToastData: (callback) => {
    toastDataCallback = callback
    if (pendingToastPayload) {
      const payload = pendingToastPayload
      pendingToastPayload = null
      callback(payload)
    }
  },
  toastAction: (action) => ipcRenderer.invoke('toast:action', action),
  sendTestReminder: () => ipcRenderer.invoke('reminders:test'),

  noteAction: (action) => ipcRenderer.send('note:action', action),
  noteDragStart: () => ipcRenderer.send('note:drag-start'),
  noteDragMove: () => ipcRenderer.send('note:drag-move'),
  noteDragEnd: () => ipcRenderer.send('note:drag-end'),

  getCloudState: () => ipcRenderer.invoke('cloud:state'),
  loginCloud: (input) => ipcRenderer.invoke('cloud:login', input),
  registerCloud: (input) => ipcRenderer.invoke('cloud:register', input),
  logoutCloud: () => ipcRenderer.invoke('cloud:logout'),
  syncCloudNow: () => ipcRenderer.invoke('cloud:sync-now'),
  resolveCloudConflict: (strategy) => ipcRenderer.invoke('cloud:resolve-conflict', strategy),
  setCloudAutoSync: (enabled) => ipcRenderer.invoke('cloud:set-auto-sync', enabled),
  onCloudEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: CloudEvent): void => {
      callback(payload)
    }
    ipcRenderer.on('cloud:event', listener)
    return () => {
      ipcRenderer.removeListener('cloud:event', listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
