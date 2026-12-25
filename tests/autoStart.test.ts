import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => {
  const state = {
    openAtLogin: false,
    lastSettings: null as
      | { openAtLogin?: boolean; path?: string; args?: string[] }
      | null
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  return {
    state,
    handlers,
    app: {
      isPackaged: true,
      getAppPath: vi.fn(() => 'C:\\dev\\ddl-manager'),
      getPath: vi.fn(() => 'C:\\Users\\test\\Documents'),
      setLoginItemSettings: vi.fn((settings: { openAtLogin?: boolean; path?: string; args?: string[] }) => {
        state.openAtLogin = Boolean(settings.openAtLogin)
        state.lastSettings = settings
      }),
      getLoginItemSettings: vi.fn(() => ({ openAtLogin: state.openAtLogin }))
    },
    ipcMain: {
      handle: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      })
    },
    BrowserWindow: {
      fromWebContents: vi.fn(() => null)
    },
    dialog: {
      showSaveDialog: vi.fn(),
      showOpenDialog: vi.fn()
    }
  }
})

vi.mock('electron', () => ({
  app: electronMock.app,
  ipcMain: electronMock.ipcMain,
  BrowserWindow: electronMock.BrowserWindow,
  dialog: electronMock.dialog
}))

import { isAutoStartEnabled, setAutoStart, updateAutoStart } from '../src/main/autoStart'
import { createDbService, openDatabase } from '../src/main/db'
import { registerIpc } from '../src/main/ipc'

describe('开机自启动参数', () => {
  beforeEach(() => {
    electronMock.app.isPackaged = true
    electronMock.state.openAtLogin = false
    electronMock.state.lastSettings = null
    electronMock.handlers.clear()
    vi.clearAllMocks()
  })

  it('打包版用当前 exe 启动，并带上 --no-sandbox 与 --hidden', () => {
    expect(isAutoStartEnabled()).toBe(false)
    expect(setAutoStart(true)).toBe(true)
    expect(electronMock.app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      path: process.execPath,
      args: ['--no-sandbox', '--hidden']
    })
    expect(electronMock.app.getLoginItemSettings).toHaveBeenCalledWith({
      path: process.execPath,
      args: ['--no-sandbox', '--hidden']
    })
    expect(isAutoStartEnabled()).toBe(true)
  })

  it('开发版把项目路径一起传给 electron 可执行文件', () => {
    electronMock.app.isPackaged = false
    expect(setAutoStart(true)).toBe(true)
    expect(electronMock.app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      path: process.execPath,
      args: ['--no-sandbox', 'C:\\dev\\ddl-manager', '--hidden']
    })
  })

  it('可以关闭自启动', () => {
    setAutoStart(true)
    expect(setAutoStart(false)).toBe(true)
    expect(isAutoStartEnabled()).toBe(false)
  })

  it('设置失败时返回 false，而不是抛出异常', () => {
    electronMock.app.setLoginItemSettings.mockImplementationOnce(() => {
      throw new Error('access denied')
    })
    expect(setAutoStart(true)).toBe(false)

    electronMock.app.setLoginItemSettings.mockImplementationOnce(() => undefined)
    electronMock.app.getLoginItemSettings.mockReturnValueOnce({ openAtLogin: false })
    expect(setAutoStart(true)).toBe(false)
  })

  it('关闭自启动不会被误判为失败（修复保存设置时误报权限错误）', () => {
    setAutoStart(true)
    expect(() => updateAutoStart(false)).not.toThrow()
    expect(isAutoStartEnabled()).toBe(false)
  })

  it('开启自启动成功时不抛错，系统设置失败时抛出权限提示', () => {
    expect(() => updateAutoStart(true)).not.toThrow()
    expect(isAutoStartEnabled()).toBe(true)

    electronMock.app.setLoginItemSettings.mockImplementationOnce(() => {
      throw new Error('access denied')
    })
    expect(() => updateAutoStart(true)).toThrow(
      '无法更新开机自启动设置，请检查系统权限或安全软件。'
    )
  })

  it('设置页保存 autoStart=false 时不会误报权限错误（v0.5.7 回归）', () => {
    const db = openDatabase(':memory:')
    try {
      registerIpc(createDbService(db), { version: 'test', dbPath: ':memory:' })
      const handler = electronMock.handlers.get('settings:save')
      expect(handler).toBeTypeOf('function')
      if (!handler) return

      const savedOff = handler({}, { autoStart: false }) as { autoStart: boolean }
      expect(savedOff.autoStart).toBe(false)

      const savedOn = handler({}, { autoStart: true }) as { autoStart: boolean }
      expect(savedOn.autoStart).toBe(true)

      const savedOffAgain = handler({}, { autoStart: false }) as { autoStart: boolean }
      expect(savedOffAgain.autoStart).toBe(false)
    } finally {
      db.close()
    }
  })
})
