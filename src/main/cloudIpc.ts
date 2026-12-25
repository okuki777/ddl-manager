import { ipcMain } from 'electron'
import type {
  CloudConflictStrategy,
  CloudLoginInput,
  CloudRegisterInput
} from '../shared/types'
import type { CloudSyncManager } from './cloudSync'

export function registerCloudIpc(cloud: CloudSyncManager): void {
  ipcMain.handle('cloud:state', () => cloud.getState())

  ipcMain.handle('cloud:login', (_event, input: CloudLoginInput) => cloud.login(input))

  ipcMain.handle('cloud:register', (_event, input: CloudRegisterInput) => cloud.register(input))

  ipcMain.handle('cloud:logout', () => cloud.logout())

  ipcMain.handle('cloud:sync-now', () => cloud.syncNow())

  ipcMain.handle('cloud:resolve-conflict', (_event, strategy: CloudConflictStrategy) => {
    if (strategy !== 'pull-remote' && strategy !== 'push-local') {
      throw new Error('不支持的冲突处理方式。')
    }
    return cloud.resolveConflict(strategy)
  })

  ipcMain.handle('cloud:set-auto-sync', (_event, enabled: boolean) => {
    return cloud.setAutoSync(Boolean(enabled))
  })
}
