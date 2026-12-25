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
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr hWndParent, IntPtr hWndChildAfter, string lpszClass, string lpszWindow);

    [DllImport("user32.dll")]
    private static extern IntPtr GetParent(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public UIntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);

    private const int GWL_STYLE = -16;
    private const long WS_CHILD = 0x40000000L;
    private const long WS_POPUP = 0x80000000L;

    private static IntPtr FindDesktopHost()
    {
        IntPtr visibleHost = IntPtr.Zero;
        IntPtr anyHost = IntPtr.Zero;

        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            // 桌面图标宿主 SHELLDLL_DefView 的父窗口就是桌面层：
            // 传统桌面是 Progman；某些 Windows 桌面效果下是承载它的 WorkerW。
            if (FindWindowEx(hWnd, IntPtr.Zero, "SHELLDLL_DefView", null) == IntPtr.Zero)
            {
                return true;
            }
            if (anyHost == IntPtr.Zero) anyHost = hWnd;
            if (IsWindowVisible(hWnd))
            {
                visibleHost = hWnd;
                return false;
            }
            return true;
        }, IntPtr.Zero);

        if (visibleHost != IntPtr.Zero) return visibleHost;
        if (anyHost != IntPtr.Zero) return anyHost;
        return FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Progman", null);
    }

    public static int ShowOnDesktop(string handleText, uint expectedPid, string expectedTitle)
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

        IntPtr host = FindDesktopHost();
        if (host == IntPtr.Zero) return 5;

        // 让窗口成为桌面宿主的子窗口：Win+D/显示桌面时不会把子窗口一起最小化，
        // 同时它仍位于所有顶层应用窗口之下。GWL_STYLE 需要从顶层窗口改成子窗口。
        long style = GetWindowLongPtr(hWnd, GWL_STYLE).ToInt64();
        long childStyle = (style & ~WS_POPUP) | WS_CHILD;
        if (childStyle != style)
        {
            SetWindowLongPtr(hWnd, GWL_STYLE, new IntPtr(childStyle));
        }

        // SetParent 跨进程修改父窗口时，需要把当前线程、便签所属线程、桌面所属线程的输入队列关联；
        // 否则可能返回 ERROR_ACCESS_DENIED（例如 Electron 进程以低完整性级别运行时）。
        uint ownerPid;
        uint hostPid;
        uint ownerThread = GetWindowThreadProcessId(hWnd, out ownerPid);
        uint hostThread = GetWindowThreadProcessId(host, out hostPid);
        uint currentThread = GetCurrentThreadId();
        MSG queueProbe;
        PeekMessage(out queueProbe, IntPtr.Zero, 0, 0, 0);
        bool attachedHost = hostThread != currentThread && AttachThreadInput(currentThread, hostThread, true);
        bool attachedOwner = ownerThread != currentThread && ownerThread != hostThread && AttachThreadInput(currentThread, ownerThread, true);

        SetParent(hWnd, host);
        IntPtr parentAfter = GetParent(hWnd);

        if (attachedOwner) AttachThreadInput(currentThread, ownerThread, false);
        if (attachedHost) AttachThreadInput(currentThread, hostThread, false);
        if (parentAfter != host) return 6;

        // HWND_TOP 在桌面宿主的子窗口中置顶；顶层应用窗口仍整体盖在桌面之上。
        // SWP_FRAMECHANGED 应用样式变化，SWP_SHOWWINDOW 显示窗口且不激活。
        const uint flags = 0x0001u | 0x0002u | 0x0010u | 0x0020u | 0x0040u;
        if (!SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0, flags)) return 7;
        if (GetParent(hWnd) != host) return 8;
        if (!IsWindowVisible(hWnd)) return 9;
        return 0;
    }
}
"@
exit ([DdlNoteZOrder]::ShowOnDesktop('${handle.toString()}', [uint32]${pid}, '${escapedTitle}'))
`
}

/**
 * 在 Windows 上把便签嵌入桌面宿主（SHELLDLL_DefView 的父窗口，通常是 Progman 或 WorkerW），
 * 并在桌面宿主的子窗口里置顶显示、不激活窗口。
 *
 * 这样便签是桌面的一部分：其他顶层应用窗口始终盖在它上面，但 Win+D/显示桌面时
 * 便签不会像普通顶层窗口那样被一起最小化，仍会留在桌面上。
 *
 * Electron 没有修改父窗口的 API，因此通过系统自带的 Windows PowerShell 调用 user32!SetParent。
 * 返回 true 表示已嵌入并显示；失败时由调用方决定如何回退。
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
