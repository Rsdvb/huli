import { type BrowserWindow, dialog } from 'electron'
import { t } from '../i18n'
import { loadProfile } from './profile'
import { packVM, unpackVM } from './vm-package'

const filters = [{ name: 'Kite VM', extensions: ['kitevm'] }]
export async function transferVM(
  owner: BrowserWindow,
  root: string,
  password: string,
  id?: string,
) {
  const progress = (done: number, total: number) => {
    if (owner.isDestroyed()) throw Error('vmSource')
    owner.setProgressBar(done / Math.max(1, total))
  }
  try {
    if (id) {
      const { name } = await loadProfile(root, id)
      const selected = await dialog.showSaveDialog(owner, {
        title: t('vm.save'),
        filters,
        defaultPath: name + '.kitevm',
      })
      if (selected.canceled || !selected.filePath || owner.isDestroyed()) return
      const confirmed = await dialog.showMessageBox(owner, {
        type: 'warning',
        message: t('vm.saveConfirm', { name }),
        detail: t('vm.sensitive', { path: selected.filePath }),
        buttons: [t('vm.save'), t('isolation.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      })
      if (confirmed.response !== 0 || owner.isDestroyed()) return
      await packVM(root, id, selected.filePath, password, progress)
      return 'exported' as const
    }
    const selected = await dialog.showOpenDialog(owner, {
      title: t('vm.load'),
      filters,
      properties: ['openFile'],
    })
    if (selected.canceled || !selected.filePaths[0] || owner.isDestroyed()) return
    const imported = await unpackVM(
      root,
      selected.filePaths[0],
      password,
      async (name, bytes) => {
        if (owner.isDestroyed()) return false
        const answer = await dialog.showMessageBox(owner, {
          type: 'warning',
          message: t('vm.loadConfirm', { name }),
          detail: t('vm.trusted', { size: Math.ceil(bytes / 1024 / 1024), path: root }),
          buttons: [t('vm.load'), t('isolation.cancel')],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        })
        return answer.response === 0 && !owner.isDestroyed()
      },
      progress,
    )
    if (imported) return 'imported' as const
  } catch (e) {
    if (
      e instanceof Error &&
      ['badVM', 'vmDestination', 'vmSpace', 'duplicate', 'stale', 'stopFirst', 'vmSource'].includes(
        e.message,
      )
    )
      throw e
    throw Error(
      (e as NodeJS.ErrnoException).code === 'ENOSPC' ? 'vmSpace' : id ? 'vmSource' : 'badVM',
      { cause: e },
    )
  } finally {
    if (!owner.isDestroyed()) owner.setProgressBar(-1)
  }
}
