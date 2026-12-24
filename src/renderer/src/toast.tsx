import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ReminderToastPayload } from '@shared/types'
import { ReminderPopup } from './components/ReminderPopup'
import './toast.css'

interface ToastState {
  payload: ReminderToastPayload
  sequence: number
}

function ToastApp() {
  const [toast, setToast] = useState<ToastState | null>(null)

  useEffect(() => {
    window.api.onToastData((payload) => {
      setToast((current) => ({ payload, sequence: (current?.sequence ?? 0) + 1 }))
    })
  }, [])

  if (!toast) return null
  return <ReminderPopup key={toast.sequence} payload={toast.payload} />
}

createRoot(document.getElementById('toast-root')!).render(<ToastApp />)
