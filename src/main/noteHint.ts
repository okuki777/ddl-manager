import { BrowserWindow, screen } from 'electron'
import path from 'node:path'

const HINT_WIDTH = 420
const HINT_HEIGHT = 104
const HINT_MARGIN = 16
const HINT_DURATION_MS = 5000

/**
 * 最小化后短暂提示“便签在桌面层，按 Win+D 查看”。
 *
 * 便签为了不盖住其他应用而被放在桌面层，桌面被窗口占满时用户看不到它；
 * 这个提示窗口只显示 5 秒，不会抢焦点，也不会响应鼠标（点击会穿透到下面的窗口）。
 */
export class NoteHintManager {
  private window: BrowserWindow | null = null
  private hideTimer: NodeJS.Timeout | null = null

  show(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.positionWindow()
      this.window.showInactive()
      this.armHideTimer()
      return
    }

    const hint = new BrowserWindow({
      width: HINT_WIDTH,
      height: HINT_HEIGHT,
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
      focusable: false,
      alwaysOnTop: true,
      hasShadow: false,
      title: 'DDL 便签提示',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.window = hint
    hint.setIgnoreMouseEvents(true)

    hint.on('closed', () => {
      if (this.window === hint) {
        this.window = null
        this.clearTimer()
      }
    })
    hint.once('ready-to-show', () => {
      if (this.window !== hint || hint.isDestroyed()) return
      this.positionWindow()
      hint.showInactive()
      this.armHideTimer()
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) {
      const base = devUrl.endsWith('/') ? devUrl : `${devUrl}/`
      void hint.loadURL(new URL('hint.html', base).toString()).catch(() => this.hide())
    } else {
      void hint.loadFile(path.join(__dirname, '../renderer/hint.html')).catch(() => this.hide())
    }
  }

  hide(): void {
    this.clearTimer()
    const hint = this.window
    this.window = null
    if (hint && !hint.isDestroyed()) hint.destroy()
  }

  dispose(): void {
    this.hide()
  }

  private armHideTimer(): void {
    this.clearTimer()
    this.hideTimer = setTimeout(() => this.hide(), HINT_DURATION_MS)
  }

  private clearTimer(): void {
    if (!this.hideTimer) return
    clearTimeout(this.hideTimer)
    this.hideTimer = null
  }

  private positionWindow(): void {
    if (!this.window || this.window.isDestroyed()) return
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const { x, y, width, height } = display.workArea
    this.window.setBounds({
      x: Math.round(x + width - HINT_WIDTH - HINT_MARGIN),
      y: Math.round(y + height - HINT_HEIGHT - HINT_MARGIN),
      width: HINT_WIDTH,
      height: HINT_HEIGHT
    })
  }
}
