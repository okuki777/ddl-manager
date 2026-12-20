/// <reference types="vite/client" />

import type { DdlApi } from '@shared/api'

declare global {
  interface Window {
    api: DdlApi
  }
}

export {}
