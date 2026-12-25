import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app, type BrowserWindow } from 'electron'

const HELPER_TIMEOUT_MS = 5000

function getWindowHandle(win: BrowserWindow): bigint | null {
  try {
    const raw = win.getNativeWindowHandle()
    if (!raw || raw.length === 0) return null
    return raw.length >= 8 ? raw.readBigUInt64LE(0) : BigInt(raw.readUInt32LE(0))
  } catch {
    return null
  }
}

function helperEnvironment(): NodeJS.ProcessEnv {
  try {
    // 某些 Windows 环境的系统临时目录对子进程不可写；PowerShell Add-Type 需要编译临时程序集。
    // 应用自己的数据目录是已经验证过可写的，因此把辅助进程的 TEMP/TMP 指到它的子目录。
    const directory = path.join(app.getPath('userData'), 'note-helper-temp')
    fs.mkdirSync(directory, { recursive: true })
    return { ...process.env, TEMP: directory, TMP: directory }
  } catch {
    return process.env
  }
}

function buildScript(handle: bigint, pid: number, expectedTitle: string): string {
  const escapedTitle = expectedTitle.replace(/'/g, "''")
  return `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class DdlNoteZOrder
{
    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    public static int ShowAtBottom(string handleText, uint expectedPid, string expectedTitle)
    {
        long handleValue;
        if (!long.TryParse(handleText, out handleValue)) return 2;

        var hWnd = new IntPtr(handleValue);
        uint pid;
        GetWindowThreadProcessId(hWnd, out pid);
        if (pid != expectedPid) return 3;

        var title = new StringBuilder(64);
        GetWindowText(hWnd, title, title.Capacity);
        if (title.ToString() != expectedTitle) return 4;

        // HWND_BOTTOM (1) + SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW
        const uint flags = 0x0001u | 0x0002u | 0x0010u | 0x0040u;
        if (!SetWindowPos(hWnd, new IntPtr(1), 0, 0, 0, 0, flags)) return 5;
        return 0;
    }
}
"@
exit ([DdlNoteZOrder]::ShowAtBottom('${handle.toString()}', [uint32]${pid}, '${escapedTitle}'))
`
}

/**
 * 在 Windows 上把便签窗口显示到非置顶窗口 Z 序的最底层（桌面之上、所有应用窗口之下），
 * 并且不激活窗口。这样便签只会在桌面露出，不会盖住其他应用；它本身也不会成为置顶窗口。
 *
 * Electron 没有发送窗口到底层的 API，因此通过系统自带的 Windows PowerShell 调用
 * user32!SetWindowPos。返回 true 表示已经显示；失败时由调用方决定如何回退。
 */
export function showWindowAtBottom(win: BrowserWindow): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)

  const handle = getWindowHandle(win)
  if (handle === null) return Promise.resolve(false)

  let title = ''
  try {
    title = win.getTitle()
  } catch {
    return Promise.resolve(false)
  }
  if (!title) return Promise.resolve(false)

  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const powershell = path.join(
    systemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  if (!fs.existsSync(powershell)) return Promise.resolve(false)

  const script = buildScript(handle, process.pid, title)
  const encoded = Buffer.from(script, 'utf16le').toString('base64')

  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let child: ReturnType<typeof spawn> | null = null
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(ok)
    }

    try {
      child = spawn(
        powershell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-ExecutionPolicy',
          'Bypass',
          '-EncodedCommand',
          encoded
        ],
        { windowsHide: true, stdio: 'ignore', env: helperEnvironment() }
      )
    } catch {
      resolve(false)
      return
    }

    timer = setTimeout(() => {
      if (settled) return
      try {
        child?.kill()
      } catch {
        // 已经结束或无法结束时忽略，按失败回退。
      }
      finish(false)
    }, HELPER_TIMEOUT_MS)

    child.once('error', () => finish(false))
    child.once('exit', (code) => finish(code === 0))
  })
}
