import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import dayjs from 'dayjs'
import { parseBackupJson } from '../shared/backup'
import type {
  ParseNoticeResult,
  ReminderTestResult,
  SettingsInput,
  SettingsView,
  TaskInput,
  TaskStatus
} from '../shared/types'
import { isAutoStartEnabled, updateAutoStart } from './autoStart'
import { parseNoticeText, type ParseContext } from './ai'
import type { DbService } from './db'

const MAX_NOTICE_LENGTH = 8000

export interface IpcHooks {
  testReminder?: () => ReminderTestResult
  onSettingsChanged?: () => void
}

function withAutoStart(view: SettingsView): SettingsView {
  return { ...view, autoStart: isAutoStartEnabled() }
}

export function registerIpc(
  service: DbService,
  info: { version: string; dbPath: string },
  hooks: IpcHooks = {}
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
  ipcMain.handle('tasks:checkIn', (_event, id: number) => service.checkInTask(id))
  ipcMain.handle('tasks:undoCheckIn', (_event, id: number) => service.undoCheckIn(id))
  ipcMain.handle('subtasks:setDone', (_event, id: number, done: boolean) =>
    service.setSubtaskDone(id, done)
  )

  ipcMain.handle('data:loadSample', () => service.loadSampleData())

  // v0.3：数据管理
  ipcMain.handle('data:export', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: SaveDialogOptions = {
      title: '导出备份',
      defaultPath: path.join(
        app.getPath('documents'),
        `ddl-backup-${dayjs().format('YYYYMMDD-HHmm')}.json`
      ),
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    }
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) {
      return { ok: false, cancelled: true }
    }
    const backup = service.exportBackup()
    fs.writeFileSync(result.filePath, JSON.stringify(backup, null, 2), 'utf-8')
    return { ok: true, filePath: result.filePath }
  })

  ipcMain.handle('data:import', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: OpenDialogOptions = {
      title: '导入备份',
      properties: ['openFile'],
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, cancelled: true }
    }

    let raw: string
    try {
      raw = fs.readFileSync(result.filePaths[0], 'utf-8')
    } catch {
      throw new Error('无法读取所选的备份文件')
    }
    const parsed = parseBackupJson(raw)
    if (!parsed.ok) {
      throw new Error(`备份文件格式不正确：${parsed.errors[0] ?? '未知错误'}`)
    }
    const imported = service.importBackup(parsed.data)
    return { ok: true, imported }
  })

  ipcMain.handle('data:clearAll', () => {
    service.clearAllData()
    return { ok: true }
  })

  // v0.2：设置与 AI 解析
  ipcMain.handle('settings:get', () => withAutoStart(service.getSettingsView()))
  ipcMain.handle('settings:save', (_event, input: SettingsInput) => {
    const payload = input ?? {}
    const saved = service.saveSettings(payload)

    if (payload.autoStart !== undefined) {
      updateAutoStart(Boolean(payload.autoStart))
    }

    if (payload.remindersEnabled !== undefined || payload.reminderLeadMinutes !== undefined) {
      hooks.onSettingsChanged?.()
    }

    return withAutoStart(saved)
  })

  ipcMain.handle(
    'reminders:test',
    (): ReminderTestResult => hooks.testReminder?.() ?? { ok: false, supported: false }
  )

  ipcMain.handle('notices:get', (_event, id: number) => service.getNotice(id))

  ipcMain.handle(
    'ai:parseNotice',
    async (_event, rawText: unknown): Promise<ParseNoticeResult> => {
      const text = typeof rawText === 'string' ? rawText.trim() : ''
      if (!text) throw new Error('请先粘贴一条课程通知')
      if (text.length > MAX_NOTICE_LENGTH) {
        throw new Error(`通知内容太长了，请截取到 ${MAX_NOTICE_LENGTH} 字以内`)
      }

      const config = service.getModelConfig()
      if (!config.apiKey) {
        return {
          ok: false,
          error: { kind: 'config', message: '还没有配置 API Key，请先到「设置」里填写。' }
        }
      }
      if (!config.apiBase || !config.model) {
        return {
          ok: false,
          error: { kind: 'config', message: 'API 地址或模型名没有填写完整，请先到「设置」里补充。' }
        }
      }

      const now = dayjs()
      const context: ParseContext = {
        now: now.format('YYYY-MM-DDTHH:mm:ss'),
        courses: service.listCourses().map((course) => course.name)
      }
      const result = await parseNoticeText(text, context, config)

      if (result.ok) {
        const partial = result.data.missing_fields.length > 0 || !result.data.due_at
        const noticeId = service.createNotice({
          rawText: text,
          parsedJson: JSON.stringify(result.data),
          parseStatus: partial ? 'partial' : 'ok',
          model: config.model,
          errorMessage: null
        })
        return { noticeId, ok: true, data: result.data }
      }

      const noticeId = service.createNotice({
        rawText: text,
        parsedJson: null,
        parseStatus: 'failed',
        model: config.model,
        errorMessage: result.message
      })
      return {
        noticeId,
        ok: false,
        error: { kind: result.kind, message: result.message }
      }
    }
  )
}
