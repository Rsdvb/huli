import { useEffect } from 'react'
import { ComputerIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { PaneBody, PaneEmpty, PaneIcon, PaneSpinner } from '@renderer/features/shell/panel-button'
import { agentName } from '@renderer/stores/agents'
import { useOtherHost } from '@renderer/stores/hosts'
import {
  ensureSessionBrowserTabs,
  useSessionBrowserTabsStore,
} from '@renderer/stores/session-browser-tabs'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useHostOwnBrowser } from './browser-place'

/**
 * Huli: the browser pane of a session whose agent uses the browser of the computer it runs on,
 * like the Computer pane of such a session: it names that computer and lists the tabs open there,
 * and this computer's browser shows nothing of it.
 */
export function ElsewhereBrowserPane({ sessionId, hostId }: { sessionId: string; hostId: string }) {
  const { t } = useTranslation('browser')
  const known = useHostOwnBrowser(hostId) === true
  const host = useOtherHost(hostId)?.name ?? t('elsewhere.unknownHost')
  const agentId = useSessionsStore((s) => s.byId[sessionId]?.agentId ?? null)
  const agent = agentId ? agentName(agentId, hostId) : t('empty.agent')
  const tabs = useSessionBrowserTabsStore((s) => s.bySession[sessionId])

  useEffect(() => {
    if (known) ensureSessionBrowserTabs(sessionId)
  }, [known, sessionId])

  if (!known) {
    return (
      <PaneBody data-browser-panel="">
        <div className="kp-body">
          <PaneEmpty icon={<PaneSpinner />} title={t('elsewhere.reading', { host })} />
        </div>
      </PaneBody>
    )
  }
  return (
    <PaneBody data-browser-panel="">
      <div className="kp-body">
        <PaneEmpty
          icon={<PaneIcon icon={ComputerIcon} size={20} />}
          title={t('elsewhere.title', { host })}
          text={t('elsewhere.hint', { agent })}
        >
          {tabs && tabs.length > 0 && (
            <div className="mt-3 flex w-full max-w-[320px] flex-col gap-1 text-left">
              <span className="text-[11.5px] text-tertiary">{t('elsewhere.tabs', { host })}</span>
              <ul className="flex flex-col gap-0.5">
                {tabs.map((tab) => (
                  <li
                    key={tab.id}
                    className="flex min-w-0 flex-col rounded-md px-2 py-1 data-[active]:bg-hover"
                    data-active={tab.active ? '' : undefined}
                  >
                    <span className="truncate text-[12.5px] text-primary">
                      {tab.title || tab.url || t('elsewhere.blankTab')}
                    </span>
                    {tab.url && tab.title && (
                      <span className="truncate text-[11.5px] text-tertiary">{tab.url}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </PaneEmpty>
      </div>
    </PaneBody>
  )
}
