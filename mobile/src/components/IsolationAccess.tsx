import { useMemo, useSyncExternalStore } from 'react'
import { Modal, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { controls, type Control } from '@shared/isolation-controls'
import { editor } from '@shared/isolation-editor'
import { canApply, type PanelState } from '@shared/isolation-panel'
import { useLink } from '../host'
import { useSessionTokens } from '../ui/session/palette'

export function IsolationAccess({
  sessionId,
  choice,
  disabled,
}: {
  sessionId?: string
  choice?: unknown
  disabled?: boolean
}) {
  const { c } = useSessionTokens()
  const link = useLink()
  const insets = useSafeAreaInsets()
  const edit = useMemo(
    () =>
      editor(
        (change, inventory) =>
          link.request('sessions.isolationAccess', {
            sessionId,
            choice,
            ...(inventory ? { inventory } : {}),
            change,
          }) as Promise<PanelState>,
      ),
    [link, sessionId, choice],
  )
  const { open, busy, error, data, confirm, loadingList, listError } = useSyncExternalStore(
    edit.subscribe,
    edit.read,
  )
  const loadList = (section: 'programs' | 'targets') =>
    data?.state.pendingLists?.includes(section) && (
      <Pressable
        accessibilityRole="button"
        disabled={!!loadingList}
        onPress={() => void edit.expand(section)}
        style={{ paddingVertical: 10 }}
      >
        <Text style={{ color: c.tint, fontWeight: '600' }}>
          {loadingList === section
            ? '正在读取…'
            : section === 'programs'
              ? '读取软件列表'
              : '读取 SSH 和 Tailscale 设备'}
        </Text>
      </Pressable>
    )
  const rows = data && controls(data.state, data.draft)
  const blocked =
    disabled || !sessionId || typeof choice !== 'string' || !/^cage-[a-f0-9]{24}$/.test(choice)
  const desc = { color: c.textSecondary, fontSize: 13, lineHeight: 19 }
  const line = (item: Control) => (
    <View
      key={item.id}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 16 }}>{item.title}</Text>
        {item.note && (
          <Text style={[desc, item.id === '4' && { color: c.danger }]}>{item.note}</Text>
        )}
      </View>
      <Switch
        accessibilityLabel={item.title}
        disabled={item.disabled}
        value={item.selected}
        onValueChange={() => {
          edit.change(item.next)
          if ((item.id === '16' || item.id === 'all') && item.next.flags & 16 && !item.next.all)
            void edit.expand('programs')
        }}
      />
    </View>
  )
  const pick = (item: Control) => (
    <Pressable
      key={item.id}
      accessibilityRole="radio"
      accessibilityState={{ selected: item.selected, disabled: item.disabled }}
      disabled={item.disabled}
      onPress={() => edit.change(item.next)}
      style={{
        flexGrow: 1,
        borderRadius: 10,
        padding: 12,
        backgroundColor: item.selected ? c.tintSoft : c.fill,
        opacity: item.disabled ? 0.45 : 1,
      }}
    >
      <Text
        style={{ textAlign: 'center', fontWeight: '600', color: item.selected ? c.tint : c.text }}
      >
        {item.title}
      </Text>
    </Pressable>
  )
  const valid = !loadingList && !!data && canApply(data.state, data.draft)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="隔离权限"
        hitSlop={5}
        onPress={edit.open}
        disabled={blocked}
        style={{
          padding: 8,
          borderRadius: 10,
          backgroundColor: c.tintSoft,
          opacity: blocked ? 0.45 : 1,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: '600', color: c.tint }}>隔离权限</Text>
      </Pressable>
      {open && (
        <Modal
          visible={open}
          onRequestClose={edit.close}
          animationType="slide"
          presentationStyle="fullScreen"
        >
          <View
            style={{
              flex: 1,
              backgroundColor: c.bg,
              paddingTop: insets.top + 8,
              paddingBottom: insets.bottom + 8,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 18,
                paddingVertical: 12,
              }}
            >
              <Text style={{ fontWeight: '700', fontSize: 20, color: c.text }}>
                {confirm ? '确认权限变更' : '隔离权限'}
              </Text>
              <Pressable hitSlop={10} onPress={edit.close}>
                <Text style={{ color: c.tint, fontSize: 16 }}>取消</Text>
              </Pressable>
            </View>
            <ScrollView
              key={confirm ? 'review' : 'settings'}
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 18, gap: 8 }}
            >
              {busy && <Text style={desc}>正在与电脑同步…</Text>}
              {!!error && (
                <>
                  <Text style={{ color: c.danger }}>{error}</Text>
                  <Pressable onPress={edit.open}>
                    <Text style={{ color: c.tint, paddingVertical: 10 }}>重新读取</Text>
                  </Pressable>
                </>
              )}
              {data &&
                rows &&
                (confirm ? (
                  rows.summary.map((t, i) => (
                    <Text key={i} style={{ color: c.text, fontSize: 16, lineHeight: 24 }}>
                      {t}
                    </Text>
                  ))
                ) : (
                  <>
                    <Text style={desc}>
                      {data.state.account} · {data.state.project}
                    </Text>
                    {!!rows.collection && <Text style={desc}>{rows.collection}</Text>}
                    <Text style={{ color: c.text, fontWeight: '600' }}>快速设置</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {rows.modes.map(pick)}
                    </View>
                    <Text style={[desc, !!(data.draft.flags & 4) && { color: c.danger }]}>
                      {rows.hostHint}
                    </Text>
                    <Text style={{ color: c.text, fontWeight: '600', marginTop: 10 }}>
                      虚拟机内审批
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {rows.reviews.map(pick)}
                    </View>
                    {data.state.legacy && <Text style={desc}>更新电脑端后可用自动审查。</Text>}
                    <Text style={desc}>{rows.reviewHint}</Text>
                    <Text style={{ color: c.text, fontWeight: '600', marginTop: 10 }}>
                      本机访问
                    </Text>
                    {!!rows.offline && <Text style={desc}>{rows.offline}</Text>}
                    {rows.permissions.slice(1, 3).map(line)}
                    {rows.programs.length > 0 && (
                      <View style={{ backgroundColor: c.surface, borderRadius: 14, padding: 12 }}>
                        {!data.draft.all && <Text style={desc}>{rows.appsHint}</Text>}
                        {!data.draft.all && loadList('programs')}
                        {rows.programs.map(line)}
                      </View>
                    )}
                    {line(rows.permissions[3])}
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: 16 }}>SSH 目标</Text>
                    {rows.targets.map(pick)}
                    {rows.guest && (
                      <TextInput
                        style={{
                          color: c.text,
                          backgroundColor: c.fill,
                          borderRadius: 12,
                          padding: 12,
                        }}
                        placeholderTextColor={c.textSecondary}
                        placeholder="SSH 用户名"
                        autoCapitalize="none"
                        autoCorrect={false}
                        value={data.draft.login ?? ''}
                        onChangeText={(login) => edit.change({ ...data.draft, login })}
                      />
                    )}
                    {loadList('targets')}
                    {rows.targets.length === 1 && !data.state.pendingLists?.includes('targets') && (
                      <Text style={desc}>{rows.sshHint}</Text>
                    )}
                    {!!rows.pending && <Text style={{ color: c.warning }}>{rows.pending}</Text>}
                    {line(rows.permissions[4])}
                    <View style={{ borderTopWidth: 1, borderColor: c.border }}>
                      {line(rows.remember)}
                    </View>
                  </>
                ))}
            </ScrollView>
            {!!listError && (
              <Text style={[desc, { color: c.danger, paddingHorizontal: 18 }]}>{listError}</Text>
            )}
            {!loadingList && !!rows?.blockedReason && (
              <Text
                accessibilityLiveRegion="polite"
                style={[desc, { paddingHorizontal: 18, paddingVertical: 6 }]}
              >
                {rows.blockedReason}
              </Text>
            )}
            {data && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingHorizontal: 18,
                  gap: 16,
                }}
              >
                {confirm && (
                  <Pressable onPress={edit.back}>
                    <Text style={{ color: c.tint, fontSize: 16 }}>返回修改</Text>
                  </Pressable>
                )}
                <Pressable
                  disabled={!valid}
                  onPress={edit.submit}
                  style={{
                    flex: 1,
                    padding: 14,
                    borderRadius: 14,
                    backgroundColor: c.accent,
                    opacity: valid ? 1 : 0.4,
                  }}
                >
                  <Text
                    style={{
                      color: c.onAccent,
                      textAlign: 'center',
                      fontWeight: '700',
                      fontSize: 16,
                    }}
                  >
                    {confirm ? '确认保存' : '检查变更'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </Modal>
      )}
    </>
  )
}
