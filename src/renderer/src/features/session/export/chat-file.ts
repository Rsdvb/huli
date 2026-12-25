import { dismissToast, toast } from '@renderer/components/ui/toast'
import { i18n } from '@renderer/lib/i18n'
import { errorMessage } from '@renderer/lib/host'
import { openMoved } from '../move/move'

export async function runChatFile(operation: 'save' | 'open', value: string) {
  const moves = window.kettu.moves
  if (!moves?.chatFile) return
  const t = i18n.getFixedT(null, 'session')
  const id = toast(t(operation === 'save' ? 'chatFile.preparing' : 'chatFile.reading'), undefined, {
    duration: Infinity,
  })
  try {
    const result = await moves.chatFile(operation, value)
    if (!result) return
    if (result.kind === 'error') toast(result.message, undefined, { tone: 'warning' })
    else if (result.kind === 'saved') {
      toast(t('chatFile.saved'), undefined, {
        description: result.omitted
          ? t('chatFile.omitted', { total: result.omitted })
          : t('chatFile.next'),
        tone: result.omitted ? 'warning' : 'success',
        duration: 8500,
      })
    } else {
      openMoved(null, result.sessionId, result.projectPath)
      toast(t('chatFile.imported'), undefined, { tone: 'success' })
    }
  } catch (error) {
    toast(errorMessage(error), undefined, { tone: 'warning' })
  } finally {
    dismissToast(id)
  }
}
