// Huli: The message a session starts with, asked of other agents too: each gets a new session of its
// own with the same words and attachments, in a worktree of its own where the project can have one.

import { useRef, useState } from 'react'
import { Add01Icon, Cancel01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { randomId } from '@shared/random-id'
import type { AgentId } from '@shared/thread'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { Spinner } from '@renderer/components/ui/spinner'
import { Switch } from '@renderer/components/ui/switch'
import { toast } from '@renderer/components/ui/toast'
import { AgentMenu } from '@renderer/features/session/new-session/agent-menu'
import { startValues } from '@renderer/features/session/new-session/start-options'
import {
  currentBase,
  useWorktreeStatus,
} from '@renderer/features/session/new-session/worktree-base'
import { Glyph } from '@renderer/features/shell/glyph'
import { splitSize } from '@renderer/features/split/session-drag-model'
import { errorMessage } from '@renderer/lib/host'
import {
  optionsOn,
  picksOf,
  useAgentOptionsStore,
  type OptionValues,
} from '@renderer/stores/agent-options'
import { hostOfSession, useSessionsStore } from '@renderer/stores/sessions'
import { openInSplit } from '@renderer/stores/view'
import { askAnother } from './also-ask-start'

/** As many as fit beside the session itself. */
const MOST = 3

interface Ask {
  /** Names the start, so one tried again is not made twice. */
  id: string
  agentId: AgentId | null
  values: OptionValues
}

const newAsk = (): Ask => ({ id: randomId(), agentId: null, values: {} })

export function AlsoAskDialog({
  sessionId,
  entryId,
  onClose,
}: {
  sessionId: string
  entryId: string
  onClose: () => void
}) {
  const { t } = useTranslation('session')
  // As it was when the dialog opened: the session may go while it is open.
  const [summary] = useState(() => useSessionsStore.getState().byId[sessionId])
  const hostId = summary ? hostOfSession(summary) : null
  const status = useWorktreeStatus(summary?.projectPath ?? '')
  const base = status && !summary?.scratch ? currentBase(status) : null
  const [asks, setAsks] = useState<Ask[]>(() => [newAsk()])
  const [apart, setApart] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sent = useRef<{ id: string; projectPath: string }[]>([])
  const change = (id: string, next: Partial<Ask>) =>
    setAsks((all) => all.map((ask) => (ask.id === id ? { ...ask, ...next } : ask)))
  const ready = asks.filter((ask) => ask.agentId !== null)

  const startOne = async (ask: Ask) => {
    if (!summary || !ask.agentId) return
    const created = await askAnother(
      summary,
      entryId,
      { ...ask, agentId: ask.agentId },
      apart ? base : null,
    )
    sent.current.push({ id: created.id, projectPath: created.projectPath })
    // It stays gone when another of them fails, so sending again does not ask it twice.
    setAsks((all) => all.filter((other) => other.id !== ask.id))
  }

  const start = async () => {
    if (ready.length === 0 || busy) return
    setBusy(true)
    setError(null)
    const results = await Promise.allSettled(ready.map(startOne))
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) {
      setError(errorMessage(failed.reason))
      setBusy(false)
      return
    }
    const sessions = sent.current
    toast(t('alsoAsk.sent', { count: sessions.length }), {
      label: t('alsoAsk.beside'),
      onClick: () => {
        const size = splitSize()
        if (!size) return
        for (const { id, projectPath } of sessions) {
          openInSplit({ kind: 'session', sessionId: id, projectPath }, 'right', size)
        }
      },
    })
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('alsoAsk.title')}</DialogTitle>
          <DialogDescription>{t('alsoAsk.hint')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {asks.map((ask) => (
            <div key={ask.id} className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1">
                <AgentMenu
                  align="start"
                  agentId={ask.agentId}
                  hostId={hostId}
                  values={ask.values}
                  onChoose={(agentId, model) =>
                    change(ask.id, {
                      agentId,
                      values: chosenValues(ask, agentId, model, hostId),
                    })
                  }
                  onValues={(optionId, value) =>
                    change(ask.id, { values: { ...ask.values, [optionId]: value } })
                  }
                />
              </div>
              {asks.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('alsoAsk.remove')}
                  title={t('alsoAsk.remove')}
                  disabled={busy}
                  onClick={() => setAsks((all) => all.filter((other) => other.id !== ask.id))}
                >
                  <Glyph icon={Cancel01Icon} size={14} />
                </Button>
              )}
            </div>
          ))}
          {asks.length < MOST && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={busy}
              onClick={() => setAsks((all) => [...all, newAsk()])}
            >
              <Glyph icon={Add01Icon} size={14} data-icon="inline-start" />
              {t('alsoAsk.add')}
            </Button>
          )}
          {base !== null && (
            <label className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="text-ui">{t('alsoAsk.worktree')}</span>
                <span className="text-hint text-tertiary">
                  {t('alsoAsk.worktreeHint', { base })}
                </span>
              </span>
              <Switch checked={apart} disabled={busy} onCheckedChange={setApart} />
            </label>
          )}
          {error && (
            <p role="alert" className="text-hint text-danger">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('alsoAsk.cancel')}
          </Button>
          <Button disabled={ready.length === 0 || busy} onClick={() => void start()}>
            {busy && <Spinner className="size-3.5" data-icon="inline-start" />}
            {t('alsoAsk.go')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The values the ask starts with: the agent's as New session has them, with the model picked. */
function chosenValues(
  ask: Ask,
  agentId: AgentId,
  model: string | null,
  hostId: string | null,
): OptionValues {
  const store = useAgentOptionsStore.getState()
  const entry = optionsOn(store, hostId)[agentId]
  const seed =
    agentId === ask.agentId
      ? ask.values
      : entry
        ? startValues(entry, picksOf(store, hostId, agentId))
        : {}
  const option = entry?.config.find((one) => one.category === 'model')
  const values = { ...seed }
  if (option && model === null) delete values[option.id]
  else if (option && model !== null) values[option.id] = model
  return values
}
