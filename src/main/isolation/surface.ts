import { BrowserWindow, WebContentsView, type WebPreferences } from 'electron'
import type { IsolationBounds } from '@shared/isolation'
import { backgroundPlace, keepInBackground, testInBackground } from '../test-window'
import { liveContents } from '../live-contents'
import { fitDock } from './dock-policy'
import { pauseGuest } from './browser-route'

export type DockTarget = { parent: BrowserWindow; key: string; rect: IsolationBounds | null }

// A webContents belongs to one VM for its lifetime. Moving the view between
// containers must not recreate a login, copy cookies or expose the Kite preload.
export class Surface {
  readonly view: WebContentsView
  readonly contents: Electron.WebContents
  private owner: BrowserWindow | null = null
  private dock: DockTarget | null = null
  private displayed = false
  private unwatch?: () => void
  onState = () => {}
  onMove = () => {}
  onClipboardChange = () => {}
  onClose = () => {}

  constructor(
    private readonly title: string,
    webPreferences: WebPreferences,
  ) {
    this.view = new WebContentsView({ webPreferences })
    const { webContents } = this.view
    this.contents = webContents
    this.view.setVisible(false)
    this.contents.on('focus', () => this.onState())
    this.contents.on('blur', () => this.onState())
    this.contents.once('destroyed', () => {
      this.releaseParent()
      this.onClose()
    })
  }

  get parent() {
    if (!this.owner || this.owner.isDestroyed()) throw Error('inactive')
    return this.owner
  }
  get placement(): DockTarget | null {
    return this.dock
  }
  isDestroyed() {
    return this.contents.isDestroyed()
  }
  isVisible() {
    return (
      !this.isDestroyed() &&
      this.displayed &&
      !!this.owner &&
      !this.owner.isDestroyed() &&
      this.owner.isVisible() &&
      !this.owner.isMinimized()
    )
  }
  isFocused() {
    return this.isVisible() && this.parent.isFocused() && this.contents.isFocused()
  }
  getTitle() {
    return this.title
  }
  setBackgroundColor(color: string) {
    this.view.setBackgroundColor(color)
  }
  show() {
    if (!this.owner || this.owner.isDestroyed() || (this.dock && !this.displayed)) return
    if (this.owner.isMinimized()) this.owner.restore()
    this.owner.show()
  }
  focus() {
    if (this.isVisible() && !testInBackground()) {
      this.parent.focus()
      this.contents.focus()
    }
  }
  close() {
    this.destroy()
  }
  destroy() {
    this.releaseParent()
    if (!this.contents.isDestroyed()) this.contents.close({ waitForBeforeUnload: false })
  }

  private releaseParent() {
    if (this.dock) pauseGuest(this.dock.key)
    const previous = this.owner
    const popup = !this.dock
    this.unwatch?.()
    this.unwatch = undefined
    this.owner = null
    this.dock = null
    this.displayed = false
    if (previous && !previous.isDestroyed()) {
      previous.contentView.removeChildView(this.view)
      if (popup) previous.destroy()
    }
  }

  present(target: DockTarget | null) {
    if (this.isDestroyed() || target?.parent.isDestroyed()) throw Error('closed')
    if (this.dock && target && this.dock.parent !== target.parent) throw Error('busy')
    if (this.owner && ((!target && !this.dock) || (target && this.dock?.key === target.key))) {
      this.show()
      this.focus()
      return
    }
    this.onMove()
    this.view.setVisible(false)
    this.releaseParent()
    const parent =
      target?.parent ??
      new BrowserWindow({
        title: this.title,
        width: 1260,
        height: 850,
        minWidth: 820,
        minHeight: 560,
        show: false,
        autoHideMenuBar: true,
        ...(testInBackground() ? backgroundPlace() : {}),
        webPreferences: {
          sandbox: true,
          nodeIntegration: false,
          contextIsolation: true,
          devTools: false,
        },
      })
    if (!target) {
      if (testInBackground()) keepInBackground(parent)
      parent.setMenu(null)
    }
    const host = liveContents(parent)
    if (!host) throw Error('closed')
    this.owner = parent
    this.dock = target
    parent.contentView.addChildView(this.view)
    const state = () => this.onState()
    const closed = () => this.destroy()
    const hide = () => {
      if (this.dock) this.layout(null)
    }
    const resize = () => this.resize()
    parent.on('closed', closed)
    parent.on('resize', resize)
    parent.on('focus', state)
    parent.on('blur', state)
    parent.on('show', state)
    parent.on('hide', state)
    parent.on('minimize', state)
    parent.on('restore', state)
    host.on('did-start-loading', hide)
    host.on('render-process-gone', hide)
    this.unwatch = () => {
      parent.removeListener('closed', closed)
      parent.removeListener('resize', resize)
      parent.removeListener('focus', state)
      parent.removeListener('blur', state)
      parent.removeListener('show', state)
      parent.removeListener('hide', state)
      parent.removeListener('minimize', state)
      parent.removeListener('restore', state)
      if (!parent.isDestroyed() && !host.isDestroyed()) {
        host.removeListener('did-start-loading', hide)
        host.removeListener('render-process-gone', hide)
      }
    }
    this.resize()
    if (!target) {
      this.show()
      this.focus()
    }
  }
  layout(rect: IsolationBounds | null) {
    if (!this.dock) return
    this.dock.rect = rect
    this.resize()
  }
  private resize() {
    if (!this.owner || this.owner.isDestroyed() || this.isDestroyed()) return
    const { width, height } = this.owner.contentView.getBounds()
    const rect = this.dock
      ? fitDock(this.dock.rect, width, height, liveContents(this.owner)?.getZoomFactor() ?? 0)
      : { x: 0, y: 0, width, height }
    if (rect) {
      this.view.setBounds(rect)
      // Keep the workbench usable in a narrower browser pane.
      const zoom = this.dock ? Math.max(0.5, Math.min(1, rect.width / 880, rect.height / 600)) : 1
      if (Math.abs(this.contents.getZoomFactor() - zoom) > 0.005) this.contents.setZoomFactor(zoom)
    }
    this.displayed = !!rect
    this.view.setVisible(this.displayed)
    this.onState()
  }
}
