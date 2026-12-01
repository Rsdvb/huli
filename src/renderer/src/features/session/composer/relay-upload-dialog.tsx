import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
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
import { traffic } from '@renderer/lib/format'
import { useRelayUploadQuestion, type RelayUploadQuestion } from './relay-upload'

/**
 * Asks, for the composer of `draft`, whether a large file goes through a relay when no direct
 * route answered: Send through relay, or Cancel, which removes its tile.
 */
export function RelayUploadDialog({ draft }: { draft: string }) {
  const { t } = useTranslation(['composer', 'common'])
  const cancel = useRef<HTMLButtonElement>(null)
  const question = useRelayUploadQuestion((s) => (s.question?.draft === draft ? s.question : null))
  // The last question stays drawn while the dialog closes.
  const [shown, setShown] = useState<RelayUploadQuestion | null>(null)
  if (question && question !== shown) setShown(question)
  const answer = (send: boolean) => {
    question?.answer(send)
    useRelayUploadQuestion.setState({ question: null })
  }
  if (!shown) return null
  return (
    <AlertDialog open={!!question} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent initialFocus={cancel} className="data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('attachments.relayTitle', { size: traffic(shown.size) })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(shown.own ? 'attachments.relayBodyOwn' : 'attachments.relayBody', {
              name: shown.name,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancel}>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => answer(true)}>
            {t('attachments.relaySend')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
