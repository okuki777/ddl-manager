export type TaskFilter = 'all' | 'today' | 'week' | 'overdue' | 'done'

export type ViewName = 'dashboard' | 'tasks' | 'smart' | 'week' | 'stats' | 'settings'

export type View =
  | { name: 'dashboard' }
  | { name: 'tasks'; filter?: TaskFilter }
  | { name: 'task'; id: number }
  | { name: 'editor'; id?: number; note?: string }
  | { name: 'smart' }
  | { name: 'week' }
  | { name: 'stats' }
  | { name: 'settings' }
