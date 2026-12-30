import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { isolationSessions } from '@shared/isolation-connect'
import { preparedFor, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { hostOfSession, useSessionsStore } from '@renderer/stores/sessions'
import { openAgentSettings } from '@renderer/stores/view'
import { setStartOnSelect, useStartOnSelect } from '../session/use-start-on-select'
import { IsolationAccess } from '../session/isolation-access'
import { SetButton, SettingSelect, SettingSwitch } from './controls'
import { Group, RowFrame, RowText } from './rows'

/** What chats in a VM may do, one chat at a time, and whether choosing a VM starts it. */
export function IsolationConversationSettings() {
  const { t } = useTranslation('settings')
  const auto = useStartOnSelect()
  const byId = useSessionsStore((s) => s.byId)
  const draft = useAgentOptionsStore((s) => preparedFor(s, null, ISOLATION_AGENT_ID)?.summary)
  const list = useMemo(() => {
    const recent = isolationSessions(
      Object.values(byId).filter(
        (s) => !hostOfSession(s) && s.origin !== 'subagent' && s.id !== draft?.id,
      ),
    )
    if (draft?.isolationChoice) recent.unshift(draft)
    return recent
  }, [byId, draft])
  const [selected, setSelected] = useState('')
  const session = list.find((s) => s.id === selected) ?? list[0]
  const running = session?.status === 'running' || session?.status === 'awaiting_permission'
  return (
    <Group label={t('isolation.chats')}>
      <RowFrame
        text={
          <RowText
            name={t('isolation.chatAccess')}
            description={t(
              !session
                ? 'isolation.noChats'
                : running
                  ? 'isolation.waitTurn'
                  : 'isolation.chatAccessHint',
            )}
          />
        }
      >
        {session && (
          <>
            <SettingSelect
              label={t('isolation.chooseChat')}
              value={session.id}
              onChange={setSelected}
              options={list.map((s) => ({
                value: s.id,
                label: s.title || t('isolation.newChat'),
                hint: s.projectPath,
              }))}
            />
            <IsolationAccess
              outlined
              hostId={null}
              sessionId={session.id}
              choice={session.isolationChoice}
              onOpen={() => setSelected(session.id)}
              disabled={running}
            />
          </>
        )}
      </RowFrame>
      <RowFrame
        text={
          <RowText
            name={t('isolation.startOnSelect')}
            description={t('isolation.startOnSelectHint')}
          />
        }
      >
        <SettingSwitch
          label={t('isolation.startOnSelect')}
          checked={auto}
          onChange={setStartOnSelect}
        />
      </RowFrame>
      <RowFrame
        text={<RowText name={t('isolation.claudeName')} description={t('isolation.claudeHint')} />}
      >
        <SetButton onClick={() => openAgentSettings('claude-code')}>
          {t('isolation.claudeOpen')}
        </SetButton>
      </RowFrame>
    </Group>
  )
}
