import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => {
  const state = {
    openAtLogin: false,
    lastSettings: null as
      | { openAtLogin?: boolean; path?: string; args?: string[] }
      | null
  }
  return {
    state,
    app: {
      isPackaged: true,
      getAppPath: vi.fn(() => 'C:\\dev\\ddl-manager'),
      setLoginItemSettings: vi.fn((settings: { openAtLogin?: boolean; path?: string; args?: string[] }) => {
        state.openAtLogin = Boolean(settings.openAtLogin)
        state.lastSettings = settings
      }),
      getLoginItemSettings: vi.fn(() => ({ openAtLogin: state.openAtLogin }))
    }
  }
})

vi.mock('electron', () => ({ app: electronMock.app }))

import { isAutoStartEnabled, setAutoStart } from '../src/main/autoStart'

describe('开机自启动参数', () => {
  beforeEach(() => {
    electronMock.app.isPackaged = true
    electronMock.state.openAtLogin = false
    electronMock.state.lastSettings = null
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
})
