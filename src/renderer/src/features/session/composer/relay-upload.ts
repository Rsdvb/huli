// The question before a large file goes to another host through a relay, which carries, and the
// owner pays for, every byte: asked in a dialog of the composer that added the file.

import { create } from 'zustand'

/** A file over this many bytes is asked about before it goes through a relay. */
export const RELAY_CONFIRM_BYTES = 200 * 1024 * 1024

export interface RelayUploadQuestion {
  /** The composer that asks. */
  draft: string
  name: string
  size: number
  /** Through a relay the host's owner runs, rather than Kite's. */
  own: boolean
  answer: (send: boolean) => void
}

export const useRelayUploadQuestion = create<{ question: RelayUploadQuestion | null }>(() => ({
  question: null,
}))

/** Asks whether to send the file through the relay; a question already open is answered no. */
export function confirmRelayUpload(
  question: Omit<RelayUploadQuestion, 'answer'>,
): Promise<boolean> {
  return new Promise((resolve) => {
    useRelayUploadQuestion.getState().question?.answer(false)
    useRelayUploadQuestion.setState({ question: { ...question, answer: resolve } })
  })
}
