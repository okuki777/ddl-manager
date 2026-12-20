import { app, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import { createDbService, openDatabase } from './db'
import { registerIpc } from './ipc'

// 允许开发/测试时把用户数据目录放到指定位置，正常使用时仍是系统的 userData 目录
if (process.env.DDL_USER_DATA_DIR) {
  app.setPath('userData', process.env.DDL_USER_DATA_DIR)
}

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
  const db = openDatabase(dbPath)
  const service = createDbService(db)
  registerIpc(service, { version: app.getVersion(), dbPath })
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
