import { BrowserWindow, ipcMain, screen } from 'electron'
import path from 'node:path'
import type { NoteAction } from '../shared/types'
import { showWindowAtBottom } from './noteZOrder'

const NOTE_WIDTH = 360
const NOTE_HEIGHT = 430
const NOTE_MARGIN = 16

/**
 * 最小化后的桌面便签。
 *
 * - 主窗口最小化时由主进程创建，恢复主窗口后销毁；
 * - 无边框、透明、跳过任务栏，并且不置顶、不可聚焦：由 noteZOrder.ts 嵌入桌面宿主
 *   （Progman/WorkerW 的子窗口）；其他顶层应用窗口仍盖在它上面，Win+D 显示桌面时便签仍可见；
 * - 仅保留未完成任务；勾选完成由渲染进程通过现有 IPC 更新数据库；
 * - 每次显示都重新加载，保证便签里的任务和主窗口数据一致。
 */
export class NoteManager {
  private window: BrowserWindow | null = null

  constructor(
    private readonly onRestore: () => void,
    private readonly onShownInDesktopLayer?: () => void
  ) {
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
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // 不置顶、不可聚焦；嵌入桌面宿主后，点击便签也不应把它带到其他应用窗口之上。
      alwaysOnTop: false,
      focusable: false,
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

    note.on('closed', () => {
      if (this.window === note) this.window = null
    })
    note.once('ready-to-show', () => {
      if (this.window !== note || note.isDestroyed()) return
      void showWindowAtBottom(note).then((shown) => {
        if (this.window !== note || note.isDestroyed()) return
        if (!shown) {
          // 在无法调用 Win32 辅助程序的系统上兜底：仍然是普通非置顶窗口，但初始 Z 序不保证。
          note.showInactive()
          return
        }
        this.onShownInDesktopLayer?.()
      })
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
      note.destroy()
    }
    this.window = null
  }

  dispose(): void {
    this.hide()
  }

  private initialPosition(): { x: number; y: number } {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    return {
      x: area.x + area.width - NOTE_WIDTH - NOTE_MARGIN,
      y: area.y + NOTE_MARGIN
    }
  }
}
