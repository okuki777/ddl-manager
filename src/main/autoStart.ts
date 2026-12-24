import { app } from 'electron'

interface LoginItemTarget {
  path: string
  args: string[]
}

/**
 * 开机自启动目标。
 * 这个 Windows 环境的 Electron 需要 --no-sandbox 才能启动；自启动时同时传 --hidden，
 * 只驻留系统通知区域，不弹出主窗口。开发模式需要把项目路径一起传给 electron 可执行文件。
 */
function loginItemTarget(): LoginItemTarget {
  if (app.isPackaged) {
    return { path: process.execPath, args: ['--no-sandbox', '--hidden'] }
  }
  return { path: process.execPath, args: ['--no-sandbox', app.getAppPath(), '--hidden'] }
}

export function isAutoStartEnabled(): boolean {
  try {
    const target = loginItemTarget()
    return app.getLoginItemSettings({ path: target.path, args: target.args }).openAtLogin
  } catch {
    return false
  }
}

export function setAutoStart(enabled: boolean): boolean {
  try {
    const target = loginItemTarget()
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: target.path,
      args: target.args
    })
    return app.getLoginItemSettings({ path: target.path, args: target.args }).openAtLogin === enabled
  } catch {
    return false
  }
}
