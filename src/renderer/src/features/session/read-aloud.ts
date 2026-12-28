// Huli: Read aloud, by a voice of this computer. A voice that sends the words to a server, as some
// a browser lists, is never used.

import { create } from 'zustand'
import { spokenLanguage, spokenText } from '@shared/spoken-text'
import { toast } from '@renderer/components/ui/toast'
import { paneWithSession } from '@renderer/features/split/layout'
import { i18n } from '@renderer/lib/i18n'
import { useViewStore } from '@renderer/stores/view'

/** How long the list of voices may take to come the first time it is asked for. */
const VOICES_MS = 1500

export const canReadAloud = (): boolean =>
  'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

/** The reply being read, by its key; null while none is. */
export const useReadAloud = create<{ key: string | null }>(() => ({ key: null }))

let stopWatching: (() => void) | null = null

export function stopReadAloud(): void {
  stopWatching?.()
  stopWatching = null
  useReadAloud.setState({ key: null })
  if (canReadAloud()) speechSynthesis.cancel()
}

/** Reads the reply, or stops when it is the one being read. Only one is read at a time. */
export async function toggleReadAloud(
  key: string,
  sessionId: string,
  markdown: string,
): Promise<void> {
  const same = useReadAloud.getState().key === key
  stopReadAloud()
  if (same) return
  const parts = spokenText(markdown)
  if (parts.length === 0) return
  useReadAloud.setState({ key })
  const language = spokenLanguage(parts.join(' '), i18n.language)
  const voice = await localVoice(language)
  if (useReadAloud.getState().key !== key) return
  if (!voice) {
    stopReadAloud()
    toast(i18n.t('session:replyFooter.noVoice'), undefined, { tone: 'warning' })
    return
  }
  // Its button goes with the thread, so nothing is read for a session no pane shows.
  stopWatching = useViewStore.subscribe((view) => {
    if (!paneWithSession(view.layout, sessionId)) stopReadAloud()
  })
  parts.forEach((part, index) => {
    const utterance = new SpeechSynthesisUtterance(part)
    utterance.voice = voice
    utterance.lang = voice.lang
    // Stopping ends each piece too, when another reply may already be read.
    const ended = () => {
      if (index === parts.length - 1 && useReadAloud.getState().key === key) stopReadAloud()
    }
    utterance.onend = ended
    utterance.onerror = ended
    speechSynthesis.speak(utterance)
  })
}

async function localVoice(language: string): Promise<SpeechSynthesisVoice | null> {
  let voices = speechSynthesis.getVoices()
  if (voices.length === 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        speechSynthesis.removeEventListener('voiceschanged', done)
        resolve()
      }
      const timer = setTimeout(done, VOICES_MS)
      speechSynthesis.addEventListener('voiceschanged', done)
    })
    voices = speechSynthesis.getVoices()
  }
  const local = voices.filter(
    (voice) => voice.localService && voice.lang.toLowerCase().split(/[-_]/)[0] === language,
  )
  // Mainland Mandarin before Cantonese or Taiwanese Mandarin, for text that says no region.
  const region = i18n.language.toLowerCase().startsWith(language) ? i18n.language : 'zh-CN'
  const near = (voice: SpeechSynthesisVoice) =>
    voice.lang.replace('_', '-').toLowerCase() === region.toLowerCase()
  return local.find((voice) => near(voice) && voice.default) ?? local.find(near) ?? local[0] ?? null
}
