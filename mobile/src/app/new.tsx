// A new session: a greeting, the recent projects to choose one from (or none), and the same
// composer as a session's, whose mode and model menus set what the session starts with and whose
// model menu switches the agent; the status line names the computer, the project, which opens a
// picker, the branch it is on, and the agent's plan usage. Opened with `parent`, it starts a
// sub-session of that session, in its project.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ChevronDown } from 'lucide-react-native'
import { Stack, router, useIsFocused, useLocalSearchParams } from 'expo-router'
import { sessionFolders } from '@shared/new-session-folders'
import type { AgentStatus, SessionSummary } from '@shared/agent-host'
import { limitsForModel } from '@shared/plan-limits'
import { fallbackAgent, planQuota } from '@shared/plan-quota'
import type { ConfigOption, UserContent } from '@shared/thread'
import { ISOLATION_AGENT_ID, isolationPlanFor } from '@shared/isolation'
import { environmentId, isVM, isolationDraft } from '../isolationDraft'
import { vmReading } from '@shared/isolation-connect'
import { usePrefs, setPrefs } from '../prefs'
import { IsolationAccess } from '../components/IsolationAccess'
import { VMRefresh } from '../components/SessionIsolation'
import { preparedOptions } from '../startOptions'
import { useAgentOptions } from '../agentOptions'
import { useAttachPages } from '../components/AttachMenu'
import { Composer, keyboardOverlap, type ComposerHandle } from '../components/Composer'
import {
  agentModelsPage,
  agentNeed,
  agentsPage,
  canStart,
  modeLook,
  openNeed,
  modePage,
  modelPage,
  moreModelsPage,
  optionPage,
  profileLabel,
  profilesPage,
  startConfig,
  startNotices,
  startValues,
  usableAgents,
  waitingForNode,
  type AgentMenuProps,
  type ConfigControl,
} from '../components/ConfigMenus'
import { NEW_SESSION_DRAFT } from '../drafts'
import { PendingSessions } from '../components/OutboxRows'
import { PlanUsageSheet } from '../components/PlanUsageSheet'
import { NeedNote, NodeNeedNote, QuotaSuggestion } from '../components/ComposerNotes'
import { ModeButton, ModelChip, slotOf } from '../components/SessionDock'
import { useChanges } from '../git'
import {
  sameFields,
  useAgents,
  useComputerId,
  useHostSelector,
  useHostState,
  useLink,
  useLinkDown,
  useListsLoaded,
  useSession,
  type HostData,
} from '../host'
import { onCreated, queueMessage, withdrawItem, type OutboxMessage } from '../outbox'
import { folder, greeting, listTime, sessionTitle } from '../sessions'
import { HuliIcon } from '../ui/HuliMark'
import { useComputer } from '../ui/session/computer'
import { haptic } from '../ui/session/feedback'
import { GlassHeader, useHeaderHeight } from '../ui/session/GlassHeader'
import { G, Icon } from '../ui/session/icons'
import { useSessionTokens } from '../ui/session/palette'
import { usePopover, type MenuPage, type ViewHandle } from '../ui/session/Popover'
import { NativeMenu } from '../ui/session/NativeMenu'
import { StatusLine } from '../ui/session/StatusLine'
import { requestOnce } from '../sendOnce'
import { openSession } from '../openSession'
import { newSessionWarmup } from '../newSessionWarmup'

export default function NewSession() {
  const { c, s } = useSessionTokens()
  // Narrow reads: the sessions change with every streamed turn, which must not redraw the composer.
  const agentMap = useAgents()
  const state = useHostState()
  const down = useLinkDown()
  const loaded = useListsLoaded()
  const projects = useHostSelector(selectRecent, sameRecent)
  const link = useLink()
  const computer = useComputer()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const menu = usePopover()
  const composer = useRef<ComposerHandle>(null)
  const envAnchor = useRef<ViewHandle>(null)
  const modeAnchor = useRef<ViewHandle>(null)
  const modelAnchor = useRef<ViewHandle>(null)
  const effortAnchor = useRef<ViewHandle>(null)
  const folderAnchor = useRef<ViewHandle>(null)
  const options = useAgentOptions(link, state.kind === 'connected')

  const agents = useMemo(() => usableAgents(agentMap), [agentMap])

  const [chosenAgent, setChosenAgent] = useState<string | null>(null)
  // 新建子会话 opens this screen under its parent, in the parent's project and with its agent.
  const parentId = useLocalSearchParams<{ parent?: string }>().parent
  const parent = useSession(parentId)
  const startable = agents.filter(canStart)
  const agentId =
    chosenAgent ??
    (parent && agentMap.has(parent.agentId) ? parent.agentId : null) ??
    startable.find((a) => a.isDefault)?.id ??
    startable[0]?.id ??
    agents.find((a) => a.isDefault)?.id ??
    agents[0]?.id ??
    null
  const agent = agentId ? agentMap.get(agentId) : undefined
  const computerId = useComputerId()
  const [chosenProject, setChosenProject] = useState<{
    computer: string
    path: string | null
    manual: boolean
  } | null>(null)
  const initial = projects.find((p) => !p.guestOnly)?.path ?? null
  // Freeze the suggestion while typing. Activity on this or another computer
  // must never redirect a draft. An invalidated folder falls back to no project.
  const folderChoice = chosenProject?.computer === computerId ? chosenProject : null
  const valid =
    folderChoice?.path &&
    projects.some((p) => p.path === folderChoice.path && (folderChoice.manual || !p.guestOnly))
  const projectPath = parent
    ? parent.scratch
      ? null
      : parent.projectPath
    : !folderChoice
      ? initial
      : valid
        ? folderChoice.path
        : null
  useEffect(() => {
    if (!loaded || !computerId || parentId) return
    if (!folderChoice || (folderChoice.path && !valid))
      setChosenProject({ computer: computerId, path: folderChoice ? null : initial, manual: false })
  }, [loaded, computerId, parentId, folderChoice, valid, initial])
  const project = projects.find((p) => p.path === projectPath)
  const [regularPicks, setPicks] = useState<Record<string, string | boolean>>({})
  // Huli: the API profile the session starts with: the agent's default until another is picked;
  // undefined for an agent whose sessions take none.
  const [profilePick, setProfilePick] = useState<{ agentId: string; id: string | null } | null>(
    null,
  )
  const profiles = agent?.profiles
  const picked =
    profilePick?.agentId === agentId &&
    (profilePick.id === null || profiles?.items.some((p) => p.id === profilePick.id))
      ? profilePick.id
      : undefined
  const profileId =
    profiles && profiles.items.length > 0
      ? picked !== undefined
        ? picked
        : profiles.defaultId
      : undefined
  const [usageOpen, setUsageOpen] = useState(false)
  const [attachCount, setAttachCount] = useState(0)
  const connected = state.kind === 'connected'

  // The chosen agent's plan, for the status line's ring; only one already running is asked, so
  // that none starts just for the read.
  const readsLimits = !!agent && agent.state === 'ready' && agent.capabilities.reports
  useEffect(() => {
    if (!connected || !readsLimits || !agentId) return
    void link.request('agents.refreshLimits', { agentId }).catch(() => {})
  }, [connected, readsLimits, agentId, link])
  const changes = useChanges(link, projectPath)

  const screenFocused = useIsFocused()
  const hostSession = state.kind === 'connected' ? state.session : null
  const context = useMemo(
    () => ({ link, hostSession, agentId, projectPath, profileId, parentId, screenFocused }),
    [link, hostSession, agentId, projectPath, profileId, parentId, screenFocused],
  )
  const [live, setLive] = useState<{ context: typeof context; summary: SessionSummary } | null>(
    null,
  )
  const isolated = agentId === ISOLATION_AGENT_ID
  const environment = useMemo(
    () =>
      isolationDraft(context.link, {
        projectPath: context.projectPath,
        ...(context.parentId ? { parentId: context.parentId } : {}),
        ...(context.profileId !== undefined ? { profileId: context.profileId } : {}),
      }),
    [context],
  )
  const draft = useSyncExternalStore(environment.subscribe, environment.read)
  const autoStart = usePrefs().isolationAutoStart
  useEffect(() => {
    void environment.setAutoStart(autoStart)
  }, [environment, autoStart])
  const parentReady = !parentId || !!parent?.id
  useEffect(() => {
    if (!isolated || !screenFocused || hostSession === null || !parentReady) return
    void environment.refresh()
    return environment.dispose
  }, [isolated, screenFocused, hostSession, parentReady, environment])
  const picks = useMemo(() => (isolated ? {} : regularPicks), [isolated, regularPicks])
  const cached = options.options?.find((o) => o.agentId === agentId)
  const entry = preparedOptions(
    cached,
    isolated ? draft.summary : live?.context === context ? live.summary : undefined,
    profileId,
  )
  const config: ConfigOption[] = entry ? startConfig(entry, picks) : []
  const vm = config.find((o) => o.id === environmentId)
  const choice = vm?.choices?.find((o) => isVM(o.value) && o.value === vm.value)
  const reading = vmReading(config, choice?.value)
  const selectedPlan =
    isolated && isVM(choice?.value)
      ? isolationPlanFor(agent?.isolationPlans, choice.value)
      : undefined
  const planLimits = isolated ? (selectedPlan?.limits ?? []) : (agent?.limits ?? [])
  const problem = isolated
    ? (draft.error ?? (draft.busy ? '正在读取隔离环境…' : !choice ? '请先选择虚拟机' : null))
    : null
  const control: ConfigControl = {
    config: isolated ? config.filter((o) => o.id !== environmentId) : config,
    running: false,
    set: (option, value) =>
      isolated
        ? void environment.select(option.id, value)
        : setPicks((was) => ({ ...was, [option.id]: value })),
  }
  const mode = slotOf(config, 'mode', false)
  const model = slotOf(config, 'model', false)
  const effort = slotOf(config, 'thought_level', false)

  // A used-up plan with another agent to pick in its place; the user may keep this one.
  const quota = agent
    ? planQuota({ ...agent, limits: limitsForModel(planLimits, model?.option) }, Date.now())
    : null
  const fallback =
    agent && quota?.kind === 'out'
      ? fallbackAgent(agents, agent.id, Date.now(), { eligible: canStart })
      : null
  const [keptAgent, setKeptAgent] = useState<string | null>(null)

  // An agent and one of its models are chosen together.
  const chooseAgent = (next: AgentStatus, modelValue: string | null) => {
    setChosenAgent(next.id)
    const nextEntry = options.options?.find((o) => o.agentId === next.id)
    const modelId = nextEntry?.config.find((o) => o.category === 'model')?.id
    setPicks((previous) => ({
      ...(next.id === agentId ? previous : {}),
      ...(modelId && modelValue !== null ? { [modelId]: modelValue } : {}),
    }))
  }

  // Why Send does nothing now, said over the box rather than left to guess; the note over it leads
  // to where the phone fixes it.
  // Huli: a session on an API profile signs in with its key, whatever the agent's own sign-in.
  const agentNeeds = agent ? agentNeed(agent) : null
  const need = agentNeeds === 'sign-in' && profileId ? null : agentNeeds
  const waiting = useMemo(() => waitingForNode(agentMap), [agentMap])
  const unsendable =
    agents.length === 0
      ? loaded
        ? waiting.length > 0
          ? `${waiting.map((a) => a.name).join('、')} 需要 Node.js 才能开始。`
          : '没有可用的 Agent，先添加或启用一个再开始。'
        : null
      : !agent
        ? '先选择 Agent'
        : need === 'sign-in'
          ? `登录 ${agent.name} 后才能使用。`
          : need === 'update'
            ? `更新 ${agent.name} 后才能用。`
            : need === 'installing'
              ? `正在安装 ${agent.name}…`
              : need === 'failed'
                ? (agent.detail ?? `${agent.name} 启动失败。`)
                : null
  const needNote =
    agents.length === 0 ? (
      !loaded ? null : waiting.length > 0 ? (
        <NodeNeedNote />
      ) : (
        <NeedNote
          text="可以在这台手机上添加或启用 Agent。"
          action={{ label: '去设置', onPress: () => router.push('/settings/agents') }}
        />
      )
    ) : agent && (need === 'sign-in' || need === 'update' || need === 'failed') ? (
      <NeedNote
        text={
          need === 'sign-in'
            ? `可以在这台手机上登录 ${agent.name}，不用去电脑。`
            : need === 'update'
              ? `可以在这台手机上更新 ${agent.harnessName}。`
              : `可以在 ${agent.name} 的页面查看原因并重试。`
        }
        action={{
          label: need === 'sign-in' ? '去登录' : need === 'update' ? '去更新' : '查看',
          onPress: () => openNeed(agent, need),
        }}
      />
    ) : null
  const notices = entry && agent ? startNotices(entry, picks, agent.name) : []

  const warmup = useRef<ReturnType<typeof newSessionWarmup> | null>(null)
  useEffect(() => {
    if (
      agentId === ISOLATION_AGENT_ID ||
      !screenFocused ||
      hostSession === null ||
      !agentId ||
      (parentId && !parent?.id)
    )
      return
    const pending = newSessionWarmup(link, (summary) => setLive({ context, summary }))
    warmup.current = pending
    return () => {
      pending.dispose()
      warmup.current = null
    }
  }, [
    link,
    screenFocused,
    hostSession,
    agentId,
    projectPath,
    profileId,
    parentId,
    parent?.id,
    context,
  ])

  const warmAgent = useCallback(() => {
    if (
      agentId === ISOLATION_AGENT_ID ||
      !agentId ||
      !agent ||
      unsendable ||
      !loaded ||
      link.state.kind !== 'connected'
    )
      return
    warmup.current?.type(() => ({
      agentId: agent.id,
      projectPath,
      ...(parentId ? { parentId } : {}),
      ...(profileId !== undefined ? { profileId } : {}),
      ...(entry ? { options: startValues(entry, picks) } : {}),
    }))
  }, [agentId, agent, unsendable, loaded, link, projectPath, parentId, profileId, entry, picks])

  // A newly picked model may not yet have an effort entry, especially on first use.
  const pickedModel = !!model && picks[model.option.id] !== undefined
  useEffect(() => {
    if ((pickedModel || chosenAgent || profilePick) && (!effort || profileId)) warmAgent()
  }, [pickedModel, chosenAgent, profilePick, effort, profileId, warmAgent])

  const create = async (prompt: UserContent[]) => {
    if (!agentId) return
    if (problem) throw Error(problem)
    warmup.current?.cancelTimer()
    const values = entry ? startValues(entry, picks) : {}
    const summary = await requestOnce<SessionSummary>(link, 'sessions.create', {
      ...(isolated && draft.summary ? { preparedId: draft.summary.id } : {}),
      agentId,
      projectPath,
      ...(parent ? { parentId: parent.id } : {}),
      ...(Object.keys(values).length > 0 ? { options: values } : {}),
      ...(profileId !== undefined ? { profileId } : {}),
      ...(prompt.length > 0 ? { prompt } : {}),
    })
    openSession(summary.id, { replace: true })
  }

  // Out of the computer's reach the session waits on the phone, as a card over the box, and is
  // made once the link is back; this screen then opens it, if it is still open.
  const queue = (message: OutboxMessage) => {
    if (!agentId || !computerId) return
    if (problem) throw Error(problem)
    const values = entry ? startValues(entry, picks) : picks
    queueMessage(
      computerId,
      {
        create: {
          agentId,
          projectPath,
          ...(parentId ? { parentId } : {}),
          ...(Object.keys(values).length > 0 ? { options: values } : {}),
          ...(profileId !== undefined ? { profileId } : {}),
        },
      },
      message,
    )
  }
  const withdraw = (itemId: string) => {
    if (!computerId) return
    void withdrawItem(computerId, itemId).then((back) => {
      if (back) composer.current?.restore(back.content, back.picked)
    })
  }
  useEffect(
    () =>
      onCreated(({ session }) => {
        if ((session.parentId ?? undefined) !== parentId) return false
        openSession(session.id, { replace: true })
        return true
      }),
    [parentId],
  )

  const attachPages = useAttachPages({
    link,
    folder: projectPath,
    mentioning: menu.page === 'mention',
    composer,
    commands: [],
    touched: [],
    count: attachCount,
  })

  const agentMenu: AgentMenuProps = {
    // Those waiting for Node.js too, whose rows lead to where it is installed.
    agents: [...agents, ...waiting],
    current: agentId,
    currentModel: (model?.option.value as string | undefined) ?? null,
    options: options.options?.filter((o) => o.agentId !== ISOLATION_AGENT_ID) ?? null,
    error: options.error,
    onRetry: options.reload,
    onChoose: chooseAgent,
    footer: '新会话会用这个 Agent 开始',
    title: '选择 Agent',
    c,
  }

  const projectRows = [
    ...projects.map((p) => ({
      key: p.path,
      name: p.name,
      path: p.path as string | null,
      at: p.at as number | null,
      count: p.count,
    })),
    { key: '__none', name: '无项目', path: null, at: null, count: 0 },
  ]

  const pickProject = (path: string | null) => {
    haptic.pick()
    if (computerId) setChosenProject({ computer: computerId, path, manual: true })
  }

  const pages = (page: string): MenuPage | null => {
    switch (page) {
      case 'environment':
        return {
          title: '选择虚拟机',
          entries: (vm?.choices ?? [])
            .filter((o) => isVM(o.value))
            .map((o) => ({
              key: o.value,
              label: o.name,
              checked: choice?.value === o.value,
              onPress: () => {
                void environment.select(environmentId, o.value, autoStart)
              },
            })),
          empty: '暂无可用环境，请在电脑上添加或授权。',
        }
      case 'attach':
        return attachPages.attach
      case 'mention':
        return attachPages.mention
      case 'slash':
        return attachPages.slash
      case 'mode':
        return modePage(control)
      case 'effort': {
        const page = effort && optionPage(control, effort.option.id)
        return page ? { ...page, title: '思考档位' } : null
      }
      case 'model':
        return (
          modelPage(control, {
            agentId: agentId ?? '',
            agent,
            c,
            switchAgent: agents.length > 1 ? { disabled: false } : null,
            profile: profileId !== undefined ? { label: profileLabel(agent, profileId) } : null,
            onUsage: () => {
              menu.close()
              setUsageOpen(true)
            },
          }) ?? {
            entries: [],
            loading: !entry && !options.error,
            empty: agent ? `${agent.name} 启动后，这里会列出它的模型。` : '没有可用的模型',
          }
        )
      case 'more':
        return moreModelsPage(control, agentId ?? '')
      case 'profiles':
        return profilesPage(agent, profileId ?? null, (id) => {
          haptic.pick()
          if (agentId) setProfilePick({ agentId, id })
          menu.close()
        })
      case 'agents':
        return agentsPage(agentMenu)
      case 'projects':
        return {
          entries: projectRows.map((row) => ({
            key: row.key,
            label: row.name,
            icon: row.path === null ? G.file : G.folder,
            ...(row.path ? { subtitle: `${row.count} 个会话` } : {}),
            checked: row.path === projectPath,
            onPress: () => pickProject(row.path),
          })),
        }
      default:
        if (page.startsWith('option:')) return optionPage(control, page.slice('option:'.length))
        if (page.startsWith('agent:'))
          return agentModelsPage(agentMenu, page.slice('agent:'.length))
        return null
    }
  }

  const branch =
    projectPath === null
      ? undefined
      : changes.status
        ? changes.status.repo
          ? (changes.status.head.branch ?? changes.status.head.oid?.slice(0, 7) ?? null)
          : null
        : changes.error
          ? null
          : 'loading'

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <GlassHeader
        title={parent ? '新建子会话' : '新建会话'}
        subtitle={parent ? sessionTitle(parent) : null}
      />
      {/* Clipped, so what the keyboard moves up slides under the header, not over it. */}
      <View style={styles.clip}>
        {/* The header's height said outright: measured on its own (automaticOffset), the view
            under a header that takes its own room read as starting at the top on iOS 27, and the
            keyboard covered the composer's buttons. */}
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior="translate-with-padding"
          keyboardVerticalOffset={headerHeight - keyboardOverlap(insets.bottom)}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.content}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.hello}>
              <HuliIcon size={34} />

              <Text style={[styles.greeting, { color: c.text }]}>{greeting()}</Text>
            </View>
            <Text style={[styles.lead, { color: c.textSecondary }]}>
              选一个项目，或者直接说你要什么。
            </Text>

            <Text style={[styles.section, { color: c.textSecondary }]}>
              {parent ? '子会话在父会话的项目中工作' : '最近的项目'}
              {parent ? null : <Text style={{ color: c.textTertiary }}> {projects.length}</Text>}
            </Text>
            {(parent ? [] : projectRows).map((row) => {
              const on = row.path === projectPath
              return (
                <Pressable
                  key={row.key}
                  onPress={() => pickProject(row.path)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={row.path ? `${row.name}，${row.count} 个会话` : '无项目'}
                  style={({ pressed }) => [styles.project, pressed && { opacity: 0.6 }]}
                >
                  <View style={[styles.disc, { backgroundColor: c.avatar }]}>
                    <Icon
                      icon={row.path === null ? G.file : G.folder}
                      size={16}
                      color={row.path === null ? c.textSecondary : c.tint}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.projectName, { color: c.text }]} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text
                      style={[styles.projectMeta, { color: c.textSecondary }]}
                      numberOfLines={1}
                    >
                      {row.path ? (
                        <>
                          {computer.name}
                          <Text style={{ color: c.text }}>
                            {'  '}
                            {row.count} 个会话
                          </Text>
                        </>
                      ) : (
                        '在一个临时文件夹里工作'
                      )}
                    </Text>
                  </View>
                  <View style={styles.projectEnd}>
                    {row.at !== null && (
                      <Text style={[styles.time, { color: c.textSecondary }]}>
                        {listTime(row.at)}
                      </Text>
                    )}
                    {on && <Icon icon={G.check} size={17} color={c.tint} weight="semibold" />}
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>

          <Composer
            ref={composer}
            draft={parent ? `new:${parent.id}` : NEW_SESSION_DRAFT}
            agentName={agent?.name ?? null}
            placeholder={agent ? `想让 ${agent.name} 做什么？` : '想让 Agent 做什么？'}
            onTyping={warmAgent}
            onSend={create}
            onQueue={queue}
            failTitle="没能新建会话"
            allowEmpty
            disabled={!agentId}
            blocked={unsendable ?? problem}
            folder={projectPath}
            takes={
              agent?.capabilities.prompt
                ? {
                    images: !!agent.capabilities.prompt.image,
                    text: !!agent.capabilities.prompt.embeddedContext,
                  }
                : null
            }
            onCountChange={setAttachCount}
            top={
              <>
                <PendingSessions
                  {...(parentId ? { parentId } : {})}
                  agentName={(id) => agentMap.get(id)?.name ?? 'Agent'}
                  onWithdraw={withdraw}
                />
                {agent && quota?.kind === 'out' && fallback && keptAgent !== agentId ? (
                  <QuotaSuggestion
                    agentName={agent.name}
                    quota={quota}
                    fallback={fallback}
                    onSwitch={() => {
                      const next = agentMap.get(fallback.agentId)
                      if (next) chooseAgent(next, null)
                    }}
                    onDismiss={() => setKeptAgent(agentId)}
                  />
                ) : null}
                {needNote}
                {isolated && (
                  <View style={{ paddingHorizontal: 12, paddingVertical: 6, gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <NativeMenu
                          source={{ root: 'environment', pages }}
                          disabled={draft.busy || !vm}
                        >
                          <Pressable
                            ref={envAnchor}
                            accessibilityRole="button"
                            accessibilityLabel={'隔离环境 ' + (choice?.name ?? '未选择')}
                            disabled={draft.busy || !vm}
                            onPress={() =>
                              menu.open('environment', envAnchor, {
                                placement: 'above',
                                align: 'start',
                              })
                            }
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              minHeight: 36,
                              paddingHorizontal: 12,
                              borderRadius: 999,
                              backgroundColor: c.fill,
                            }}
                          >
                            <Text
                              numberOfLines={1}
                              style={{ flex: 1, color: c.text, fontSize: 14, fontWeight: '500' }}
                            >
                              {draft.busy
                                ? '正在读取…'
                                : (choice?.name ??
                                  (vm?.choices?.some((o) => isVM(o.value))
                                    ? '选择虚拟机'
                                    : '暂无可用虚拟机'))}
                            </Text>
                            <ChevronDown size={14} color={c.textSecondary} strokeWidth={1.9} />
                          </Pressable>
                        </NativeMenu>
                      </View>
                      <VMRefresh
                        busy={draft.busy}
                        disabled={!connected}
                        wake={!!choice && reading.wake}
                        onPress={() =>
                          choice ? void environment.connect() : void environment.refresh()
                        }
                      />
                      <IsolationAccess
                        sessionId={draft.summary?.id}
                        choice={choice?.value}
                        disabled={!connected || draft.busy}
                      />
                    </View>
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                      <Text
                        accessibilityLiveRegion="polite"
                        style={{
                          flex: 1,
                          fontSize: 12,
                          lineHeight: 17,
                          color: draft.error || draft.notice ? c.danger : c.textSecondary,
                        }}
                      >
                        {draft.error ||
                          draft.notice ||
                          (draft.starting
                            ? '正在连接虚拟机…'
                            : draft.busy
                              ? '正在读取…'
                              : choice
                                ? reading.message
                                : vm?.choices?.some((o) => isVM(o.value))
                                  ? '选择后可以设置隔离权限'
                                  : '请先在电脑上打开虚拟机并登录账号，再点刷新。')}
                      </Text>
                      <Text style={{ fontSize: 12, color: c.textSecondary }}>自动启动</Text>
                      <Switch
                        accessibilityLabel="选中后自动启动"
                        value={autoStart}
                        onValueChange={(isolationAutoStart) => setPrefs({ isolationAutoStart })}
                      />
                    </View>
                  </View>
                )}
                {notices.length > 0 ? (
                  <View style={[styles.notice, { backgroundColor: s.warningSoft }]}>
                    {notices.map((text) => (
                      <Text key={text} style={[styles.noticeText, { color: c.text }]}>
                        {text}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </>
            }
            bottomInset={insets.bottom}
            onAttach={(anchor) =>
              menu.open('attach', anchor, { placement: 'above', align: 'start' })
            }
            attachMenu={(anchor) => ({
              root: 'attach',
              pages,
              popover: {
                pages: ['mention'],
                open: (page) => menu.open(page, anchor, { placement: 'above', align: 'start' }),
              },
            })}
            left={
              <NativeMenu source={{ root: 'mode', pages }}>
                <ModeButton
                  mode={mode ? { ...mode, look: modeLook(String(mode.option.value)) } : null}
                  busy={false}
                  disabled={false}
                  labelled={!effort}
                  anchor={modeAnchor}
                  onPress={() =>
                    menu.open('mode', modeAnchor, { placement: 'above', align: 'start' })
                  }
                />
              </NativeMenu>
            }
            right={
              agent ? (
                <>
                  <View style={styles.modelMenu}>
                    <NativeMenu source={{ root: 'model', pages }} align="trailing">
                      <ModelChip
                        agentId={agent.id}
                        harness={agent.harnessId}
                        model={model?.name ?? agent.name}
                        effort={null}
                        busy={false}
                        disabled={false}
                        anchor={modelAnchor}
                        onPress={() =>
                          menu.open('model', modelAnchor, {
                            placement: 'above',
                            align: 'end',
                            width: 340,
                          })
                        }
                      />
                    </NativeMenu>
                  </View>
                  {effort && (
                    <View ref={effortAnchor} collapsable={false} style={styles.effortMenu}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={'思考档位，' + effort.name}
                        onPress={() =>
                          menu.open('effort', effortAnchor, { placement: 'above', align: 'end' })
                        }
                        style={({ pressed }) => [
                          styles.effortButton,
                          { opacity: pressed ? 0.55 : 1 },
                        ]}
                      >
                        <Icon icon={G.thought} size={16} color={c.textSecondary} />
                        <Text style={[styles.effortName, { color: c.text }]} numberOfLines={1}>
                          {effort.name}
                        </Text>
                        <Icon icon={G.upDown} size={10} color={c.textTertiary} />
                      </Pressable>
                    </View>
                  )}
                </>
              ) : null
            }
            footer={
              <StatusLine
                hostName={computer.name}
                platform={computer.platform}
                state={state}
                down={down}
                folder={project ? project.name : projectPath ? folder(projectPath) : '无项目'}
                path={projectPath}
                folderPicker={!parent}
                folderAnchor={folderAnchor}
                {...(parent
                  ? {}
                  : {
                      onFolderPress: () =>
                        menu.open('projects', folderAnchor, {
                          placement: 'above',
                          align: 'center',
                        }),
                    })}
                branch={branch}
                limits={limitsForModel(planLimits, model?.option)}
                onLimitPress={() => {
                  haptic.tap()
                  setUsageOpen(true)
                }}
              />
            }
          />
        </KeyboardAvoidingView>
      </View>
      <PlanUsageSheet
        visible={usageOpen}
        onClose={() => setUsageOpen(false)}
        agentId={agentId}
        isolationPlan={selectedPlan}
      />
      {menu.render(pages)}
    </View>
  )
}

const selectRecent = (d: HostData) =>
  sessionFolders(d.projects, d.sessions.values(), true).map((row) => ({
    ...row,
    name: row.name ?? folder(row.path),
  }))
const sameRecent = (a: ReturnType<typeof selectRecent>, b: ReturnType<typeof selectRecent>) =>
  a.length === b.length && a.every((row, i) => sameFields(row, b[i]!))

const styles = StyleSheet.create({
  modelMenu: { minWidth: 0, flexShrink: 1, alignItems: 'flex-end', justifyContent: 'center' },
  effortMenu: { maxWidth: '46%', justifyContent: 'center' },
  effortButton: {
    height: 44,
    paddingHorizontal: 5,
    gap: 4,
    flexDirection: 'row',
    alignItems: 'center',
  },
  effortName: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
  content: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 24 },
  hello: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  greeting: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
  lead: { fontSize: 16, lineHeight: 22, marginTop: 8 },
  section: { fontSize: 15, fontWeight: '500', marginTop: 30, marginBottom: 6 },
  project: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  disc: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  projectName: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  projectMeta: { fontSize: 14, lineHeight: 19, marginTop: 1 },
  projectEnd: { alignItems: 'flex-end', gap: 4 },
  time: { fontSize: 13, fontVariant: ['tabular-nums'] },
  clip: { flex: 1, overflow: 'hidden' },
  notice: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, gap: 4 },
  noticeText: { fontSize: 13, lineHeight: 18 },
})
