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
 * - 无边框、透明、跳过任务栏，并且不置顶、不可聚焦：由 noteZOrder.ts 把桌面宿主设为
 *   窗口 Owner 并放到 Z 序最底层；其他顶层应用窗口仍盖在它上面，Win+D 显示桌面时便签仍可见；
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
      // 不置顶、不可聚焦；绑定桌面宿主为 Owner 后，点击便签也不应把它带到其他应用窗口之上。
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
      void showWindowAtBottom(note).then((attached) => {
        if (this.window !== note || note.isDestroyed()) return
        // 辅助程序只负责设置 Owner/Z 序/样式，不负责显示；始终交给 Electron 自己显示并绘制，
        // 避免原生 ShowWindow 之后 compositor 仍把窗口当作隐藏而出现“窗口在但看不见”。
        note.showInactive()
        if (attached) this.onShownInDesktopLayer?.()
      })
    })

    // 显示桌面/最小化所有窗口可能尝试最小化这个顶层窗口；Owner 关系、无最小化框和
    // DWM Peek 排除是主要保护，这里再对 Electron 的 minimize 事件做一次无焦点恢复。
    note.on('minimize', () => {
      setTimeout(() => {
        if (this.window !== note || note.isDestroyed()) return
        if (note.isMinimized()) note.restore()
        note.showInactive()
      }, 50)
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
