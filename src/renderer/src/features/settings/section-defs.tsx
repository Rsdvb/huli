import { useEffect, useMemo, useState } from 'react'
import {
  AiBrain01Icon,
  Archive01Icon,
  BubbleChatIcon,
  ComputerTerminal01Icon,
  Delete02Icon,
  GitBranchIcon,
  Globe02Icon,
  InformationCircleIcon,
  Notification01Icon,
  PackageIcon,
  PaintBoardIcon,
  PieChartIcon,
  RefreshIcon,
  Settings02Icon,
  Share08Icon,
  StackStarIcon,
  UserCircleIcon,
} from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { ArtifactConsentRow } from '@shared/artifact-capabilities'
import { originLabel } from '@shared/browser'
import { deriveBrowserExtensionUpdateOffer } from '@shared/browser-extension-updates'
import { isActionableManualSkipReason } from '@shared/fleet-updates'
import { isHarnessInstalled } from '@shared/harness-install-state'
import { matchesHarnessQuery, sortHarnessesByName } from '@shared/harness-list'
import { localizeUpstreamTitlesState, orderAgentSessionRows } from '@shared/session-title-settings'
import type { AgentId, HarnessId } from '@shared/thread'
import { useFormattedShortcut } from '@renderer/lib/shortcuts'
import { basename, mediumAgo } from '@renderer/lib/format'
import { errorMessage } from '@renderer/lib/host'
import { useHostContext, useHostHas } from '@renderer/lib/host-features'
import { useHostPlatform } from '@renderer/lib/host-platform'
import { DEFAULT_SETTINGS, USER_FONT_ROLES } from '@shared/settings'
import { BETA_CHANNEL } from '@shared/updates'
import { formatShortcut, isMac, isWeb, isWindows, platform } from '@renderer/lib/platform'
import { useAppInfo } from '@renderer/lib/use-app-info'
import { useEntry, useFeature } from '@renderer/lib/features'
import { agentName, harnessStatuses, usableAgents } from '@renderer/stores/agents'
import {
  BrowserDefaultEngine,
  BrowserExternalConnectionRow,
  BrowserIdleDetach,
  BrowserIsolateTabs,
} from './browser-engine-rows'
import { BrowserProxyRow } from './browser-proxy-row'
import { useAccountStore } from '@renderer/stores/account'
import { artifactListShown, useArtifactsStore } from '@renderer/stores/artifacts'
import { findProjectForPath, useProjectsStore } from '@renderer/stores/projects'
import { useSettingsStore } from '@renderer/stores/settings'
import { useHostScope } from '@renderer/stores/host-scope'
import { useFleetCombinedView } from '@renderer/stores/fleet-updates'
import { useBrowserExtensionUpdatesStore } from '@renderer/stores/browser-extension-updates'
import { useUpdatesStore } from '@renderer/stores/updates'
import { openAgentSettings, openHarnessSettings, useViewStore } from '@renderer/stores/view'
import { useAgentHistoryRow } from '@renderer/features/agent-history/settings-row'
import { canCustomizeToolbarPin, toolbarRow } from '@renderer/features/shell/toolbar-model'
import { pageRow } from '@renderer/features/sidebar/sidebar-pages'
import {
  AboutHero,
  AboutUpdatesSummaryRow,
  AutomaticUpdates,
  AutoUpdateSafeExtensions,
  NewIssue,
  RefreshWebCache,
  ReleaseChannelRow,
} from './about-section'
import { UpdatesHero, UpdatesOverview } from './updates-section'
import { EffortStyleSection } from './effort-style-section'
import { useIdleSessionRows } from './idle-sessions'
import { useTrafficRows } from './traffic-rows'
import { useAutoApproveRows } from './auto-approve'
import { useSandboxRows } from './sandbox'
import { ResumeAfterLimit } from './supervisor-rows'
import { AutoSettle, SettleDaysChoice, SettleMerged } from './tidy-rows'
import { ToolCallsChoice } from './zen-rows'
import { IslandManageRow, IslandSidesSelect } from './island-row'
import { NotificationSoundRow } from './notification-sound-row'
import { usePluginChannelRows } from './plugin-channels'
import { useIslandDescription } from './island-state'
import { useStartedSessionRows } from './started-sessions'
import { useUserCommandsRolesRows } from './user-commands-roles'
import { useWorkflowRows } from './workflow-settings'
import { useBotSettingsRows } from './bot-settings'
import {
  AgentListItemById,
  AgentPage,
  AgentsFooter,
  AgentsGroupActions,
  NoAgents,
} from './agents-section'
import {
  HarnessesFooter,
  HarnessGroupActions,
  HarnessListItemById,
  HarnessMissingSearch,
  HarnessPage,
} from './harness-section'
import { ArchivedSection } from './archived-section'
import { BinKeepDays, RecycleBinPage } from './recycle-bin-section'
import { CloudSwitchRow, MarketplaceCatalogRow, OtherConnections } from './cloud-section'
import { useCloudOffHere } from './use-cloud-off-here'
import { FontFamily, FontsCard } from './font-family'
import { ConsentRow, ConsentsState } from './artifacts-section'
import { GroupNote } from './rows'
import { BROUGHT_SHOWN, useBroughtSites } from './brought-sites'
import { BringSignInsRow, BroughtMoreRow, BroughtSiteRow } from './sign-ins-rows'
import { WebReaderRow } from './web-reader-rows'
import {
  AutoPublishSwitch,
  KettuSharingAccount,
  KettuStorage,
  NoSharing,
  PublishedRow,
  SharingAccount,
  SharingPending,
} from './sharing-section'
import { useLoginItemStatus } from './use-login-item'
import { environmentText } from './environment-text'
import { sendKeyDescription } from './send-key-text'
import {
  AccountNote,
  AccountRow,
  DeviceUsage,
  PlanName,
  PointsBalance,
  StorageUsage,
  SubscriptionState,
} from './account-section'
import { AccountComputerList, AccountDeviceList, ThisComputerRow } from './account-devices'
import { accountDevicesSupported } from '@renderer/stores/account-devices'
import { i18n } from '@renderer/lib/i18n'
import type { GroupDef, RowDef, SectionDef } from './model'
import {
  AllowedSiteRow,
  AllowedSitesState,
  AlwaysOnTop,
  AutoExpandToolsChoice,
  AutoFixMaxFailures,
  AutoHideFloatingBoard,
  BackgroundFetch,
  BoardPlacement,
  ClearBrowsingData,
  CloseSidePanelWithLastTab,
  CodeBlockExpand,
  CodeBlockWrap,
  CodeSize,
  ColorMode,
  ConfirmLinks,
  ConversationWidth,
  DefaultAgent,
  FontSize,
  IdleAgentTerminals,
  GeneralSwitch,
  OtherAgentSuggestions,
  GuidedQuestions,
  LightModelChoice,
  SessionTitleConstraintsField,
  ThinkingTranslationModelChoice,
  GhTool,
  GitTool,
  Language,
  NewSessionBoard,
  NewSessionListChoice,
  NotificationPreview,
  NotificationSwitch,
  OpenAtLogin,
  OpenLinksIn,
  PromptCacheExpiryNotice,
  ReduceMotion,
  RememberedSitesList,
  RestoreAttachmentsOnCancel,
  RestorePromptOnCancel,
  RunningSend,
  SendKey,
  ShellPicker,
  SidebarActivityTime,
  SidebarAutoFollow,
  SidebarHover,
  SidebarQuickAllow,
  SidebarPins,
  TerminalCtrlCopyPaste,
  WebNotificationsNote,
  TextSize,
  ThoughtExpandChoice,
  NewSessionWorkspaceChoice,
  WorktreeLocation,
  WorktreePorts,
  Zoom,
} from './sections'
import { BrowserProfiles, SavedStateRow, SavedStatesEmpty } from './browser-data-rows'
import { useSavedStates } from '@renderer/features/browser/saved-states'
import { useAllowedSites } from './allowed-sites'
import { useRemoteDesktopAvailability } from '@renderer/features/remote-desktop/remote-desktop-availability'
import { SidebarCard } from './sidebar-pages'
import { ToolbarCard } from './toolbar-settings'
import { ThemeRow } from './theme-section'
import {
  ClearRecord,
  FromComputer,
  LogRow,
  SidebarEnd,
  SyncLogs,
  TokenUnitChoice,
  UsageIndicatorsChoice,
} from './usage-section'
import { WebLockAutoLockRow, WebLockPasswordRow } from './web-lock-section'
import { useWebLockStore } from '@renderer/stores/web-lock'

// The sections of the Settings page as data, so search and the match counts read the same rows
// the page draws.

function group(id: string, label: string, extra?: Omit<GroupDef, 'id' | 'label'>): GroupDef {
  return { id, label, ...extra }
}

export function useGeneralSection(): SectionDef {
  const { t } = useTranslation('settings')
  const input = group('input', t('general.groups.input'))
  const sendKey = useSettingsStore((s) => s.settings.general.sendKey)
  // Devices reach the computer only while Kettu runs, so remote access holds it on.
  const remoteOn = useSettingsStore((s) => s.settings.remote.enabled)
  const sessions = group('sessions', t('general.groups.sessions'), {
    note: remoteOn && <GroupNote>{t('general.background.lockedByRemote')}</GroupNote>,
    noteFor: 'background',
  })
  const thread = group('thread', t('general.groups.thread'))
  const bin = group('recycleBin', t('general.groups.recycleBin'))
  const startup = group('startup', t('general.groups.startup'))
  const tray = group(
    'tray',
    t(
      isMac
        ? 'general.groups.menuBar'
        : isWindows
          ? 'general.groups.notificationArea'
          : 'general.groups.systemTray',
    ),
  )
  const trayIconLabel = t(
    isMac
      ? 'general.trayIcon.nameMac'
      : isWindows
        ? 'general.trayIcon.nameWindows'
        : 'general.trayIcon.nameLinux',
  )
  const cloud = group('cloud', t('general.groups.cloud'), {
    note: <GroupNote>{t('general.cloud.note')}</GroupNote>,
  })
  const cloudOn = useSettingsStore((s) => s.settings.cloud.enabled)
  const security = group('security', t('general.groups.security'))
  const webLockAvailable = useWebLockStore((s) => s.available)
  const webLockEnabled = useWebLockStore((s) => s.enabled)
  const loginItem = useLoginItemStatus()
  const agentHistory = useAgentHistoryRow()
  // Huli: 会话整理's rules, while Settings > Features has it on.
  const tidyOn = useEntry('settings.autoSettle')
  const zenOn = useEntry('settings.zenView')
  const openAtLoginDescription = loginItem
    ? !loginItem.available
      ? t('general.openAtLogin.unavailable')
      : loginItem.requiresApproval
        ? t('general.openAtLogin.approval')
        : t('general.openAtLogin.description')
    : t('general.openAtLogin.description')
  return {
    id: 'general',
    title: t('sections.general'),
    description: t('pages.general'),
    icon: Settings02Icon,
    rows: [
      ...(isWeb && webLockAvailable
        ? ([
            {
              id: 'web-lock',
              setting: 'general.web-lock',
              group: security,
              render: () => <WebLockPasswordRow />,
            },
            ...(webLockEnabled
              ? ([
                  {
                    id: 'web-lock-timeout',
                    setting: 'general.web-lock-timeout',
                    group: security,
                    render: () => <WebLockAutoLockRow />,
                  },
                ] satisfies RowDef[])
              : []),
          ] satisfies RowDef[])
        : []),
      {
        id: 'language',
        setting: 'general.language',
        group: input,
        render: () => <Language />,
      },
      {
        id: 'send-key',
        setting: 'general.send-key',
        description: sendKeyDescription(t, sendKey),
        group: input,
        render: () => <SendKey />,
      },
      {
        id: 'running-send',
        setting: 'general.running-send',
        group: input,
        render: () => <RunningSend />,
      },
      {
        id: 'new-session-list',
        setting: 'general.new-session-list',
        group: sessions,
        render: () => <NewSessionListChoice />,
      },
      {
        id: 'restore',
        setting: 'general.restore',
        group: sessions,
        render: () => (
          <GeneralSwitch field="restoreLastSession" label={t('general.restore.name')} />
        ),
      },
      {
        id: 'auto-resume-after-update',
        setting: 'general.auto-resume-after-update',
        group: sessions,
        render: () => (
          <GeneralSwitch
            field="autoResumeAfterUpdate"
            label={t('general.autoResumeAfterUpdate.name')}
          />
        ),
      },
      {
        id: 'confirm-quit',
        setting: 'general.confirm-quit',
        group: sessions,
        render: () => (
          <GeneralSwitch field="confirmQuitWhileRunning" label={t('general.confirmQuit.name')} />
        ),
      },
      {
        id: 'resume-after-limit',
        setting: 'general.resume-after-limit',
        group: sessions,
        render: () => <ResumeAfterLimit label={t('general.resumeAfterLimit.name')} />,
      },
      ...(tidyOn
        ? [
            {
              id: 'auto-settle',
              setting: 'general.auto-settle',
              group: sessions,
              render: () => <AutoSettle label={t('general.autoSettle.name')} />,
            } satisfies RowDef,
            {
              id: 'settle-days',
              setting: 'general.settle-days',
              group: sessions,
              render: () => <SettleDaysChoice label={t('general.settleDays.name')} />,
            } satisfies RowDef,
            {
              id: 'settle-merged',
              setting: 'general.settle-merged',
              group: sessions,
              render: () => <SettleMerged label={t('general.settleMerged.name')} />,
            } satisfies RowDef,
          ]
        : []),
      {
        id: 'background',
        setting: 'general.background',
        group: sessions,
        render: () => (
          <GeneralSwitch
            field="background"
            label={t('general.background.name')}
            disabled={remoteOn}
          />
        ),
      },
      {
        id: 'keep-awake',
        setting: 'general.keep-awake',
        group: sessions,
        render: () => <GeneralSwitch field="keepAwake" label={t('general.keepAwake.name')} />,
      },
      // Huli: how long the recycle bin keeps what was deleted.
      {
        id: 'bin-keep-days',
        setting: 'general.bin-keep-days',
        group: bin,
        render: () => <BinKeepDays label={t('general.binKeepDays.name')} />,
      },
      ...(zenOn
        ? [
            {
              id: 'tool-calls',
              setting: 'general.tool-calls',
              group: thread,
              render: () => <ToolCallsChoice label={t('general.toolCalls.name')} />,
            } satisfies RowDef,
          ]
        : []),
      {
        id: 'thought-expand',
        setting: 'general.thought-expand',
        group: thread,
        render: () => <ThoughtExpandChoice label={t('general.thoughtExpand.name')} />,
      },
      {
        id: 'auto-expand-tools',
        setting: 'general.auto-expand-tools',
        group: thread,
        render: () => <AutoExpandToolsChoice label={t('general.autoExpandTools.name')} />,
      },
      // Huli: the import from the agents is a window's alone; a paired device may not list.
      ...(isWeb ? [] : [agentHistory]),
      {
        id: 'open-at-login',
        setting: 'general.open-at-login',
        description: openAtLoginDescription,
        group: startup,
        render: () => (
          <OpenAtLogin label={t('general.openAtLogin.name')} disabled={!loginItem?.available} />
        ),
      },
      {
        id: 'tray-icon',
        setting: 'general.tray-icon',
        group: tray,
        render: () => <GeneralSwitch field="trayIcon" label={trayIconLabel} />,
      },
      {
        id: 'cloud',
        setting: 'general.cloud',
        group: cloud,
        layout: 'custom',
        render: () => <CloudSwitchRow />,
      },
      ...(!cloudOn
        ? ([
            {
              id: 'marketplace-catalog',
              setting: 'general.marketplace-catalog',
              group: cloud,
              layout: 'custom',
              render: () => <MarketplaceCatalogRow />,
            },
          ] as const)
        : []),
      {
        id: 'other-connections',
        setting: 'general.other-connections',
        group: cloud,
        layout: 'block',
        render: (text) => <OtherConnections text={text} />,
      },
    ],
  }
}

export function useConversationSection(): SectionDef {
  const { t } = useTranslation('settings')
  const board = group('board', t('conversation.groups.board'))
  const composer = group('composer', t('conversation.groups.composer'))
  const boardPlacement = useViewStore((s) => s.boardPlacement)
  const restorePromptOnCancel = useHostScope().useSettingsStore(
    (s) => s.settings.thread.restorePromptOnCancel ?? DEFAULT_SETTINGS.thread.restorePromptOnCancel,
  )
  return {
    id: 'conversation',
    title: t('sections.conversation'),
    description: t('pages.conversation'),
    icon: BubbleChatIcon,
    rows: [
      {
        id: 'board-placement',
        setting: 'conversation.board-placement',
        group: board,
        render: () => <BoardPlacement />,
      },
      {
        id: 'auto-hide-floating-board',
        setting: 'conversation.auto-hide-floating-board',
        description:
          boardPlacement === 'floating'
            ? undefined
            : t('conversation.autoHideFloatingBoard.descriptionDisabled'),
        group: board,
        render: () => (
          <AutoHideFloatingBoard
            label={t('conversation.autoHideFloatingBoard.name')}
            disabled={boardPlacement !== 'floating'}
          />
        ),
      },
      {
        id: 'new-session-board',
        setting: 'conversation.new-session-board',
        group: board,
        render: () => <NewSessionBoard />,
      },
      {
        id: 'guided-questions',
        setting: 'conversation.guided-questions',
        group: group('question', t('conversation.groups.question')),
        render: () => <GuidedQuestions label={t('conversation.guidedQuestions.name')} />,
      },
      {
        id: 'restore-prompt-on-cancel',
        setting: 'conversation.restore-prompt-on-cancel',
        group: composer,
        render: () => (
          <RestorePromptOnCancel label={t('conversation.restorePromptOnCancel.name')} />
        ),
      },
      {
        id: 'restore-attachments-on-cancel',
        setting: 'conversation.restore-attachments-on-cancel',
        description: restorePromptOnCancel
          ? undefined
          : t('conversation.restoreAttachmentsOnCancel.descriptionDisabled'),
        group: composer,
        render: () => (
          <RestoreAttachmentsOnCancel
            label={t('conversation.restoreAttachmentsOnCancel.name')}
            disabled={!restorePromptOnCancel}
          />
        ),
      },
      {
        id: 'prompt-cache-expiry-notice',
        setting: 'conversation.prompt-cache-expiry-notice',
        group: composer,
        render: () => (
          <PromptCacheExpiryNotice label={t('conversation.promptCacheExpiryNotice.name')} />
        ),
      },
      {
        id: 'auto-switch-account-on-limit',
        setting: 'conversation.auto-switch-account-on-limit',
        group: group('limits', t('conversation.groups.limits')),
        render: () => (
          <GeneralSwitch
            field="autoSwitchAccountOnLimit"
            label={t('conversation.autoSwitchAccountOnLimit.name')}
          />
        ),
      },
      {
        id: 'auto-archive-finished-bot-work',
        setting: 'conversation.auto-archive-finished-bot-work',
        group: group('archive', t('conversation.groups.archive')),
        render: () => (
          <GeneralSwitch
            field="autoArchiveFinishedBotWork"
            label={t('conversation.autoArchiveFinishedBotWork.name')}
          />
        ),
      },
      {
        id: 'auto-archive-finished-sessions',
        setting: 'conversation.auto-archive-finished-sessions',
        group: group('archive', t('conversation.groups.archive')),
        render: () => (
          <GeneralSwitch
            field="autoArchiveFinishedSessions"
            label={t('conversation.autoArchiveFinishedSessions.name')}
          />
        ),
      },
    ],
  }
}

export function useAppearanceSection(): SectionDef {
  const { t } = useTranslation('settings')
  const themeGroup = group('theme', t('appearance.groups.theme'))
  const scale = group('scale', t('appearance.groups.scale'))
  const fonts = group('fonts', t('appearance.groups.fonts'), {
    card: () => <FontsCard />,
  })
  const conversation = group('conversation', t('appearance.groups.conversation'))
  const windowGroup = group('window', t('appearance.groups.window'))
  const toolbar = group('toolbar', t('appearance.groups.toolbar'), {
    description: t(
      isMac && !isWeb ? 'appearance.toolbar.description' : 'appearance.toolbar.descriptionBand',
    ),
    card: (rows) => <ToolbarCard rows={rows} />,
  })
  const sidebar = group('sidebar', t('appearance.groups.sidebar'), {
    card: (rows) => <SidebarCard rows={rows} />,
  })
  const sidebarOrder = useHostScope().useSettingsStore((s) => s.settings.appearance.sidebarOrder)
  const remoteDesktopAvailable = useRemoteDesktopAvailability().available
  const visibleSidebarOrder = remoteDesktopAvailable
    ? sidebarOrder
    : sidebarOrder.filter((page) => page !== 'remoteDesktop')
  const toolbarLeft = useHostScope().useSettingsStore((s) => s.settings.appearance.toolbarLeft)
  const toolbarRight = useHostScope().useSettingsStore((s) => s.settings.appearance.toolbarRight)
  const zoomKeys = [formatShortcut('Mod+='), formatShortcut('Mod+-')] as const
  const zoomDescription = t('appearance.zoom.description', {
    zoomIn: zoomKeys[0],
    zoomOut: zoomKeys[1],
  })
  const alwaysOnTopShortcut = useFormattedShortcut('toggleAlwaysOnTop')
  const alwaysOnTopDescription = t('appearance.alwaysOnTop.description', {
    shortcut: alwaysOnTopShortcut,
  })
  return {
    id: 'appearance',
    title: t('sections.appearance'),
    description: t('pages.appearance'),
    icon: PaintBoardIcon,
    rows: [
      {
        id: 'theme',
        setting: 'appearance.theme',
        group: themeGroup,
        layout: 'custom',
        render: () => <ThemeRow />,
      },
      {
        id: 'color-mode',
        setting: 'appearance.color-mode',
        group: themeGroup,
        render: () => <ColorMode />,
      },
      {
        id: 'effort-style',
        setting: 'appearance.effort-style',
        group: group('model-picker', t('appearance.groups.modelPicker'), {
          description: t('appearance.effortStyle.description'),
          plain: true,
        }),
        layout: 'custom',
        render: () => <EffortStyleSection />,
      },
      {
        id: 'effort-glow',
        setting: 'appearance.effort-glow',
        searchOnly: true,
        render: () => null,
      },
      {
        id: 'zoom',
        setting: 'appearance.zoom',
        description: zoomDescription,
        group: scale,
        render: () => <Zoom />,
      },
      {
        id: 'text-size',
        setting: 'appearance.text-size',
        group: scale,
        layout: 'bare',
        render: (text) => <TextSize label={text} />,
      },
      {
        id: 'code-size',
        setting: 'appearance.code-size',
        group: scale,
        layout: 'bare',
        render: (text) => <CodeSize label={text} />,
      },
      ...USER_FONT_ROLES.flatMap<RowDef>((role) => [
        {
          id: `font-${role}`,
          setting: `appearance.font-${role}` as const,
          group: fonts,
          render: () => null,
        },
        {
          id: `font-${role}-cjk`,
          setting: `appearance.font-${role}-cjk` as const,
          group: fonts,
          render: () => null,
        },
      ]),
      {
        id: 'conversation-width',
        setting: 'appearance.conversation-width',
        group: conversation,
        render: () => <ConversationWidth />,
      },
      {
        id: 'code-block-wrap',
        setting: 'appearance.code-block-wrap',
        group: conversation,
        render: () => <CodeBlockWrap label={t('appearance.codeBlockWrap.name')} />,
      },
      {
        id: 'code-block-expand',
        setting: 'appearance.code-block-expand',
        group: conversation,
        render: () => <CodeBlockExpand label={t('appearance.codeBlockExpand.name')} />,
      },
      {
        id: 'always-on-top',
        setting: 'appearance.always-on-top',
        description: alwaysOnTopDescription,
        group: windowGroup,
        render: () => <AlwaysOnTop label={t('appearance.alwaysOnTop.name')} />,
      },
      // Drawn by the Toolbar card, which splits them into Left and Right sections.
      {
        id: toolbarRow('toggle'),
        setting: 'appearance.toolbar-toggle',
        group: toolbar,
        render: () => null,
      },
      {
        id: toolbarRow('history'),
        setting: 'appearance.toolbar-history',
        group: toolbar,
        render: () => null,
      },
      ...[...toolbarLeft, ...toolbarRight]
        .filter((item) => canCustomizeToolbarPin || item !== 'pin')
        .map((item) => ({
          id: toolbarRow(item),
          setting: `appearance.toolbar-${item}` as const,
          group: toolbar,
          render: () => null,
        })),
      {
        id: 'sidebar-hover',
        setting: 'appearance.sidebar-hover',
        group: sidebar,
        render: () => <SidebarHover label={t('appearance.sidebarHover.name')} />,
      },
      {
        id: 'sidebar-quick-allow',
        setting: 'appearance.sidebar-quick-allow',
        group: sidebar,
        render: () => <SidebarQuickAllow label={t('appearance.sidebarQuickAllow.name')} />,
      },
      {
        id: 'sidebar-auto-follow',
        setting: 'appearance.sidebar-auto-follow',
        group: sidebar,
        render: () => <SidebarAutoFollow label={t('appearance.sidebarAutoFollow.name')} />,
      },
      {
        id: 'sidebar-activity-time',
        setting: 'appearance.sidebar-activity-time',
        group: sidebar,
        render: () => <SidebarActivityTime label={t('appearance.sidebarActivityTime.name')} />,
      },
      {
        id: 'close-side-panel-with-last-tab',
        setting: 'appearance.close-side-panel-with-last-tab',
        group: sidebar,
        render: () => (
          <CloseSidePanelWithLastTab label={t('appearance.closeSidePanelWithLastTab.name')} />
        ),
      },
      {
        id: 'sidebar-pins',
        setting: 'appearance.sidebar-pins',
        group: sidebar,
        render: () => <SidebarPins label={t('appearance.sidebarPins.name')} />,
      },
      // Drawn by the group's card, which puts them in the sidebar's order.
      ...visibleSidebarOrder.map((page) => ({
        id: pageRow(page),
        setting: `appearance.sidebar-${page}` as const,
        group: sidebar,
        render: () => null,
      })),
      {
        id: 'reduce-motion',
        setting: 'appearance.reduce-motion',
        group: group('motion', t('appearance.groups.motion')),
        render: () => <ReduceMotion />,
      },
    ],
  }
}

export function useNotificationsSection(): SectionDef {
  const { t } = useTranslation('settings')
  const onHost = useHostContext()
  const when = group('when', t('notifications.groups.when'))
  const how = group('how', t('notifications.groups.how'))
  const routinesOn = useEntry('settings.routineNotifications')
  const agentNotesOn = useFeature('agentNotify')
  const islandDescription = useIslandDescription()
  const channelRows = usePluginChannelRows()
  const rows: RowDef[] = [
    {
      id: 'preview',
      setting: 'notifications.preview',
      // The preview stands on the page with its test button, as a notification would.
      group: group('preview', t('notifications.groups.preview'), {
        unlabeled: true,
        plain: true,
        note: (
          <>
            <GroupNote>{t(isWeb ? 'notifications.footerWeb' : 'notifications.footer')}</GroupNote>
            {isWeb && <WebNotificationsNote />}
          </>
        ),
      }),
      layout: 'custom',
      render: () => <NotificationPreview />,
    },
    {
      id: 'permission',
      setting: 'notifications.permission',
      group: when,
      render: () => (
        <NotificationSwitch field="permission" label={t('notifications.permission.name')} />
      ),
    },
    {
      id: 'turn-ended',
      setting: 'notifications.turn-ended',
      group: when,
      render: () => (
        <NotificationSwitch field="turnEnded" label={t('notifications.turnEnded.name')} />
      ),
    },
    // Huli: what an agent's notify tool sends, apart from its finished turns.
    ...(agentNotesOn
      ? [
          {
            id: 'agent-notes',
            setting: 'notifications.agent-notes',
            group: when,
            render: () => (
              <NotificationSwitch field="agentNotes" label={t('notifications.agentNotes.name')} />
            ),
          } satisfies RowDef,
        ]
      : []),
    ...(routinesOn
      ? [
          {
            id: 'routines',
            setting: 'notifications.routines',
            group: when,
            render: () => (
              <NotificationSwitch field="routines" label={t('notifications.routines.name')} />
            ),
          } satisfies RowDef,
        ]
      : []),
    {
      id: 'error',
      setting: 'notifications.error',
      group: when,
      render: () => <NotificationSwitch field="error" label={t('notifications.error.name')} />,
    },
    {
      id: 'bot-work',
      setting: 'notifications.bot-work',
      group: when,
      render: () => <NotificationSwitch field="botWork" label={t('notifications.botWork.name')} />,
    },
    // Kettu's own update and the agents' plan limits are the desktop app's to say.
    ...(isWeb
      ? []
      : [
          {
            id: 'updates',
            setting: 'notifications.updates' as const,
            group: when,
            render: () => (
              <NotificationSwitch field="updates" label={t('notifications.updates.name')} />
            ),
          },
          {
            id: 'plan-limits',
            setting: 'notifications.plan-limits' as const,
            group: when,
            render: () => (
              <NotificationSwitch field="planLimits" label={t('notifications.planLimits.name')} />
            ),
          },
        ]),
    {
      id: 'sound',
      setting: 'notifications.sound',
      group: how,
      layout: 'block',
      render: (text) => <NotificationSoundRow text={text} />,
    },
  ]
  // 灵动岛仅在 macOS 桌面端显示，统一收口为指向 Marketplace 单一家园的克制状态行。
  if (isMac && !isWeb) {
    rows.push({
      id: 'island',
      setting: 'notifications.island',
      group: how,
      description: islandDescription,
      layout: 'custom',
      render: () => <IslandManageRow />,
    })
    rows.push({
      id: 'island-sides',
      setting: 'notifications.island-sides',
      group: how,
      render: () => <IslandSidesSelect label={t('notifications.islandSides.name')} />,
    })
  }
  // Linux desktops differ in how they show a count, so the row is left out there.
  if (platform !== 'linux') {
    const name = isMac ? t('notifications.badge.nameDock') : t('notifications.badge.nameTaskbar')
    rows.push({
      id: 'badge',
      setting: 'notifications.badge',
      group: how,
      render: () => <NotificationSwitch field="badge" label={name} />,
    })
  }
  rows.push(...channelRows)
  return {
    id: 'notifications',
    title: t('sections.notifications'),
    description: t('pages.notifications', onHost),
    icon: Notification01Icon,
    rows,
  }
}

export function useAccountSection(): SectionDef {
  const { t } = useTranslation('settings')
  const status = useAccountStore((s) => s.status)
  const signedIn = status?.state === 'signed-in' ? status : null
  const card = group('account', t('account.name'), {
    unlabeled: true,
    note: signedIn?.plainText && <GroupNote>{t('account.plainText')}</GroupNote>,
  })
  const rows: RowDef[] = [
    {
      id: 'account',
      setting: 'account.account',
      // Not the email, which search results would show past Hide account.
      description: signedIn ? null : undefined,
      group: card,
      layout: 'custom',
      render: () => <AccountRow />,
    },
  ]
  const plan = signedIn?.plan
  const usage = signedIn?.usage
  if (plan) {
    rows.push({
      id: 'plan',
      setting: 'account.plan',
      group: card,
      render: () => <PlanName plan={plan} />,
    })
  }
  if (plan && usage) {
    rows.push(
      {
        id: 'devices',
        setting: 'account.devices',
        group: card,
        render: () => <DeviceUsage plan={plan} usage={usage} />,
      },
      {
        id: 'storage',
        setting: 'account.storage',
        group: card,
        render: () => <StorageUsage plan={plan} usage={usage} />,
      },
    )
  }
  const points = signedIn?.points
  if (signedIn && points != null) {
    rows.push({
      id: 'points',
      setting: 'account.points',
      group: card,
      render: () => <PointsBalance points={points} url={signedIn.pointsUrl} />,
    })
  }
  if (signedIn && signedIn.subscription !== 'none') {
    rows.push({
      id: 'subscription',
      setting: 'account.subscription',
      group: card,
      render: () => <SubscriptionState status={signedIn.subscription} />,
    })
  }
  // Huli: the account's computers and devices on Huli Cloud.
  if (signedIn && accountDevicesSupported()) {
    const huli = i18n.getFixedT(null, 'huliAccount')
    const computers = group('huli-computers', huli('computers.name'))
    const devices = group('huli-devices', huli('devices.name'))
    // A browser is no computer of the account; the desktop app's window is.
    if (window.kettu.client === 'desktop') {
      rows.push({
        id: 'huli-this-computer',
        setting: 'account.huli-this-computer',
        group: card,
        layout: 'custom',
        render: () => <ThisComputerRow />,
      })
    }
    rows.push(
      {
        id: 'huli-computers',
        setting: 'account.huli-computers',
        group: computers,
        layout: 'custom',
        render: () => <AccountComputerList />,
      },
      {
        id: 'huli-devices',
        setting: 'account.huli-devices',
        group: devices,
        layout: 'custom',
        render: () => <AccountDeviceList />,
      },
    )
  }
  return {
    id: 'account',
    title: t('sections.account'),
    description: t('pages.account'),
    icon: UserCircleIcon,
    rows,
    footer: <AccountNote />,
  }
}

export function useUsageSection(): SectionDef {
  const { t } = useTranslation('usage')
  const onHost = useHostContext()
  const { hostId, useAgentsStore, useSettingsStore, useUsageStore } = useHostScope()
  const fromComputer = useSettingsStore((s) => s.settings.usage.fromComputer)
  // Strings only: the status is a new object at every step of a scan.
  const logIds = useUsageStore(useShallow((s) => (s.status?.logs ?? []).map((log) => log.agentId)))
  const logPlaces = useUsageStore(
    useShallow((s) => (s.status?.logs ?? []).map((log) => log.locations.join(' '))),
  )
  const logLiveNames = useAgentsStore(useShallow((s) => logIds.map((id) => s.byId[id]?.name ?? '')))
  const sources = group('sources', t('settings.groups.sources'))
  const rows: RowDef[] = [
    {
      id: 'from-computer',
      setting: 'usage.from-computer',
      params: onHost,
      group: sources,
      render: () => <FromComputer />,
    },
  ]
  if (fromComputer) {
    const logGroup = group('logs', t('settings.groups.logs'), {
      count: logIds.length,
      actions: <SyncLogs />,
    })
    rows.push(
      ...logIds.map((agentId, i): RowDef => ({
        id: `logs-${agentId}`,
        setting: 'usage.logs',
        item: {
          name: logLiveNames[i] || agentName(agentId, hostId),
          description: logPlaces[i] ?? '',
        },
        group: logGroup,
        layout: 'custom',
        render: () => <LogRow agentId={agentId} />,
      })),
    )
  }
  const display = group('display', t('settings.groups.display'))
  rows.push(
    {
      id: 'sidebar',
      setting: 'usage.sidebar',
      group: display,
      render: () => <SidebarEnd />,
    },
    {
      id: 'indicators',
      setting: 'usage.indicators',
      group: display,
      render: () => <UsageIndicatorsChoice />,
    },
    {
      id: 'token-unit',
      setting: 'usage.token-unit',
      group: display,
      render: () => <TokenUnitChoice />,
    },
    {
      id: 'clear-record',
      setting: 'usage.clear-record',
      group: group('danger', t('settings.groups.danger')),
      render: () => <ClearRecord />,
    },
  )
  return {
    id: 'usage',
    title: t('settings.title'),
    description: t('settings.description'),
    icon: PieChartIcon,
    rows,
  }
}

export function useAgentsSection(): SectionDef {
  const { t } = useTranslation('settings')
  const onHost = useHostContext()
  const { useAgentsStore, useSettingsStore } = useHostScope()
  const sessionTitles = useSettingsStore(
    (s) => s.settings.general.sessionTitles ?? DEFAULT_SETTINGS.general.sessionTitles,
  )
  const agentMetaKey = useAgentsStore((s) =>
    usableAgents(s.order, s.byId)
      .map(
        (status) =>
          `${status.id}\0${status.name}\0${status.account?.label ?? ''}\0${status.harnessName} ${
            status.account?.kind === 'none' ? '' : (status.account?.email ?? '')
          }`,
      )
      .join('\n'),
  )
  const idleRows = useIdleSessionRows()
  const trafficRows = useTrafficRows()
  const approvalRows = useAutoApproveRows()
  const sandboxRows = useSandboxRows()
  const sandboxOn = useEntry('settings.sandbox')
  const startedRows = useStartedSessionRows()
  const workflowRows = useWorkflowRows()
  const botRows = useBotSettingsRows()
  const userCommandsRolesRows = useUserCommandsRolesRows()

  return useMemo(() => {
    const agentMeta = agentMetaKey
      ? agentMetaKey.split('\n').map((line) => {
          const [id, name, accountLabel, keywords] = line.split('\0')
          return {
            id: id as AgentId,
            name: name ?? '',
            accountLabel: accountLabel ?? '',
            keywords: keywords ?? '',
          }
        })
      : []
    const sessions = group('sessions', t('agents.groups.sessions'))
    const localizeUpstreamTitles = localizeUpstreamTitlesState({ sessionTitles })
    const sessionRows: RowDef[] = orderAgentSessionRows<RowDef>({
      'default-agent': {
        id: 'default-agent',
        setting: 'general.default-agent',
        group: sessions,
        render: () => <DefaultAgent />,
      },
      'session-titles': {
        id: 'session-titles',
        setting: 'general.session-titles',
        group: sessions,
        render: () => (
          <GeneralSwitch field="sessionTitles" label={t('general.sessionTitles.name')} />
        ),
      },
      'localize-upstream-titles': {
        id: 'localize-upstream-titles',
        setting: 'general.localize-upstream-titles',
        description: localizeUpstreamTitles.descriptionKey
          ? t(localizeUpstreamTitles.descriptionKey)
          : undefined,
        group: sessions,
        render: () => (
          <GeneralSwitch
            field="localizeUpstreamTitles"
            label={t('general.localizeUpstreamTitles.name')}
            disabled={localizeUpstreamTitles.disabled}
          />
        ),
      },
      'prompt-suggestions': {
        id: 'prompt-suggestions',
        setting: 'general.prompt-suggestions',
        group: sessions,
        render: () => (
          <GeneralSwitch field="promptSuggestions" label={t('general.promptSuggestions.name')} />
        ),
      },
      'other-agent-suggestions': {
        id: 'other-agent-suggestions',
        setting: 'general.other-agent-suggestions',
        group: sessions,
        render: () => <OtherAgentSuggestions label={t('general.otherAgentSuggestions.name')} />,
      },
      'strict-permissions': {
        id: 'strict-permissions',
        setting: 'general.strict-permissions',
        group: sessions,
        render: () => (
          <GeneralSwitch field="strictPermissions" label={t('general.strictPermissions.name')} />
        ),
      },
      'agent-passwords': {
        id: 'agent-passwords',
        setting: 'general.agent-passwords',
        group: sessions,
        render: () => (
          <GeneralSwitch field="agentPasswords" label={t('general.agentPasswords.name')} />
        ),
      },
      'light-model': {
        id: 'light-model',
        setting: 'general.light-model',
        group: sessions,
        render: () => <LightModelChoice label={t('general.lightModel.name')} />,
      },
      'session-title-constraints': {
        id: 'session-title-constraints',
        setting: 'general.session-title-constraints',
        group: sessions,
        layout: 'block',
        render: (text) => (
          <SessionTitleConstraintsField
            text={text}
            label={t('general.sessionTitleConstraints.name')}
          />
        ),
      },
      'thinking-translation-model': {
        id: 'thinking-translation-model',
        setting: 'general.thinking-translation-model',
        group: sessions,
        render: () => (
          <ThinkingTranslationModelChoice label={t('general.thinkingTranslationModel.name')} />
        ),
      },
    })
    // The footer goes under the list, so the workflow groups after it keep their own notes.
    const list: GroupDef =
      agentMeta.length === 0
        ? {
            id: 'agents',
            label: t('agents.groups.list', onHost),
            actions: <AgentsGroupActions />,
            unlabeled: true,
            note: <AgentsFooter />,
          }
        : {
            id: 'agents',
            label: t('agents.groups.list', onHost),
            count: agentMeta.length,
            actions: <AgentsGroupActions />,
            note: <AgentsFooter />,
          }
    const row = (item: (typeof agentMeta)[number]): RowDef => ({
      id: item.id,
      setting: 'agents.agents',
      item: {
        name: item.name,
        ...(item.accountLabel ? { description: item.accountLabel } : {}),
        keywords: item.keywords,
      },
      group: list,
      layout: 'custom',
      render: () => <AgentListItemById agentId={item.id} />,
      open: () => openAgentSettings(item.id),
    })
    return {
      id: 'agents',
      title: t('sections.agents'),
      description: t('pages.agents', onHost),
      icon: AiBrain01Icon,
      rows: [
        ...(agentMeta.length === 0
          ? ([
              {
                id: 'no-agents',
                setting: 'agents.agents',
                item: { name: t('agents.empty.title'), keywords: t('agents.empty.keywords') },
                group: list,
                layout: 'custom' as const,
                render: () => <NoAgents />,
              },
            ] satisfies RowDef[])
          : ([
              ...agentMeta.map(row),
              {
                // Search still finds it; the list's head carries the one Add agent.
                id: 'add-agent',
                setting: 'agents.add-agent',
                group: list,
                searchOnly: true,
                layout: 'custom' as const,
                render: () => null,
              },
            ] satisfies RowDef[])),
        ...sessionRows,
        ...trafficRows,
        ...approvalRows,
        ...(sandboxOn ? sandboxRows : []),
        ...idleRows,
        {
          id: 'lower-priority',
          setting: 'agents.lower-priority',
          group: { id: 'priority', label: t('agents.priority.group') },
          render: () => (
            <GeneralSwitch field="lowerAgentPriority" label={t('agents.priority.name')} />
          ),
        },
        ...startedRows,
        ...workflowRows,
        ...botRows,
        ...userCommandsRolesRows,
      ],
      itemPage: (agentId) => <AgentPage agentId={agentId as AgentId} />,
    }
  }, [
    agentMetaKey,
    t,
    onHost,
    trafficRows,
    approvalRows,
    sandboxOn,
    sandboxRows,
    sessionTitles,
    idleRows,
    startedRows,
    workflowRows,
    botRows,
    userCommandsRolesRows,
  ])
}

export function useHarnessesSection(): SectionDef {
  const { t, i18n } = useTranslation('settings')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const { hostId, useAgentsStore } = useHostScope()
  const onHarnessesSection = useViewStore(
    (s) => s.settings.open && s.settings.section === 'harnesses',
  )
  const resetKey = onHarnessesSection ? `harnesses@${hostId ?? ''}` : null
  const [missingQuery, setMissingQuery] = useState('')
  const [prevResetKey, setPrevResetKey] = useState(resetKey)
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey)
    if (missingQuery !== '') setMissingQuery('')
  }
  const harnessMetaKey = useAgentsStore((s) =>
    harnessStatuses(s.order, s.byId)
      .map(
        (h) =>
          `${h.harnessId}\0${h.harnessName}\0${isHarnessInstalled(h) ? '1' : '0'}\0${
            h.update || h.cli?.update ? '1' : '0'
          }`,
      )
      .join('\n'),
  )
  const environment = useAgentsStore((s) => s.environment)

  return useMemo(() => {
    const items = harnessMetaKey
      ? harnessMetaKey.split('\n').map((line) => {
          const [harnessId, harnessName, installedFlag, updateFlag] = line.split('\0')
          return {
            harnessId: harnessId as HarnessId,
            harnessName: harnessName ?? '',
            installed: installedFlag === '1',
            hasUpdate: updateFlag === '1',
          }
        })
      : []
    const installed = sortHarnessesByName(
      items.filter((h) => h.installed),
      locale,
    )
    const missing = sortHarnessesByName(
      items.filter((h) => !h.installed),
      locale,
    )
    const trimmedQuery = missingQuery.trim()
    const filteringMissing = trimmedQuery.length > 0
    const matchedMissing = filteringMissing
      ? missing.filter((h) => matchesHarnessQuery(h, trimmedQuery))
      : missing
    const matchedMissingIds = new Set(matchedMissing.map((h) => h.harnessId))
    const groups = {
      installed: {
        id: 'installed',
        label: t('harnesses.groups.installed'),
        count: installed.length,
        actions: <HarnessGroupActions />,
      },
      missing: {
        id: 'missing',
        label: t('harnesses.groups.notInstalled'),
        count: filteringMissing ? `${matchedMissing.length} / ${missing.length}` : missing.length,
        actions: <HarnessMissingSearch value={missingQuery} onChange={setMissingQuery} />,
      },
    }
    const row = (item: (typeof items)[number], grp: GroupDef): RowDef => ({
      id: item.harnessId,
      setting: 'harnesses.installed',
      item: { name: item.harnessName },
      group: grp,
      layout: 'custom',
      render: () => <HarnessListItemById harnessId={item.harnessId} />,
      open: () => openHarnessSettings(item.harnessId),
    })
    // Filtered-out harnesses stay in section.rows as searchOnly so global Settings search still finds them.
    const missingRows: RowDef[] = missing.map((h) =>
      matchedMissingIds.has(h.harnessId)
        ? row(h, groups.missing)
        : { ...row(h, groups.missing), searchOnly: true, render: () => null },
    )
    if (missing.length > 0 && matchedMissing.length === 0) {
      missingRows.push({
        id: 'missing-no-matches',
        setting: 'harnesses.installed',
        unsearched: true,
        group: groups.missing,
        layout: 'custom',
        render: () => <p className="ui-ss-empty">{t('harnesses.noMatches')}</p>,
      })
    }
    const updates = items.filter((h) => h.hasUpdate)
    return {
      id: 'harnesses',
      title: t('sections.harnesses'),
      description: t('pages.harnesses'),
      icon: PackageIcon,
      rows: [
        ...installed.map((h) => row(h, groups.installed)),
        ...missingRows,
        {
          id: 'environment',
          setting: 'harnesses.environment',
          description: environmentText(t, environment),
          searchOnly: true,
          render: () => null,
        },
      ],
      footer: <HarnessesFooter />,
      itemPage: (harnessId) => <HarnessPage harnessId={harnessId as HarnessId} />,
      mark:
        updates.length > 0
          ? t('agents.update.mark', { names: updates.map((h) => h.harnessName).join(', ') })
          : undefined,
    }
  }, [harnessMetaKey, environment, locale, missingQuery, t])
}

export function useTerminalSection(): SectionDef {
  const { t } = useTranslation('settings')
  const hostIsWindows = useHostPlatform() === 'win32'
  const rows: RowDef[] = [
    {
      id: 'shell',
      setting: 'terminal.shell',
      description: hostIsWindows
        ? t('terminal.shell.descriptionWindows')
        : t('terminal.shell.description'),
      group: group('shell', t('terminal.groups.shell')),
      render: () => <ShellPicker />,
    },
    {
      id: 'idle-agent',
      setting: 'terminal.idle-agent',
      group: group('agents', t('terminal.groups.agents')),
      render: () => <IdleAgentTerminals label={t('terminal.idleAgent.name')} />,
    },
    {
      id: 'font-family',
      setting: 'terminal.font-family',
      group: group('display', t('terminal.groups.display')),
      render: () => <FontFamily label={t('terminal.fontFamily.name')} />,
    },
    {
      id: 'font-size',
      setting: 'terminal.font-size',
      group: group('display', t('terminal.groups.display')),
      // The preview closes the group, with no line under it.
      layout: 'bare',
      render: (text) => <FontSize label={text} />,
    },
  ]
  if (!isMac) {
    rows.push({
      id: 'ctrl-copy-paste',
      setting: 'terminal.ctrl-copy-paste',
      group: group('shortcuts', t('terminal.groups.shortcuts')),
      render: () => <TerminalCtrlCopyPaste label={t('terminal.ctrlCopyPaste.name')} />,
    })
  }
  return {
    id: 'terminal',
    title: t('sections.terminal'),
    description: t('pages.terminal'),
    icon: ComputerTerminal01Icon,
    rows,
  }
}

export function useGitSection(): SectionDef {
  const { t } = useTranslation('settings')
  const tools = group('tools', t('git.groups.tools'))
  const worktrees = group('worktrees', t('git.groups.worktrees'))
  return {
    id: 'git',
    title: t('sections.git'),
    description: t('pages.git'),
    icon: GitBranchIcon,
    rows: [
      {
        id: 'git',
        setting: 'git.git',
        group: tools,
        render: () => <GitTool />,
      },
      {
        id: 'gh',
        setting: 'git.gh',
        group: tools,
        render: () => <GhTool />,
      },
      {
        id: 'fetch',
        setting: 'git.fetch',
        group: group('sync', t('git.groups.sync')),
        render: () => <BackgroundFetch />,
      },
      {
        id: 'new-session-workspace',
        setting: 'git.new-session-workspace',
        group: worktrees,
        render: () => <NewSessionWorkspaceChoice />,
      },
      {
        id: 'worktree-root',
        setting: 'git.worktree-root',
        group: worktrees,
        render: () => <WorktreeLocation />,
      },
      {
        id: 'worktree-ports',
        setting: 'git.worktree-ports',
        group: group('worktrees', t('git.groups.worktrees')),
        render: () => <WorktreePorts />,
      },
      {
        id: 'autofix-max-failures',
        setting: 'git.autofix-max-failures',
        group: group('autofix', t('git.groups.autofix')),
        render: () => <AutoFixMaxFailures />,
      },
    ],
  }
}

export function useBrowserSection(): SectionDef {
  const { t } = useTranslation('settings')
  const { sites, error, remove, reload } = useAllowedSites()
  const remembered = useSettingsStore((s) => Object.keys(s.settings.thread.alwaysOpenIn).length)
  const allowed = group('allowed-sites', t('browser.groups.allowedSites'), {
    count: sites?.length,
    note: (
      <>
        {error && sites !== null && <GroupNote>{error}</GroupNote>}
        <GroupNote>{t('browser.allowedSites.note')}</GroupNote>
      </>
    ),
  })
  const links = group('links-from-agents', t('browser.groups.links'))
  const savedStates = useSavedStates(!isWeb)
  const savedGroup = group('saved-states', t('browser.groups.savedStates'), {
    count: savedStates?.length,
    note: <GroupNote>{t('browser.savedStates.note')}</GroupNote>,
  })
  const engineGroup = group('engine', t('browser.groups.engine'))
  const externalSafetyGroup = group('external-safety', t('browser.groups.externalSafety'))
  const networkGroup = group('network', t('browser.groups.network'))
  const engineRows: RowDef[] = isWeb
    ? []
    : [
        {
          id: 'default-engine',
          setting: 'browser.default-engine',
          group: engineGroup,
          render: () => <BrowserDefaultEngine label={t('browser.engine.defaultName')} />,
        },
        {
          id: 'external-connection',
          setting: 'browser.external-connection',
          group: engineGroup,
          layout: 'custom',
          render: () => <BrowserExternalConnectionRow />,
        },
        {
          id: 'isolate-tabs',
          setting: 'browser.isolate-tabs',
          group: externalSafetyGroup,
          render: () => <BrowserIsolateTabs label={t('browser.externalSafety.isolateTabs.name')} />,
        },
        {
          id: 'idle-detach',
          setting: 'browser.idle-detach',
          group: externalSafetyGroup,
          render: () => <BrowserIdleDetach label={t('browser.externalSafety.idleDetach.name')} />,
        },
        {
          id: 'proxy',
          setting: 'browser.proxy',
          description: t('browser.proxy.description'),
          group: networkGroup,
          layout: 'block',
          render: (text) => <BrowserProxyRow label={text} />,
        },
      ]
  const brought = useBroughtSites()
  const [allBrought, setAllBrought] = useState(false)
  const signIns = group('sign-ins', t('browser.groups.signIns'))
  const shownBrought = allBrought ? (brought ?? []) : (brought ?? []).slice(0, BROUGHT_SHOWN)
  // Kettu's browser, which sign-ins are brought into, runs in the desktop app alone.
  const signInRows: RowDef[] = isWeb
    ? []
    : [
        {
          id: 'bring-sign-ins',
          setting: 'browser.bring-sign-ins',
          group: signIns,
          layout: 'custom',
          render: () => <BringSignInsRow />,
        },
        ...shownBrought.map((site): RowDef => ({
          id: `brought-${site.site}`,
          setting: 'browser.brought-sites',
          item: { name: site.site },
          group: signIns,
          layout: 'custom',
          render: () => <BroughtSiteRow site={site} />,
        })),
        ...((brought?.length ?? 0) > BROUGHT_SHOWN
          ? [
              {
                id: 'brought-more',
                setting: 'browser.brought-sites',
                item: { name: t('browser.signIns.showAll', { count: brought!.length }) },
                group: signIns,
                layout: 'custom',
                render: () => (
                  <BroughtMoreRow
                    count={brought!.length}
                    all={allBrought}
                    onToggle={() => setAllBrought((all) => !all)}
                  />
                ),
              } satisfies RowDef,
            ]
          : []),
      ]
  const rows: RowDef[] = [
    ...engineRows,
    ...signInRows,
    {
      id: 'open-links-in',
      setting: 'browser.open-links-in',
      description: t('browser.openLinksIn.description', { mod: formatShortcut('Mod') }),
      group: links,
      render: () => <OpenLinksIn label={t('browser.openLinksIn.name')} />,
    },
    {
      id: 'confirm-links',
      setting: 'browser.confirm-links',
      group: links,
      render: () => <ConfirmLinks label={t('browser.confirmLinks.name')} />,
    },
    // Shown once the "Open link?" dialog has remembered a site: there is nothing to manage before.
    ...(remembered > 0
      ? [
          {
            id: 'remembered-sites',
            setting: 'browser.remembered-sites',
            group: links,
            layout: 'block',
            render: (text) => <RememberedSitesList label={text} />,
          } satisfies RowDef,
        ]
      : []),
    // Huli: Moli runs on this computer, which the web client is not.
    ...(isWeb
      ? []
      : [
          {
            id: 'web-reader',
            setting: 'browser.web-reader',
            group: group('web-reader', t('browser.groups.webReader')),
            layout: 'block',
            render: (text) => <WebReaderRow text={text} />,
          } satisfies RowDef,
        ]),
    {
      id: 'clear-data',
      setting: 'browser.clear-data',
      group: group('site-data', t('browser.groups.siteData')),
      render: () => <ClearBrowsingData />,
    },
    // Huli: whose browser data each session uses, and the sign-ins saved to move between them.
    ...(isWeb
      ? []
      : [
          {
            id: 'profiles',
            setting: 'browser.profiles',
            group: group('site-data', t('browser.groups.siteData')),
            render: () => <BrowserProfiles label={t('browser.profiles.name')} />,
          } satisfies RowDef,
          {
            id: 'saved-states',
            setting: 'browser.saved-states',
            searchOnly: !!savedStates?.length,
            group: savedGroup,
            layout: 'custom',
            render: () => <SavedStatesEmpty loading={savedStates === null} />,
          } satisfies RowDef,
          ...(savedStates ?? []).map((state): RowDef => ({
            id: `saved-state-${state.name}`,
            setting: 'browser.saved-states',
            item: { name: state.name },
            group: savedGroup,
            layout: 'custom',
            render: () => <SavedStateRow state={state} />,
          })),
        ]),
    {
      id: 'allowed-sites',
      setting: 'browser.allowed-sites',
      searchOnly: !!sites?.length,
      group: allowed,
      layout: 'custom',
      render: () => (
        <AllowedSitesState
          loading={sites === null && error === null}
          error={sites === null ? error : null}
          onRetry={reload}
        />
      ),
    },
    // The web client has no built-in browser, so no sites it allows.
    ...(isWeb ? [] : (sites ?? [])).map((site): RowDef => ({
      id: `site-${site.origin}`,
      setting: 'browser.allowed-sites',
      item: { name: originLabel(site.origin) },
      group: allowed,
      layout: 'custom',
      render: () => <AllowedSiteRow site={site} onRemove={() => remove(site.origin)} />,
    })),
  ]
  const extUpdateStatus = useBrowserExtensionUpdatesStore((s) => s.status)
  const extOffer = !isWeb ? deriveBrowserExtensionUpdateOffer(extUpdateStatus) : null
  return {
    id: 'browser',
    title: t('sections.browser'),
    // The web client shows only the links rows: the built-in browser runs in the desktop app.
    description: isWeb ? t('pages.browserWeb') : t('pages.browser'),
    icon: Globe02Icon,
    ...(extOffer
      ? {
          mark: t('browser.engine.extensionUpdateNavHint', { version: extOffer.version }),
          markTone: 'info' as const,
        }
      : {}),
    rows,
  }
}

export function useUpdatesSection(): SectionDef {
  const { t } = useTranslation(['settings', 'updates'])
  const statusKind = useUpdatesStore((s) => s.status?.state.kind ?? null)
  const fleet = useFleetCombinedView()
  const extUpdateStatus = useBrowserExtensionUpdatesStore((s) => s.status)
  const hasExtUpdate = !isWeb && deriveBrowserExtensionUpdateOffer(extUpdateStatus) !== null
  const updatable = useHostHas('updates')
  const onHost = useHostContext()

  const attentionCount = !isWeb
    ? fleet.combined.totalAttention +
      fleet.harnesses.counts.manual +
      fleet.summary.skippedNodes.filter(
        (n) => isActionableManualSkipReason(n.skipReason) && n.targetVersion,
      ).length
    : 0
  const availableCount = !isWeb
    ? fleet.combined.totalTriggerable + (hasExtUpdate ? 1 : 0)
    : statusKind === 'available' || statusKind === 'ready'
      ? 1
      : 0

  return useMemo(() => {
    const badge =
      attentionCount > 0 ? attentionCount : availableCount > 0 ? availableCount : undefined
    const badgeTone: 'attention' | 'info' | undefined =
      attentionCount > 0 ? 'attention' : availableCount > 0 ? 'info' : undefined

    const overview = group('updates-overview', t('settings:about.groups.updates'), {
      unlabeled: true,
      plain: true,
    })
    const preferences = group('updates-preferences', t('settings:about.groups.preferences'))

    return {
      id: 'updates',
      title: t('settings:sections.updates'),
      description: t('settings:pages.updates', onHost),
      icon: RefreshIcon,
      hero: <UpdatesHero />,
      ...(badge !== undefined ? { badge, badgeTone } : {}),
      ...(badge !== undefined
        ? {
            mark:
              attentionCount > 0
                ? t('settings:about.updates.summaryAttention', { count: attentionCount })
                : t('settings:about.updates.summaryAvailable', { count: availableCount }),
          }
        : {}),
      rows: [
        {
          id: 'update',
          setting: 'about.update',
          group: overview,
          layout: 'custom',
          render: () => <UpdatesOverview />,
        },
        ...(updatable === false || statusKind === 'off'
          ? []
          : ([
              // Huli: one channel of its own, without beta builds, so no choice of either.
              ...(BETA_CHANNEL
                ? ([
                    {
                      id: 'channel',
                      setting: 'about.channel',
                      group: preferences,
                      layout: 'block',
                      render: () => <ReleaseChannelRow />,
                    },
                  ] satisfies RowDef[])
                : []),
              {
                id: 'automatic',
                setting: 'about.automatic',
                group: preferences,
                render: () => <AutomaticUpdates />,
              },
            ] satisfies RowDef[])),
        {
          id: 'auto-update-safe-extensions',
          setting: 'about.auto-update-safe-extensions',
          group: preferences,
          render: () => <AutoUpdateSafeExtensions />,
        },
      ],
    }
  }, [attentionCount, availableCount, updatable, statusKind, onHost, t])
}

export function useAboutSection(): SectionDef {
  const { t } = useTranslation('settings')
  const info = useAppInfo()
  return useMemo(() => {
    const web = group('web', t('about.groups.web'))
    const updates = group('updates', t('about.groups.updates'))
    const contact = group('contact', t('about.groups.contact'))
    return {
      id: 'about',
      title: t('sections.about'),
      description: t('pages.about'),
      icon: InformationCircleIcon,
      hero: <AboutHero info={info} />,
      rows: [
        ...(isWeb
          ? ([
              {
                id: 'web-cache',
                setting: 'about.web-cache',
                group: web,
                render: () => <RefreshWebCache />,
              },
            ] satisfies RowDef[])
          : []),
        {
          id: 'about-updates-summary',
          setting: 'about.update',
          group: updates,
          layout: 'block',
          unsearched: true,
          render: () => <AboutUpdatesSummaryRow />,
        },
        // Huli: issues go to Kite's own repository; Kettu's email, X and WeChat group are its own.
        { id: 'issues', setting: 'about.issues', group: contact, render: () => <NewIssue /> },
        {
          id: 'github',
          setting: 'about.github',
          searchOnly: true,
          render: () => null,
        },
      ],
    }
  }, [info, t])
}

export function useArchivedSection(): SectionDef {
  const { t } = useTranslation('settings')
  return {
    id: 'archived',
    title: t('sections.archived'),
    description: t('pages.archived'),
    icon: Archive01Icon,
    rows: [
      {
        id: 'archived',
        setting: 'archived.sessions',
        searchOnly: true,
        render: () => null,
      },
    ],
    footer: <ArchivedSection />,
  }
}

/** Huli: Settings › 回收站, the recycle bin, which reads it only while it shows. */
export function useRecycleBinSection(): SectionDef {
  const { t } = useTranslation('settings')
  const list: GroupDef = {
    id: 'recycle-bin',
    label: t('recycleBin.group'),
    unlabeled: true,
    plain: true,
  }
  return {
    id: 'recycle-bin',
    title: t('sections.recycle-bin'),
    description: t('pages.recycle-bin'),
    icon: Delete02Icon,
    rows: [
      {
        id: 'recycle-bin',
        setting: 'recycle-bin.items',
        group: list,
        layout: 'bare',
        render: () => <RecycleBinPage />,
      },
    ],
  }
}

export { useRemoteSection } from './remote-section-def'

/** Each published artifact's title, read while there are published pages to name. */
function usePublishedTitles(some: boolean): ReadonlyMap<string, string> {
  useEffect(() => {
    if (!some) return
    artifactListShown(true)
    return () => artifactListShown(false)
  }, [some])
  const list = useArtifactsStore((s) => s.list)
  const deleted = useArtifactsStore((s) => s.deleted)
  return useMemo(
    () => new Map([...(deleted ?? []), ...(list ?? [])].map((item) => [item.id, item.title])),
    [list, deleted],
  )
}

export function useSharingSection(): SectionDef {
  const { t } = useTranslation('settings')
  const active = useViewStore((s) => s.settings.open && s.settings.section === 'artifacts')
  const { hostId, sharing } = useHostScope()
  const { useSharingStore } = sharing
  const account = useSharingStore((s) => s.status?.cloudflare ?? null)
  const kettu = useSharingStore((s) => s.status?.kettu.account ?? null)
  const pages = useSharingStore(useShallow((s) => s.status?.published ?? []))
  const blocked = useSharingStore(useShallow((s) => s.status?.auto.blocked ?? []))
  // 仅在分享设置页激活时请求产物标题列表。
  const titles = usePublishedTitles(active && hostId === null && pages.length > 0)
  const shares = useHostHas('sharing')
  const cloudOff = useCloudOffHere()
  const base = {
    id: 'sharing' as const,
    title: t('sections.sharing'),
    description: t('pages.sharing'),
    icon: Share08Icon,
  }
  // A host that publishes nothing, as the daemon, says so in place of the account and the pages.
  if (shares !== true) {
    return {
      ...base,
      rows: [
        {
          id: 'cloudflare',
          setting: 'sharing.cloudflare',
          description: shares === false ? t('sharing.none.title') : null,
          searchOnly: true,
          render: () => null,
        },
      ],
      footer: shares === false ? <NoSharing /> : <SharingPending />,
    }
  }
  const rows: RowDef[] = []
  // Self-hosted, nothing publishes to Kettu, so only the own Cloudflare account and the pages show.
  if (!cloudOff) {
    const kettuGroup = group('kettu', t('sharing.groups.kettu'))
    const full = blocked.filter((entry) => entry.reason === 'storage_full').length
    const large = blocked.length - full
    rows.push(
      {
        id: 'kettu',
        setting: 'sharing.kettu',
        // Not the email, which search results would show past Hide account.
        description: kettu ? null : undefined,
        group: kettuGroup,
        layout: 'custom',
        render: () => <KettuSharingAccount />,
      },
      {
        id: 'auto',
        setting: 'sharing.auto',
        description: [
          t('sharing.auto.description'),
          ...(full > 0 ? [t('sharing.auto.blockedFull', { count: full })] : []),
          ...(large > 0 ? [t('sharing.auto.blockedLarge', { count: large })] : []),
        ].join(' '),
        group: kettuGroup,
        render: () => <AutoPublishSwitch />,
      },
    )
    if (kettu) {
      rows.push({
        id: 'kettu-storage',
        setting: 'sharing.kettu-storage',
        group: kettuGroup,
        render: () => <KettuStorage />,
      })
    }
  }
  const published: RowDef[] = []
  if (pages.length > 0) {
    const list = group('published', t('sharing.groups.published'), { count: pages.length })
    published.push(
      ...pages.map((page): RowDef => {
        const title = titles.get(page.id)
        return {
          id: `published-${page.id}`,
          setting: 'sharing.published',
          item: {
            name: title ?? page.url,
            description: title
              ? page.url
              : t('sharing.published.version', {
                  version: page.version,
                  ago: mediumAgo(page.publishedAt),
                }),
          },
          group: list,
          layout: 'custom',
          render: () => <PublishedRow page={page} title={title} />,
        }
      }),
    )
  }
  const cloudflare: RowDef = {
    id: 'cloudflare',
    setting: 'sharing.cloudflare',
    description: account ? `${account.subdomain}.workers.dev` : t('sharing.account.description'),
    group: group('cloudflare', t('sharing.groups.account')),
    layout: 'custom',
    render: () => <SharingAccount />,
  }
  if (pages.length === 0) {
    published.push({
      id: 'published-empty',
      setting: 'sharing.published',
      group: group('published', t('sharing.groups.published')),
      layout: 'custom',
      render: () => <p className="ui-ss-empty">{t('sharing.published.empty')}</p>,
    })
  }
  // The pages sit between the Kettu account and Cloudflare; self-hosted, they follow Cloudflare.
  if (cloudOff) rows.push(cloudflare, ...published)
  else rows.push(...published, cloudflare)
  return { ...base, rows }
}

/** What the user allowed the artifacts' pages on the host, read again whenever it changes. */
function useConsents() {
  const { request } = useHostScope()
  const active = useViewStore((s) => s.settings.open && s.settings.section === 'permissions')
  const [rows, setRows] = useState<ArtifactConsentRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!active) return
    let live = true
    const load = (): void => {
      request('artifacts.consents', undefined).then(
        (list) => {
          if (!live) return
          setRows(list)
          setError(null)
        },
        (reason: unknown) => {
          if (live) setError(errorMessage(reason))
        },
      )
    }
    load()
    const off = window.kettu.agents.onEvent((event) => {
      if (event.type === 'artifacts.consentsChanged') load()
    })
    return () => {
      live = false
      off()
    }
  }, [active, request, attempt])
  return { rows, error, retry: () => setAttempt((n) => n + 1) }
}

/** Settings › Artifacts: the pages the user allowed to read project files or ask the agent. */
export function useArtifactsSection(): SectionDef {
  const { t } = useTranslation('settings')
  const { rows, error, retry } = useConsents()
  const projects = useProjectsStore((s) => s.projects)
  const where = (row: ArtifactConsentRow): string =>
    findProjectForPath(projects, row.project)?.name ?? basename(row.project)
  const documents = group('documents', t('artifacts.documents.group'))
  const list = group('page-permissions', t('artifacts.group'))
  return {
    id: 'artifacts',
    title: t('sections.artifacts'),
    description: t('pages.artifacts'),
    icon: StackStarIcon,
    rows: [
      {
        id: 'document-project-files',
        setting: 'artifacts.document-project-files',
        group: documents,
        render: () => (
          <GeneralSwitch
            field="documentProjectFiles"
            label={t('artifacts.documents.projectFiles.name')}
          />
        ),
      },
      ...(rows ?? []).map((row): RowDef => ({
        id: `consent-${row.artifactId}`,
        setting: 'artifacts.page-permissions',
        item: { name: row.title, description: where(row) },
        group: list,
        layout: 'custom',
        render: () => <ConsentRow row={row} where={where(row)} />,
      })),
    ],
    footer:
      rows === null ? (
        <ConsentsState state={error ? 'failed' : 'loading'} error={error} onRetry={retry} />
      ) : (
        rows.length === 0 && <ConsentsState state="empty" />
      ),
  }
}
