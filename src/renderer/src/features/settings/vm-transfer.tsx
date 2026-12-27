import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IsolationAction } from '@shared/isolation'
import { SetButton, SetInput } from './controls'
import { RowLine, RowText } from './rows'

/** Exports the VM it is given, or imports one, once its package has a password. */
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
  const differs = !!id && !!repeat && repeat !== secret
  return (
    <>
      <RowLine
        text={
          <RowText
            name={label}
            description={t(id ? 'isolation.packNote' : 'isolation.restoreNote')}
          />
        }
      >
        {!expanded && (
          <SetButton size={id ? 'sm' : 'md'} disabled={disabled} onClick={() => setExpanded(true)}>
            {t(id ? 'isolation.exportAction' : 'isolation.importAction')}
          </SetButton>
        )}
      </RowLine>
      {expanded && (
        <form
          className="flex flex-wrap items-center gap-2 px-4 pb-3"
          onSubmit={(e) => {
            e.preventDefault()
            const password = secret
            close()
            void run(id ? { action: 'exportVM', id, password } : { action: 'importVM', password })
          }}
        >
          <SetInput
            type="password"
            className="k-input--wide"
            autoFocus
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
              className="k-input--wide"
              autoComplete="new-password"
              maxLength={256}
              placeholder={t('isolation.repeat')}
              aria-label={t('isolation.repeat')}
              aria-invalid={differs || undefined}
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          )}
          <span className="ml-auto flex items-center gap-2">
            {differs && (
              <span role="status" className="text-xs text-danger">
                {t('isolation.mismatch')}
              </span>
            )}
            <SetButton type="button" variant="ghost" onClick={close}>
              {t('isolation.cancel')}
            </SetButton>
            <SetButton
              type="submit"
              disabled={
                disabled || secret.length < 12 || !secret.trim() || (!!id && repeat !== secret)
              }
            >
              {t('isolation.chooseFile')}
            </SetButton>
          </span>
        </form>
      )}
    </>
  )
}
