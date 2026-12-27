import { clipboard, ClipboardItem, dialog } from 'electron'
import type { Surface } from './surface'
import { dirname, resolve, sep } from 'node:path'
import { readOpenText } from '../clipboard-text'
import { confirm } from './files'
import { encode, type Platform } from './platform'
import { guid, localPath, type NativeMessage, type Selections } from './policy'
import { clipboardPolicy, localClipboard, setClipboardPolicy } from './clipboard-policy'
import { activeRuntime, agentCall, nativeFile } from './runtime'

const imageLimit = 20 * 1024 * 1024
function textLimit(text: string | null) {
  if (text === null || Buffer.byteLength(text) > 2 * 1024 * 1024) throw Error('invalid')
  return text
}

export function checkPng(bytes: Buffer): void {
  if (
    bytes.length < 33 ||
    bytes.length > imageLimit ||
    bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
    bytes.toString('ascii', 12, 16) !== 'IHDR' ||
    bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 40000000
  )
    throw Error('invalid')
}

// The native protocol normally synchronizes even in the background. Only the
// focused environment with explicit permission can own the host clipboard.
export class WindowClipboard {
  private grant?: { connection: string; allowed: Promise<boolean> }
  private transfer = new AbortController()
  private cacheChecked = false
  private generation = 0
  constructor(
    private win: Surface,
    private config: string,
    private platform: Platform,
    private selections: Selections,
  ) {}

  cancel() {
    this.generation++
    this.transfer.abort()
    this.transfer = new AbortController()
  }
  reset() {
    this.grant = undefined
    this.cancel()
  }
  private active() {
    return !this.win.isDestroyed() && this.win.isFocused() && this.win.isVisible()
  }
  private manualOnly() {
    return process.platform === 'darwin' && !activeRuntime()?.helper
  }
  private async revision() {
    if (this.manualOnly()) return 0
    const rev = Number(await this.platform.request('revision'))
    if (!Number.isSafeInteger(rev) || rev < 0) throw Error('invalid')
    return rev
  }
  private async files() {
    const data = await this.platform.request('files')
    return data
      ? data.split(' ').map((item) => localPath(Buffer.from(item, 'base64').toString('utf8')))
      : []
  }
  private cache(action: string, id = '') {
    return nativeFile(this.config, 'clipboard-files', '', [
      'cache',
      JSON.stringify({ action, cache_id: id }),
    ])
  }
  private async collect() {
    const result = await this.cache('list')
    if (!Array.isArray(result.selections) || !result.selections.length) return
    const revision = await this.revision()
    const paths = (await this.files()).map((p) => resolve(p).toLowerCase() + sep)
    for (const entry of result.selections) {
      if (
        !Array.isArray(entry.paths) ||
        !entry.paths.length ||
        !/^[a-f0-9]{32}$/.test(entry.cache_id)
      )
        continue
      const root = dirname(resolve(entry.paths[0])).toLowerCase() + sep
      if (paths.some((path) => path.startsWith(root) || root.startsWith(path))) {
        this.cacheChecked = false
        continue
      }
      if (revision !== (await this.revision())) return
      await this.cache('release', entry.cache_id)
    }
  }

  private async permission(connection: string, manualOnly: boolean, current: () => boolean) {
    const local = async () =>
      localClipboard(await agentCall(this.config, 'client.context'), connection)
    const preference = await clipboardPolicy(this.config).catch(() => null)
    const remember =
      preference && !manualOnly && (await local().catch(() => false)) ? preference : null
    if (!current()) return false
    if (remember && remember.mode !== 'ask') return remember.mode === 'allow'
    if (!this.active()) {
      this.reset()
      return false
    }
    if (!remember)
      return confirm(
        this.win,
        manualOnly ? '允许此窗口手动使用 Mac 剪贴板？' : '允许此窗口与本机共享剪贴板？',
        manualOnly
          ? '仅允许前台手动复制和粘贴。传入文件请使用文件选择器。'
          : '仅在此窗口位于前台时同步文字和图片。粘贴文件时会再次确认。切换连接或关闭窗口后失效。',
      )
    const result = await dialog.showMessageBox(this.win.parent, {
      type: 'question',
      title: this.win.getTitle(),
      message: '允许与这台虚拟机共享剪贴板？',
      detail:
        '仅在此窗口位于前台时同步文字和图片。传入文件仍需单独确认。可在设置的隔离环境中更改。',
      buttons: ['取消', '仅本次允许', '始终允许', '始终拒绝'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (!current()) return false
    if (result.response === 2 || result.response === 3) {
      if (!(await local().catch(() => false)) || !current()) return false
      await setClipboardPolicy(
        this.config,
        remember.token,
        result.response === 2 ? 'allow' : 'deny',
        current,
      )
    }
    return result.response === 1 || result.response === 2
  }

  async invoke(r: NativeMessage) {
    const { action, connection, fields, read } = r
    if (action === 'clipboardSyncCancel') {
      this.cancel()
      return true
    }
    if (action === 'clipboardSyncRelease') {
      await nativeFile(this.config, 'clipboard-files', connection, ['release', guid(read('files'))])
      return { ok: true }
    }
    const unavailable = () => {
      if (action === 'clipboardRevision') return -1
      if (action === 'clipboardSyncRead') return { busy: true }
      if (action === 'clipboardSyncWrite') return { superseded: true, revision: -1 }
      throw Error('inactive')
    }
    const manualOnly = this.manualOnly()
    if (
      !this.active() ||
      (manualOnly && (action === 'clipboardRevision' || action.startsWith('clipboardSync')))
    )
      return unavailable()
    if (!this.grant || this.grant.connection !== connection) {
      this.cancel()
      const request = { connection, allowed: Promise.resolve(false) }
      this.grant = request
      request.allowed = this.permission(
        connection,
        manualOnly,
        () => this.grant === request && !this.win.isDestroyed(),
      ).catch(() => {
        if (this.grant === request) this.reset()
        return false
      })
    }
    const grant = this.grant
    if (!(await grant.allowed) || !this.active() || grant !== this.grant) return unavailable()
    const generation = this.generation
    const current = () => this.active() && generation === this.generation && grant === this.grant
    const revision = await this.revision()
    if (!current()) return unavailable()
    if (action === 'clipboardRevision') return revision
    if (action === 'clipboardRead') {
      const text = textLimit(await readOpenText(process.platform, clipboard))
      if (revision !== (await this.revision()) || !current()) throw Error('changed')
      return text
    }
    const sync = action === 'clipboardSyncRead'
    if (sync || action === 'clipboardReadContent') {
      const text = await readOpenText(process.platform, clipboard)
      if (text === null || !current()) return unavailable()
      const paths = manualOnly ? [] : await this.files()
      if (!current()) return unavailable()
      if (!manualOnly && !this.cacheChecked) {
        this.cacheChecked = true
        void this.collect().catch(() => {
          this.cacheChecked = false
        })
      }
      if (paths.length) {
        if (sync && fields.defer_files === true)
          return { revision, files_pending: true, count: paths.length }
        if (
          !current() ||
          !(await confirm(
            this.win,
            '允许将剪贴板中的文件传入此环境？',
            paths.slice(0, 5).join('\n') + '\n共 ' + paths.length + ' 项',
          ))
        )
          throw Error('canceled')
        if (revision !== (await this.revision()) || !current()) return unavailable()
        if (!sync) return this.selections.remember(paths, connection)
        const result = await nativeFile(
          this.config,
          'clipboard-files',
          connection,
          ['send', ...paths],
          this.transfer.signal,
        )
        if (typeof result.files !== 'string') throw Error('failed')
        const files = guid(result.files)
        if (revision !== (await this.revision()) || !current()) {
          await nativeFile(this.config, 'clipboard-files', connection, ['release', files])
          return unavailable()
        }
        return { files, revision }
      }
      const [item] = await clipboard.read()
      let content: { png: string } | { text: string }
      if (item?.types.includes('image/png') && !item.types.includes('text/rtf')) {
        const image = await item.getType('image/png')
        if (image.size > imageLimit) throw Error('invalid')
        const bytes = Buffer.from(await image.arrayBuffer())
        checkPng(bytes)
        content = { png: bytes.toString('base64') }
      } else content = { text: textLimit(text) }
      if (revision !== (await this.revision()) || !current()) return unavailable()
      return { revision, ...content }
    }
    if (action !== 'clipboardSyncWrite' && action !== 'clipboardWrite') throw Error('invalid')
    const manual = action === 'clipboardWrite'
    if (!manual && fields.revision !== revision) return { superseded: true, revision }
    if (!manual && fields.files) {
      const id = guid(read('files'))
      const data = await nativeFile(
        this.config,
        'clipboard-files',
        connection,
        ['receive', id],
        this.transfer.signal,
      )
      const cache = data.cache_id
      if (typeof cache !== 'string' || !/^[a-f0-9]{32}$/.test(cache)) throw Error('invalid')
      let published = false
      try {
        if (!Array.isArray(data.paths) || !data.paths.length || data.paths.length > 100)
          throw Error('invalid')
        const paths = data.paths.map((path) => encode(localPath(path)))
        if (!current()) return unavailable()
        const result = await this.platform.request(['drop', String(revision), ...paths].join(' '))
        if (result === 'changed') return { superseded: true, revision: await this.revision() }
        published = true
        this.cacheChecked = false
        await this.cache('publish', cache)
        return { revision: Number(result) }
      } finally {
        if (!published) await this.cache('release', cache).catch(() => {})
      }
    }
    if (!manual && fields.png) {
      const bytes = Buffer.from(read('png', 28 * 1024 * 1024), 'base64')
      checkPng(bytes)
      const png = new Blob([new Uint8Array(bytes)], { type: 'image/png' })
      if (revision !== (await this.revision()) || !current()) return unavailable()
      await clipboard.write([new ClipboardItem({ 'image/png': png })])
    } else {
      if (typeof fields.text !== 'string') throw Error('invalid')
      const text = textLimit(read('text', 2 * 1024 * 1024))
      const prior = await readOpenText(process.platform, clipboard)
      if (revision !== (await this.revision()) || !current() || (!manual && prior === null))
        return unavailable()
      if (prior === null || prior.replaceAll('\r\n', '\n') !== text.replaceAll('\r\n', '\n')) {
        if (text) await clipboard.writeText(text)
        else clipboard.clear()
      }
    }
    return manual ? true : { revision: await this.revision() }
  }
}
