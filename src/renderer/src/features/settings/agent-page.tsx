// The page of one agent.

import { useEffect, useState, type ReactNode } from 'react'
import {
  CommandLineIcon,
  ComputerTerminal01Icon,
  Edit02Icon,
  RefreshIcon,
  SquareLock02Icon,
} from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { AgentStatus } from '@shared/agent-host'
import { signsInWithKeyOnly } from '@shared/agents'
import type { AgentId } from '@shared/thread'
import { AgentTile } from '@renderer/components/agents/agent-mark'
import { Icon } from '@renderer/components/affect/app-shell'
import { useRefresh } from '@renderer/components/refresh'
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
import { ProtectedSurface } from '@renderer/components/ui/protected-surface'
import { AgentStateLine } from '@renderer/features/agents/agent-state'
import { startAgentInTerminal, useStartsInTerminal } from '@renderer/features/agents/agent-terminal'
import { programCopy } from '@renderer/features/agents/harness-problem'
import { readiness, usesModelProviders } from '@renderer/features/agents/readiness'
import { signInTerminal } from '@renderer/features/agents/sign-in-terminal'
import { useHostLabel } from '@renderer/features/sidebar/host-label'
import { usePluginName } from '@renderer/features/marketplace/plugin-hooks'
import { errorMessage } from '@renderer/lib/host'
import { isWeb } from '@renderer/lib/platform'
import { orderSignInMethods, resolveSignInRecovery } from '@shared/sign-in-recovery'
import {
  cancelAgentSignIn,
  clearAgentCredentials,
  signInAgent,
  useSignInImage,
  useSignInPage,
  useSignInStarted,
} from '@renderer/stores/agents'
import {
  usableBoundProvidersFor,
  useAgentProviderConfig,
  officialSourceOff,
} from '@renderer/stores/agent-providers'
import { hostWslDistroById, useHostPlatformsStore } from '@renderer/stores/host-platforms'
import { useHostScope } from '@renderer/stores/host-scope'
import { openAgentSettings, openHarnessSettings } from '@renderer/stores/view'
import {
  Fact,
  MovedAccountsNotice,
  FoundProgram,
  ProblemFixButton,
  SignInNotice,
  UsageGroup,
  WithCode,
} from './agent-parts'
import { AgentProviders, ModelProviders, ProviderBalances } from './agent-providers'
import { AgentModelProvidersSection } from './agent-model-providers'
import { formatNameList } from './providers/helpers'
import {
  asksForKey,
  harnessVersion,
  useAction,
  useAgentOptionsRead,
  useAgentReads,
  useHasOtherAgents,
  useSignInRead,
  VENDORS,
} from './agent-helpers'
import { ControlError, IconAction, LoadingDots, Pill, SetButton, SetInput } from './controls'
import { AntigravityLoginDialog } from './antigravity-login-dialog'
import { consumePendingAgyLogin } from './antigravity-login-state'
import { AgentCapabilitiesGroup } from './agent-capabilities'
import { ProfilesGroup } from './agent-profiles'
import { FavoriteModelsGroup } from './favorite-models'
import { GroupLabel, ItemPageHeader, RowFrame, RowGroup, RowText } from './rows'
import { useScopedDot } from './use-scoped-dot'
import { RenameDialog, DangerGroup } from './agent-danger'
import { sourcesLine } from './agent-sources-line'
import { EnableGroup, RunGroup, FilesAndServersGroup } from './agent-page-groups'
import { ApiKeyRow } from './agent-api-key'
import { offerWayBack } from './sign-in-way-back'

/** An agent's own page: its account, API key, usage and configuration. */
export function AgentPage({ agentId }: { agentId: AgentId }) {
  const { useAgentsStore } = useHostScope()
  const status = useAgentsStore((s) => s.byId[agentId])
  if (!status) return <AgentPageHeader status={null} />
  return <AgentPageBody key={status.id} status={status} />
}

/** The page's header, without an agent once it is gone from the list. */
function AgentPageHeader({ status, actions }: { status: AgentStatus | null; actions?: ReactNode }) {
  const { t } = useTranslation('settings')
  const dot = useScopedDot(status ?? null)
  const account = status?.account?.kind === 'none' ? null : status?.account
  // 仅当已自定义改名或存在账号标签时展示副标题行，避免空行占位。
  const subtitle = status
    ? [status.name === status.harnessName ? '' : status.harnessName, account?.label ?? '']
        .filter(Boolean)
        .join(' · ')
    : ''
  return (
    <ItemPageHeader
      back={t('sections.agents')}
      onBack={() => openAgentSettings(null)}
      item={status?.id ?? 'agent'}
      icon={status && <AgentTile agent={status.id} size={42} dot={dot} />}
      title={status ? <AgentTitle status={status} /> : null}
      subtitle={subtitle && <span className="k-name">{subtitle}</span>}
      actions={actions}
    >
      {status && <AgentPageLine status={status} />}
    </ItemPageHeader>
  )
}

/** 标题行：智能体名称、默认实例徽章（存在多实例时）以及重命名按钮。 */
function AgentTitle({ status }: { status: AgentStatus }) {
  const { t } = useTranslation('settings')
  const hasOthers = useHasOtherAgents(status)
  const [renaming, setRenaming] = useState(false)
  return (
    <span className="k-title-edit">
      <span className="k-name">{status.name}</span>
      {status.isDefault && hasOthers && <Pill>{t('agents.default')}</Pill>}
      {!status.plugin && (
        <>
          <IconAction
            label={t('agents.rename.button')}
            icon={Edit02Icon}
            onClick={() => setRenaming(true)}
          />
          <RenameDialog status={status} open={renaming} onOpenChange={setRenaming} />
        </>
      )}
    </span>
  )
}

/** The line under it: the agent's state and the harness it runs on. */
function AgentPageLine({ status }: { status: AgentStatus }) {
  const { t } = useTranslation(['settings', 'agents'])
  const { hostId } = useHostScope()
  const sources = useAgentProviderConfig(hostId, status.id)
  const { providers: hostProviders, config: providerConfig } = sources
  const r = readiness(status)
  const ready = r.kind === 'ready'
  const officialDisabled = officialSourceOff(sources, status)
  const usableProviders =
    officialDisabled || r.kind === 'sign-in'
      ? usableBoundProvidersFor(status.harnessId, providerConfig, hostProviders)
      : []
  const onlyProviders = officialDisabled || usableProviders.length > 0
  const pluginName = usePluginName(status.plugin?.id ?? '', status.plugin?.name ?? '')
  const version = harnessVersion(status)
  const copy = status.plugin ? null : programCopy(status)
  const harness = [
    status.plugin
      ? t('agents.fromPlugin', { plugin: pluginName })
      : t('agents.onHarness', {
          harness: version ? `${status.harnessName} ${version}` : status.harnessName,
        }),
    copy,
  ]
    .filter(Boolean)
    .join(' · ')
  if (status.disabled) {
    return (
      <>
        <span aria-hidden className="k-dot" />
        <span className="k-name">
          {t('agents.turnedOff')} · {harness}
        </span>
      </>
    )
  }
  // Huli: while the sign-in is read, the agent is not known to be ready.
  if (ready && !onlyProviders && status.readingSignIn) {
    return (
      <>
        <LoadingDots decorative className="size-3" />
        <span className="k-name">
          {t('agents:state.checkingSignIn')} · {harness}
        </span>
      </>
    )
  }
  if (onlyProviders && r.kind !== 'missing' && r.kind !== 'failed') {
    if (usableProviders.length > 0) {
      return (
        <>
          <span aria-hidden className="k-dot" data-tone="ok" />
          <span className="k-name">
            {t('agents.modelProviders.onlyApiLine', {
              names: formatNameList(usableProviders.map((u) => u.provider.name)),
            })}{' '}
            · {harness}
          </span>
        </>
      )
    }
    return (
      <>
        <span aria-hidden className="k-dot" data-tone={sources.loaded ? 'attention' : undefined} />
        <span className="k-name">
          {t(sourcesLine(sources))} · {harness}
        </span>
      </>
    )
  }
  return ready ? (
    <>
      <span aria-hidden className="k-dot" data-tone="ok" />
      <span className="k-name">
        {t('agents:state.ready')} · {harness}
      </span>
    </>
  ) : (
    <>
      <AgentStateLine status={status} />
      <span className="k-name">· {harness}</span>
    </>
  )
}

function AgentEnvKeyRow({
  agentId,
  agentName,
  variable,
}: {
  agentId: AgentId
  agentName: string
  variable: { name: string; optional: boolean; set: boolean }
}) {
  const { t } = useTranslation(['settings', 'common'])
  const { api } = useHostScope()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (next: string | null): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await api.setAgentEnv(agentId, variable.name, next)
      setValue('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <ProtectedSurface surface="secret-entry" scope="settings">
      <RowFrame
        text={
          <RowText
            name={variable.name}
            description={variable.set ? t('agents.key.envSet', { name: agentName }) : ''}
          />
        }
      >
        <ControlError error={error} />
        <SetInput
          type="password"
          value={value}
          autoComplete="off"
          spellCheck={false}
          aria-label={variable.name}
          placeholder={variable.name}
          className="k-mono"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && value.trim() && !busy) {
              void save(value)
            }
          }}
        />
        <SetButton loading={busy} disabled={busy || !value.trim()} onClick={() => void save(value)}>
          {t('agents.key.save')}
        </SetButton>
        {variable.set && (
          <SetButton variant="ghost" disabled={busy} onClick={() => void save(null)}>
            {t('agents.key.clear')}
          </SetButton>
        )}
      </RowFrame>
    </ProtectedSurface>
  )
}

function AgentPageBody({ status }: { status: AgentStatus }) {
  const { hostId, request } = useHostScope()
  const { t } = useTranslation(['settings', 'common'])
  const [act, busy, error, clearError] = useAction()
  const hostLabel = useHostLabel(hostId)
  const sources = useAgentProviderConfig(hostId, status.id)
  const officialDisabled = officialSourceOff(sources, status)
  // One that signs in to vendors itself needs none of them while a provider of Kettu's is on.
  const providersSuffice =
    usesModelProviders(status) &&
    usableBoundProvidersFor(status.harnessId, sources.config, sources.providers).length > 0
  const [expandedAccountFor, setExpandedAccountFor] = useState<AgentId | null>(null)
  const accountExpanded = officialDisabled && expandedAccountFor === status.id
  const r = readiness(status)
  const reading = useAgentReads(status, {
    force: !officialDisabled && status.signIn === 'required',
    skipAccount: officialDisabled,
  })
  const signInReading = useSignInRead(status)
  const refreshAccount = useRefresh()
  const [accountError, setAccountError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const [credentialsClearedFor, setCredentialsClearedFor] = useState<AgentId | null>(null)
  const isAntigravity = status.harnessId === 'antigravity'
  const [agyLoginOpen, setAgyLoginOpen] = useState(
    () => isAntigravity && consumePendingAgyLogin(status.id),
  )
  useAgentOptionsRead(status, { paused: agyLoginOpen || officialDisabled })
  const signOut = () => act(() => request('agents.logout', { agentId: status.id }))
  const running = status.state === 'ready'
  const off = status.disabled === true
  const providerMode = status.providers !== undefined
  const modelProviderMode = status.modelProviders !== undefined
  // A DeepSeek account is billed by use like an API key, with no plan limits.
  const dshAccount = status.harnessId === 'deepseek' && status.account?.kind === 'account'
  const remote = isWeb || hostId !== null
  const wsl = useHostPlatformsStore((s) => hostWslDistroById(s, hostId) !== null)
  const signInMethods = orderSignInMethods(status.authMethods, { remote, wsl })
  const terminalSignIn = signInMethods.find(
    (m) => m.type === 'terminal' && m.command && !asksForKey(status, m),
  )
  const signInPage = useSignInPage(hostId, status.id)
  const signInImage = useSignInImage(hostId, status.id)
  const signInStarted = useSignInStarted(hostId, status.id)
  const startsInTerminal = useStartsInTerminal(status, hostId)
  // Huli: an error of a sign-in tried while the agent was off is gone once it is on again.
  useEffect(() => clearError(), [off, clearError])
  // Huli: the methods show as soon as the agent's start names them. A sign-in started here shows
  // while it waits, and an agent that tells whether it is signed in only once a session starts
  // offers its sign-in without saying it needs one.
  const readingMethods =
    status.readingSignIn === true ||
    (signInReading && status.signIn === 'unknown' && status.authMethods.length === 0)
  const waiting =
    (signInPage !== null || signInImage !== null || signInStarted) && status.signIn !== 'signed-in'
  const unsure = r.kind === 'ready' && status.signIn === 'unknown' && !readingMethods
  const pageSignIns =
    unsure && !off && !isAntigravity
      ? signInMethods.filter((m) => m.type === 'agent' && !(remote && !m.delegated))
      : []
  // Huli: an agent that signs in only through its own page or picture has no terminal to name.
  const signsInItself =
    !terminalSignIn && status.authMethods.some((m) => m.type === 'agent' || m.type === 'env')
  // Huli: a sign-in in this computer's terminal closes Settings, so it offers the way back.
  const runSignIn = (command: string): void => {
    if (signInTerminal(status, command, hostId)) offerWayBack(status)
  }
  // Only what the agent reported: the group goes when none of its rows has anything to show.
  const accountLabel = status.account?.kind === 'none' ? '' : (status.account?.label ?? '')
  const hasAccountRows =
    !!accountLabel ||
    readingMethods ||
    status.signIn === 'required' ||
    !!status.account?.email ||
    !!status.apiKey ||
    !!status.isolation ||
    status.authMethods.some((m) => m.type === 'env' && (m.envVars?.length ?? 0) > 0) ||
    (!off && (isAntigravity || !!terminalSignIn || pageSignIns.length > 0)) ||
    (status.canLogout && status.signIn === 'signed-in')

  const actions = (
    <>
      {startsInTerminal && (
        <SetButton
          icon={<Icon icon={CommandLineIcon} size={14} />}
          title={t('agents.terminal.startHint')}
          onClick={() => void startAgentInTerminal(status, hostId)}
        >
          {t('agents.terminal.start')}
        </SetButton>
      )}
      {r.kind === 'failed' && (
        <SetButton
          loading={busy}
          icon={<Icon icon={RefreshIcon} size={14} />}
          onClick={() => act(() => request('agents.retry', { agentId: status.id }))}
        >
          {t('common:actions.retry')}
        </SetButton>
      )}
      {r.kind === 'missing' && r.problem.fix && !status.plugin && (
        <ProblemFixButton status={status} fix={r.problem.fix} />
      )}
    </>
  )

  return (
    <div>
      <AgentPageHeader status={status} actions={actions} />

      <div>
        <EnableGroup status={status} />
        {(r.kind === 'failed' || r.kind === 'missing') && (
          <p
            className={r.kind === 'failed' ? 'ui-sg-hint k-error' : 'ui-sg-hint'}
            data-wrap=""
            data-selectable=""
          >
            {/* Huli: another computer's agent says which one needs the fix. */}
            <WithCode
              text={
                (status.plugin && status.detail) ||
                (r.kind === 'missing' && hostId !== null
                  ? t('agents.missingOnHost', { host: hostLabel, message: r.message })
                  : r.message)
              }
            />{' '}
            {r.kind === 'missing' && !status.plugin && (
              <button
                type="button"
                onClick={() => openHarnessSettings(status.harnessId)}
                className="k-link"
              >
                {t('agents.openHarness', { harness: status.harnessName })}
              </button>
            )}
          </p>
        )}
        {r.kind === 'missing' && <FoundProgram status={status} />}
        {(!officialDisabled || accountExpanded) && status.movedAccounts?.refused && (
          <MovedAccountsNotice status={status} />
        )}
        {(!officialDisabled || accountExpanded) && signsInWithKeyOnly(status.id) && (
          <p className="ui-sg-hint" data-wrap="">
            {t('agents.keyOnly.note', { name: status.harnessName })}
          </p>
        )}
        {(!officialDisabled || accountExpanded) &&
          !providerMode &&
          !off &&
          ((r.kind === 'sign-in' && !providersSuffice) || waiting) &&
          (status.authMethods.length > 0 || isAntigravity || status.credentialExpired) && (
            <div>
              <SignInNotice
                status={status}
                methods={signInMethods}
                busy={busy}
                page={signInPage}
                image={signInImage}
                pending={signInStarted}
                remote={remote}
                credentialsCleared={credentialsClearedFor === status.id}
                onTerminal={runSignIn}
                {...(status.apiKey && { onApiKey: () => setKeyOpen(true) })}
                {...(isAntigravity && {
                  onAgyLogin: () => setAgyLoginOpen(true),
                })}
                onAuthenticate={(methodId) =>
                  act(async () => {
                    setCredentialsClearedFor(null)
                    await signInAgent(hostId, status.id, methodId)
                  })
                }
                {...(status.canClearCredentials && {
                  onClearCredentials: () =>
                    act(async () => {
                      const recovery = resolveSignInRecovery({
                        status,
                        methods: status.authMethods,
                        remote,
                        canRunTerminal: true,
                        keyOnly: signsInWithKeyOnly(status.id),
                        modelProviders: modelProviderMode,
                      })
                      await clearAgentCredentials(hostId, status.id)
                      setCredentialsClearedFor(status.id)
                      if (recovery.postClearAction.kind === 'authenticate') {
                        await signInAgent(hostId, status.id, recovery.postClearAction.method.id)
                      } else if (recovery.postClearAction.kind === 'terminal') {
                        runSignIn(recovery.postClearAction.command)
                      }
                    }),
                })}
                onCancel={() => act(() => cancelAgentSignIn(hostId, status.id))}
              />
            </div>
          )}
        {error && (
          <p className="ui-sg-hint k-error" data-wrap="">
            {error}
          </p>
        )}

        {officialDisabled && !accountExpanded ? (
          <section className="k-group" aria-label={t('agents.account')}>
            <GroupLabel
              group={{
                id: 'account',
                label: t('agents.account'),
                actions: (
                  <SetButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setExpandedAccountFor(status.id)}
                  >
                    {t('agents.modelProviders.expandAccount')}
                  </SetButton>
                ),
              }}
            />
            <RowGroup>
              <RowFrame
                text={
                  <RowText
                    name={t('agents.modelProviders.accountBypassedTitle')}
                    description={t('agents.modelProviders.accountBypassedDesc')}
                  />
                }
              >
                <Pill>{t('agents.modelProviders.officialDisabledPill')}</Pill>
              </RowFrame>
            </RowGroup>
          </section>
        ) : (
          <>
            {officialDisabled && accountExpanded && (
              <div className="mb-1 flex justify-end">
                <SetButton variant="ghost" size="sm" onClick={() => setExpandedAccountFor(null)}>
                  {t('agents.modelProviders.collapseAccount')}
                </SetButton>
              </div>
            )}
            {providerMode ? (
              <AgentProviders
                status={status}
                reading={reading}
                running={running}
                onSignIn={runSignIn}
              />
            ) : modelProviderMode ? (
              <ModelProviders status={status} reading={reading} onSignIn={runSignIn} />
            ) : hasAccountRows ? (
              <section className="k-group" aria-label={t('agents.account')}>
                <GroupLabel
                  group={{
                    id: 'account',
                    label: t('agents.account'),
                    actions: status.capabilities.account ? (
                      <IconAction
                        label={t('agents.refreshAccount')}
                        icon={RefreshIcon}
                        busy={refreshAccount.phase === 'turning'}
                        onClick={() => {
                          setAccountError(null)
                          void refreshAccount
                            .run(() =>
                              request('agents.refreshAccount', { agentId: status.id, force: true }),
                            )
                            .catch((e: unknown) => setAccountError(errorMessage(e)))
                        }}
                      />
                    ) : undefined,
                  }}
                />
                {accountError && (
                  <p className="ui-sg-hint k-error" data-wrap="">
                    {accountError}
                  </p>
                )}
                {/* A balance read that failed before any balance was shown, as an expired sign-in. */}
                {!status.disabled &&
                  status.balance?.state === 'error' &&
                  status.balance.balances.length === 0 &&
                  status.balance.error && (
                    <p className="ui-sg-hint k-error" data-wrap="">
                      {status.balance.error}
                    </p>
                  )}
                <RowGroup>
                  {/* A subscription's label is its plan; the other kinds, and a DeepSeek account,
                      which has none, name how the agent signs in. */}
                  {(accountLabel || readingMethods || status.signIn === 'required') && (
                    <Fact
                      name={t(
                        status.account?.kind === 'account' && !dshAccount
                          ? 'agents.plan'
                          : 'agents.loginMethod',
                      )}
                      pending={
                        readingMethods
                          ? t('agents.readingSignIn')
                          : status.signIn === 'required'
                            ? t('agents.notSignedIn')
                            : null
                      }
                    >
                      {readingMethods ? null : accountLabel || null}
                    </Fact>
                  )}
                  {status.account?.email && !readingMethods && (
                    <Fact
                      name={t(status.account.email.includes('@') ? 'agents.email' : 'agents.phone')}
                    >
                      {status.account.email}
                    </Fact>
                  )}
                  {status.isolation && (
                    <RowFrame
                      text={
                        <RowText
                          name={t('agents.antigravity.isolationRow')}
                          description={t(
                            status.isolation.mode === 'file'
                              ? 'agents.antigravity.isolationFileHint'
                              : 'agents.antigravity.isolationKeychainHint',
                          )}
                        />
                      }
                    >
                      <span
                        className="k-agy-tag"
                        data-tone={status.isolation.mode === 'file' ? 'ok' : undefined}
                      >
                        {status.isolation.mode === 'file' && (
                          <Icon icon={SquareLock02Icon} size={11} />
                        )}
                        {t(
                          status.isolation.mode === 'file'
                            ? 'agents.antigravity.isolationBadgeFile'
                            : 'agents.antigravity.isolationBadgeKeychain',
                        )}
                      </span>
                    </RowFrame>
                  )}
                  {status.apiKey && (
                    <ApiKeyRow status={status} open={keyOpen} onOpenChange={setKeyOpen} />
                  )}
                  {status.authMethods
                    .filter((method) => method.type === 'env')
                    .flatMap((method) =>
                      (method.envVars ?? []).map((variable) => (
                        <AgentEnvKeyRow
                          key={`${method.id}:${variable.name}`}
                          agentId={status.id}
                          agentName={status.name}
                          variable={variable}
                        />
                      )),
                    )}
                  {((!off && (isAntigravity || terminalSignIn || pageSignIns.length > 0)) ||
                    (status.canLogout && status.signIn === 'signed-in')) && (
                    <RowFrame
                      text={
                        <RowText
                          name={t('agents.signInRow')}
                          description={
                            isAntigravity
                              ? t(
                                  status.isolation?.mode === 'file'
                                    ? 'agents.antigravity.signInHintFile'
                                    : 'agents.antigravity.signInHintKeychain',
                                )
                              : t(
                                  unsure
                                    ? 'agents.signInUnknownHint'
                                    : signsInItself
                                      ? 'agents.signInRowHintItself'
                                      : 'agents.signInRowHint',
                                  { name: status.name },
                                )
                          }
                        />
                      }
                    >
                      {!waiting &&
                        pageSignIns.map((method) => (
                          <SetButton
                            key={method.id}
                            disabled={busy}
                            title={method.description}
                            onClick={() => act(() => signInAgent(hostId, status.id, method.id))}
                          >
                            {method.name}
                          </SetButton>
                        ))}
                      {status.canLogout && status.signIn === 'signed-in' && !status.disabled && (
                        <SetButton
                          variant="destructive"
                          disabled={busy}
                          onClick={() => setSigningOut(true)}
                        >
                          {t('agents.signOut')}
                        </SetButton>
                      )}
                      {isAntigravity ? (
                        <SetButton
                          variant={status.signIn === 'required' ? 'primary' : 'secondary'}
                          disabled={
                            busy ||
                            status.disabled ||
                            (!status.isDefault && !!status.isolation && !status.isolation.supported)
                          }
                          onClick={() => setAgyLoginOpen(true)}
                        >
                          {t(
                            status.signIn === 'signed-in'
                              ? 'agents.antigravity.switchAccountButton'
                              : 'agents.antigravity.signInButton',
                          )}
                        </SetButton>
                      ) : (
                        !off &&
                        terminalSignIn?.command && (
                          <SetButton
                            icon={<Icon icon={ComputerTerminal01Icon} size={14} />}
                            onClick={() => runSignIn(terminalSignIn.command!)}
                          >
                            {t(
                              status.signIn === 'signed-in'
                                ? 'agents.signInAgain'
                                : 'agents.signInInTerminal',
                            )}
                          </SetButton>
                        )
                      )}
                    </RowFrame>
                  )}
                </RowGroup>
              </section>
            ) : null}
          </>
        )}

        {!officialDisabled && status.balance && !status.disabled && (
          <ProviderBalances
            providers={[
              {
                id: status.harnessId,
                name: VENDORS[status.harnessId] ?? status.harnessName,
                methods: [],
                accounts: [],
                loginCommand: '',
                usage: status.balance,
              },
            ]}
          />
        )}

        {!providerMode && status.profiles && <ProfilesGroup status={status} />}

        <AgentModelProvidersSection status={status} />

        {/* Spending is a usage statistic, shown on the Usage page; what is billed by use, as an
            API key, a gateway, a provider or a DeepSeek account, has no plan limits to show here. */}
        {status.disabled ||
        officialDisabled ||
        providerMode ||
        modelProviderMode ||
        status.account?.kind === 'api_key' ||
        status.account?.kind === 'gateway' ||
        dshAccount ? null : (
          <UsageGroup status={status} reading={reading} running={running} />
        )}

        <FavoriteModelsGroup key={status.id} status={status} />

        <RunGroup status={status} />

        <FilesAndServersGroup status={status} />

        <AgentCapabilitiesGroup status={status} />

        {!status.plugin && <DangerGroup status={status} />}
      </div>
      {isAntigravity && (
        <AntigravityLoginDialog
          status={status}
          open={agyLoginOpen}
          onOpenChange={setAgyLoginOpen}
        />
      )}
      {/* Huli: every sign-out asks first. Signing out of an agent that shares its sign-in signs
          its vendor's own apps out too. */}
      <AlertDialog protected surface="sign-in" open={signingOut} onOpenChange={setSigningOut}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(
                status.sharesSignIn ? 'agents.signOutShared.title' : 'agents.signOutConfirm.title',
                {
                  name: status.name,
                },
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {status.sharesSignIn
                ? t('agents.signOutShared.body', { name: status.name })
                : status.isDefault && status.cli?.command
                  ? t('agents.signOutConfirm.bodyCli', {
                      name: status.name,
                      command: status.cli.command,
                    })
                  : t('agents.signOutConfirm.body', { name: status.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setSigningOut(false)
                signOut()
              }}
            >
              {t('agents.signOutShared.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
