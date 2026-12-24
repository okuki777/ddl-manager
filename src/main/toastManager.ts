import { BrowserWindow, ipcMain, screen } from 'electron'
import path from 'node:path'
import { REMINDER_TOAST_DURATION_MS } from '../shared/reminders'
import type {
  DeadlineReminder,
  ReminderToastPayload,
  ToastAction
} from '../shared/types'

const TOAST_WIDTH = 408
const TOAST_HEIGHT = 118
const TOAST_MARGIN = 12

/**
 * 类似 Steam 游戏通知的右下角悬浮提醒。
 *
 * - 独立的无边框透明 BrowserWindow，不进入任务栏；
 * - focusable: false + showInactive()，显示时不抢焦点，不打断当前正在用的程序；
 * - 不使用主窗口，也不在主窗口里盖一层遮罩；
 * - 固定在当前鼠标所在屏幕的右下角（任务栏工作区之上）；
 * - 8 秒后自动收起；多个提醒排队，一张一张显示。
 */
export class ToastManager {
  private window: BrowserWindow | null = null
  private loaded = false
  private queue: DeadlineReminder[] = []
  private current: DeadlineReminder | null = null
  private hideTimer: NodeJS.Timeout | null = null

  constructor(private readonly onOpenMain: () => void) {
    ipcMain.handle('toast:action', (_event, action: ToastAction) => {
      this.handleAction(action)
    })
  }

  /** 把一批提醒加入悬浮窗队列；返回是否成功创建/保留了悬浮窗。 */
  enqueue(reminders: DeadlineReminder[]): boolean {
    if (reminders.length === 0) return false
    try {
      this.ensureWindow()
    } catch {
      return false
    }
    this.queue.push(...reminders)
    if (this.loaded) this.showNext()
    return true
  }

  dispose(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
    this.queue = []
    this.current = null
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
    this.loaded = false
  }

  private ensureWindow(): void {
    if (this.window && !this.window.isDestroyed()) return
    this.loaded = false

    const toast = new BrowserWindow({
      width: TOAST_WIDTH,
      height: TOAST_HEIGHT,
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
      title: 'DDL 提醒',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    this.window = toast
    toast.on('closed', () => {
      if (this.window === toast) {
        this.window = null
        this.loaded = false
      }
    })
    toast.webContents.once('did-finish-load', () => {
      if (this.window !== toast) return
      this.loaded = true
      this.showNext()
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) {
      const base = devUrl.endsWith('/') ? devUrl : `${devUrl}/`
      void toast.loadURL(new URL('toast.html', base).toString())
    } else {
      void toast.loadFile(path.join(__dirname, '../renderer/toast.html'))
    }
  }

  private showNext(): void {
    if (this.current || this.queue.length === 0) return
    if (!this.window || this.window.isDestroyed() || !this.loaded) return

    const reminder = this.queue.shift()
    if (!reminder) return
    this.current = reminder

    this.positionWindow()
    const payload: ReminderToastPayload = {
      reminder,
      pendingCount: this.queue.length,
      durationMs: REMINDER_TOAST_DURATION_MS
    }
    this.window.webContents.send('toast:data', payload)
    this.window.showInactive()

    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = setTimeout(() => this.finishCurrent(), REMINDER_TOAST_DURATION_MS)
  }

  private positionWindow(): void {
    if (!this.window || this.window.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursor)
    const { x, y, width, height } = display.workArea
    this.window.setBounds({
      x: Math.round(x + width - TOAST_WIDTH - TOAST_MARGIN),
      y: Math.round(y + height - TOAST_HEIGHT - TOAST_MARGIN),
      width: TOAST_WIDTH,
      height: TOAST_HEIGHT
    })
  }

  private finishCurrent(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
    if (this.window && !this.window.isDestroyed()) this.window.hide()
    this.current = null
    // 队列里还有提醒时立即显示下一张。
    if (this.queue.length > 0) this.showNext()
  }

  private handleAction(action: ToastAction): void {
    if (action === 'view') {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer)
        this.hideTimer = null
      }
      if (this.window && !this.window.isDestroyed()) this.window.hide()
      this.current = null
      this.queue = []
      this.onOpenMain()
      return
    }
    if (action === 'dismiss') this.finishCurrent()
  }
}
