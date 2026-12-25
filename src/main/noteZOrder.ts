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

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attribute, ref int value, int size);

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
    private const int GWL_EXSTYLE = -20;
    private const int GWLP_HWNDPARENT = -8;
    private const long WS_CHILD = 0x40000000L;
    private const long WS_MINIMIZEBOX = 0x00020000L;
    private const long WS_MAXIMIZEBOX = 0x00010000L;
    private const long WS_EX_TOOLWINDOW = 0x00000080L;
    private const long WS_EX_APPWINDOW = 0x00040000L;
    private const long WS_EX_NOACTIVATE = 0x08000000L;
    private const int DWMWA_EXCLUDED_FROM_PEEK = 12;
    private static readonly IntPtr HWND_BOTTOM = new IntPtr(1);

    private static IntPtr FindDesktopHost()
    {
        IntPtr visibleHost = IntPtr.Zero;
        IntPtr anyHost = IntPtr.Zero;

        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            // 桌面图标宿主 SHELLDLL_DefView 的父窗口就是桌面层窗口：
            // Windows 11 24H2+ 上是 Progman；旧版或部分经典桌面布局下是顶层 WorkerW。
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

        // 不调用 SetParent：在 Windows 11 24H2+ 上 Progman 是 WS_EX_NOREDIRECTIONBITMAP
        // 桌面宿主，把 Electron/透明 DirectComposition 窗口变成它的子窗口后，窗口虽然存在
        // 但会透明不显示（本机 v0.5.3 的实测结果）。
        // 改用顶层窗口 + 桌面宿主作为 Owner：窗口保持正常的顶层渲染路径；Owner 为桌面
        // 宿主时，Win+D/显示桌面提升桌面宿主，Owner 窗口也会一起留在桌面上。
        long style = GetWindowLongPtr(hWnd, GWL_STYLE).ToInt64();
        if ((style & WS_CHILD) != 0) return 9;
        long topLevelStyle = style & ~(WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
        if (topLevelStyle != style)
        {
            SetWindowLongPtr(hWnd, GWL_STYLE, new IntPtr(topLevelStyle));
        }

        long exStyle = GetWindowLongPtr(hWnd, GWL_EXSTYLE).ToInt64();
        long nextExStyle = (exStyle & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        if (nextExStyle != exStyle)
        {
            SetWindowLongPtr(hWnd, GWL_EXSTYLE, new IntPtr(nextExStyle));
        }

        // 跨进程修改 Owner 时关联输入队列，避免 ERROR_ACCESS_DENIED；辅助进程首次调用
        // AttachThreadInput 前需要已有消息队列，因此先触发一次 PeekMessage。
        uint windowPid;
        uint hostPid;
        uint windowThread = GetWindowThreadProcessId(hWnd, out windowPid);
        uint hostThread = GetWindowThreadProcessId(host, out hostPid);
        uint currentThread = GetCurrentThreadId();
        MSG queueProbe;
        PeekMessage(out queueProbe, IntPtr.Zero, 0, 0, 0);
        bool attachedHost = hostThread != currentThread && AttachThreadInput(currentThread, hostThread, true);
        bool attachedWindow = windowThread != currentThread && windowThread != hostThread && AttachThreadInput(currentThread, windowThread, true);

        SetWindowLongPtr(hWnd, GWLP_HWNDPARENT, host);
        if (GetWindowLongPtr(hWnd, GWLP_HWNDPARENT) != host)
        {
            if (attachedWindow) AttachThreadInput(currentThread, windowThread, false);
            if (attachedHost) AttachThreadInput(currentThread, hostThread, false);
            return 6;
        }

        // 顶层窗口放到 Z 序最底层；Windows 会保留 Owner 窗口必须在 Owner 之上的约束，
        // 所以它仍在桌面宿主之上、所有普通应用窗口之下。
        // SWP_FRAMECHANGED 应用样式变化；不要带 SWP_SHOWWINDOW，显示和绘制交给 Electron。
        const uint flags = 0x0001u | 0x0002u | 0x0010u | 0x0020u;
        bool placed = SetWindowPos(hWnd, HWND_BOTTOM, 0, 0, 0, 0, flags);

        if (attachedWindow) AttachThreadInput(currentThread, windowThread, false);
        if (attachedHost) AttachThreadInput(currentThread, hostThread, false);
        if (!placed) return 7;
        if (GetWindowLongPtr(hWnd, GWLP_HWNDPARENT) != host) return 8;

        // Aero Peek/显示桌面的预览会把普通窗口淡出；把便签排除在 Peek 之外。
        int excludedFromPeek = 1;
        DwmSetWindowAttribute(hWnd, DWMWA_EXCLUDED_FROM_PEEK, ref excludedFromPeek, sizeof(int));
        return 0;
    }
}
"@
exit ([DdlNoteZOrder]::ShowOnDesktop('${handle.toString()}', [uint32]${pid}, '${escapedTitle}'))
`
}

/**
 * 在 Windows 上把便签绑定到桌面宿主（SHELLDLL_DefView 所在的顶层窗口，通常是 Progman），
 * 并放到顶层窗口 Z 序的最底层；窗口仍保持为顶层窗口，由调用方用 Electron `showInactive()` 显示。
 *
 * 这里不能用 `SetParent` 把 Electron 便签变成桌面宿主的子窗口：Windows 11 24H2+ 的
 * Progman 是 WS_EX_NOREDIRECTIONBITMAP，透明 DirectComposition 子窗口会存在但不可见。
 * 改用 Owner 关系（GWLP_HWNDPARENT）：其他应用窗口始终盖在便签上面，而 Win+D/显示桌面
 * 提升桌面宿主时，Owner 为桌面宿主的便签仍会留在桌面上。同时移除最小化框并把窗口排除出
 * Aero Peek，进一步避免显示桌面时被隐藏。
 *
 * Electron 没有修改 Owner 的 API，因此通过系统自带的 Windows PowerShell 调用 user32!SetWindowLongPtr。
 * 返回 true 表示已绑定并放到最底层；失败时由调用方回退为普通非置顶窗口。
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
