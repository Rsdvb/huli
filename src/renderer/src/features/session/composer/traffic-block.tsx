import { useTranslation } from 'react-i18next'
import type { ContextImages, SessionUsage, TokenTotals } from '@shared/thread'
import { requestSize, sessionTraffic } from '@shared/traffic'
import { traffic } from '@renderer/lib/format'

/**
 * Huli: the session's traffic, estimated from its tokens and the images in its context since
 * neither its agent nor its SDK reports the requests' sizes, and what one request uploads at the
 * context it has now, its images apart.
 */
export function TrafficBlock({
  usage,
  totals,
  images,
}: {
  usage: SessionUsage
  totals: TokenTotals | null
  images: ContextImages | null
}) {
  const { t } = useTranslation('composer')
  const spent = sessionTraffic(totals, images)
  const request = requestSize(usage.used, images)
  const perRequest = request.text + request.images
  if (!spent && perRequest <= 0) return null
  const about = (bytes: number) => t('usage.traffic.about', { value: traffic(bytes) })
  return (
    <div className="kettu-ctx__block" title={t('usage.traffic.hint')}>
      <div className="kettu-ctx__block-head">
        <span>{t('usage.traffic.title')}</span>
        <span className="tabular">{spent ? about(spent.up + spent.down) : '—'}</span>
      </div>
      <dl className="kettu-ctx__figures tabular">
        <div>
          <dt>{t('usage.traffic.up')}</dt>
          <dd>{spent ? traffic(spent.up) : '—'}</dd>
        </div>
        <div>
          <dt>{t('usage.traffic.down')}</dt>
          <dd>{spent ? traffic(spent.down) : '—'}</dd>
        </div>
        <div>
          <dt>{t('usage.traffic.perRequest')}</dt>
          <dd>{perRequest > 0 ? traffic(perRequest) : '—'}</dd>
        </div>
      </dl>
      {request.count > 0 && (
        <p className="kettu-ctx__block-note tabular">
          {t('usage.traffic.images', {
            count: request.count,
            size: traffic(perRequest),
            images: traffic(request.images),
          })}
          {images && images.sentBytes > 0 && (
            <>
              {' · '}
              <span className="whitespace-nowrap">
                {t('usage.traffic.imagesSent', { size: traffic(images.sentBytes) })}
              </span>
            </>
          )}
        </p>
      )}
    </div>
  )
}
