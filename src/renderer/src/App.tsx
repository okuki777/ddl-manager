import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { localDateString } from '@shared/repeat'
import type {
  AppInfo,
  Course,
  SettingsInput,
  SettingsView,
  TaskInput,
  TaskWithSubtasks
} from '@shared/types'
import { Sidebar } from './components/Sidebar'
import { Toast, type ToastMessage } from './components/Toast'
import { Dashboard } from './pages/Dashboard'
import { SettingsPage } from './pages/SettingsPage'
import { SmartInput } from './pages/SmartInput'
import { StatsPage } from './pages/StatsPage'
import { TaskDetail } from './pages/TaskDetail'
import { TaskEditor } from './pages/TaskEditor'
import { TaskList } from './pages/TaskList'
import { WeekView } from './pages/WeekView'
import type { TaskFilter, View, ViewName } from './view'

function friendlyError(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.replace(
      /^Error invoking remote method '[^']+': (?:Error: )?/,
      ''
    )
    return message || fallback
  }
  return fallback
}

export default function App() {
  const [tasks, setTasks] = useState<TaskWithSubtasks[]>([])
  const [courses, setCourses] = useState<Course[]>([])
  const [settings, setSettings] = useState<SettingsView | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [view, setView] = useState<View>({ name: 'dashboard' })
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const pendingRepeatIds = useRef<Set<number>>(new Set())

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'success') => {
    setToast({ id: Date.now(), text, tone })
  }, [])

  const closeToast = useCallback(() => setToast(null), [])

  const reload = useCallback(async () => {
    const [taskList, courseList] = await Promise.all([
      window.api.listTasks(),
      window.api.listCourses()
    ])
    setTasks(taskList)
    setCourses(courseList)
    setLoadError(null)
  }, [])

  // 便签模式下完成任务不会自动刷新隐藏的主窗口；
  // 主窗口重新显示并获得焦点时重新读取任务和课程。
  useEffect(() => {
    const refresh = (): void => {
      void reload().catch(() => {})
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [reload])

  // 周期任务以本地日期判断“今天是否已打卡”；跨过零点后刷新一次，
  // 避免窗口一直开着时按钮仍停留在昨天的已打卡状态。
  useEffect(() => {
    let lastDate = localDateString()
    const timer = window.setInterval(() => {
      const currentDate = localDateString()
      if (currentDate !== lastDate) {
        lastDate = currentDate
        void reload().catch(() => {})
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [reload])

  useEffect(() => {
    const off = window.api.onCloudEvent((event) => {
      if (event.dataChanged) {
        void (async () => {
          try {
            await reload()
            const settingsView = await window.api.getSettings()
            setSettings(settingsView)
            showToast(event.message || '已从云端同步', 'success')
          } catch (error) {
            showToast(friendlyError(error, '刷新云端数据失败'), 'error')
          }
        })()
      } else if (event.kind === 'conflict') {
        showToast('云端与本机都有新修改，请到「设置 → 云同步」处理', 'info')
      } else if (event.kind === 'error') {
        showToast(event.message || '云同步失败', 'error')
      }
    })
    return off
  }, [reload, showToast])

  useEffect(() => {
    let active = true

    void (async () => {
      try {
        const [taskList, courseList, settingsView] = await Promise.all([
          window.api.listTasks(),
          window.api.listCourses(),
          window.api.getSettings()
        ])
        if (!active) return
        setTasks(taskList)
        setCourses(courseList)
        setSettings(settingsView)
      } catch (error) {
        if (active) setLoadError(friendlyError(error, '读取本地数据失败'))
      } finally {
        if (active) setLoading(false)
      }
    })()

    window.api
      .getAppInfo()
      .then((info) => {
        if (active) setAppInfo(info)
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [])

  const handleRetry = useCallback(async () => {
    setLoading(true)
    try {
      await reload()
      const settingsView = await window.api.getSettings()
      setSettings(settingsView)
    } catch (error) {
      setLoadError(friendlyError(error, '读取本地数据失败'))
    } finally {
      setLoading(false)
    }
  }, [reload])

  const handleLoadSample = useCallback(async () => {
    try {
      const result = await window.api.loadSampleData()
      if (result.ok) {
        await reload()
        setView({ name: 'dashboard' })
        showToast('示例数据已载入，可以直接开始体验')
      } else {
        showToast(result.message ?? '未能载入示例数据', 'info')
      }
    } catch (error) {
      showToast(friendlyError(error, '载入示例数据失败'), 'error')
    }
  }, [reload, showToast])

  const handleSave = useCallback(
    async (input: TaskInput, id?: number): Promise<boolean> => {
      try {
        const saved =
          id !== undefined ? await window.api.updateTask(id, input) : await window.api.createTask(input)
        await reload()
        setView({ name: 'task', id: saved.id })
        showToast(id !== undefined ? '任务已更新' : '任务已创建')
        return true
      } catch (error) {
        showToast(friendlyError(error, '保存任务失败'), 'error')
        return false
      }
    },
    [reload, showToast]
  )

  const handleDelete = useCallback(
    async (id: number): Promise<boolean> => {
      try {
        await window.api.deleteTask(id)
        await reload()
        setView({ name: 'tasks' })
        showToast('任务已删除')
        return true
      } catch (error) {
        showToast(friendlyError(error, '删除任务失败'), 'error')
        return false
      }
    },
    [reload, showToast]
  )

  const handleRepeatCheckIn = useCallback(
    async (task: TaskWithSubtasks) => {
      if (pendingRepeatIds.current.has(task.id)) return
      pendingRepeatIds.current.add(task.id)
      try {
        const updated = await window.api.checkInTask(task.id)
        await reload()
        if (updated.status === 'done') {
          showToast(
            `第 ${updated.repeat_done}/${updated.repeat_target} 次打卡完成，周期任务已自动结束`
          )
        } else {
          showToast(
            `今日打卡完成（${updated.repeat_done}/${updated.repeat_target}），明天可再打一次`
          )
        }
      } catch (error) {
        showToast(friendlyError(error, '打卡失败'), 'error')
      } finally {
        pendingRepeatIds.current.delete(task.id)
      }
    },
    [reload, showToast]
  )

  const handleRepeatUndo = useCallback(
    async (task: TaskWithSubtasks) => {
      if (pendingRepeatIds.current.has(task.id)) return
      pendingRepeatIds.current.add(task.id)
      try {
        const updated = await window.api.undoTodayCheckIn(task.id)
        await reload()
        showToast(
          updated.status === 'done' ? '已撤销今日打卡' : '已撤销今日打卡，任务重新打开'
        )
      } catch (error) {
        showToast(friendlyError(error, '撤销打卡失败'), 'error')
      } finally {
        pendingRepeatIds.current.delete(task.id)
      }
    },
    [reload, showToast]
  )

  const handleToggleDone = useCallback(
    async (task: TaskWithSubtasks) => {
      if (task.repeat_target !== null) {
        await handleRepeatCheckIn(task)
        return
      }
      try {
        await window.api.setTaskStatus(task.id, task.status === 'done' ? 'todo' : 'done')
        await reload()
        showToast(task.status === 'done' ? '已恢复为待办' : '任务已完成')
      } catch (error) {
        showToast(friendlyError(error, '更新任务状态失败'), 'error')
      }
    },
    [handleRepeatCheckIn, reload, showToast]
  )

  const handleToggleSubtask = useCallback(
    async (subtaskId: number, done: boolean) => {
      try {
        await window.api.setSubtaskDone(subtaskId, done)
        await reload()
      } catch (error) {
        showToast(friendlyError(error, '更新子任务失败'), 'error')
      }
    },
    [reload, showToast]
  )

  const handleSaveSettings = useCallback(
    async (input: SettingsInput): Promise<boolean> => {
      try {
        const saved = await window.api.saveSettings(input)
        setSettings(saved)
        showToast('设置已保存')
        return true
      } catch (error) {
        showToast(friendlyError(error, '保存设置失败'), 'error')
        return false
      }
    },
    [showToast]
  )

  const handleDataChanged = useCallback(async () => {
    try {
      await reload()
      const settingsView = await window.api.getSettings()
      setSettings(settingsView)
    } catch (error) {
      showToast(friendlyError(error, '刷新数据失败'), 'error')
    }
  }, [reload, showToast])

  const handleShowTasks = useCallback((filter: TaskFilter) => {
    setView({ name: 'tasks', filter })
  }, [])

  const handleNewTask = useCallback(() => {
    setView({ name: 'editor' })
  }, [])

  const handleOpenTask = useCallback((id: number) => {
    setView({ name: 'task', id })
  }, [])

  const handleShowWeek = useCallback(() => {
    setView({ name: 'week' })
  }, [])

  const active: ViewName =
    view.name === 'dashboard' ||
    view.name === 'smart' ||
    view.name === 'week' ||
    view.name === 'stats' ||
    view.name === 'settings'
      ? view.name
      : 'tasks'
  const currentTask = view.name === 'task' ? tasks.find((task) => task.id === view.id) ?? null : null
  const editingTask =
    view.name === 'editor' && view.id !== undefined
      ? tasks.find((task) => task.id === view.id) ?? null
      : null
  const editorTaskId = view.name === 'editor' ? view.id : undefined
  const editorNote = view.name === 'editor' ? view.note : undefined

  let page: ReactNode
  if (view.name === 'dashboard') {
    page = (
      <Dashboard
        tasks={tasks}
        courses={courses}
        loading={loading}
        dailyMinutes={settings?.dailyMinutes ?? 120}
        onNewTask={handleNewTask}
        onLoadSample={handleLoadSample}
        onOpenTask={handleOpenTask}
        onToggleDone={handleToggleDone}
        onShowTasks={handleShowTasks}
        onShowWeek={handleShowWeek}
      />
    )
  } else if (view.name === 'tasks') {
    page = (
      <TaskList
        tasks={tasks}
        initialFilter={view.filter}
        loading={loading}
        onOpenTask={handleOpenTask}
        onNewTask={handleNewTask}
        onToggleDone={handleToggleDone}
      />
    )
  } else if (view.name === 'smart') {
    page = (
      <SmartInput
        tasks={tasks}
        courses={courses}
        settings={settings}
        onSave={handleSave}
        onGoSettings={() => setView({ name: 'settings' })}
        onManual={(rawText) => setView({ name: 'editor', note: rawText })}
      />
    )
  } else if (view.name === 'week') {
    page = (
      <WeekView
        tasks={tasks}
        dailyMinutes={settings?.dailyMinutes ?? 120}
        onOpenTask={handleOpenTask}
        onSmart={() => setView({ name: 'smart' })}
        onNewTask={handleNewTask}
      />
    )
  } else if (view.name === 'stats') {
    page = (
      <StatsPage
        tasks={tasks}
        courses={courses}
        dailyMinutes={settings?.dailyMinutes ?? 120}
        onNewTask={handleNewTask}
        onSmart={() => setView({ name: 'smart' })}
        onShowTasks={handleShowTasks}
      />
    )
  } else if (view.name === 'settings') {
    page = (
      <SettingsPage
        settings={settings}
        onSave={handleSaveSettings}
        onDataChanged={handleDataChanged}
      />
    )
  } else if (view.name === 'editor') {
    page = (
      <TaskEditor
        key={editorTaskId ?? 'new'}
        task={editingTask}
        courses={courses}
        initialNote={editorNote}
        onCancel={() =>
          setView(
            editorTaskId !== undefined ? { name: 'task', id: editorTaskId } : { name: 'tasks' }
          )
        }
        onSave={handleSave}
      />
    )
  } else if (currentTask) {
    page = (
      <TaskDetail
        task={currentTask}
        onBack={() => setView({ name: 'tasks' })}
        onEdit={() => setView({ name: 'editor', id: currentTask.id })}
        onDelete={handleDelete}
        onToggleStatus={handleToggleDone}
        onCheckInToday={handleRepeatCheckIn}
        onUndoTodayCheckIn={handleRepeatUndo}
        onToggleSubtask={handleToggleSubtask}
      />
    )
  } else if (loading) {
    page = (
      <div className="page">
        <div className="loading-block">
          <span className="spinner" />
          正在读取本地数据…
        </div>
      </div>
    )
  } else {
    page = (
      <div className="page">
        <div className="card card-pad">
          <div className="empty">
            <div className="empty-icon">?</div>
            <p className="empty-title">没有找到这个任务</p>
            <p className="empty-desc">它可能已经被删除了。</p>
            <div className="empty-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setView({ name: 'tasks' })}
              >
                回到任务列表
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        active={active}
        version={appInfo?.version ?? ''}
        onNavigate={setView}
        onNew={handleNewTask}
      />
      <main className="main">
        {loadError ? (
          <div className="error-banner" role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleRetry()}
            >
              重试
            </button>
          </div>
        ) : null}
        {page}
      </main>
      {toast ? <Toast toast={toast} onClose={closeToast} /> : null}
    </div>
  )
}
