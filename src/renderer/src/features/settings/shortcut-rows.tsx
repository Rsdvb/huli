// Huli: Kite's rows of Settings › Keyboard shortcuts beside Kettu's recorders (shortcuts-rows.tsx):
// the global screenshot hotkey, off until set, which refuses keys any shortcut holds, rebindable
// or built in; and the keys that stay as they are. Keys follow the physical keyboard.

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  eventToShortcut,
  findScreenshotConflict,
  shortcutKeyCapsForPlatform,
  validateScreenshotShortcut,
} from '@shared/shortcuts'
import { Kbd } from '@renderer/components/ui/kbd'
import { errorMessage } from '@renderer/lib/host'
import { isMac, platform } from '@renderer/lib/platform'
import { HISTORY_SHORTCUTS } from '@renderer/app/history'
import { keyCaps } from '@renderer/features/shell/shortcuts'
import type { SettingsPatch } from '@shared/settings'
import { useSettingsStore } from '@renderer/stores/settings'
import { ControlError, SetButton } from './controls'
import { conflictLabel } from './shortcut-conflict'

/** The keys the app keeps as they are, which the page lists for what they do. */
const FIXED = [
  { action: 'back', keys: HISTORY_SHORTCUTS.back },
  { action: 'forward', keys: HISTORY_SHORTCUTS.forward },
  { action: 'history', keys: HISTORY_SHORTCUTS.all },
  { action: 'focusPane', keys: 'Mod+1-9' },
  { action: 'close', keys: 'Mod+W' },
  { action: 'zoomIn', keys: 'Mod+=' },
  { action: 'zoomOut', keys: 'Mod+-' },
  { action: 'resetZoom', keys: 'Mod+0' },
] as const

function Caps({ caps }: { caps: readonly string[] }) {
  return (
    <span className="k-keys">
      {caps.map((cap, i) => (
        <Kbd key={i} className="h-5.5 min-w-5.5 rounded-tile px-1.5 text-small font-medium">
          {cap}
        </Kbd>
      ))}
    </span>
  )
}

/**
 * Takes the next keys pressed while it has the focus: Esc gives up, a modifier alone waits for a
 * key, and a key typed while an input method composes is left to it. It carries Kettu's recording
 * mark, so the app's shortcuts stay off meanwhile.
 */
function Recorder({
  label,
  onKeys,
  onRefused,
  onCancel,
}: {
  label: string
  onKeys: (keys: string) => void
  onRefused: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('settings')
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <button
      ref={ref}
      type="button"
      data-shortcut-recorder="recording"
      className="k-key-recorder"
      aria-label={t('shortcuts.recordLabel', { name: label })}
      onBlur={onCancel}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        event.preventDefault()
        event.stopPropagation()
        const recorded = eventToShortcut(event.nativeEvent, platform)
        if (recorded.kind === 'cancel') onCancel()
        else if (recorded.kind === 'unsupported') onRefused()
        else if (recorded.kind === 'shortcut') onKeys(recorded.shortcut)
      }}
    >
      {t('shortcuts.recording')}
    </button>
  )
}

/**
 * Huli: the global screenshot hotkey: off, or keys with two modifiers that work everywhere and
 * that no shortcut, rebindable or built in, holds. It is this computer's setting.
 */
export function ScreenshotControl({
  stopShortcut,
  stopSessionShortcut,
}: {
  stopShortcut?: string
  stopSessionShortcut?: string
}) {
  const { t } = useTranslation('settings')
  const { t: tShell } = useTranslation('shell')
  const screenshot = useSettingsStore((s) => s.settings.keyboard.screenshot)
  const overrides = useSettingsStore((s) => s.settings.shortcuts?.overrides)
  const [error, setError] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const apply = (patch: SettingsPatch) => {
    setError(null)
    useSettingsStore
      .getState()
      .update(patch)
      .catch((failure: unknown) => setError(errorMessage(failure)))
  }
  const take = (keys: string) => {
    const checked = validateScreenshotShortcut(keys, platform)
    if (!checked.ok) {
      setProblem(
        checked.reason === 'two-modifiers'
          ? t('shortcuts.problem.twoModifiers')
          : checked.reason === 'reserved-system'
            ? t('shortcuts.errors.reservedSystem')
            : checked.reason === 'missing-modifier'
              ? t(
                  isMac
                    ? 'shortcuts.errors.missingModifierMac'
                    : 'shortcuts.errors.missingModifier',
                )
              : t('shortcuts.errors.invalid'),
      )
      return
    }
    const conflict = findScreenshotConflict(checked.normalized, overrides, platform, {
      stopShortcut,
      stopSessionShortcut,
    })
    if (conflict) {
      setProblem(conflictLabel(conflict, t, tShell))
      return
    }
    setProblem(null)
    setRecording(false)
    apply({ keyboard: { screenshot: checked.normalized } })
  }
  return (
    <>
      <ControlError error={problem ?? error} />
      {recording ? (
        <Recorder
          label={t('shortcuts.screenshot.name')}
          onKeys={take}
          onRefused={() =>
            setProblem(
              t(isMac ? 'shortcuts.errors.unsupportedMac' : 'shortcuts.errors.unsupported'),
            )
          }
          onCancel={() => {
            setRecording(false)
            setProblem(null)
          }}
        />
      ) : screenshot ? (
        <Caps caps={shortcutKeyCapsForPlatform(screenshot, platform)} />
      ) : (
        <span className="k-value">{t('shortcuts.screenshot.off')}</span>
      )}
      {!recording && (
        <SetButton onClick={() => setRecording(true)}>
          {screenshot ? t('shortcuts.screenshot.change') : t('shortcuts.screenshot.set')}
        </SetButton>
      )}
      {!recording && screenshot && (
        <SetButton variant="ghost" onClick={() => apply({ keyboard: { screenshot: null } })}>
          {t('shortcuts.screenshot.turnOff')}
        </SetButton>
      )}
    </>
  )
}

/** The keys that stay as they are, each with what it does. */
export function FixedKeys() {
  const { t } = useTranslation('shell')
  return (
    <dl className="k-fixed-keys">
      {FIXED.map((row) => (
        <div key={row.action} className="k-fixed-keys__row">
          <dt>{t(`shortcuts.${row.action}`)}</dt>
          <dd>
            <Caps caps={keyCaps(row.keys)} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
