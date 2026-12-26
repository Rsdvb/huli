import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { isolationSessions } from '@shared/isolation-connect'
import { preparedFor, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { hostOfSession, useSessionsStore } from '@renderer/stores/sessions'
import { StartOnSelect } from '../session/isolation-connection'
import { IsolationAccess } from '../session/isolation-access'

export function IsolationConversationSettings() {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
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
    <section className="space-y-3 rounded-xl border p-3 text-small">
      <h3 className="font-medium">{zh ? '隔离权限与启动' : 'VM permissions and startup'}</h3>
      <StartOnSelect />
      <p className="text-xs text-muted-foreground">
        {zh
          ? '仅在这台设备新建对话并选择虚拟机时生效。关闭时可手动启动并读取模型。'
          : 'Applies when you select a VM in a new chat on this device. You can also start it manually.'}
      </p>
      <div className="border-t pt-3">
        <p className="mb-2">
          {zh ? '按对话管理虚拟机审批和本机访问' : 'Review and host access by chat'}
        </p>
        {session ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={zh ? '隔离对话' : 'Isolated chat'}
              className="min-w-0 flex-1 truncate rounded-md border bg-background p-2"
              value={session.id}
              onChange={(e) => setSelected(e.currentTarget.value)}
            >
              {list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title || (zh ? '新对话' : 'New chat')} · {s.projectPath}
                </option>
              ))}
            </select>
            <IsolationAccess
              hostId={null}
              sessionId={session.id}
              choice={session.isolationChoice}
              onOpen={() => setSelected(session.id)}
              disabled={running}
            />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {zh
              ? '暂无关联对话。新建对话时选择「纸鸢虚拟机」，再选目标环境，即可在输入框旁设置权限，无需先发消息。'
              : 'Select 纸鸢虚拟机 and the target environment in a new chat to set permissions before sending.'}
          </p>
        )}
        {running && (
          <p className="mt-2 text-xs text-muted-foreground">
            {zh ? '请等本轮结束后再修改权限。' : 'Wait for this turn to finish to edit access.'}
          </p>
        )}
      </div>
    </section>
  )
}
