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

/**
 * 保存开机自启动设置并在失败时抛出统一的用户提示。
 * 注意 setAutoStart() 返回的是“设置结果是否与期望一致”，不是系统当前状态；
 * 开启和关闭都应直接按这个成功标记判断，不能把返回值当成 openAtLogin 再和 enabled 比较。
 */
export function updateAutoStart(enabled: boolean): void {
  if (!setAutoStart(enabled)) {
    throw new Error('无法更新开机自启动设置，请检查系统权限或安全软件。')
  }
}
