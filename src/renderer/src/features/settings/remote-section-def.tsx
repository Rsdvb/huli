import { Wifi01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useHostContext, useHostHas } from '@renderer/lib/host-features'
import { isWeb } from '@renderer/lib/platform'
import { useRemoteDesktopRows } from '@renderer/features/remote-desktop/settings-rows'
import { useHostScope } from '@renderer/stores/host-scope'
import {
  isRemoteDataReadOnly,
  remoteDataScopeKey,
  useRemoteDataServicesStore,
} from '@renderer/stores/remote-data-services'
import { openSettingsItem } from '@renderer/stores/view'
import { useWebHostStore } from '@renderer/stores/web-host'
import { lazyPart } from '@renderer/components/lazy-part'
import { systemHas, type GroupDef, type RowDef, type SectionDef } from './model'
import { ConnectPhoneButton } from './hosts-section'
import { useComputerRows, useWebHostRows } from './remote-computers'
import { GuestsPanel } from './remote-guests'
import { REMOTE_DESKTOP_OFFERED } from '@shared/native-plugins'
import { DirectPortField, FoundAddresses, ListenPlaces, OwnAddresses } from './remote-direct'
import {
  ActiveUserForwardsRow,
  InboxConfirmRow,
  InboxDirRow,
  InboxMinFreeRow,
  InboxRecentRow,
  LanForwardsToggleRow,
  PortDiscoveryRow,
  RemoteDataReadOnlyNote,
  UserForwardsToggleRow,
} from './remote-data-section'
import { hostOfItem } from './remote-places'
import { ReachRoutes } from './remote-reach'
import { DirectSwitch, DirectWebSwitch, DiscoverableSwitch, MeasureRelays } from './remote-relay'
import { DevicesCliGuide } from './remote-cli-guide'
import { ExpandTopology, TopologyCard } from '../topology/topology-card'
import { useWebRemoteAdmin } from './remote-web-admin'
import { RelayCard, RelayNote } from './remote-relay-choice'
import { relayInUse } from './relay-text'

const HostPage = lazyPart(() => import('./host-page').then((m) => ({ default: m.HostPage })))
const DevicePage = lazyPart(() =>
  import('./remote-device').then((m) => ({ default: m.DevicePage })),
)
import {
  AddDeviceButton,
  DeviceRow,
  HostNameField,
  NoDevices,
  OtherHostNote,
  PlainKeyNote,
  PreventSleepChoice,
  RemoteDevicesReadOnlyNote,
  RemoteReadOnlyNote,
  RemoteSwitchRow,
  ResetRemote,
  StaleNote,
} from './remote-section'
import { deviceLine } from './remote-text'
import { GroupNote } from './rows'
import { useCloudOffHere } from './use-cloud-off-here'

function group(id: string, label: string, extra?: Omit<GroupDef, 'id' | 'label'>): GroupDef {
  return { id, label, ...extra }
}

/**
 * Settings › 远程与电脑, once two sections: who can reach this computer and how, the owner's own
 * devices, guests, the computers this one connects to, then the advanced groups. Another host's
 * page (the picker) shows that host's remote access alone, read-only beyond pairing; a browser
 * shows the computer it reaches first.
 */
export function useRemoteSection(): SectionDef {
  const { t } = useTranslation('settings')
  const onHost = useHostContext()
  const { hostId, useSettingsStore, useRemoteStore } = useHostScope()
  const readOnly = isWeb || hostId !== null
  const local = !isWeb && hostId === null
  const remoteDataControl = useHostHas('remoteDataControl') === true
  const dataReadOnly = isRemoteDataReadOnly(isWeb, hostId, remoteDataControl)
  const dataScopeKey = remoteDataScopeKey(isWeb, hostId)
  const enabled = useSettingsStore((s) => s.settings.remote.enabled)
  const allowUserForwards = useSettingsStore((s) => s.settings.remote.allowUserForwards)
  const directEnabled = useSettingsStore((s) => s.settings.remote.direct.enabled)
  const officialRelay = useSettingsStore(
    (s) =>
      s.settings.remote.officialRelay ||
      s.settings.remote.communityRelay ||
      s.settings.remote.relay,
  )
  const ownRelayEnabled = useSettingsStore((s) =>
    s.settings.remote.ownRelays.length > 0
      ? s.settings.remote.ownRelays.some((entry) => entry.enabled)
      : s.settings.remote.ownRelayEnabled,
  )
  const multiRelay = useHostHas('multiRelay') !== false
  const hasRecentInbox = useRemoteDataServicesStore((s) => {
    const scoped = s.byScope[dataScopeKey]?.inbox ?? (dataScopeKey === 'local' ? s.inbox : null)
    return (scoped?.recent.length ?? 0) > 0
  })
  const status = useRemoteStore((s) => s.status)
  const remoteSwitch = useHostHas('remoteSwitch')
  const isDaemon = remoteSwitch === false
  const hostKindKnown = remoteSwitch !== null
  const remotePair = useHostHas('remotePair') === true
  const webRemoteAdmin = useWebRemoteAdmin()
  const canPair = (!isWeb && (hostId === null || remotePair)) || (webRemoteAdmin && remotePair)
  const showPairCliGuide = !canPair && isDaemon
  const discoverableReadOnly = hostId !== null || (isWeb && !webRemoteAdmin)
  const hostName = onHost.host ?? ''
  const resettable = useHostHas('remoteReset')
  // Finding this computer and the relay are the account's, so self-hosted it shows neither.
  const cloudOff = useCloudOffHere()
  const computers = useComputerRows()
  const webHost = useWebHostRows()
  const advanced = (name: string): string => t('remote.advanced', { name })

  const reach = group('reach', t('remote.groups.reach'), {
    note: (
      <>
        {readOnly && <RemoteReadOnlyNote />}
        {enabled && <PlainKeyNote />}
        {hostId !== null && !isWeb && <OtherHostNote host={onHost.host ?? ''} />}
      </>
    ),
  })
  const topologyGroup = group('topology', t('remote.topology.group'), {
    description: t('remote.topology.description', onHost),
    actions: <ExpandTopology />,
    note: <GroupNote>{t('remote.topology.hint')}</GroupNote>,
    card: () => <TopologyCard />,
  })
  const topologyRow: RowDef = {
    id: 'topology',
    setting: 'remote.topology',
    group: topologyGroup,
    layout: 'custom',
    render: () => null,
  }
  const switchRow: RowDef = {
    id: 'remote',
    setting: 'remote.remote',
    params: onHost,
    group: reach,
    layout: 'custom',
    render: () => <RemoteSwitchRow />,
  }
  // Only this computer's own page renames it from its row, which shows its version and load too.
  const selfRow: RowDef | null =
    local && computers.self ? { ...computers.self, group: reach } : null
  const routesRow: RowDef = {
    id: 'reach-routes',
    setting: 'remote.direct-own',
    item: { name: t('remote.groups.reach') },
    group: reach,
    layout: 'custom',
    render: () => <ReachRoutes />,
  }
  const remoteDesktopRows = useRemoteDesktopRows(
    REMOTE_DESKTOP_OFFERED && local && !isDaemon && systemHas('remote.remote-desktop'),
  )
  const webHasConfigSync = useWebHostStore((s) => s.info?.configSync !== false)
  const showSync = !isWeb || webHasConfigSync
  const directFree = relayInUse(status) && (!cloudOff || ownRelayEnabled)
  const directActive = !directFree || directEnabled
  const base = {
    id: 'remote' as const,
    title: t('sections.remote'),
    description: t('pages.remote', onHost),
    icon: Wifi01Icon,
    itemPage: (item: string) => {
      const host = hostOfItem(item)
      return host ? <HostPage id={host} /> : <DevicePage id={item} />
    },
  }
  const owners = (status?.devices ?? []).filter((device) => !device.guest)
  const online = status?.online ?? []
  const list = group('devices', t('remote.devices.group'), {
    count: owners.length > 0 ? owners.length : undefined,
    description: canPair ? t('remote.devices.description') : undefined,
    actions:
      owners.length > 0 &&
      (local ? <ConnectPhoneButton /> : canPair && <AddDeviceButton disabled={!enabled} />),
    note: readOnly ? (
      <>
        <StaleNote />
        <RemoteDevicesReadOnlyNote />
      </>
    ) : (
      <StaleNote />
    ),
  })
  const deviceRows: RowDef[] = [
    ...owners.map((device): RowDef => ({
      id: device.id,
      setting: 'remote.devices',
      item: { name: device.name, description: deviceLine(t, device) },
      group: list,
      layout: 'custom',
      render: () => <DeviceRow device={device} online={online.includes(device.id)} />,
      open: () => openSettingsItem('remote', device.id),
    })),
    ...(canPair || owners.length === 0 || showPairCliGuide
      ? [
          {
            id: 'add-device',
            setting: 'remote.add-device',
            group: list,
            layout: owners.length === 0 || showPairCliGuide ? ('custom' as const) : undefined,
            searchOnly: owners.length > 0 && !showPairCliGuide,
            render: () =>
              owners.length === 0 ? <NoDevices /> : showPairCliGuide ? <DevicesCliGuide /> : null,
          } satisfies RowDef,
        ]
      : []),
  ]
  // Huli: who else may use this computer, managed here on the computer alone.
  const guestRows: RowDef[] = local
    ? [
        {
          id: 'guests',
          setting: 'remote.guests',
          group: group('guests', t('remote.guests.group')),
          layout: 'custom',
          render: () => <GuestsPanel enabled={enabled} />,
        },
      ]
    : []
  // The computers this one connects to are this computer's own, whichever host the picker chose.
  const computerRows = local ? computers.computers : []
  const clientAdvanced = local ? computers.advanced : []
  const head: RowDef[] = [
    ...(isWeb ? webHost : []),
    switchRow,
    ...(enabled || local ? [routesRow] : []),
    ...(selfRow ? [selfRow] : []),
  ]
  // Huli: after every row of `reach`, whose group would be drawn twice with these in between.
  const overview: RowDef[] = [topologyRow, ...remoteDesktopRows]
  const danger: RowDef[] =
    !readOnly && resettable !== false
      ? [
          {
            id: 'reset',
            setting: 'remote.reset',
            params: onHost,
            group: group('danger', t('remote.groups.danger')),
            render: () => <ResetRemote />,
          },
        ]
      : []
  // Off, the devices are still listed to rename and remove; only adding one waits. Connecting to
  // other computers needs no remote access, so their part stays.
  if (!enabled) {
    return {
      ...base,
      rows: [
        ...head,
        ...overview,
        ...(owners.length > 0 || canPair ? deviceRows : []),
        ...guestRows,
        ...computerRows,
        ...clientAdvanced,
      ],
    }
  }
  const direct = group('direct', advanced(t('remote.direct.group')))
  // The card draws its rows itself, since the choice decides which rows follow it.
  const relayGroup = group(
    'relay',
    advanced(t(multiRelay ? 'remote.relay.comboGroup' : 'remote.relay.group')),
    {
      description: enabled && multiRelay ? t('remote.relay.comboDescription', onHost) : undefined,
      actions:
        enabled && multiRelay && relayInUse(status) ? (
          <MeasureRelays label={t('remote.relay.measureAll')} />
        ) : undefined,
      note: <RelayNote enabled={enabled} />,
      card: () => <RelayCard enabled={enabled} showSync={showSync} />,
    },
  )
  const tunnelsGroup = group('tunnels', advanced(t('remote.tunnels.group')), {
    description: t('remote.tunnels.description'),
    note: dataReadOnly ? <RemoteDataReadOnlyNote /> : undefined,
  })
  const inboxGroup = group('inbox', advanced(t('remote.inbox.group')), {
    description: t('remote.inbox.description'),
    note: dataReadOnly ? <RemoteDataReadOnlyNote /> : undefined,
  })
  const permissions = group('advanced', advanced(t('remote.groups.permissions')), {
    note:
      discoverableReadOnly && hostKindKnown ? (
        <GroupNote>
          {t(
            isWeb && isDaemon
              ? hostName
                ? 'remote.cliGuide.discoverableWeb'
                : 'remote.cliGuide.discoverableWebGeneric'
              : hostName
                ? 'remote.cliGuide.discoverableHost'
                : 'remote.cliGuide.discoverableHostGeneric',
            { host: hostName },
          )}
        </GroupNote>
      ) : undefined,
  })
  const rows: RowDef[] = [
    ...head,
    // Another host's page, or a browser, renames the host here; this computer from its own row.
    ...(selfRow
      ? [
          {
            id: 'host-name',
            setting: 'remote.host-name',
            params: onHost,
            group: reach,
            searchOnly: true,
            render: () => null,
          } satisfies RowDef,
        ]
      : [
          {
            id: 'host-name',
            setting: 'remote.host-name',
            params: onHost,
            group: reach,
            render: () => <HostNameField label={t('remote.hostName.name', onHost)} />,
          } satisfies RowDef,
        ]),
    ...(!isDaemon
      ? [
          {
            id: 'prevent-sleep',
            setting: 'remote.prevent-sleep',
            params: onHost,
            group: reach,
            render: () => <PreventSleepChoice label={t('remote.preventSleep.name')} />,
          } satisfies RowDef,
        ]
      : []),
    ...overview,
    ...deviceRows,
    ...guestRows,
    ...computerRows,
    {
      id: 'relay',
      setting: 'remote.relay',
      params: onHost,
      group: relayGroup,
      render: () => null,
    },
    {
      id: 'own-relay',
      setting: 'remote.own-relay',
      params: onHost,
      group: relayGroup,
      render: () => null,
    },
    ...(officialRelay && !cloudOff
      ? [
          {
            id: 'relay-regions',
            setting: 'remote.relay-regions',
            params: onHost,
            group: relayGroup,
            // Drawn by the relay's card, under the official relay row.
            searchOnly: true,
            render: () => null,
          } satisfies RowDef,
        ]
      : []),
    ...clientAdvanced,
    {
      id: 'direct',
      setting: 'remote.direct',
      description: t(
        relayInUse(status) && (!cloudOff || ownRelayEnabled)
          ? 'remote.direct.descriptionFree'
          : 'remote.direct.description',
      ),
      group: direct,
      render: () => <DirectSwitch label={t('remote.direct.name')} />,
    },
    ...(directActive
      ? ([
          {
            id: 'direct-web',
            setting: 'remote.direct-web',
            group: direct,
            render: () => <DirectWebSwitch label={t('remote.direct.web.name')} />,
          },
          {
            id: 'direct-port',
            setting: 'remote.direct-port',
            group: direct,
            render: () => <DirectPortField label={t('remote.direct.port.name')} />,
          },
          {
            id: 'direct-listen',
            setting: 'remote.direct-listen',
            params: onHost,
            group: direct,
            layout: 'block',
            render: (text) => <ListenPlaces text={text} />,
          },
          {
            id: 'direct-found',
            setting: 'remote.direct-found',
            params: onHost,
            group: direct,
            layout: 'block',
            render: (text) => <FoundAddresses text={text} />,
          },
          {
            id: 'direct-own',
            setting: 'remote.direct-own',
            group: direct,
            layout: 'block',
            render: (text) => <OwnAddresses text={text} />,
          },
        ] satisfies RowDef[])
      : []),
    {
      id: 'discoverable',
      setting: 'remote.discoverable',
      params: onHost,
      // Either relay finds this computer for the account's devices; with neither on, it cannot.
      description:
        (!cloudOff && officialRelay) || ownRelayEnabled
          ? !cloudOff && officialRelay
            ? undefined
            : t('remote.discoverable.ownDescription', onHost)
          : t('remote.relay.needAnyRelay'),
      group: permissions,
      render: () => <DiscoverableSwitch label={t('remote.discoverable.name')} />,
    } satisfies RowDef,
    {
      id: 'user-forwards',
      setting: 'remote.user-forwards',
      group: tunnelsGroup,
      layout: 'custom',
      render: () => <UserForwardsToggleRow />,
    },
    ...(allowUserForwards
      ? [
          {
            id: 'allow-lan-forwards',
            setting: 'remote.allow-lan-forwards',
            group: tunnelsGroup,
            layout: 'custom' as const,
            render: () => <LanForwardsToggleRow />,
          } satisfies RowDef,
        ]
      : []),
    ...(!dataReadOnly && allowUserForwards
      ? [
          {
            id: 'user-forwards-active',
            setting: 'remote.user-forwards-active',
            group: tunnelsGroup,
            layout: 'custom' as const,
            render: () => <ActiveUserForwardsRow />,
          } satisfies RowDef,
        ]
      : []),
    ...(allowUserForwards
      ? [
          {
            id: 'user-forwards-discovery',
            setting: 'remote.user-forwards-discovery',
            group: tunnelsGroup,
            layout: 'custom' as const,
            render: () => <PortDiscoveryRow />,
          } satisfies RowDef,
        ]
      : []),
    {
      id: 'inbox-dir',
      setting: 'remote.inbox-dir',
      group: inboxGroup,
      layout: 'custom',
      render: () => <InboxDirRow />,
    },
    {
      id: 'inbox-confirm',
      setting: 'remote.inbox-confirm',
      group: inboxGroup,
      layout: 'custom',
      render: () => <InboxConfirmRow />,
    },
    {
      id: 'inbox-min-free',
      setting: 'remote.inbox-min-free',
      group: inboxGroup,
      layout: 'custom',
      render: () => <InboxMinFreeRow />,
    },
    ...(!dataReadOnly && hasRecentInbox
      ? [
          {
            id: 'inbox-recent',
            setting: 'remote.inbox-recent',
            group: inboxGroup,
            layout: 'custom' as const,
            render: () => <InboxRecentRow />,
          } satisfies RowDef,
        ]
      : []),
    ...danger,
  ]
  return { ...base, rows }
}
