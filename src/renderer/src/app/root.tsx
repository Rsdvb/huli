import { MotionConfig } from 'motion/react'
import { shownReduceMotion } from '@shared/settings'
import { themeNoMotion } from '@renderer/lib/theme-no-motion'
import { ThemeUiIconsProvider } from '@renderer/lib/themed-hugeicons'
import { useSettingsStore } from '@renderer/stores/settings'
import { useThemesStore } from '@renderer/stores/themes'
import { App } from './app'
import { CatchRender, CrashScreen } from './crash-screen'

/**
 * Every Motion animation honors Reduce motion, the OS setting under System, and theme no-motion.
 * An error that rendering throws shows the crash screen instead of an empty window.
 */
export function Root() {
  const reduceMotion = useSettingsStore((s) => shownReduceMotion(s.settings.appearance))
  const shownTheme = useThemesStore((s) => s.shown)
  // Re-read the cached token whenever the active theme changes; OS reduce-motion always wins.
  const noMotion = shownTheme !== null && themeNoMotion()
  return (
    <MotionConfig reducedMotion={reduceMotion === 'always' || noMotion ? 'always' : 'user'}>
      <ThemeUiIconsProvider>
        <CatchRender fallback={(details) => <CrashScreen details={details} />}>
          <App />
        </CatchRender>
      </ThemeUiIconsProvider>
    </MotionConfig>
  )
}
