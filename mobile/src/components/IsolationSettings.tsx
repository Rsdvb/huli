import { memo, useMemo, useState } from 'react'
import { Switch, TextInput } from 'react-native'
import { isolationSessions } from '@shared/isolation-connect'
import { useConnected, useMaybeLink, useSessions } from '../host'
import { useTokens } from '../ui/tokens'
import { setPrefs, usePrefs } from '../prefs'
import { ListGroup, ListRow } from '../ui/ListRow'
import { IsolationAccess } from './IsolationAccess'

export const IsolationSettings = memo(function IsolationSettings() {
  const { c } = useTokens()
  const link = useMaybeLink()
  const connected = useConnected() && !!link
  const sessions = useSessions()
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const auto = usePrefs().isolationAutoStart
  const recent = useMemo(
    () =>
      connected
        ? isolationSessions([...sessions.values()].filter((s) => s.origin !== 'subagent'))
        : [],
    [connected, sessions],
  )
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return expanded && term
      ? recent.filter(
          (s) =>
            s.title?.toLowerCase().includes(term) || s.projectPath.toLowerCase().includes(term),
        )
      : recent
  }, [recent, expanded, query])
  const size = 6
  const last = Math.max(0, Math.ceil(filtered.length / size) - 1)
  const current = Math.min(last, page)
  const visible =
    expanded && recent.length > 2
      ? filtered.slice(current * size, (current + 1) * size)
      : recent.slice(0, 2)
  return (
    <ListGroup
      header="隔离环境"
      footer={
        connected
          ? '按对话设置虚拟机内审批和本机访问。新建对话选好虚拟机后，发送前就可以改权限。'
          : '连接电脑后可以管理隔离权限。'
      }
    >
      <ListRow
        title="选中后自动启动"
        subtitle="仅在这台手机新建对话并选择虚拟机时生效"
        trailing={
          <Switch
            accessibilityLabel="选中后自动启动"
            value={auto}
            onValueChange={(isolationAutoStart) => setPrefs({ isolationAutoStart })}
          />
        }
      />
      {connected && !recent.length && (
        <ListRow title="隔离权限" subtitle="暂无已选虚拟机的隔离对话" />
      )}
      {connected && expanded && recent.length > 2 && (
        <TextInput
          value={query}
          accessibilityLabel="搜索隔离对话"
          placeholder="搜索对话或项目路径"
          placeholderTextColor={c.textSecondary}
          style={{ padding: 14, fontSize: 16, color: c.text }}
          onChangeText={(value) => {
            setQuery(value)
            setPage(0)
          }}
        />
      )}
      {connected && expanded && recent.length > 2 && !visible.length && (
        <ListRow title="没有匹配的隔离对话" />
      )}
      {connected &&
        visible.map((s) => {
          const busy = s.status === 'running' || s.status === 'awaiting_permission'
          return (
            <ListRow
              key={s.id}
              title={s.title || '隔离对话'}
              subtitle={busy ? '本轮结束后可修改' : s.projectPath}
              trailing={
                <IsolationAccess sessionId={s.id} choice={s.isolationChoice} disabled={busy} />
              }
            />
          )
        })}
      {connected && expanded && current > 0 && (
        <ListRow action title="上一页" onPress={() => setPage(current - 1)} />
      )}
      {connected && expanded && current < last && (
        <ListRow
          action
          title={'下一页（' + (current + 1) + ' / ' + (last + 1) + '）'}
          onPress={() => setPage(current + 1)}
        />
      )}
      {connected && recent.length > 2 && (
        <ListRow
          action
          title={expanded ? '收起' : '查看全部隔离对话（' + recent.length + '）'}
          onPress={() => {
            setQuery('')
            setPage(0)
            setExpanded(!expanded)
          }}
        />
      )}
    </ListGroup>
  )
})
