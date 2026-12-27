// Huli: which Node.js agents run on, under Settings > Harness, and Kite's own one's controls.

import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { NodeRuntimeInfo } from '@shared/agent-host'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@renderer/components/ui/alert-dialog'
import { NodeInstallAction } from '@renderer/features/agents/node-install'
import { errorMessage } from '@renderer/lib/host'
import { useHostScope } from '@renderer/stores/host-scope'
import { useAction } from './agent-helpers'
import { ControlError, SetButton, SettingSwitch } from './controls'

/** What the line says of the Node.js agents run on. */
function nodeLine(t: TFunction<['settings', 'agents', 'common']>, node: NodeRuntimeInfo): string {
  const required = node.required?.replace(/^>=\s*/, '') ?? ''
  if (node.using === 'kite' && node.kite) {
    return t('agents.environment.node.usingKite', { version: node.kite.version })
  }
  const system = node.system
  if (!system) return t('agents.environment.node.none')
  if (!system.version) return t('agents.environment.node.systemUnknown')
  if (!system.suitable) {
    return t('agents.environment.node.systemOld', { version: system.version, required })
  }
  return t('agents.environment.node.usingSystem', { version: system.version })
}

/**
 * Huli: the Node.js agents run on, the user's or Kite's own, with its version; Kite's own installed
 * where the user's is missing or too old, updated, removed, or chosen over the user's.
 */
export function NodeRuntimeLines({ node }: { node: NodeRuntimeInfo }) {
  const { request, useAgentsStore } = useHostScope()
  const { t } = useTranslation(['settings', 'agents', 'common'])
  const [act, , error] = useAction()
  const [choosing, setChoosing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const remove = () => {
    setConfirming(false)
    setRemoving(true)
    setRemoveError(null)
    request('environment.removeNode', undefined)
      .catch((e: unknown) => {
        // The host keeps a failed removal's reason as its task, which the line above shows.
        if (useAgentsStore.getState().environment?.node?.task?.state !== 'failed') {
          setRemoveError(errorMessage(e))
        }
      })
      .finally(() => setRemoving(false))
  }
  const kite = node.kite
  const lacking = node.using === null || (node.using === 'system' && !node.system?.suitable)
  const running = node.task?.state === 'running'
  return (
    <div className="mt-1.5 flex flex-col gap-2" data-setting-row="node">
      <p className="ui-sg-hint" data-selectable="">
        {nodeLine(t, node)}
        {kite &&
          node.using !== 'kite' &&
          ` ${t('agents.environment.node.kiteIdle', { version: kite.version })}`}
      </p>
      {kite ? (
        <>
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <NodeInstallAction
              label={t('agents.environment.node.update')}
              variant="secondary"
              manual={false}
            />
            {!running && (
              <SetButton variant="ghost" loading={removing} onClick={() => setConfirming(true)}>
                {t('agents.environment.node.remove')}
              </SetButton>
            )}
          </span>
          <AlertDialog protected surface="confirm" open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('agents.environment.node.removeTitle', { version: kite.version })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('agents.environment.node.removeBody')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={remove}>
                  {t('agents.environment.node.remove')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <span className="flex min-w-0 items-center gap-2.5">
            <SettingSwitch
              label={t('agents.environment.node.preferKite')}
              checked={node.choice === 'kite'}
              disabled={choosing}
              onChange={(on) => {
                setChoosing(true)
                act(() =>
                  request('environment.setNodeChoice', { choice: on ? 'kite' : 'auto' }).finally(
                    () => setChoosing(false),
                  ),
                )
              }}
            />
            <span className="ui-sg-label">
              <b className="k-row-title">{t('agents.environment.node.preferKite')}</b>
              <small>{t('agents.environment.node.preferKiteHint')}</small>
            </span>
          </span>
        </>
      ) : (
        lacking && <NodeInstallAction />
      )}
      {lacking && !kite && node.installable && (
        <p className="ui-sg-hint">{t('agents:node.hint')}</p>
      )}
      <ControlError error={error ?? removeError} wrap />
    </div>
  )
}
