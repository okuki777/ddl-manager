import { BrowserWindow, app, ipcMain, screen } from 'electron'
import fs from 'node:fs'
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
  private dragOffset: { x: number; y: number } | null = null
  private dragging = false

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

    ipcMain.on('note:drag-start', (event) => {
      const note = this.window
      if (!note || note.isDestroyed() || event.sender !== note.webContents) return
      const cursor = screen.getCursorScreenPoint()
      const bounds = note.getBounds()
      this.dragOffset = { x: cursor.x - bounds.x, y: cursor.y - bounds.y }
      // 先按目标尺寸校正一次：如果窗口已因旧版本/系统缩放发生过漂移，拖动时立即恢复。
      this.moveNote(note, bounds.x, bounds.y)
      this.dragging = true
    })

    ipcMain.on('note:drag-move', (event) => {
      const note = this.window
      if (!note || note.isDestroyed() || event.sender !== note.webContents) return
      if (!this.dragging || !this.dragOffset) return
      const cursor = screen.getCursorScreenPoint()
      // 主进程直接读系统光标位置（DIP 坐标），不依赖渲染进程在 150%/多屏缩放下的 screenX/screenY。
      this.moveNote(note, cursor.x - this.dragOffset.x, cursor.y - this.dragOffset.y)
    })

    ipcMain.on('note:drag-end', (event) => {
      const note = this.window
      if (!note || note.isDestroyed() || event.sender !== note.webContents) return
      this.endDrag(note)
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
      this.dragging = false
      this.dragOffset = null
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
    this.dragging = false
    this.dragOffset = null
    if (!note) return
    if (!note.isDestroyed()) {
      note.destroy()
    }
    this.window = null
  }

  dispose(): void {
    this.hide()
  }

  private endDrag(note: BrowserWindow): void {
    if (!this.dragging) return
    this.dragging = false
    this.dragOffset = null
    const bounds = note.getBounds()
    const clamped = this.clampToWorkArea(bounds.x, bounds.y, NOTE_WIDTH, NOTE_HEIGHT)
    // 松手后也使用带显式宽高的 setBounds，避免窗口在松手瞬间保留已经累计放大的尺寸。
    this.moveNote(note, clamped.x, clamped.y)
    this.savePosition(clamped.x, clamped.y)
  }

  /**
   * 只移动便签并固定窗口尺寸。
   *
   * 不能在 Windows 上反复调用 `setPosition()`：Electron 会把 `getSize()` 在 125%/150%/175%
   * 小数缩放下舍入后的读数回填给 SetBounds，透明无框窗口会随着每次 pointermove 不断变大
   * （本机 150% 缩放的隐藏窗口实测：60 次 setPosition 后 362×430 → 421×460）。
   * 每次移动都显式传回 NOTE_WIDTH × NOTE_HEIGHT，窗口尺寸就不会累积漂移。
   */
  private moveNote(note: BrowserWindow, x: number, y: number): void {
    note.setBounds(
      {
        x: Math.round(x),
        y: Math.round(y),
        width: NOTE_WIDTH,
        height: NOTE_HEIGHT
      },
      false
    )
  }

  private clampToWorkArea(
    x: number,
    y: number,
    width: number,
    height: number
  ): { x: number; y: number } {
    const display = screen.getDisplayMatching({ x, y, width, height })
    const area = display.workArea
    return {
      x: Math.max(area.x, Math.min(Math.round(x), area.x + Math.max(0, area.width - width))),
      y: Math.max(area.y, Math.min(Math.round(y), area.y + Math.max(0, area.height - height)))
    }
  }

  private positionFile(): string {
    return path.join(app.getPath('userData'), 'note-position.json')
  }

  private readSavedPosition(): { x: number; y: number } | null {
    try {
      const data = JSON.parse(fs.readFileSync(this.positionFile(), 'utf8')) as {
        x?: unknown
        y?: unknown
      }
      if (
        typeof data.x === 'number' &&
        typeof data.y === 'number' &&
        Number.isFinite(data.x) &&
        Number.isFinite(data.y)
      ) {
        return { x: data.x, y: data.y }
      }
    } catch {
      // 第一次使用或文件损坏时使用默认右上角位置。
    }
    return null
  }

  private savePosition(x: number, y: number): void {
    try {
      fs.writeFileSync(this.positionFile(), JSON.stringify({ x, y }))
    } catch {
      // 位置记忆失败不影响便签使用。
    }
  }

  private initialPosition(): { x: number; y: number } {
    const saved = this.readSavedPosition()
    if (saved) return this.clampToWorkArea(saved.x, saved.y, NOTE_WIDTH, NOTE_HEIGHT)

    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    return {
      x: area.x + area.width - NOTE_WIDTH - NOTE_MARGIN,
      y: area.y + NOTE_MARGIN
    }
  }
}
