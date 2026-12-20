import { CheckCheck, Database, LayoutDashboard, ListTodo, Plus } from 'lucide-react'
import type { View } from '../view'

interface SidebarProps {
  active: 'dashboard' | 'tasks'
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
      </nav>

      <div className="sidebar-foot">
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
