import type { useTranslation } from 'react-i18next'
import type { ShortcutConflict } from '@shared/shortcuts'

/** 将冲突对象格式化为面向用户的清晰双语提示。 */
export function conflictLabel(
  conflict: ShortcutConflict,
  tSettings: ReturnType<typeof useTranslation<'settings'>>['t'],
  tShell: ReturnType<typeof useTranslation<'shell'>>['t'],
): string {
  if (conflict.kind === 'custom') {
    const name = tSettings(`shortcuts.items.${conflict.actionId}.name`)
    return tSettings('shortcuts.errors.conflictCustom', { name })
  }
  if (conflict.kind === 'stop-shortcut') {
    return tSettings('shortcuts.errors.conflictStopShortcut')
  }
  if (conflict.kind === 'toggle-window') {
    return tSettings('shortcuts.errors.conflictToggleWindow')
  }
  if (conflict.kind === 'capture-area') return tSettings('shortcuts.errors.conflictCaptureArea')
  // Huli: the global screenshot hotkey.
  if (conflict.kind === 'screenshot') {
    return tSettings('shortcuts.errors.conflictScreenshot')
  }
  const builtinName =
    conflict.builtinId === 'filesSearch'
      ? tSettings('shortcuts.builtin.filesSearch')
      : conflict.builtinId === 'devTools'
        ? tSettings('shortcuts.builtin.devTools')
        : conflict.builtinId === 'newBrowserTab'
          ? tSettings('shortcuts.builtin.newBrowserTab')
          : tShell(`shortcuts.${conflict.builtinId}`)
  return tSettings('shortcuts.errors.conflictBuiltin', { name: builtinName })
}
