import type { SessionManager } from '../sessions'
import { invalidParams } from '../errors'
import type { ConnectRequest, PanelRequest } from '@shared/isolation-panel'

export function isolationHandlers(sessions: Pick<SessionManager, 'isolationTask'>) {
  return {
    'sessions.isolationAccess': (p: PanelRequest, { portId }: { portId: string }) =>
      sessions.isolationTask(p.sessionId, portId, (conn, sessionId) => {
        if (!conn.isolationAccess) throw invalidParams('请更新电脑端纸鸢。')
        return conn.isolationAccess({ ...p, sessionId })
      }),
    'sessions.isolationConnect': (p: ConnectRequest, { portId }: { portId: string }) =>
      sessions.isolationTask(p.sessionId, portId, (conn, sessionId) => {
        if (!conn.isolationConnect) throw invalidParams('请更新电脑端纸鸢。')
        return conn.isolationConnect({ choice: p.choice, sessionId })
      }),
  }
}
