import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IsolationAction } from '@shared/isolation'
import { SetButton, SetInput } from './controls'
import { GroupNote } from './rows'

export function VMTransfer({
  id,
  disabled,
  run,
}: {
  id?: string
  disabled: boolean
  run: (request: IsolationAction) => Promise<void>
}) {
  const { t } = useTranslation('settings')
  const [expanded, setExpanded] = useState(false)
  const [secret, setSecret] = useState('')
  const [repeat, setRepeat] = useState('')
  const close = () => {
    setSecret('')
    setRepeat('')
    setExpanded(false)
  }
  const label = t(id ? 'isolation.exportVM' : 'isolation.importVM')
  if (!expanded)
    return (
      <SetButton size="sm" disabled={disabled} onClick={() => setExpanded(true)}>
        {label}
      </SetButton>
    )
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border p-3">
      <GroupNote>{t(id ? 'isolation.packNote' : 'isolation.restoreNote')}</GroupNote>
      <SetInput
        type="password"
        autoComplete="new-password"
        maxLength={256}
        placeholder={t('isolation.secret')}
        aria-label={t('isolation.secret')}
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
      />
      {id && (
        <SetInput
          type="password"
          autoComplete="new-password"
          maxLength={256}
          placeholder={t('isolation.repeat')}
          aria-label={t('isolation.repeat')}
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      )}
      {id && repeat && repeat !== secret && <GroupNote>{t('isolation.mismatch')}</GroupNote>}
      <div className="flex flex-wrap items-center gap-2">
        <SetButton
          size="sm"
          disabled={disabled || secret.length < 12 || !secret.trim() || (!!id && repeat !== secret)}
          onClick={() => {
            const password = secret
            close()
            void run(id ? { action: 'exportVM', id, password } : { action: 'importVM', password })
          }}
        >
          {label}
        </SetButton>
        <SetButton size="sm" variant="ghost" onClick={close}>
          {t('isolation.cancel')}
        </SetButton>
      </div>
    </div>
  )
}
