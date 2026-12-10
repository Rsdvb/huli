// Huli: Kite's names for the keys of the shortcuts as the user bound them in Settings › Keyboard
// shortcuts, kept for the menus, tooltips, hints and handlers that read them. They read Kettu's
// overrides (`./shortcuts`), so both name the same keys.

import { matchesShortcutEvent, type CustomizableShortcutId } from '@shared/shortcuts'
import { currentShortcut, useFormattedShortcut, useShortcutBinding } from './shortcuts'
import { platform } from './platform'

/** The shortcut's keys now, outside React. */
export function shortcutKeysOf(id: CustomizableShortcutId): string {
  return currentShortcut(id)
}

/** The shortcut's keys, following a change in Settings. */
export function useShortcutKeys(id: CustomizableShortcutId): string {
  return useShortcutBinding(id)
}

/** The shortcut's keys as the platform writes them, following a change in Settings. */
export function useShortcutLabel(id: CustomizableShortcutId): string {
  return useFormattedShortcut(id)
}

/** Whether the event pressed the shortcut's keys. */
export function pressesShortcut(event: KeyboardEvent, id: CustomizableShortcutId): boolean {
  return matchesShortcutEvent(event, currentShortcut(id), platform)
}
