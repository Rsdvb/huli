// Huli: a reply read aloud, as the desktop's 朗读 does (features/session/read-aloud.ts), by a voice
// of the phone. A voice that sends the words to a server is never used.

import * as Speech from 'expo-speech'
import { spokenLanguage, spokenText } from '@shared/spoken-text'
import { createStore } from './select'
import { showNotice } from './ui/NoticeBar'

/** The reply being read, and the session it is in; null while none is. */
export const reading = createStore<{ entryId: string; sessionId: string } | null>(null)

export function stopReadAloud(): void {
  if (reading.get() === null) return
  reading.set(null)
  void Speech.stop().catch(() => {})
}

/** Reads the reply, or stops when it is the one being read. Only one is read at a time. */
export async function toggleReadAloud(
  sessionId: string,
  entryId: string,
  markdown: string,
): Promise<void> {
  const same = reading.get()?.entryId === entryId
  stopReadAloud()
  if (same) return
  const parts = spokenText(markdown)
  if (parts.length === 0) {
    showNotice({ text: '这条回复里没有能读出来的文字' })
    return
  }
  const mine = { entryId, sessionId }
  reading.set(mine)
  // What the phone still has queued from the reply before, whose end is no end of this one.
  await Speech.stop().catch(() => {})
  const voice = await localVoice(spokenLanguage(parts.join(' '), 'zh-CN')).catch(() => null)
  if (reading.get() !== mine) return
  if (!voice) {
    reading.set(null)
    showNotice({
      text: '手机上没有能离线朗读这种语言的声音，可以在系统设置里下载',
      tone: 'warning',
    })
    return
  }
  const end = () => {
    if (reading.get() === mine) reading.set(null)
  }
  parts.forEach((part, index) => {
    const last = index === parts.length - 1
    Speech.speak(part, {
      voice: voice.identifier,
      language: voice.language,
      // Other sound on the phone is lowered while it reads, then comes back.
      useApplicationAudioSession: false,
      onError: end,
      ...(last ? { onDone: end } : {}),
    })
  })
}

const languageOf = (voice: Speech.Voice) => voice.language.replace('_', '-').toLowerCase()

/** Android names a voice that needs a server so; every voice iOS lists is on the phone. */
const needsServer = (voice: Speech.Voice) => /[-_]network\b/i.test(voice.identifier)

async function localVoice(language: string): Promise<Speech.Voice | null> {
  const voices = (await Speech.getAvailableVoicesAsync()).filter(
    (voice) => !needsServer(voice) && languageOf(voice).split('-')[0] === language,
  )
  // Mainland Mandarin before Cantonese or Taiwanese Mandarin, for text that says no region.
  const region = { zh: 'zh-cn', en: 'en-us' }[language]
  const near = voices.filter((voice) => languageOf(voice) === region)
  const best = (list: Speech.Voice[]) =>
    list.find((voice) => voice.quality === Speech.VoiceQuality.Enhanced) ?? list[0]
  return best(near) ?? best(voices) ?? null
}
