import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { app, dialog, type BrowserWindow } from 'electron'
import type { HostResult } from '@shared/agent-host'
import type { ChatFileResult } from '@shared/session-move'
import { safeName } from '@shared/file-name'
import { t } from '../i18n'
import type { SessionMoverDeps } from '../session-move'
import { maskSecrets } from '../session-export/mask'
import { ChatError } from './codec'
import { adopt, candidates, collect, type Ask } from './conversation'
import type { Request, Reply } from './worker'

async function work(request: Request) {
  const { default: workerPath } = await import('./worker?modulePath')
  return new Promise<Extract<Reply, { ok: true }>>((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: request })
    worker.once('message', (reply: Reply) => {
      if (reply.ok) resolve(reply)
      else reject(reply.reason === 'io' ? new Error('File error') : new ChatError(reply.reason))
      void worker.terminate()
    })
    worker.on('error', reject)
    worker.once('exit', () => reject(new Error('Chat worker stopped')))
  })
}

const busy = new Set<number>()
export async function chatFile(
  window: BrowserWindow | null,
  operation: 'save' | 'open',
  value: string,
  deps: SessionMoverDeps,
): Promise<ChatFileResult> {
  if (!window || window.isDestroyed()) return null
  const id = window.id
  if (busy.has(id)) return { kind: 'error', message: t('chatFile.busy') }
  busy.add(id)
  const ask: Ask = (method, params) =>
    deps.call(null, method, params) as Promise<HostResult<typeof method>>
  const filters = [{ name: t('chatFile.filter'), extensions: ['kitechat'] }]
  try {
    if (operation === 'save') {
      const { chat, omitted } = await collect(ask, value)
      if (!chat.messages.length) throw new ChatError('empty')
      const name = safeName(maskSecrets(chat.title), 'chat').slice(0, 96)
      const choice = await dialog.showSaveDialog(window, {
        title: t('chatFile.save'),
        filters,
        defaultPath: path.join(app.getPath('downloads'), name + '.kitechat'),
      })
      if (choice.canceled || !choice.filePath) return null
      const file = choice.filePath.toLowerCase().endsWith('.kitechat')
        ? choice.filePath
        : choice.filePath + '.kitechat'
      await work({ file, chat })
      return { kind: 'saved', omitted }
    }
    const choice = await dialog.showOpenDialog(window, {
      title: t('chatFile.open'),
      filters,
      properties: ['openFile'],
    })
    if (choice.canceled || !choice.filePaths[0]) return null
    const { prepared } = await work({ file: choice.filePaths[0] })
    if (!prepared) throw new ChatError('invalid')
    const agent = candidates(await ask('agents.list', {}), prepared)[0]
    if (!agent) return { kind: 'error', message: t('chatFile.noAgent') }
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      title: t('chatFile.open'),
      message: t('chatFile.question', { title: prepared.title || t('chatFile.untitled') }),
      detail: t('chatFile.detail', { total: prepared.count, project: value, agent: agent.name }),
      buttons: [t('chatFile.confirm'), t('chatFile.cancel')],
      defaultId: 1,
      cancelId: 1,
    })
    if (response !== 0) return null
    const imported = await adopt(ask, prepared, agent, value)
    return { kind: 'imported', ...imported }
  } catch (error) {
    if (error instanceof ChatError) return { kind: 'error', message: t(`chatFile.${error.reason}`) }
    deps.log(
      'warn',
      'Chat file ' + operation + ' failed: ' + (error instanceof Error ? error.name : 'unknown'),
    )
    return {
      kind: 'error',
      message: t(operation === 'save' ? 'chatFile.saveError' : 'chatFile.openError'),
    }
  } finally {
    busy.delete(id)
  }
}
