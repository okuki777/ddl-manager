import { AlertTriangle, CalendarDays } from 'lucide-react'
import type { Conflict } from '@shared/conflicts'

export function ConflictList({ conflicts }: { conflicts: Conflict[] }) {
  return (
    <div className="conflict-list">
      {conflicts.map((conflict) => (
        <div key={conflict.id} className={`conflict-item severity-${conflict.severity}`}>
          <div className="conflict-icon">
            {conflict.type === 'same_day' ? <CalendarDays size={16} /> : <AlertTriangle size={16} />}
          </div>
          <div className="conflict-body">
            <div className="conflict-title">{conflict.title}</div>
            <div className="conflict-detail">{conflict.detail}</div>
          </div>
          <span className={`conflict-tag tag-${conflict.severity}`}>
            {conflict.severity === 'danger' ? '需要调整' : '留意'}
          </span>
        </div>
      ))}
    </div>
  )
}
