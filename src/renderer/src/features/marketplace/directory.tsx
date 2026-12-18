// Marketplace directory shell: two spaces (Discover / Installed), top-right @handle chip for
// Your page, one 3-column card everywhere, Discover organized by purpose with search counts and
// Workflows intro.
// Huli: Kettu's public Marketplace is browsed with no account (COMMUNITY_MARKETPLACE), so there
// is no Your page (COMMUNITY_PUBLISHING); the Plugins tab also lists plugin repositories on GitHub,
// and Agent sync is a space of its own while Settings > Features has it on.

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  InformationCircleIcon,
  RefreshIcon,
  Search01Icon,
} from '@hugeicons/core-free-icons'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { BundlePlan } from '@shared/market-community'
import type { MarketInspectItem } from '@shared/market-inspect'
import type { PublishableKind } from '@shared/market-publish'
import { PROTOCOL_BRIDGE_PLUGIN_ID } from '@shared/native-plugins'
import type { ThemeInstallResult } from '@shared/themes'
import { EmptyState, Icon, SearchField } from '@renderer/components/affect/app-shell'
import { Button } from '@renderer/components/affect/button'
import { toast } from '@renderer/components/ui/toast'
import { ReplaceDialog, type Conflict } from '@renderer/features/settings/theme-section'
import { useReason } from '@renderer/features/settings/theme-reason'
import { basename, mediumAgo } from '@renderer/lib/format'
import { errorMessage } from '@renderer/lib/host'
import { currentLocale } from '@renderer/lib/i18n'
import { isWeb } from '@renderer/lib/platform'
import { useCloudOffHere } from '@renderer/features/settings/use-cloud-off-here'
import { useEntry } from '@renderer/lib/features'
import { reloadToast } from '@renderer/features/session/mcp/mcp-panel'
import { useAccountStore } from '@renderer/stores/account'
import { HostScopeContext, scopeOfHost, useHostScope } from '@renderer/stores/host-scope'
import {
  COMMUNITY_MARKETPLACE,
  COMMUNITY_PUBLISHING,
  SEARCH_MAX,
  SEARCH_MIN,
  communityScopeKey,
  type CommunityScope,
} from '@renderer/stores/marketplace'
import { receiveThemes } from '@renderer/stores/themes'
import {
  openMarketplace,
  setMarketplaceSubtab,
  setMarketplaceTab,
  type MarketplaceInstalledTab,
  type MarketplaceTab,
} from '@renderer/stores/view'
import { useHostAway, useHostName } from '@renderer/stores/window-host'
import { installSkill } from './actions'
import type { SmartAddTab } from './add-dialogs'
import {
  buildDiscoverAllSections,
  buildKindDiscoverSections,
  buildSearchBuckets,
  buildWorkflowDiscoverSections,
  type DiscoverKind,
  type DiscoverSectionModel,
  type DiscoverSources,
} from './discover-model'
import { useAgentName } from './hooks'
import { buildAgentImportSummary, formatSourceList } from './import-model'
import { DiscoverCard, MarketCardSkeleton } from './market-card'
import { MarketShellHeader, type MarketSpace } from './market-shell'
import { itemKey } from './model'
import { useMarketplaceScopeInfo, useMultiHostUpdateCheck } from './multi-host'
import { useNativePlugins, useNativePluginsStore } from './native-plugin-hooks'
import { MarketAway } from './parts'
import { DirectoryNote } from './plugin-directory'
import { PluginInstallContext } from './plugin-directory-model'
import { usePluginInstall } from './plugin-hooks'
import type { ZipPublishChoice } from './publish-dialogs'
import { useCanPublishNow, type FolderChoice } from './published-hooks'
import { QuietNote, SkeletonSection } from './rows'
import { addWorkflowFromFile, retryWorkflows, useWorkflows } from './workflow-actions'

const loadInstalledView = () => import('./installed')
const loadPublishedView = () => import('./published')

const InstalledView = lazy(() =>
  loadInstalledView().then((module) => ({ default: module.InstalledView })),
)
const PublishedView = lazy(() =>
  loadPublishedView().then((module) => ({ default: module.PublishedView })),
)
const McpAddDialog = lazy(() =>
  import('./mcp-review').then((module) => ({ default: module.McpAddDialog })),
)
const LocalSkillPreviewDialog = lazy(() =>
  import('./local-skill-dialog').then((module) => ({ default: module.LocalSkillPreviewDialog })),
)
const LocalBundleInstallDialog = lazy(() =>
  import('./bundle-install').then((module) => ({ default: module.LocalBundleInstallDialog })),
)
const ImportFromAgentsDialog = lazy(() =>
  import('./import-dialog').then((module) => ({ default: module.ImportFromAgentsDialog })),
)
const SmartAddDialog = lazy(() =>
  import('./add-dialogs').then((module) => ({ default: module.SmartAddDialog })),
)
const PublishWizardDialog = lazy(() =>
  import('./publish-dialogs').then((module) => ({ default: module.PublishWizardDialog })),
)
// Huli: Agent sync's page and its parsers' views load only when its space opens.
const SyncView = lazy(() => import('./sync/sync-view'))

const DISCOVER_KINDS: readonly DiscoverKind[] = [
  'all',
  'plugins',
  'skills',
  'mcp',
  'workflow',
  // Huli: themes come from Kettu's community Marketplace alone.
  ...(COMMUNITY_MARKETPLACE ? (['themes'] as const) : []),
]
const SEARCH_DELAY_MS = 260

const tabToPublishKind = (tab: MarketplaceTab): PublishableKind | null =>
  tab === 'plugins'
    ? 'agent-plugin'
    : tab === 'skills'
      ? 'skill'
      : tab === 'mcp'
        ? 'mcp-server'
        : tab === 'workflow'
          ? 'workflow'
          : tab === 'themes'
            ? 'theme'
            : null

function communityScopeFor(tab: MarketplaceTab, query: string): CommunityScope {
  const kind = tabToPublishKind(tab)
  const q = query.slice(0, SEARCH_MAX)
  // Search always loads the unified community scope so kind chips can show true counts across all kinds.
  if (q) return { q }
  return kind ? { kind } : {}
}

function useDiscoverSources(): DiscoverSources {
  const { hostId, useMarketplaceStore } = useHostScope()
  const catalog = useMarketplaceStore((s) => s.catalog)
  const catalogPending = useMarketplaceStore((s) => !s.catalog && !s.catalogError)
  const skills = useMarketplaceStore((s) => s.skills)
  const skillsPending = useMarketplaceStore((s) => !s.skills && !s.skillsError)
  const search = useMarketplaceStore((s) => s.search)
  const { entries: workflows, loaded: workflowsLoaded } = useWorkflows()
  const workflowsPending = !workflowsLoaded
  const nativeAll = useNativePlugins()
  const nativePlugins = useMemo(
    // The protocol converter installs itself when a provider needs it, so it is never offered.
    () =>
      hostId === null && !isWeb
        ? nativeAll.plugins.filter((p) => p.compatible && p.id !== PROTOCOL_BRIDGE_PLUGIN_ID)
        : [],
    [hostId, nativeAll.plugins],
  )
  const communityPages = useMarketplaceStore((s) => s.communityPages)
  const pluginCatalog = useMarketplaceStore((s) => s.pluginCatalog)
  const pluginCatalogPending = useMarketplaceStore((s) => !s.pluginCatalog && !s.pluginCatalogError)

  return useMemo(
    () => ({
      catalog,
      catalogPending,
      skills,
      skillsPending,
      workflows,
      workflowsPending,
      nativePlugins,
      search,
      communityPages,
      pluginCatalog,
      pluginCatalogPending,
    }),
    [
      catalog,
      catalogPending,
      skills,
      skillsPending,
      workflows,
      workflowsPending,
      nativePlugins,
      search,
      communityPages,
      pluginCatalog,
      pluginCatalogPending,
    ],
  )
}

export function Directory({
  tab: asked,
  subtab,
}: {
  tab: MarketplaceTab
  subtab: MarketplaceInstalledTab
}) {
  const { t } = useTranslation('marketplace')
  // Huli: Agent sync's space, while Settings > Features has it on; Your page needs Kettu's
  // community service.
  const syncOn = useEntry('marketplace.sync')
  const tab: MarketplaceTab =
    (asked === 'sync' && !syncOn) || (asked === 'published' && !COMMUNITY_PUBLISHING)
      ? 'all'
      : asked
  const scope = useHostScope()
  const { isMultiHost } = useMarketplaceScopeInfo()
  const hostAway = useHostAway(scope.hostId)
  const singleHostAway = !isMultiHost && hostAway !== null
  const { useMarketplaceStore } = scope
  const query = useMarketplaceStore((s) => s.query)
  const canPublish = useCanPublishNow()
  const themeReason = useReason()
  const [smartAddTab, setSmartAddTab] = useState<SmartAddTab | null>(null)
  const [mcpDialog, setMcpDialog] = useState<{ open: boolean; initialText: string }>({
    open: false,
    initialText: '',
  })
  const [importHostId, setImportHostId] = useState<string | null | undefined>(undefined)
  const [localSkillFolder, setLocalSkillFolder] = useState<string | null>(null)
  const [localBundlePlan, setLocalBundlePlan] = useState<BundlePlan | null>(null)
  const [themeConflict, setThemeConflict] = useState<Conflict | null>(null)
  const [publishHintOpen, setPublishHintOpen] = useState(false)
  const [publishWizard, setPublishWizard] = useState<{
    open: boolean
    choice?: FolderChoice | null
    githubUrl?: string | null
    zip?: ZipPublishChoice | null
  }>({ open: false })
  const [expanded, setExpanded] = useState<{ scopeKey: string; id: string } | null>(null)
  const pluginInstall = usePluginInstall()
  const hostName = useHostName()
  const agentName = useAgentName()
  const locale = currentLocale()
  const discovery = useMarketplaceStore((s) => s.discovery)
  const skillsData = useMarketplaceStore((s) => s.skills)
  const keptSkills = scope.useSettingsStore((s) => s.settings.marketplace.skills)
  const importSummary = useMemo(
    () =>
      buildAgentImportSummary(
        discovery,
        skillsData?.own,
        keptSkills,
        agentName,
        t('mcp.project'),
        locale,
      ),
    [discovery, skillsData?.own, keptSkills, agentName, t, locale],
  )

  const space: MarketSpace =
    tab === 'installed'
      ? 'installed'
      : tab === 'published'
        ? 'you'
        : tab === 'sync'
          ? 'sync'
          : 'discover'
  const discoverKind: DiscoverKind =
    tab === 'plugins' ||
    tab === 'skills' ||
    tab === 'mcp' ||
    tab === 'workflow' ||
    (tab === 'themes' && COMMUNITY_MARKETPLACE)
      ? tab
      : 'all'

  const prefetchInstalled = useCallback(() => {
    void loadInstalledView()
  }, [])
  const prefetchYou = useCallback(() => {
    void loadPublishedView()
  }, [])

  // Prefetch the Installed and Published bundles while idle to avoid skeleton flashes on first switch.
  useEffect(() => {
    const prefetch = () => {
      void loadInstalledView()
      void loadPublishedView()
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 600 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = window.setTimeout(prefetch, 150)
    return () => window.clearTimeout(timer)
  }, [])

  // Animate the stage only when switching between spaces, not on initial mount or history back.
  const stageRef = useRef<HTMLDivElement>(null)
  const prevSpaceRef = useRef<MarketSpace>(space)
  useLayoutEffect(() => {
    const prev = prevSpaceRef.current
    prevSpaceRef.current = space
    if (prev === space) return
    const el = stageRef.current
    if (!el) return
    el.classList.remove('mx-space-panel--enter')
    void el.offsetWidth
    el.classList.add('mx-space-panel--enter')
  }, [space])

  const q = query.trim()
  const [filter, setFilter] = useState(q)
  useEffect(() => {
    const timer = setTimeout(() => setFilter(q), q ? SEARCH_DELAY_MS : 0)
    return () => clearTimeout(timer)
  }, [q])

  const expandScopeKey = `${tab}|${filter}`
  const expandedSectionId = expanded?.scopeKey === expandScopeKey ? expanded.id : null
  const onExpandSection = (id: string | null) =>
    setExpanded(id ? { scopeKey: expandScopeKey, id } : null)

  const registry =
    space === 'discover' && filter.length >= SEARCH_MIN ? filter.slice(0, SEARCH_MAX) : null

  useEffect(() => {
    const store = useMarketplaceStore.getState()
    if (registry === null) {
      store.clearSearch()
      return
    }
    if (
      store.search?.query === registry &&
      (store.search.result !== null || store.search.loading)
    ) {
      return
    }
    void store.find(registry)
  }, [registry, useMarketplaceStore])

  const communityKey =
    COMMUNITY_MARKETPLACE && space === 'discover'
      ? communityScopeKey(communityScopeFor(tab, filter))
      : null
  useEffect(() => {
    const store = useMarketplaceStore.getState()
    if (!filter) store.clearCommunitySearch()
    if (communityKey !== null) store.ensureCommunity(communityScopeFor(tab, filter))
    // communityKey tracks tab and filter together.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [communityKey, useMarketplaceStore])

  // Refresh community pages when account sign-in or cloud toggle changes. Huli: reads carry no
  // account, so neither changes them.
  const accountState = useAccountStore((s) => s.status?.state ?? null)
  const cloudOff = useCloudOffHere()
  useEffect(() => {
    if (!COMMUNITY_PUBLISHING || scope.hostId !== null || accountState === null) return
    const expected = accountState === 'signed-in' && !cloudOff
    const store = useMarketplaceStore.getState()
    const stale = Object.values(store.communityPages).some(
      (page) => !page.loading && page.signedIn !== expected,
    )
    if (stale) {
      useMarketplaceStore.setState({ communityPages: {} })
      void store.loadCommunity({}, true)
      if (communityKey !== null && communityKey !== communityScopeKey({})) {
        void store.loadCommunity(communityScopeFor(tab, filter), true)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountState, cloudOff, scope.hostId, useMarketplaceStore])

  // Huli: the directory is read each time the Plugins tab opens, and let go when it closes; the
  // host checks GitHub at most once in a while, and Refresh checks at once.
  useEffect(() => {
    if (tab !== 'plugins') return
    const store = useMarketplaceStore.getState()
    void store.loadPluginCatalog()
    return () => store.dropPluginCatalog()
  }, [tab, useMarketplaceStore])

  const openPublishWizard = useCallback(
    (init?: {
      choice?: FolderChoice | null
      githubUrl?: string | null
      zip?: ZipPublishChoice | null
    }) => {
      if (!canPublish) {
        setPublishHintOpen(true)
        return
      }
      setPublishHintOpen(false)
      setPublishWizard({
        open: true,
        choice: init?.choice ?? null,
        githubUrl: init?.githubUrl ?? null,
        zip: init?.zip ?? null,
      })
    },
    [canPublish],
  )

  const refreshLocalThemes = useCallback(async () => {
    if (scope.hostId === null) {
      receiveThemes(await window.kettu.themes.get())
    }
  }, [scope.hostId])

  const handleThemeInstallResult = useCallback(
    async (name: string, result: ThemeInstallResult) => {
      if (result.status === 'conflict') {
        setThemeConflict(result)
        return
      }
      if (result.status === 'failed') {
        toast(t('toast.installFailed', { name, error: themeReason(result.error) }), undefined, {
          tone: 'warning',
        })
        return
      }
      if (result.status === 'installed') {
        await refreshLocalThemes()
        toast(t('redesign.smartAdd.themeInstalled', { name }), undefined, { tone: 'success' })
      }
    },
    [refreshLocalThemes, t, themeReason],
  )

  const handleInstallGithubItems = useCallback(
    (items: MarketInspectItem[], canonicalUrl: string) => {
      void (async () => {
        const single = items.length === 1
        for (const item of items) {
          const url = item.githubUrl ?? canonicalUrl
          if (item.kind === 'agent-plugin') {
            await pluginInstall.start(
              { kind: 'github', url },
              {
                onInstalled: () => {
                  if (single) setMarketplaceTab('installed', 'plugins')
                },
              },
            )
          } else if (item.kind === 'theme') {
            try {
              const res = await scope.request('market.installGithubTheme', { url, use: true })
              await handleThemeInstallResult(item.name, res)
            } catch (error) {
              toast(
                t('toast.installFailed', { name: item.name, error: errorMessage(error) }),
                undefined,
                { tone: 'warning' },
              )
            }
          } else if (item.kind === 'skill') {
            await installSkill(scope, { kind: 'github', url }, 'all', url)
          } else if (item.kind === 'workflow') {
            try {
              const entry = await scope.request('workflows.add', { kind: 'url', url })
              await retryWorkflows(scope)
              toast(t('redesign.smartAdd.workflowAdded', { name: item.name }), undefined, {
                tone: 'success',
              })
              if (single) {
                openMarketplace({
                  item: itemKey({ kind: 'workflow', id: entry.id }),
                  tab: 'installed',
                })
              }
            } catch (error) {
              toast(
                t('toast.installFailed', { name: item.name, error: errorMessage(error) }),
                undefined,
                { tone: 'warning' },
              )
            }
          } else if (item.kind === 'mcp-server') {
            setMcpDialog({ open: true, initialText: url })
          }
        }
      })()
    },
    [handleThemeInstallResult, pluginInstall, scope, t],
  )

  const handleInstallLocalItems = useCallback(
    (items: MarketInspectItem[]) => {
      void (async () => {
        const single = items.length === 1
        for (const item of items) {
          const target = item.localPath
          if (!target) continue
          if (item.kind === 'agent-plugin') {
            await pluginInstall.start(
              { kind: 'local', path: target },
              {
                onInstalled: () => {
                  if (single) setMarketplaceTab('installed', 'plugins')
                },
              },
            )
          } else if (item.kind === 'theme') {
            try {
              const res = await scope.request('market.installLocalTheme', {
                path: target,
                use: true,
              })
              await handleThemeInstallResult(item.name, res)
            } catch (error) {
              toast(
                t('toast.installFailed', { name: item.name, error: errorMessage(error) }),
                undefined,
                { tone: 'warning' },
              )
            }
          } else if (item.kind === 'skill') {
            setLocalSkillFolder(target)
          } else if (item.kind === 'workflow' && item.workflowText) {
            try {
              const entry = await scope.request('workflows.add', {
                kind: 'file',
                name: basename(target) || `${item.slug ?? 'workflow'}.yaml`,
                text: item.workflowText,
              })
              await retryWorkflows(scope)
              toast(t('redesign.smartAdd.workflowAdded', { name: item.name }), undefined, {
                tone: 'success',
              })
              if (single) {
                openMarketplace({
                  item: itemKey({ kind: 'workflow', id: entry.id }),
                  tab: 'installed',
                })
              }
            } catch (error) {
              toast(
                t('toast.installFailed', { name: item.name, error: errorMessage(error) }),
                undefined,
                { tone: 'warning' },
              )
            }
          } else if (item.kind === 'mcp-server' && target.toLowerCase().endsWith('.mcpb')) {
            try {
              const staged = await scope.request('market.bundlePrepareLocal', { path: target })
              setLocalBundlePlan(staged)
            } catch (error) {
              toast(
                t('toast.installFailed', { name: item.name, error: errorMessage(error) }),
                undefined,
                { tone: 'warning' },
              )
            }
          }
        }
      })()
    },
    [handleThemeInstallResult, pluginInstall, scope, t],
  )

  const computerLabel =
    scope.hostId === null ? t('redesign.add.thisComputer') : hostName(scope.hostId)
  const importAgentsText = formatSourceList(importSummary.sourceNames, locale)

  const singleCheckingUpdates = useMarketplaceStore((s) => s.checkingUpdates)
  const singleLastCheckedAt = useMarketplaceStore((s) => s.lastCheckedAt)
  const multiUpdateCheck = useMultiHostUpdateCheck()
  const nativePlugins = useNativePluginsStore((s) => s.plugins)
  const localDesktop = scope.hostId === null && !isWeb
  const singleLatestCheckedAt = useMemo(() => {
    let latest = singleLastCheckedAt ?? 0
    if (localDesktop) {
      for (const np of nativePlugins) {
        if (np.lastCheckedAt && np.lastCheckedAt > latest) latest = np.lastCheckedAt
      }
    }
    return latest > 0 ? latest : null
  }, [singleLastCheckedAt, localDesktop, nativePlugins])

  const checkingUpdates = isMultiHost ? multiUpdateCheck.checkingUpdates : singleCheckingUpdates
  const latestCheckedAt = isMultiHost ? multiUpdateCheck.latestCheckedAt : singleLatestCheckedAt

  const handleCheckAllUpdates = () => {
    if (isMultiHost) {
      multiUpdateCheck.checkAllOnline()
      return
    }
    const hasSkills = scope.useSettingsStore.getState().settings.marketplace.skills.length > 0
    void useMarketplaceStore.getState().checkAllUpdates({
      hasSkills,
      checkNative: localDesktop ? () => useNativePluginsStore.getState().checkUpdates() : undefined,
    })
  }

  const barEnd: ReactNode =
    space === 'discover' ? (
      <>
        <ReloadButton />
        <SearchField
          placeholder={
            discoverKind === 'workflow' ? t('redesign.search.workflows') : t('page.search')
          }
          width={260}
          value={query}
          onChange={(next) => useMarketplaceStore.setState({ query: next })}
        />
      </>
    ) : space === 'installed' ? (
      <>
        <ReloadButton />
        <span className="mx-check-meta">
          {latestCheckedAt && !checkingUpdates && (
            <span className="mx-check-meta__ago">
              {t('updates.checkedAgo', { time: mediumAgo(latestCheckedAt) })}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={checkingUpdates || singleHostAway}
            className="mx-check-btn"
            icon={
              <span className={checkingUpdates ? 'mx-spin inline-flex' : 'inline-flex'}>
                <Icon icon={RefreshIcon} size={14} />
              </span>
            }
            onClick={handleCheckAllUpdates}
          >
            {checkingUpdates ? t('updates.checking') : t('updates.checkUpdates')}
          </Button>
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={singleHostAway}
          icon={<Icon icon={Add01Icon} size={14} />}
          onClick={() => setSmartAddTab('github')}
        >
          {t('add.button')}
        </Button>
      </>
    ) : null

  return (
    <div className="ui-as-integrations k-mkt mx">
      <MarketShellHeader
        space={space}
        end={barEnd}
        syncOn={syncOn}
        onPrefetchInstalled={prefetchInstalled}
        onPublish={COMMUNITY_PUBLISHING ? () => openPublishWizard() : undefined}
        publishHintOpen={COMMUNITY_PUBLISHING && publishHintOpen}
        onPublishHintOpenChange={setPublishHintOpen}
        onPrefetchYou={prefetchYou}
      />

      <MarketAway>
        <div ref={stageRef} className="mx-space-panel">
          {space === 'sync' ? (
            <div key="sync">
              <Suspense fallback={<SkeletonSection />}>
                <SyncView query={filter} />
              </Suspense>
            </div>
          ) : space === 'you' ? (
            <div key="you">
              <Suspense fallback={<SkeletonSection />}>
                <PublishedView query="" />
              </Suspense>
            </div>
          ) : space === 'installed' ? (
            <div key="installed">
              <Suspense fallback={<SkeletonSection />}>
                <InstalledView
                  query=""
                  subtab={subtab}
                  onSubtabChange={(next) => setMarketplaceSubtab(next)}
                  onOpenImport={(targetHostId) =>
                    setImportHostId(targetHostId !== undefined ? targetHostId : scope.hostId)
                  }
                  onOpenDiscover={() => setMarketplaceTab('all')}
                  onPublishPath={
                    COMMUNITY_PUBLISHING
                      ? (path) => openPublishWizard({ choice: { path, draftId: null } })
                      : undefined
                  }
                />
              </Suspense>
            </div>
          ) : (
            <PluginInstallContext.Provider value={pluginInstall}>
              <DiscoverBody
                kind={discoverKind}
                query={filter}
                registry={registry}
                expandedSectionId={expandedSectionId}
                onExpandSection={onExpandSection}
                onOpenSmartAdd={() => setSmartAddTab('github')}
                onOpenPublish={COMMUNITY_PUBLISHING ? () => openPublishWizard() : undefined}
              />
            </PluginInstallContext.Provider>
          )}
        </div>

        {smartAddTab !== null && (
          <Suspense fallback={null}>
            <SmartAddDialog
              open
              initialTab={smartAddTab}
              onOpenChange={(open) => setSmartAddTab(open ? smartAddTab : null)}
              computerName={computerLabel}
              importCount={importSummary.total}
              importAgentsText={importAgentsText}
              onInstallGithubItems={handleInstallGithubItems}
              onInstallLocalItems={handleInstallLocalItems}
              onSwitchToPublishGithub={
                COMMUNITY_PUBLISHING ? (url) => openPublishWizard({ githubUrl: url }) : undefined
              }
              onOpenMcpPaste={(initialText) => setMcpDialog({ open: true, initialText })}
              onOpenImport={() => setImportHostId(scope.hostId)}
              onPickWebTheme={
                isWeb
                  ? () =>
                      void window.kettu.themes
                        .install()
                        .then((res) => handleThemeInstallResult('theme', res))
                  : undefined
              }
              onPickWebWorkflow={isWeb ? () => addWorkflowFromFile(scope) : undefined}
            />
          </Suspense>
        )}

        {COMMUNITY_PUBLISHING && publishWizard.open && (
          <Suspense fallback={null}>
            <PublishWizardDialog
              open
              initialChoice={publishWizard.choice}
              initialGithubUrl={publishWizard.githubUrl}
              initialZip={publishWizard.zip}
              onOpenChange={(open) => {
                if (!open) setPublishWizard({ open: false })
              }}
            />
          </Suspense>
        )}

        {importHostId !== undefined && (
          <Suspense fallback={null}>
            <HostScopeContext.Provider value={scopeOfHost(importHostId)}>
              <ImportFromAgentsDialog
                open
                onOpenChange={(open) => {
                  if (!open) setImportHostId(undefined)
                }}
              />
            </HostScopeContext.Provider>
          </Suspense>
        )}

        {mcpDialog.open && (
          <Suspense fallback={null}>
            <McpAddDialog
              open
              initialText={mcpDialog.initialText}
              onOpenChange={(open) => setMcpDialog((prev) => ({ ...prev, open }))}
              onAdded={() => setMarketplaceTab('installed', 'mcp')}
            />
          </Suspense>
        )}
        {localSkillFolder !== null && (
          <Suspense fallback={null}>
            <LocalSkillPreviewDialog
              folder={localSkillFolder}
              onClose={() => setLocalSkillFolder(null)}
              onAdded={() => setMarketplaceTab('installed', 'skills')}
            />
          </Suspense>
        )}
        {localBundlePlan !== null && (
          <Suspense fallback={null}>
            <LocalBundleInstallDialog
              plan={localBundlePlan}
              onClose={() => setLocalBundlePlan(null)}
              onInstalled={() => setMarketplaceTab('installed', 'mcp')}
            />
          </Suspense>
        )}
        <ReplaceDialog
          conflict={themeConflict}
          open={themeConflict !== null}
          onOpenChange={(open) => {
            if (!open) setThemeConflict(null)
          }}
          onReplace={(token) => {
            const name = themeConflict?.name ?? 'theme'
            setThemeConflict(null)
            void window.kettu.themes
              .replace(token)
              .then((res) => handleThemeInstallResult(name, res))
          }}
        />
        {pluginInstall.dialogs}
      </MarketAway>
    </div>
  )
}

function DiscoverBody({
  kind,
  query,
  registry,
  expandedSectionId,
  onExpandSection,
  onOpenSmartAdd,
  onOpenPublish,
}: {
  kind: DiscoverKind
  query: string
  registry: string | null
  expandedSectionId: string | null
  onExpandSection: (id: string | null) => void
  onOpenSmartAdd: () => void
  onOpenPublish?: () => void
}) {
  const { t, i18n } = useTranslation('marketplace')
  const locale = i18n.language
  const { useMarketplaceStore } = useHostScope()
  const src = useDiscoverSources()
  const isSearching = query.length > 0

  const searchBuckets = useMemo(
    () => (isSearching ? buildSearchBuckets(src, query, registry, locale) : null),
    [isSearching, src, query, registry, locale],
  )

  const sections = useMemo(() => {
    if (isSearching) return []
    if (kind === 'all') return buildDiscoverAllSections(src, locale)
    if (kind === 'workflow') return buildWorkflowDiscoverSections(src, locale)
    return buildKindDiscoverSections(src, kind, locale)
  }, [isSearching, kind, src, locale])

  const expandedSection = expandedSectionId
    ? (sections.find((s) => s.id === expandedSectionId) ?? null)
    : null

  const chipLabel = (id: DiscoverKind): string => {
    if (id === 'mcp') return t('sections.mcp')
    return t(`page.tabs.${id}`)
  }

  return (
    <>
      <div className="mx-chips" role="group" aria-label={t('v2.discoverFilter')}>
        {DISCOVER_KINDS.map((id) => {
          const count = searchBuckets ? searchBuckets.counts[id] : null
          const disabled = isSearching && id !== 'all' && count === 0
          return (
            <button
              key={id}
              type="button"
              className="mx-chip"
              aria-pressed={kind === id}
              disabled={disabled}
              onClick={() => setMarketplaceTab(id)}
            >
              <span>{chipLabel(id)}</span>
              {count !== null && <small>{count}</small>}
            </button>
          )
        })}
      </div>

      <DiscoverNotes kind={kind} registry={registry} query={query} src={src} />

      {isSearching && searchBuckets ? (
        <SearchResultsView
          kind={kind}
          query={query}
          buckets={searchBuckets}
          onOpenSmartAdd={onOpenSmartAdd}
        />
      ) : expandedSection ? (
        <section className="mx-sec">
          <button type="button" className="mx-back" onClick={() => onExpandSection(null)}>
            <Icon icon={ArrowLeft01Icon} size={14} />
            <span>{t('v2.spaces.discover')}</span>
          </button>
          <div className="mx-sec__head" style={{ marginTop: 10 }}>
            <div>
              <h2>
                {expandedSection.title ?? t(expandedSection.titleKey as 'sections.featured')}
                {expandedSection.showCount && <small>{expandedSection.entries.length}</small>}
              </h2>
              {expandedSection.caption && <p>{sectionCaption(expandedSection, t)}</p>}
              {expandedSection.subtitleKey && (
                <p>{t(expandedSection.subtitleKey as 'redesign.sections.featuredSub')}</p>
              )}
            </div>
          </div>
          <div className="mx-grid">
            {expandedSection.entries.map((entry) => (
              <DiscoverCard
                key={entry.key}
                entry={entry}
                tab={kind}
                hideKind={kind !== 'all'}
                themeCard={kind === 'themes' ? 'rich' : 'compact'}
              />
            ))}
          </div>
          {expandedSection.hasMorePages && expandedSection.communityScope && (
            <div style={{ marginTop: 16 }}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  void useMarketplaceStore
                    .getState()
                    .loadMoreCommunity(expandedSection.communityScope!)
                }
              >
                {t('more.load')}
              </Button>
            </div>
          )}
        </section>
      ) : (
        <>
          {kind === 'workflow' && (
            <div className="mx-note">
              <Icon icon={InformationCircleIcon} size={16} />
              <span className="mx-note__text">{t('redesign.workflows.intro')}</span>
            </div>
          )}

          {sections.length === 0 ? (
            <div className="ui-as-rise ui-as-int-empty">
              <EmptyState
                title={
                  kind === 'skills'
                    ? t('empty.skillsTitle')
                    : kind === 'plugins'
                      ? t('empty.pluginsTitle')
                      : kind === 'workflow'
                        ? t('page.tabs.workflow')
                        : kind === 'themes'
                          ? t('empty.themesTitle')
                          : t('catalog.emptyTitle')
                }
                text={
                  kind === 'skills'
                    ? t('empty.skills')
                    : kind === 'plugins'
                      ? t(isWeb ? 'empty.pluginsWeb' : 'empty.plugins')
                      : kind === 'workflow'
                        ? t('workflow.communityEmpty')
                        : kind === 'themes'
                          ? t('empty.themes')
                          : t('catalog.emptyText')
                }
                action={
                  kind === 'themes' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setMarketplaceTab('installed', 'themes')}
                    >
                      {t('themes.manageInstalled')}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {sections.map((section) => (
                <DiscoverSection
                  key={section.id}
                  section={section}
                  kind={kind}
                  onSeeAll={() => onExpandSection(section.id)}
                />
              ))}
              {COMMUNITY_PUBLISHING && onOpenPublish && (
                <div className="mx-quiet-banner mx-discover-cta">
                  <span>{t('redesign.discover.creatorBanner')}</span>
                  <div className="mx-quiet-banner__acts">
                    <Button size="sm" variant="secondary" onClick={onOpenSmartAdd}>
                      {t('redesign.discover.creatorAdd')}
                    </Button>
                    <Button size="sm" variant="primary" onClick={onOpenPublish}>
                      {t('redesign.discover.creatorPublish')}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}

function DiscoverSection({
  section,
  kind,
  onSeeAll,
}: {
  section: DiscoverSectionModel
  kind: DiscoverKind
  onSeeAll: () => void
}) {
  const { t } = useTranslation('marketplace')
  const { useMarketplaceStore } = useHostScope()
  const limit = section.previewLimit
  const shown = limit ? section.entries.slice(0, limit) : section.entries
  const hasOverflow =
    Boolean(limit && section.entries.length > limit) || Boolean(limit && section.hasMorePages)

  return (
    <section className="mx-sec">
      <div className="mx-sec__head">
        <div>
          <h2>
            {section.title ?? t(section.titleKey as 'sections.featured')}
            {section.showCount && section.entries.length > 0 && (
              <small>
                {section.hasMorePages
                  ? t('sections.countOpen', { count: section.entries.length })
                  : section.entries.length}
              </small>
            )}
          </h2>
          {section.subtitleKey && (
            <p>{t(section.subtitleKey as 'redesign.sections.featuredSub')}</p>
          )}
          {section.caption && <p>{sectionCaption(section, t)}</p>}
        </div>
        {hasOverflow && (
          <button type="button" className="mx-sec__more" onClick={onSeeAll}>
            <span>{t('redesign.sections.seeAll')}</span>
            <Icon icon={ArrowRight01Icon} size={14} />
          </button>
        )}
      </div>

      {section.failure && <DirectoryFailure failure={section.failure} />}

      <div className="mx-grid">
        {shown.map((entry) => (
          <DiscoverCard
            key={entry.key}
            entry={entry}
            tab={kind}
            hideKind={kind !== 'all'}
            themeCard={kind === 'themes' ? 'rich' : 'compact'}
          />
        ))}
        {shown.length === 0 &&
          Array.from({ length: section.pending }, (_, i) => (
            <MarketCardSkeleton key={i} variant={kind === 'themes' ? 'rich' : 'compact'} />
          ))}
      </div>

      {!limit && section.hasMorePages && section.communityScope && (
        <div style={{ marginTop: 16 }}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void useMarketplaceStore.getState().loadMoreCommunity(section.communityScope!)
            }
          >
            {t('more.load')}
          </Button>
        </div>
      )}
    </section>
  )
}

function SearchResultsView({
  kind,
  query,
  buckets,
  onOpenSmartAdd,
}: {
  kind: DiscoverKind
  query: string
  buckets: ReturnType<typeof buildSearchBuckets>
  onOpenSmartAdd: () => void
}) {
  const { t } = useTranslation('marketplace')
  const entries = kind === 'all' ? buckets.all : buckets.byKind[kind]

  return (
    <section className="mx-sec">
      {entries.length > 0 ? (
        <div className="mx-grid">
          {entries.map((entry) => (
            <DiscoverCard
              key={entry.key}
              entry={entry}
              tab={kind}
              hideKind={kind !== 'all'}
              themeCard={kind === 'themes' ? 'rich' : 'compact'}
            />
          ))}
        </div>
      ) : buckets.pending ? (
        <div className="mx-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <MarketCardSkeleton key={i} variant={kind === 'themes' ? 'rich' : 'compact'} />
          ))}
        </div>
      ) : (
        <div className="ui-as-rise ui-as-int-empty">
          <EmptyState title={t('search.noneTitle')} text={t('search.none', { query })} />
        </div>
      )}

      <div className="mx-note">
        <Icon icon={Search01Icon} size={16} />
        <span className="mx-note__text">{t('redesign.search.addManuallyPrompt')}</span>
        <Button size="sm" variant="secondary" onClick={onOpenSmartAdd}>
          {t('redesign.search.addManually')}
        </Button>
      </div>
    </section>
  )
}

function DiscoverNotes({
  kind,
  registry,
  query,
  src,
}: {
  kind: DiscoverKind
  registry: string | null
  query: string
  src: DiscoverSources
}) {
  const { t } = useTranslation('marketplace')
  const scope = useHostScope()
  const { useMarketplaceStore } = scope
  const catalogError = useMarketplaceStore((s) => s.catalogError)
  const skillsError = useMarketplaceStore((s) => s.skillsError)
  const store = useMarketplaceStore.getState
  const workflows = useWorkflows()
  const notes: ReactNode[] = []

  const showSkills = kind === 'all' || kind === 'skills'
  const showMcp = kind === 'all' || kind === 'mcp'

  if (
    showSkills &&
    ((skillsError && !src.skills) || (src.skills?.error && !src.skills.repositories))
  ) {
    notes.push(
      <QuietNote key="skills" action={<Retry onRetry={() => store().loadSkills(true)} />}>
        {t('notes.skills', { error: skillsError ?? src.skills?.error })}
      </QuietNote>,
    )
  }
  if (showMcp && (catalogError || src.catalog?.error)) {
    const fetchedAt = src.catalog?.fetchedAt ?? null
    notes.push(
      <QuietNote key="catalog" action={<Retry onRetry={() => store().loadCatalog(true)} />}>
        {!src.catalog?.sections.length
          ? t('notes.catalog', { error: catalogError ?? src.catalog?.error })
          : fetchedAt === null
            ? t('catalog.stale')
            : t('catalog.staleSince', { ago: mediumAgo(fetchedAt) })}
      </QuietNote>,
    )
  }
  if (
    (kind === 'all' || kind === 'workflow') &&
    workflows.error &&
    workflows.entries.length === 0
  ) {
    notes.push(
      <QuietNote key="workflows" action={<Retry onRetry={() => retryWorkflows(scope)} />}>
        {t('workflow.readFailed', { error: workflows.error })}
      </QuietNote>,
    )
  }
  if (kind === 'plugins' && !query) {
    notes.push(<DirectoryNote key="directory" />)
  }
  if (COMMUNITY_MARKETPLACE && !COMMUNITY_PUBLISHING && kind === 'all' && !query) {
    notes.push(<QuietNote key="browse-only">{t('notes.browseOnly')}</QuietNote>)
  }
  const community = communityScopeFor(kind, query)
  const communityFailure = COMMUNITY_MARKETPLACE
    ? (src.communityPages[communityScopeKey(community)]?.error ?? null)
    : null
  if (communityFailure) {
    notes.push(
      <QuietNote
        key="community"
        action={<Retry onRetry={() => store().loadCommunity(community, true)} />}
      >
        {t('notes.community', { error: communityFailure })}
      </QuietNote>,
    )
  }
  const search = registry !== null && src.search?.query === registry ? src.search : null
  const searchError = search?.error ?? search?.result?.error ?? null
  if (showMcp && searchError) {
    notes.push(
      <QuietNote key="search" action={<Retry onRetry={() => store().find(registry!)} />}>
        {t('notes.search', { error: searchError })}
      </QuietNote>,
    )
  }

  return notes.length > 0 ? <div className="k-mkt-notes">{notes}</div> : null
}

function Retry({ onRetry }: { onRetry: () => Promise<void> }) {
  const { t } = useTranslation('common')
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      loading={busy}
      icon={<Icon icon={RefreshIcon} size={14} />}
      onClick={() => {
        setBusy(true)
        void onRetry().finally(() => setBusy(false))
      }}
    >
      {t('actions.retry')}
    </Button>
  )
}

/** Huli: a directory repository's trust and where it is, under its title. */
function sectionCaption(section: DiscoverSectionModel, t: TFunction<'marketplace'>): string {
  return section.captionTrust
    ? `${t(`sections.trust.${section.captionTrust}`)} · ${section.caption}`
    : (section.caption ?? '')
}

/** Huli: a directory repository that could not be read, with Retry. */
function DirectoryFailure({ failure }: { failure: NonNullable<DiscoverSectionModel['failure']> }) {
  const { t } = useTranslation('marketplace')
  const { useMarketplaceStore } = useHostScope()
  return (
    <QuietNote
      action={<Retry onRetry={() => useMarketplaceStore.getState().loadPluginCatalog(true)} />}
    >
      {t(failure.stale ? 'directory.failedStale' : 'directory.failed', {
        source: failure.source,
        error: failure.error,
      })}
    </QuietNote>
  )
}

/** Huli: newly installed skills and plugins reach the sessions whose agent runs, where it can. */
function ReloadButton() {
  const { t } = useTranslation('marketplace')
  const scope = useHostScope()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      loading={busy}
      title={t('page.reloadHint')}
      icon={<Icon icon={RefreshIcon} size={14} />}
      onClick={() => {
        setBusy(true)
        scope
          .request('sessions.reloadPlugins', {})
          .then(
            (result) => reloadToast(result, true),
            (e: unknown) => toast(errorMessage(e), undefined, { tone: 'warning' }),
          )
          .finally(() => setBusy(false))
      }}
    >
      {t('page.reload')}
    </Button>
  )
}
