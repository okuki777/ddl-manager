import { app, BrowserWindow, dialog, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createDbService, openDatabase } from './db'
import { registerIpc } from './ipc'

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

const dbPath = process.env.DDL_DB_PATH || path.join(app.getPath('userData'), 'ddl-manager.db')

function createWindow(): void {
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

  window.once('ready-to-show', () => window.show())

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
}

app.whenReady().then(() => {
  try {
    const db = openDatabase(dbPath)
    const service = createDbService(db)
    registerIpc(service, { version: app.getVersion(), dbPath })
    createWindow()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    dialog.showErrorBox(
      'DDL 管家启动失败',
      `无法初始化本地数据：${detail}\n\n数据库路径：${dbPath}`
    )
    app.quit()
    return
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
