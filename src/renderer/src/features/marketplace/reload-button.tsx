// Huli: newly installed skills and plugins reach the sessions whose agent runs, where it can.

import { useState } from 'react'
import { RefreshIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { Icon } from '@renderer/components/affect/app-shell'
import { toast } from '@renderer/components/ui/toast'
import { reloadToast } from '@renderer/features/session/mcp/mcp-panel'
import { errorMessage } from '@renderer/lib/host'
import { useHostScope } from '@renderer/stores/host-scope'
import { MarketButton } from './market-ui'

export function ReloadButton() {
  const { t } = useTranslation('marketplace')
  const scope = useHostScope()
  const [busy, setBusy] = useState(false)
  return (
    <MarketButton
      busy={busy}
      title={t('page.reloadHint')}
      onClick={() => {
        setBusy(true)
        scope
          .request('sessions.reloadPlugins', {})
          .then(
            (result) => reloadToast(result, true),
            (error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }),
          )
          .finally(() => setBusy(false))
      }}
    >
      {!busy && <Icon icon={RefreshIcon} size={15} />}
      {t('page.reload')}
    </MarketButton>
  )
}
