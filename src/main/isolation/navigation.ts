import type { WebContents } from 'electron'

// Direct.3 exposes a settings command but no deep links. Only switch pages
// through the native workbench's own navigation. Never accept a selector,
// command or script from IPC, click a form button or confirm a reset.
export const sections = {
  settings: { icon: '', label: '', focus: '' },
  recovery: { icon: 'rotate-ccw', label: '环境与恢复', focus: '' },
  network: { icon: 'globe-2', label: '网络与代理', focus: '' },
  storage: { icon: 'rotate-ccw', label: '环境与恢复', focus: '.environment-storage' },
  reset: { icon: 'rotate-ccw', label: '环境与恢复', focus: '.environment-device-reset' },
} as const

export async function showSettings(contents: WebContents, section: keyof typeof sections) {
  const target = JSON.stringify(sections[section])
  // Chromium throttles hidden pages. Bound this wait in the main process so
  // a minimized or detached view never holds the environment busy.
  const deadline = Date.now() + 4000
  const navigate = contents.executeJavaScript(`(async()=>{
    const expired=()=>Date.now()>=${deadline}
    const {icon,label,focus}=${target}
    const wait=()=>new Promise(r=>setTimeout(r,100))
    const gated=()=>expired()||document.querySelector('.account-gate, main.initialization, [data-environment-dialog]')
    for(let i=0;i<35 && typeof window.cageWorkbenchAction!=='function';i++){
      if(gated())return false
      await wait()
    }
    if(gated())return false
    if (typeof window.cageWorkbenchAction!=='function')return false
    if (!document.querySelector('.settings-page'))await window.cageWorkbenchAction('settings')
    for(let i=0;i<25;i++){
      const sidebar=document.querySelector('.settings-page .settings-sidebar')
      if(gated())return false
      if(!sidebar){await wait();continue}
      if(!icon)return true
      const buttons=[...sidebar.querySelectorAll('.settings-nav-group > button')]
      const tab=buttons.find(b=>b.querySelector('svg.lucide-'+icon)||(icon==='globe-2' && b.querySelector('svg.lucide-earth'))||b.textContent.trim()===label)
      if(!tab)return false
      if(tab.getAttribute('aria-current')!=='page')tab.click()
      for(let n=0;n<20;n++){
        await wait()
        if(gated())return false
        if(tab.getAttribute('aria-current')!=='page')continue
        if(!focus)return true
        const block=document.querySelector('.settings-page .settings-content '+focus)
        if(block){block.scrollIntoView({block:'start'});return true}
      }
      return false
    }
    return false
  })()`) as Promise<boolean>
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      navigate,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 4000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
