// Huli: what a session runs with besides its agent and model, on the composer's tray: its API
// profile and its sandbox. A change between turns starts the agent again with the new one.

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { AgentProfiles } from '@shared/provider-profiles'
import { SANDBOX_OFF, type SandboxChoice } from '@shared/sandbox'
import type { AgentId } from '@shared/thread'
import { Glyph } from '@renderer/features/shell/glyph'
import { useEntry } from '@renderer/lib/features'
import { errorMessage, host } from '@renderer/lib/host'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useSettingsStore } from '@renderer/stores/settings'
import { ProfileChip } from './profile-chip'
import { SandboxChip } from './sandbox-chip'
import { useStableCallback } from './use-stable-callback'

export function useSessionChips({
  sessionId,
  agentId,
  hostId,
  folder,
  profiles,
  changeable,
  shown,
  onError,
}: {
  sessionId: string
  agentId: AgentId
  hostId: string | null
  folder: string
  profiles: AgentProfiles | undefined
  /** Between turns, when a change can start the agent again. */
  changeable: boolean
  /** Not while another agent is picked to carry the session on. */
  shown: boolean
  onError: (message: string | null) => void
}) {
  const { t } = useTranslation('agents')
  const profileId = useSessionsStore((s) => s.byId[sessionId]?.profileId ?? null)
  const profileTrigger = useRef<HTMLButtonElement>(null)
  const [switchingProfile, setSwitchingProfile] = useState(false)
  const chooseProfile = useStableCallback((next: string | null): void => {
    onError(null)
    setSwitchingProfile(true)
    host('sessions.setProfile', { sessionId, profileId: next })
      .catch((e: unknown) => onError(errorMessage(e)))
      .finally(() => setSwitchingProfile(false))
  })
  const profileHint = switchingProfile
    ? t('profiles.switching')
    : changeable
      ? null
      : t('profiles.betweenTurns')
  // The sandbox, its badge: shown while the session runs in one, or while sandboxes are in use.
  const sandboxChoice = useSessionsStore((s) => s.byId[sessionId]?.sandbox)
  const sandboxInUse = useSettingsStore((s) => (s.settings.sandbox?.tier ?? 'off') !== 'off')
  const [switchingSandbox, setSwitchingSandbox] = useState(false)
  const chooseSandbox = useStableCallback((next: SandboxChoice): void => {
    onError(null)
    setSwitchingSandbox(true)
    host('sessions.setSandbox', { sessionId, sandbox: next })
      .catch((e: unknown) => onError(errorMessage(e)))
      .finally(() => setSwitchingSandbox(false))
  })
  // With sandboxes turned off in Settings > Features, only a session that runs in one.
  const sandboxOn = useEntry('composer.sandbox')
  const sandboxShown =
    hostId === null &&
    sandboxChoice !== undefined &&
    ((sandboxChoice !== null && (sandboxOn || sandboxChoice.tier !== 'off')) || sandboxInUse)
  const sandboxHint = switchingSandbox
    ? t('sandbox.switching')
    : changeable
      ? null
      : t('sandbox.betweenTurns')
  const profileAction =
    profiles && profiles.items.length > 0 && shown
      ? [
          {
            id: 'api-profile',
            label: `${t('profiles.menu')} · ${
              profiles.items.find((p) => p.id === profileId)?.name ?? t('profiles.ownShort')
            }`,
            icon: <Glyph icon={ApiIcon} />,
            disabled: profileHint !== null,
            ...(profileHint ? { hint: profileHint } : {}),
            // The menu closes first; the tray's chip then opens its own.
            onSelect: () => setTimeout(() => profileTrigger.current?.click(), 0),
          },
        ]
      : []
  const chips = useMemo<ReactNode>(
    () =>
      !shown ? null : (
        <>
          <ProfileChip
            agentId={agentId}
            hostId={hostId}
            value={profileId}
            onChange={chooseProfile}
            disabledHint={profileHint}
            triggerRef={profileTrigger}
          />
          {sandboxShown && (
            <SandboxChip
              agentId={agentId}
              hostId={hostId}
              value={sandboxChoice ?? SANDBOX_OFF}
              folder={folder}
              onChange={chooseSandbox}
              disabledHint={sandboxHint}
            />
          )}
        </>
      ),
    [
      shown,
      agentId,
      hostId,
      profileId,
      chooseProfile,
      profileHint,
      sandboxShown,
      sandboxChoice,
      folder,
      chooseSandbox,
      sandboxHint,
    ],
  )
  return { chips, profileAction }
}
