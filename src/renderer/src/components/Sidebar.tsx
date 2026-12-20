import {
  BarChart3,
  CalendarRange,
  CheckCheck,
  Database,
  LayoutDashboard,
  ListTodo,
  Plus,
  Settings,
  Sparkles
} from 'lucide-react'
import type { View, ViewName } from '../view'

interface SidebarProps {
  active: ViewName
  version: string
  onNavigate: (view: View) => void
  onNew: () => void
}

export function Sidebar({ active, version, onNavigate, onNew }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <CheckCheck size={21} strokeWidth={2.4} />
        </div>
        <div>
          <div className="brand-name">DDL 管家</div>
          <div className="brand-sub">截止日期 · 任务拆解</div>
        </div>
      </div>

      <button type="button" className="btn btn-primary sidebar-add" onClick={onNew}>
        <Plus size={16} />
        新建任务
      </button>

      <nav className="nav" aria-label="主导航">
        <button
          type="button"
          className={`nav-item ${active === 'dashboard' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'dashboard' })}
        >
          <LayoutDashboard size={17} />
          仪表盘
        </button>
        <button
          type="button"
          className={`nav-item ${active === 'tasks' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'tasks' })}
        >
          <ListTodo size={17} />
          全部任务
        </button>
        <button
          type="button"
          className={`nav-item ${active === 'smart' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'smart' })}
        >
          <Sparkles size={17} />
          智能录入
        </button>
        <button
          type="button"
          className={`nav-item ${active === 'week' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'week' })}
        >
          <CalendarRange size={17} />
          一周计划
        </button>
        <button
          type="button"
          className={`nav-item ${active === 'stats' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'stats' })}
        >
          <BarChart3 size={17} />
          统计
        </button>
      </nav>

      <div className="sidebar-foot">
        <button
          type="button"
          className={`nav-item ${active === 'settings' ? 'active' : ''}`}
          onClick={() => onNavigate({ name: 'settings' })}
        >
          <Settings size={17} />
          设置
        </button>
        <div className="local-card">
          <Database size={16} />
          <div>
            <strong>本地数据</strong>
            <span>任务与课程保存在这台电脑上</span>
          </div>
        </div>
        <div className="version">{version ? `v${version}` : ''}</div>
      </div>
    </aside>
  )
}
