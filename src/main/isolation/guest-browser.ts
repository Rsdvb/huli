import { dialog } from 'electron'
import type { Surface } from './surface'
import { agentCall, callEngine } from './runtime'
import { summarize } from './status'
import { useGuest } from './browser-route'
import { testInBackground } from '../test-window'

// The account browser is streamed to Cage. Browser.tabs is the editor's
// chrome, not the account's Firefox tabs. Never substitute the host DOM.
export function attachBrowser(
  session: string,
  key: string,
  view: Surface,
  name: string,
  config: string,
  clone: string,
) {
  const parent = view.parent
  let browser = ''
  const visible = () =>
    !view.isDestroyed() &&
    view.isVisible() &&
    !parent.isDestroyed() &&
    parent.isFocused() &&
    view.placement?.key === key
  useGuest(session, {
    owner: parent.id,
    clone,
    key,
    run: async (task, live) => {
      const ensure = async () => {
        if (!visible() || !live() || testInBackground()) throw Error('inactive')
        if (
          summarize(await callEngine(config, 'status')).state !== 'ready' ||
          !visible() ||
          !live()
        )
          throw Error('blocked')
      }
      await ensure()
      if (task.kind === 'capture' && !browser) throw Error('missing')
      const capture = task.kind === 'capture'
      const response = await dialog.showMessageBox(parent, {
        type: 'question',
        title: 'Kite · ' + name,
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        message: capture
          ? '将当前隔离浏览器画面发送给本会话的智能体？'
          : '允许本会话在隔离浏览器中新开一个标签？',
        detail:
          task.kind === 'open'
            ? task.url
            : '截图包含浏览器里的可见内容，可能含有账号信息。请先确认页面。',
        buttons: ['取消', capture ? '允许这次截图' : '允许这次打开'],
      })
      if (response.response !== 1) throw Error('denied')
      await ensure()
      if (task.kind === 'open') {
        browser = ''
        const data = await agentCall(config, 'browser.new', { url: task.url })
        const id = data.desktop_instance_id
        if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || !live() || !visible())
          throw Error('invalid')
        browser = id
        return
      }
      // Only a single focused browser canvas belonging to the returned instance
      // may be captured. No host desktop, sibling panes, terminals or selectors.
      const result: unknown = await view.contents.executeJavaScript(`(()=>{
     const pane=document.getElementById("desktop-pane-${browser}")
     const frames=pane?.querySelectorAll('.account-desktop-screen canvas')
     if(!pane||pane.hidden||pane.dataset.focused!=='true'||frames?.length!==1)return
     const src=frames[0]
     const r=src.getBoundingClientRect()
     if(!src.checkVisibility({visibilityProperty:true,opacityProperty:true})||r.width<80||r.height<60||
        !src.width||!src.height||document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)!==src)return
     const scale=Math.min(1,1800/Math.max(src.width,src.height))
     const out=document.createElement('canvas')
     out.width=Math.floor(src.width*scale)
     out.height=Math.floor(src.height*scale)
     out.getContext('2d').drawImage(src,0,0,out.width,out.height)
     return out.toDataURL('image/jpeg',0.82)
   })()`)
      if (
        !live() ||
        !visible() ||
        typeof result !== 'string' ||
        result.length > 6 * 1024 * 1024 ||
        !result.startsWith('data:image/jpeg;base64,')
      )
        throw Error('invalid')
      return result.slice('data:image/jpeg;base64,'.length)
    },
  })
}
