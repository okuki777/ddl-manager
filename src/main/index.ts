import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createDbService, openDatabase } from './db'
import type { DbService } from './db'
import { registerIpc } from './ipc'
import { ReminderManager } from './reminders'

const APP_USER_MODEL_ID = 'com.okuki.ddlmanager'
const startHidden = process.argv.includes('--hidden')

function canWriteDirectory(directory: string): boolean {
  try {
    fs.mkdirSync(directory, { recursive: true })
    const probe = path.join(directory, `.write-test-${process.pid}-${Date.now()}`)
    fs.writeFileSync(probe, 'ok', 'utf-8')
    fs.unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

/**
 * 选择可写的用户数据目录。
 * 默认仍使用系统的 userData 目录；如果它不可写（例如受限的 Windows 环境），
 * 依次回退到 LocalAppData、程序目录下的 data、文档目录与用户目录。
 */
function pickUserDataDir(): string {
  const candidates: string[] = []
  const add = (directory: string | null | undefined): void => {
    if (directory && !candidates.includes(directory)) candidates.push(directory)
  }

  // 开发/测试时可以显式指定数据目录
  add(process.env.DDL_USER_DATA_DIR)
  add(app.getPath('userData'))
  if (process.env.LOCALAPPDATA) add(path.join(process.env.LOCALAPPDATA, 'ddl-manager'))
  add(path.join(path.dirname(app.getPath('exe')), 'data'))
  try {
    add(path.join(app.getPath('documents'), 'DDL-Manager'))
  } catch {
    // 无法读取文档目录时跳过
  }
  try {
    add(path.join(app.getPath('home'), 'DDL-Manager'))
  } catch {
    // 无法读取用户目录时跳过
  }

  for (const candidate of candidates) {
    if (canWriteDirectory(candidate)) return candidate
  }
  return app.getPath('userData')
}

app.setPath('userData', pickUserDataDir())
app.setAppUserModelId(APP_USER_MODEL_ID)

const dbPath = process.env.DDL_DB_PATH || path.join(app.getPath('userData'), 'ddl-manager.db')

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let trayIcon: ReturnType<typeof nativeImage.createFromPath> | null = null
let service: DbService | null = null
let reminderManager: ReminderManager | null = null
let isQuitting = false
let trayHintShown = false
const transientNotifications = new Set<Notification>()

function notifyViaTray(title: string, body: string): boolean {
  if (!tray) return false
  try {
    tray.displayBalloon(
      trayIcon
        ? {
            title,
            content: body,
            icon: trayIcon,
            iconType: 'custom',
            largeIcon: true,
            respectQuietTime: true
          }
        : {
            title,
            content: body,
            iconType: 'info',
            largeIcon: true,
            respectQuietTime: true
          }
    )
    return true
  } catch {
    return false
  }
}

function showSimpleNotification(title: string, body: string): void {
  const fallback = (): void => {
    notifyViaTray(title, body)
  }

  try {
    if (Notification.isSupported()) {
      const notification = new Notification({ title, body })
      transientNotifications.add(notification)
      const cleanup = (): void => {
        transientNotifications.delete(notification)
      }
      notification.on('click', () => {
        cleanup()
        showMainWindow()
      })
      notification.on('close', cleanup)
      notification.on('failed', () => {
        cleanup()
        fallback()
      })
      notification.show()
      return
    }
  } catch {
    // 系统通知不可用时改用托盘气泡
  }

  fallback()
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true)
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(showOnReady: boolean): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow

  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    title: 'DDL 管家',
    backgroundColor: '#F5F6FA',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = window

  window.once('ready-to-show', () => {
    if (showOnReady) window.show()
  })

  // 开启截止提醒时，关闭窗口改为隐藏到通知区域，让提醒继续运行。
  // 需要彻底退出时使用托盘菜单里的“退出”。
  window.on('close', (event) => {
    if (isQuitting) return
    const remindersEnabled = service?.getSettingsView().remindersEnabled ?? false
    if (!remindersEnabled) return
    event.preventDefault()
    window.hide()
    if (!trayHintShown) {
      trayHintShown = true
      showSimpleNotification(
        'DDL 管家仍在后台运行',
        '截止提醒已开启。右键通知区域图标可以退出。'
      )
    }
  })

  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return window
}

function createTray(): void {
  if (tray) return

  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : null,
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(process.cwd(), 'build', 'icon.ico')
  ].filter((candidate): candidate is string => Boolean(candidate))

  let icon = nativeImage.createEmpty()
  for (const candidate of candidates) {
    const loaded = nativeImage.createFromPath(candidate)
    if (!loaded.isEmpty()) {
      icon = loaded
      break
    }
  }
  trayIcon = icon

  try {
    tray = new Tray(icon)
    tray.setToolTip('DDL 管家')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: '打开 DDL 管家',
          click: () => showMainWindow()
        },
        { type: 'separator' },
        {
          label: '退出',
          click: () => {
            isQuitting = true
            app.quit()
          }
        }
      ])
    )
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
  } catch {
    tray = null
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, commandLine) => {
    // 开机自启动传入 --hidden 时保持安静；用户再次打开程序时显示主窗口。
    if (commandLine.includes('--hidden')) return
    showMainWindow()
  })

  app.whenReady().then(() => {
    try {
      const db = openDatabase(dbPath)
      const dbService = createDbService(db)
      service = dbService

      const manager = new ReminderManager(
        dbService,
        (reminders) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('reminders:due', reminders)
          }
        },
        showMainWindow,
        notifyViaTray
      )
      reminderManager = manager

      registerIpc(dbService, { version: app.getVersion(), dbPath }, {
        testReminder: () => manager.test(),
        onSettingsChanged: () => {
          manager.checkNow()
        }
      })

      createTray()
      const window = createWindow(!startHidden)
      window.webContents.once('did-finish-load', () => {
        manager.start()
      })

      app.on('activate', () => {
        showMainWindow()
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox(
        'DDL 管家启动失败',
        `无法初始化本地数据：${detail}\n\n数据库路径：${dbPath}`
      )
      app.quit()
    }
  })
}

app.on('before-quit', () => {
  isQuitting = true
  reminderManager?.stop()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
