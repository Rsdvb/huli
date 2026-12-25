// The one confirmation a routine's deletion asks, naming the sessions that go with it.

import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { binKey } from '@shared/recycle-bin'
import type { RoutineView } from '@shared/routines'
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
import { toast } from '@renderer/components/ui/toast'
import { binnedToast, movedTitle } from '@renderer/features/recycle-bin/undo'
import { useHostHasBin } from '@renderer/features/recycle-bin/support'
import { errorMessage, routineHost } from '@renderer/lib/host'
import { useConfigSyncStore } from '@renderer/stores/config-sync'
import { useRoutinesStore } from '@renderer/stores/routines'

export function DeleteRoutineDialog({
  routine,
  open,
  onOpenChange,
  onDeleted,
}: {
  routine: RoutineView
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const { t } = useTranslation('routines')
  const binOn = useHostHasBin(routineHost(routine.id))
  const synced = useConfigSyncStore(
    ({ state }) => !!state?.enabled && state.keyInitialized && state.optionalDomains.routines,
  )
  const deletingRef = useRef(false)

  const remove = async () => {
    if (deletingRef.current) return
    deletingRef.current = true
    onOpenChange(false)
    try {
      const hostId = routineHost(routine.id)
      await useRoutinesStore.getState().remove(routine.id)
      onDeleted?.()
      // Huli: it waits in the recycle bin with its runs; Undo puts it back.
      binnedToast(movedTitle(routine.name), [binKey('routine', routine.id)], hostId)
    } catch (failure) {
      toast(t('routine.deleteFailed', { error: errorMessage(failure) }), undefined, {
        tone: 'warning',
      })
    } finally {
      deletingRef.current = false
    }
  }

  return (
    <AlertDialog protected surface="confirm" open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('routine.deleteTitle', { name: routine.name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {binOn
              ? routine.sessions > 0
                ? t('routine.deleteWithSessions', { count: routine.sessions })
                : t('routine.deleteNoSessions')
              : routine.sessions > 0
                ? t('routine.deleteWithSessionsForGood', { count: routine.sessions })
                : t('routine.deleteNoSessionsForGood')}
            {synced && <span className="mt-1 block">{t('routine.deleteSynced')}</span>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('routine.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => void remove()}>
            {t('routine.deleteConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
