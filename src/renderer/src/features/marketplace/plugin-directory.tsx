// Huli: the Plugins tab's directory, read from GitHub by the host: the line that says when the
// lists were read, with Refresh, and a shelf for each repository with its plugins as cards.

import { useMemo, useRef, useState } from 'react'
import { RefreshIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { CatalogSort } from '@shared/marketplace-discover'
import { Icon } from '@renderer/components/affect/app-shell'
import { mediumAgo } from '@renderer/lib/format'
import { useHostScope } from '@renderer/stores/host-scope'
import { directorySections, type DirectorySection, type DiscoverSources } from './discover-model'
import { useListMemory } from './list-memory'
import { CardBones, CardGrid } from './market-cards'
import { EntryCard } from './market-entries'
import { MarketButton, MarketStatus, Shelf } from './market-ui'
import { MarketPagination } from './pagination'

/** The most cards one repository shows at once. */
const PAGE_SIZE = 24

/** Where the lists come from and when they were read, with Refresh. */
function DirectoryNote() {
  const { t } = useTranslation('marketplace')
  const { useMarketplaceStore } = useHostScope()
  const catalog = useMarketplaceStore((s) => s.pluginCatalog)
  const loading = useMarketplaceStore((s) => s.pluginCatalogLoading)
  const error = useMarketplaceStore((s) => s.pluginCatalogError)
  const [asked, setAsked] = useState(false)
  const times = (catalog?.sources ?? []).flatMap((source) =>
    source.fetchedAt === null ? [] : [source.fetchedAt],
  )
  const oldest = times.length > 0 ? Math.min(...times) : null
  return (
    <div className="mkt-end">
      <span role={error ? 'alert' : undefined}>
        {error
          ? t('directory.failedAll', { error })
          : oldest === null
            ? t('directory.reading')
            : t('directory.readAt', { ago: mediumAgo(oldest) })}
      </span>
      <MarketButton
        busy={loading && asked}
        disabled={loading}
        onClick={() => {
          setAsked(true)
          void useMarketplaceStore
            .getState()
            .loadPluginCatalog(true)
            .finally(() => setAsked(false))
        }}
      >
        {!(loading && asked) && <Icon icon={RefreshIcon} size={14} />}
        {t('directory.refresh')}
      </MarketButton>
    </div>
  )
}

function DirectoryShelf({ section, sort }: { section: DirectorySection; sort: CatalogSort }) {
  const { t, i18n } = useTranslation('marketplace')
  const { useMarketplaceStore } = useHostScope()
  const { source, title, pending } = section
  const [asked, setAsked] = useListMemory(`plugins.${source.id}.page`, 1)
  const top = useRef<HTMLDivElement>(null)
  const entries = useMemo(
    () =>
      sort === 'az'
        ? [...section.entries].sort((a, b) => a.title.localeCompare(b.title, i18n.language))
        : section.entries,
    [section.entries, sort, i18n.language],
  )
  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
  const page = Math.min(asked, totalPages)
  const start = (page - 1) * PAGE_SIZE
  const shown = entries.slice(start, start + PAGE_SIZE)
  return (
    <Shelf title={title} note={`${t(`sections.trust.${source.trust}`)} · ${source.id}`}>
      <div ref={top} className="mkt-list">
        {source.error !== null && (
          <div className="mkt-end" role="status">
            <MarketStatus tone="warn">
              {t(source.read ? 'directory.failedStale' : 'directory.failed', {
                source: title,
                error: source.error,
              })}
            </MarketStatus>
            <MarketButton
              onClick={() => void useMarketplaceStore.getState().loadPluginCatalog(true)}
            >
              {t('market.failed.retry')}
            </MarketButton>
          </div>
        )}
        {(shown.length > 0 || pending) && (
          <CardGrid>
            {shown.map((entry) => (
              <EntryCard key={entry.key} entry={entry} tab="plugins" />
            ))}
            {pending && shown.length === 0 && <CardBones count={3} />}
          </CardGrid>
        )}
        <MarketPagination
          page={page}
          totalPages={totalPages}
          totalCount={entries.length}
          totalIsOpen={false}
          hasMorePages={false}
          rangeStart={shown.length > 0 ? start + 1 : 0}
          rangeEnd={start + shown.length}
          loading={false}
          error={null}
          onPageChange={(next) => {
            setAsked(next)
            top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
          onRetry={() => {}}
        />
      </div>
    </Shelf>
  )
}

/** The whole directory, under what the Plugins tab lists besides; nothing for a host without one. */
export function PluginDirectory({ src, sort }: { src: DiscoverSources; sort: CatalogSort }) {
  const { i18n } = useTranslation('marketplace')
  const { pluginCatalog } = src
  const sections = useMemo(
    () => directorySections(pluginCatalog, i18n.language),
    [pluginCatalog, i18n.language],
  )
  if (pluginCatalog && sections.length === 0) return null
  return (
    <>
      <DirectoryNote />
      {!pluginCatalog && src.pluginCatalogPending === true && (
        <CardGrid>
          <CardBones count={6} />
        </CardGrid>
      )}
      {sections.map((section) => (
        <DirectoryShelf key={section.source.id} section={section} sort={sort} />
      ))}
    </>
  )
}
