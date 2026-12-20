export type TaskFilter = 'all' | 'today' | 'week' | 'overdue' | 'done'

export type View =
  | { name: 'dashboard' }
  | { name: 'tasks'; filter?: TaskFilter }
  | { name: 'task'; id: number }
  | { name: 'editor'; id?: number }
