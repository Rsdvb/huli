import { app, dialog } from 'electron'
import type { Surface } from './surface'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { localPath, fileOperation, guid, type NativeMessage, type Selections } from './policy'
import { encode, type Platform } from './platform'
import { nativeFile, isolationRuntime } from './runtime'

export async function confirm(win: Surface, message: string, detail: string): Promise<boolean> {
  if (win.isDestroyed() || !win.isFocused()) return false
  const result = await dialog.showMessageBox(win.parent, {
    type: 'question',
    title: win.getTitle(),
    message,
    detail,
    buttons: ['取消', '允许'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return result.response === 1 && !win.isDestroyed()
}

function validateFolder(path: string) {
  const dir = resolve(localPath(path)).toLowerCase()
  const state = resolve(isolationRuntime().root).toLowerCase()
  const data = resolve(app.getPath('userData')).toLowerCase()
  const home = resolve(homedir()).toLowerCase()
  if (
    dirname(dir) === dir ||
    dir === home ||
    dir === data ||
    dir.startsWith(data + sep) ||
    data.startsWith(dir + sep) ||
    dir === state ||
    dir.startsWith(state + sep) ||
    state.startsWith(dir + sep) ||
    ['.ssh', '.aws', '.claude-cage', '.codex', '.gnupg'].some(
      (key) => dir === join(home, key) || dir.startsWith(join(home, key) + sep),
    )
  )
    throw Error('invalid')
}

export async function nativeFiles(
  win: Surface,
  config: string,
  platform: Platform,
  selected: Selections,
  r: NativeMessage,
  signal: AbortSignal,
) {
  if (!win.isFocused()) throw Error('inactive')
  const { action, connection, read, fields } = r
  const save = async (title: string, defaultPath: string, extension?: string) => {
    const result = await dialog.showSaveDialog(win.parent, {
      title,
      defaultPath,
      ...(extension
        ? { filters: [{ name: extension.toUpperCase(), extensions: [extension] }] }
        : {}),
    })
    if (result.canceled || !result.filePath || signal.aborted) return ''
    const path = localPath(result.filePath)
    if (extension && !path.toLowerCase().endsWith('.' + extension)) throw Error('invalid')
    return path
  }
  switch (action) {
    case 'exportDiagnostics': {
      const path = await save('导出诊断包', 'kite-diagnostics.zip', 'zip')
      if (!path) return { canceled: true }
      await nativeFile(config, 'diagnostics', connection || 'local', [path], signal)
      return { canceled: false }
    }
    case 'saveRecoveryKey': {
      const key = read('key', 71)
      if (!/^[A-F0-9]{8}(-[A-F0-9]{8}){7}$/.test(key)) throw Error('invalid')
      const path = await save('保存账户恢复密钥，请使用新文件名', '账户恢复密钥.txt', 'txt')
      if (!path) return false
      if (process.platform === 'darwin') {
        await writeFile(path, key + '\n', { flag: 'wx', mode: 0o600 })
        return true
      }
      return (await platform.request('save ' + encode(path) + ' ' + key)) === 'saved'
    }
    case 'importTheme': {
      const result = await dialog.showOpenDialog(win.parent, {
        title: '导入主题',
        filters: [{ name: 'JSON', extensions: ['json'] }],
        properties: ['openFile'],
      })
      if (result.canceled || !result.filePaths.length || signal.aborted) return ''
      const file = localPath(result.filePaths[0])
      const stat = await lstat(file)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) throw Error('invalid')
      return (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
    }
    case 'exportTheme': {
      const text = read('text', 262144)
      const theme = JSON.parse(text)
      if (Buffer.byteLength(text) > 262144 || theme.format !== 'cage-theme' || theme.version !== 1)
        throw Error('invalid')
      const path = await save('导出主题', 'kite-theme.json', 'json')
      if (!path) return false
      await writeFile(path, text, 'utf8')
      return true
    }
    case 'chooseFolder':
    case 'shareLocalProject': {
      const cloud = action === 'shareLocalProject'
      const mode = read('mode')
      if (cloud && (!connection || !['read', 'write'].includes(mode))) throw Error('invalid')
      const storage = !cloud && read('purpose') === 'environmentStorage'
      const title = storage
        ? '选择空文件夹保存镜像和虚拟磁盘'
        : cloud
          ? mode === 'write'
            ? '远程环境可读取、修改和删除此项目中的文件'
            : '远程环境可读取此项目中的文件'
          : '选择要共享给当前环境的项目文件夹'
      const result = await dialog.showOpenDialog(win.parent, {
        title,
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled || !result.filePaths.length || signal.aborted)
        return cloud ? { canceled: true } : ''
      const path = result.filePaths[0]
      validateFolder(path)
      if (!storage) {
        const stat = await lstat(path)
        if (
          !stat.isDirectory() ||
          stat.isSymbolicLink() ||
          (await lstat(join(path, '整理清单.md')).then(
            () => true,
            () => false,
          ))
        )
          throw Error('invalid')
      }
      return cloud ? nativeFile(config, 'share-project', connection, [mode, path], signal) : path
    }
    case 'chooseUploadFiles': {
      const { canceled, filePaths } = await dialog.showOpenDialog(win.parent, {
        title: '选择要传入此环境的文件',
        properties: fields.multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
      })
      if (canceled || !filePaths.length || signal.aborted) return { canceled: true }
      return selected.remember(filePaths.map(localPath), connection)
    }
    case 'uploadHostFiles': {
      const args = fileOperation(r)
      const paths = await selected.take(guid(read('selection')), connection)
      return nativeFile(config, 'upload-files', connection, [...args, ...paths], signal)
    }
    case 'desktopFileAction': {
      const args = fileOperation(r)
      if (!(await confirm(win, '允许在本机打开文件？', '请仅打开来自可信项目的文件。')))
        return { canceled: true }
      return nativeFile(config, 'desktop-file', connection, args, signal)
    }
    case 'browserDownloadAction':
    case 'saveBrowserDownload': {
      const args = fileOperation(r)
      if (args[0] === 'save') {
        const file = basename(read('name'))
          .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
          .replace(/[. ]+$/, '')
        const dest = await save('将虚拟机下载另存到本机', file || 'download')
        if (!dest) return { canceled: true }
        args.push(dest)
      } else if (
        args[0] === 'open' &&
        !(await confirm(win, '允许在本机打开下载文件？', '请确认文件来自可信站点。'))
      )
        return { canceled: true }
      return nativeFile(config, 'browser-file', connection, args, signal)
    }
    default:
      throw Error('invalid')
  }
}
