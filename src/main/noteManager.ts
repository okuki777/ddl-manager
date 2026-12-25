import { BrowserWindow, ipcMain, screen } from 'electron'
import path from 'node:path'
import type { NoteAction } from '../shared/types'

const NOTE_WIDTH = 360
const NOTE_HEIGHT = 430
const NOTE_MARGIN = 16

/**
 * 最小化后的桌面便签。
 *
 * - 主窗口最小化时由主进程创建，恢复主窗口后销毁；
 * - 无边框、透明、置顶、跳过任务栏，显示时使用 showInactive()，不抢焦点；
 * - 仅保留未完成任务；勾选完成由渲染进程通过现有 IPC 更新数据库；
 * - 每次显示都重新加载，保证便签里的任务和主窗口数据一致。
 */
export class NoteManager {
  private window: BrowserWindow | null = null
  private lastPosition: { x: number; y: number } | null = null

  constructor(private readonly onRestore: () => void) {
    ipcMain.on('note:action', (_event, action: NoteAction) => {
      if (action === 'restore') {
        this.hide()
        this.onRestore()
      } else if (action === 'hide') {
        this.hide()
      }
    })
  }

  show(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.showInactive()
      return
    }

    const position = this.initialPosition()
    const note = new BrowserWindow({
      width: NOTE_WIDTH,
      height: NOTE_HEIGHT,
      x: position.x,
      y: position.y,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      title: 'DDL 便签',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.window = note

    note.on('moved', () => {
      if (note.isDestroyed()) return
      const [x, y] = note.getPosition()
      this.lastPosition = { x, y }
    })
    note.on('closed', () => {
      if (this.window === note) this.window = null
    })
    note.once('ready-to-show', () => {
      if (this.window === note && !note.isDestroyed()) note.showInactive()
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) {
      const base = devUrl.endsWith('/') ? devUrl : `${devUrl}/`
      void note.loadURL(new URL('note.html', base).toString()).catch(() => this.hide())
    } else {
      void note.loadFile(path.join(__dirname, '../renderer/note.html')).catch(() => this.hide())
    }
  }

  /** 关闭便签窗口（不影响隐藏的主窗口和通知区域图标）。 */
  hide(): void {
    const note = this.window
    if (!note) return
    if (!note.isDestroyed()) {
      const bounds = note.getBounds()
      this.lastPosition = { x: bounds.x, y: bounds.y }
      note.destroy()
    }
    this.window = null
  }

  dispose(): void {
    this.hide()
  }

  private initialPosition(): { x: number; y: number } {
    if (this.lastPosition) {
      const saved = this.lastPosition
      const display = screen.getDisplayMatching({
        x: saved.x,
        y: saved.y,
        width: NOTE_WIDTH,
        height: NOTE_HEIGHT
      })
      const area = display.workArea
      return {
        x: Math.min(Math.max(saved.x, area.x), area.x + area.width - NOTE_WIDTH),
        y: Math.min(Math.max(saved.y, area.y), area.y + area.height - NOTE_HEIGHT)
      }
    }

    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    return {
      x: area.x + area.width - NOTE_WIDTH - NOTE_MARGIN,
      y: area.y + NOTE_MARGIN
    }
  }
}
