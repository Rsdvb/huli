import { AddWorkspaceButton, HostWorkspacesCard } from './host-workspaces'
// Huli: the rows of Settings › 远程与电脑 that were Settings › Computers: the computers this one
// connects to, the account's computers it may add, the relay nodes it uses for them and the SSH
// daemons' updates; in a browser, the computer that served the page.
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { hostDisplayName } from '@shared/remote/hosts'
import { useCloudOff } from '@renderer/lib/cloud'
import { isHosted, isRelayPage } from '@renderer/lib/platform'
import { useSettingsStore } from '@renderer/stores/settings'
import { loadHosts, useHostsStore } from '@renderer/stores/hosts'
import { useWebHostStore } from '@renderer/stores/web-host'
import { useViewStore } from '@renderer/stores/view'
import { GroupNote } from './rows'
import { hostLine, mainRelayOrigin, platformName, webHostLine } from './host-text'
import {
  AccountComputerRow,
  AccountHostRow,
  AccountHostsActions,
  AccountHostsState,
} from './host-account'
import { useDiscoveredHosts } from './use-discovered'
import {
  AddHostButton,
  AutoUpdateSshDaemonsSwitch,
  HostRow,
  HostsLoading,
  HostsNote,
  NoComputers,
  ThisComputerNameChoice,
  OtherAccountHosts,
  SelfRow,
} from './hosts-section'
import { openHostPage } from './remote-places'
import { ClientRelayNodesSummary } from './client-relay-nodes'
import type { GroupDef, RowDef } from './model'
import { BrowserNameField, ForgetHost, AddWebHost, WebHostRow } from './web-host-section'

function group(id: string, label: string, extra?: Omit<GroupDef, 'id' | 'label'>): GroupDef {
  return { id, label, ...extra }
}

/** In a browser: the computer that served the page, this browser's name there, and others. */
export function useWebHostRows(): RowDef[] {
  const { t } = useTranslation('settings')
  const host = useWebHostStore((s) => s.host)
  const relayNodes = useWebHostStore((s) => s.relayNodes)
  const setRelayPreference = useWebHostStore((s) => s.setRelayPreference)
  const measureRelays = useWebHostStore((s) => s.measureRelays)
  const name = host?.name ?? ''
  const online = host?.connection.state === 'online'
  const showRelayNodes = isHosted && relayNodes !== null && relayNodes.official.length > 0
  const relayNodesGroup = showRelayNodes
    ? group('relay-nodes', t('hosts.relayNodes.group'), {
        note: <GroupNote>{t('hosts.relayNodes.note')}</GroupNote>,
      })
    : null
  return [
    {
      id: 'hosts',
      setting: 'hosts.hosts',
      description: t('pages.hostsWeb'),
      searchOnly: true,
      render: () => null,
    },
    {
      id: 'host',
      setting: 'hosts.web-host',
      item: {
        name: name || t('sections.hosts'),
        ...(host ? { description: webHostLine(t, host) } : {}),
      },
      group: group('host', t('sections.hosts'), { unlabeled: true }),
      layout: 'custom',
      render: () => (host ? <WebHostRow host={host} /> : <HostsLoading />),
    },
    ...(showRelayNodes && relayNodesGroup
      ? ([
          {
            id: 'relay-nodes',
            setting: 'hosts.relay-nodes',
            group: relayNodesGroup,
            layout: 'custom' as const,
            render: () => (
              <ClientRelayNodesSummary
                nodes={relayNodes}
                onSelect={(next) => {
                  setRelayPreference?.(next)
                }}
                onMeasure={measureRelays ?? undefined}
              />
            ),
          },
        ] satisfies RowDef[])
      : []),
    {
      id: 'device-name',
      setting: 'hosts.device-name',
      description: online
        ? t('hosts.web.nameDescription', { name })
        : t('hosts.web.nameOffline', { name }),
      group: group('self', t('hosts.web.self', { name })),
      render: () => <BrowserNameField />,
    },
    {
      id: 'forget',
      setting: 'hosts.forget',
      params: { name },
      group: group('forget', t('hosts.web.forget.name', { name }), { unlabeled: true }),
      render: () => <ForgetHost />,
    },
    ...(isHosted || isRelayPage
      ? ([
          {
            id: 'others',
            setting: 'hosts.others',
            group: group('others', t('hosts.web.others.name')),
            layout: 'custom' as const,
            render: () => <AddWebHost />,
          },
        ] satisfies RowDef[])
      : []),
  ]
}

/** What the computers part of 远程与电脑 adds to the page, by where each goes. */
export interface ComputerRows {
  /** This computer, first in the section, which renames it as remote.name does. */
  self: RowDef | null
  /** The computers this one connects to and the account's it may add. */
  computers: RowDef[]
  /** The relay nodes it uses for them and the SSH daemons' updates, among the advanced groups. */
  advanced: RowDef[]
}

/** The computers part of 远程与电脑, read only while the section shows. */
export function useComputerRows(): ComputerRows {
  const { t } = useTranslation('settings')
  const workspaceCount = useSettingsStore((s) => s.settings.hostWorkspaces.length)
  const active = useViewStore((s) => s.settings.open && s.settings.section === 'remote')
  const status = useHostsStore((s) => s.status)
  const relayPreference = useSettingsStore((s) => s.settings.remote.relayPreference)
  const discovered = useDiscoveredHosts(active)
  const cloudOff = useCloudOff()
  const ownRelayActive = useSettingsStore(
    (s) => s.settings.remote.ownRelayEnabled && s.settings.remote.ownRelay !== null,
  )
  // 仅在切到电脑设置页时读取主机列表与发现列表，避免打开设置即触发系统硬件探测。
  useEffect(() => {
    if (!active) return
    void loadHosts()
  }, [active])
  const hosts = status?.hosts
  const hasSshHosts = (hosts ?? []).some((host) => Boolean(host.ssh))
  const list = group('computers', t('remote.groups.computers'), {
    count: hosts && hosts.length > 0 ? hosts.length : undefined,
    description: t('remote.groups.computersNote'),
    actions: <AddHostButton />,
    note: <HostsNote />,
  })
  const rows: RowDef[] = [
    {
      id: 'hosts',
      setting: 'hosts.hosts',
      searchOnly: true,
      render: () => null,
    },
    {
      id: 'add-host',
      setting: 'hosts.add-host',
      searchOnly: true,
      render: () => null,
    },
    ...(hosts ?? []).map((host): RowDef => ({
      id: host.id,
      setting: 'hosts.hosts',
      item: {
        name: hostDisplayName(host),
        description: hostLine(t, host, mainRelayOrigin(status?.relayNodes), status?.relayNodes),
      },
      group: list,
      layout: 'custom',
      render: () => <HostRow host={host} />,
      open: () => openHostPage(host.id),
    })),
  ]
  if (hosts && hosts.length === 0) {
    rows.push({
      id: 'hosts-none',
      setting: 'hosts.hosts',
      group: list,
      layout: 'custom',
      render: () => <NoComputers />,
    })
  }
  const folded = status?.otherAccount ?? 0
  if (folded > 0) {
    rows.push({
      id: 'hosts-other-account',
      setting: 'hosts.hosts',
      group: list,
      layout: 'custom',
      render: () => <OtherAccountHosts count={folded} />,
    })
  }
  if (status && hosts === null) {
    rows.push({
      id: 'hosts-loading',
      setting: 'hosts.hosts',
      group: list,
      layout: 'custom',
      render: () => <HostsLoading />,
    })
  }
  const found = discovered?.state === 'ok' ? discovered.hosts : []
  const computers = discovered?.state === 'ok' ? (discovered.computers ?? []) : []
  const accountTotal = found.length + computers.length
  const account = group('account-hosts', t('hosts.account.group'), {
    count: accountTotal > 0 ? accountTotal : undefined,
    actions: <AccountHostsActions signedOut={discovered?.state === 'signed_out'} />,
    note: <GroupNote>{t('hosts.account.note')}</GroupNote>,
  })
  // Placed directly below connected computers so 1-click discovery (account or own relay) is never buried.
  if (!cloudOff || ownRelayActive) {
    rows.push(
      {
        id: 'account-hosts',
        setting: 'hosts.account-hosts',
        group: account,
        layout: 'custom',
        searchOnly: accountTotal > 0,
        render: () => <AccountHostsState discovered={discovered} />,
      },
      ...found.map((host): RowDef => ({
        id: `account-${host.relayId}`,
        setting: 'hosts.account-hosts',
        item: { name: host.name, description: platformName(host.platform) },
        group: account,
        layout: 'custom',
        render: () => <AccountHostRow host={host} />,
      })),
      ...computers.map((computer): RowDef => ({
        id: `account-${computer.state}-${computer.name}`,
        setting: 'hosts.account-hosts',
        item: {
          name: computer.name,
          description: t(
            computer.state === 'added'
              ? 'hosts.account.computer.added'
              : computer.state === 'remote_off'
                ? 'hosts.account.computer.remoteOff'
                : 'hosts.state.offline',
          ),
        },
        group: account,
        layout: 'custom',
        render: () => <AccountComputerRow computer={computer} />,
      })),
    )
  }
  const advanced: RowDef[] = []
  const relayNodes = status?.relayNodes
  if (!cloudOff && relayNodes && relayNodes.official.length > 0) {
    const relayNodesGroup = group(
      'relay-nodes',
      t('remote.advanced', { name: t('hosts.relayNodes.group') }),
    )
    advanced.push({
      id: 'relay-nodes',
      setting: 'hosts.relay-nodes',
      group: relayNodesGroup,
      layout: 'custom',
      render: () => (
        <ClientRelayNodesSummary
          nodes={relayNodes}
          preference={relayPreference}
          onSelect={async (next) => {
            await window.kettu.settings.update({ remote: { relayPreference: next } })
          }}
          onMeasure={() => window.kettu.hosts.measureRelays()}
        />
      ),
    })
  }
  // Only render the SSH daemon auto-update switch when at least one SSH host exists.
  if (hasSshHosts) {
    const sshUpdates = group(
      'ssh-updates',
      t('remote.advanced', { name: t('hosts.sshUpdates.group') }),
    )
    advanced.push({
      id: 'auto-update-ssh-daemons',
      setting: 'hosts.auto-update-ssh-daemons',
      group: sshUpdates,
      render: () => <AutoUpdateSshDaemonsSwitch label={t('hosts.sshUpdates.autoUpdate.name')} />,
    })
  }
  const workspacesGroup = group('workspaces', t('hosts.workspaces.group'), {
    count: workspaceCount > 0 ? workspaceCount : undefined,
    actions: <AddWorkspaceButton />,
    note: <GroupNote>{t('hosts.workspaces.note')}</GroupNote>,
  })
  rows.push({
    id: 'workspaces',
    setting: 'hosts.workspaces',
    group: workspacesGroup,
    layout: 'custom',
    render: () => <HostWorkspacesCard />,
  })
  rows.push({
    id: 'this-computer-name',
    setting: 'hosts.this-computer-name',
    group: group('naming', t('hosts.naming.group')),
    render: () => <ThisComputerNameChoice label={t('hosts.naming.name')} />,
  })
  const self: RowDef | null = {
    id: 'this-computer',
    setting: 'hosts.this-computer',
    item: {
      name: status?.self.name ?? t('hosts.self.label'),
      description: [
        t('hosts.self.label'),
        status?.self.systemName && status.self.systemName !== status.self.name
          ? status.self.systemName
          : null,
        status?.self.version ? t('hosts.version', { version: status.self.version }) : null,
      ]
        .filter((part): part is string => !!part)
        .join(' \u00b7 '),
    },
    layout: 'custom',
    render: () => (status ? <SelfRow self={status.self} /> : <HostsLoading />),
  }
  return { self, computers: rows, advanced }
}
