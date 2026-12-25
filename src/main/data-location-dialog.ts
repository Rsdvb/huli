import { app, dialog, type BrowserWindow } from 'electron'
import { startDataLocation, dataDestination, scheduleDataMove } from './data-location'
import { t } from './i18n'

let original: string | undefined
export function applyDataHome(userDataSwitch: string) {
  // Keep the lock on the stable original folder across moves and updates.
  if (!userDataSwitch.trim()) {
    const base = app.getPath('userData')
    original = base
    const zh = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh')
    try {
      const location = startDataLocation(base)
      if (location.path !== base) {
        app.setPath('userData', location.path)
        app.setPath('sessionData', location.path)
      }
      if (location.failed)
        dialog.showErrorBox(
          'Kite',
          zh
            ? '数据复制或校验失败，继续使用原目录。请检查剩余空间、目录权限和文件链接。'
            : 'Copy or verification failed. Keeping the original folder. Check free space, permissions and links.',
        )
    } catch {
      dialog.showErrorBox(
        'Kite',
        zh
          ? '找不到已选择的数据目录。请接回原磁盘并检查文件夹后再启动。'
          : 'Selected data folder unavailable. Reconnect the disk and check the folder before restarting.',
      )
      app.exit(1)
      throw Error('Data location unavailable')
    }
  }
}

export async function chooseDataHome(
  owner: BrowserWindow,
  restart: (after: () => Promise<void>) => boolean,
) {
  const base = original
  if (!base || owner.isDestroyed()) return 'unsupported' as const
  const current = app.getPath('userData')
  const selected = await dialog.showOpenDialog(owner, {
    title: t('dataMove.pick'),
    properties: ['openDirectory', 'createDirectory'],
  })
  if (selected.canceled || owner.isDestroyed()) return 'cancelled' as const
  const parent = selected.filePaths[0]
  try {
    const target = dataDestination(current, parent)
    const res = await dialog.showMessageBox(owner, {
      type: 'warning',
      message: t('dataMove.confirm'),
      detail: t('dataMove.detail', { current, target }),
      buttons: [t('dataMove.restart'), t('dataMove.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    if (res.response !== 0 || owner.isDestroyed()) return 'cancelled' as const
    if (
      !restart(async () => {
        try {
          scheduleDataMove(base, current, parent)
        } catch {
          dialog.showErrorBox(t('dataMove.confirm'), t('dataMove.failed'))
        }
      })
    )
      return 'failed' as const
    return 'scheduled' as const
  } catch {
    return 'failed' as const
  }
}
