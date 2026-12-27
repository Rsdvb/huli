import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, Shield, TriangleAlert } from 'lucide-react-native'
import { controls, type Control } from '@shared/isolation-controls'
import { editor } from '@shared/isolation-editor'
import { canApply, type PanelList, type PanelState } from '@shared/isolation-panel'
import { useLink } from '../host'
import { ListGroup, ListRow } from '../ui/ListRow'
import { FONT_SCALE, radius, space, type as typeScale } from '../ui/tokens'
import { useSessionTokens } from '../ui/session/palette'

/** One of three, with what the chosen one means under it. */
function Choice(props: {
  label: string
  items: Control[]
  hint: string
  danger?: boolean
  onPick: (item: Control) => void
}) {
  const { c } = useSessionTokens()
  return (
    <View style={styles.block}>
      <Text
        accessibilityRole="header"
        style={[typeScale.headline, styles.label, { color: c.textSecondary }]}
      >
        {props.label}
      </Text>
      <View accessibilityRole="radiogroup" style={[styles.track, { backgroundColor: c.fill }]}>
        {props.items.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: item.selected, disabled: !!item.disabled }}
            disabled={item.disabled}
            onPress={() => props.onPick(item)}
            style={[
              styles.segment,
              item.selected && { backgroundColor: c.surfaceRaised, borderColor: c.border },
              item.disabled && styles.off,
            ]}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={FONT_SCALE.dense}
              style={[
                typeScale.subhead,
                {
                  color: item.selected ? c.text : c.textSecondary,
                  fontWeight: item.selected ? '600' : '500',
                },
              ]}
            >
              {item.title}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text
        style={[
          typeScale.footnote,
          styles.label,
          { color: props.danger ? c.danger : c.textSecondary },
        ]}
      >
        {props.hint}
      </Text>
    </View>
  )
}

function Note({ tone, children }: { tone: 'warning' | 'danger' | 'quiet'; children: ReactNode }) {
  const { c, s } = useSessionTokens()
  const color = tone === 'danger' ? c.danger : tone === 'warning' ? c.warning : c.textSecondary
  const fill = tone === 'danger' ? s.dangerSoft : tone === 'warning' ? s.warningSoft : c.fill
  return (
    <View style={[styles.note, { backgroundColor: fill }]}>
      {tone !== 'quiet' && <TriangleAlert size={16} color={color} strokeWidth={1.9} />}
      <Text style={[typeScale.footnote, styles.grow, { color }]}>{children}</Text>
    </View>
  )
}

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
  const view = data && controls(data.state, data.draft)
  const blocked =
    disabled || !sessionId || typeof choice !== 'string' || !/^cage-[a-f0-9]{24}$/.test(choice)
  const pick = (item: Control) => edit.change(item.next)
  const waiting = (section: PanelList) => !!data?.state.pendingLists?.includes(section)
  const load = (section: PanelList) => (
    <ListRow
      key={'load-' + section}
      action
      title={
        loadingList === section
          ? '正在读取…'
          : section === 'programs'
            ? '读取软件列表'
            : '读取 SSH 和 Tailscale 设备'
      }
      disabled={!!loadingList || busy}
      onPress={() => void edit.expand(section)}
    />
  )
  const toggle = (item: Control) => (
    <ListRow
      key={item.id}
      title={item.title}
      subtitle={item.note}
      trailing={
        <Switch
          accessibilityLabel={item.title}
          disabled={item.disabled || busy}
          value={item.selected}
          onValueChange={() => {
            pick(item)
            if ((item.id === '16' || item.id === 'all') && item.next.flags & 16 && !item.next.all)
              void edit.expand('programs')
          }}
        />
      }
    />
  )
  const valid = !busy && !loadingList && !!data && canApply(data.state, data.draft)
  const lines = view && [
    ...view.review.added.map((name) => ({ name, value: '新增' })),
    ...view.review.removed.map((name) => ({ name, value: '移除' })),
    ...view.review.kept.map((name) => ({ name, value: '不变' })),
  ]
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="隔离权限"
        accessibilityState={{ disabled: !!blocked }}
        hitSlop={8}
        onPress={edit.open}
        disabled={blocked}
        style={({ pressed }) => [
          styles.open,
          { backgroundColor: pressed ? c.fillStrong : c.fill },
          blocked && styles.off,
        ]}
      >
        <Shield size={15} color={c.text} strokeWidth={1.9} />
        <Text
          maxFontSizeMultiplier={FONT_SCALE.dense}
          style={[typeScale.subhead, { color: c.text }]}
        >
          隔离权限
        </Text>
      </Pressable>
      {open && (
        <Modal
          visible={open}
          onRequestClose={confirm ? edit.back : edit.close}
          animationType="slide"
          presentationStyle="fullScreen"
        >
          <View
            style={[
              styles.grow,
              {
                backgroundColor: c.bg,
                paddingTop: insets.top,
                paddingBottom: insets.bottom + space.sm,
              },
            ]}
          >
            <View style={styles.head}>
              <View style={styles.grow}>
                <Text style={[typeScale.title, { color: c.text }]}>
                  {confirm ? '确认权限变更' : '隔离权限'}
                </Text>
                {data && (
                  <Text numberOfLines={1} style={[typeScale.footnote, { color: c.textSecondary }]}>
                    {data.state.account} · {data.state.project}
                  </Text>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={12}
                onPress={confirm ? edit.back : edit.close}
              >
                <Text style={[typeScale.body, { color: c.tint }]}>
                  {confirm ? '返回修改' : '取消'}
                </Text>
              </Pressable>
            </View>
            <ScrollView
              key={confirm ? 'review' : 'settings'}
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.body}
            >
              {busy && !data && <ActivityIndicator color={c.textSecondary} />}
              {!!error && (
                <>
                  <Note tone="danger">{error}</Note>
                  <ListGroup>
                    <ListRow action title="重新读取" onPress={edit.open} />
                  </ListGroup>
                </>
              )}
              {data && view && confirm && (
                <>
                  <ListGroup>
                    {lines?.map(({ name, value }) => (
                      <ListRow key={value + name} title={name} value={value} />
                    ))}
                    <ListRow title="有效期" subtitle={view.review.lasts} />
                  </ListGroup>
                  {!!view.review.warning && <Note tone="danger">{view.review.warning}</Note>}
                  {!!view.collection && <Note tone="quiet">{view.collection}</Note>}
                </>
              )}
              {data && view && !confirm && (
                <>
                  {!!view.damaged && <Note tone="warning">{view.damaged}</Note>}
                  <Choice
                    label="访问这台电脑"
                    items={view.modes}
                    hint={view.modeHint}
                    danger={view.mode === 'full'}
                    onPick={pick}
                  />
                  <ListGroup>
                    {toggle(view.browser)}
                    {toggle(view.apps)}
                  </ListGroup>
                  {view.programs.length > 0 && (
                    <ListGroup footer={data.draft.all ? undefined : view.appsHint}>
                      {view.programs.map(toggle)}
                      {!data.draft.all && waiting('programs') && load('programs')}
                    </ListGroup>
                  )}
                  {!!view.offline && <Note tone="warning">{view.offline}</Note>}
                  <Choice
                    label="虚拟机里的操作"
                    items={view.reviews}
                    hint={view.reviewHint}
                    onPick={pick}
                  />
                  <ListGroup
                    header="远程连接"
                    footer={
                      view.targets.length === 1 && !waiting('targets') ? view.sshHint : undefined
                    }
                  >
                    {view.targets.map((item) => (
                      <ListRow
                        key={'target-' + item.id}
                        title={item.title}
                        disabled={busy}
                        onPress={() => pick(item)}
                        trailing={
                          item.selected ? (
                            <Check
                              accessibilityLabel="已选"
                              size={18}
                              color={c.tint}
                              strokeWidth={2.2}
                            />
                          ) : undefined
                        }
                      />
                    ))}
                    {waiting('targets') && load('targets')}
                    {view.guest && (
                      <TextInput
                        style={[typeScale.body, styles.input, { color: c.text }]}
                        accessibilityLabel="SSH 用户名"
                        placeholderTextColor={c.textTertiary}
                        placeholder="SSH 用户名"
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!busy}
                        value={data.draft.login ?? ''}
                        onChangeText={(login) => edit.change({ ...data.draft, login })}
                      />
                    )}
                    {!!data.draft.target && toggle(view.ssh)}
                  </ListGroup>
                  {!!view.pending && <Note tone="warning">{view.pending}</Note>}
                  <ListGroup>{toggle(view.remember)}</ListGroup>
                  {view.granted && (
                    <ListGroup>
                      <ListRow
                        destructive
                        title="全部撤销"
                        disabled={busy || !!loadingList}
                        onPress={() => {
                          edit.change(view.revoke)
                          void edit.submit()
                        }}
                      />
                    </ListGroup>
                  )}
                  {!!view.collection && <Note tone="quiet">{view.collection}</Note>}
                </>
              )}
            </ScrollView>
            {data && (
              <View style={styles.foot}>
                {(!!listError || (!loadingList && !!view?.blockedReason)) && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={[typeScale.footnote, { color: listError ? c.danger : c.warning }]}
                  >
                    {listError || view?.blockedReason}
                  </Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !valid, busy }}
                  disabled={!valid}
                  onPress={edit.submit}
                  style={[styles.save, { backgroundColor: c.accent }, !valid && styles.off]}
                >
                  <Text style={[typeScale.headline, { color: c.onAccent }]}>
                    {busy
                      ? '正在保存…'
                      : confirm
                        ? '确认授权'
                        : view?.needsReview
                          ? '下一步'
                          : '保存'}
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

const styles = StyleSheet.create({
  grow: { flex: 1 },
  off: { opacity: 0.4 },
  open: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingHorizontal: space.lg + space.xs,
    paddingVertical: space.md,
  },
  body: { padding: space.lg, gap: space.xl },
  block: { gap: space.sm },
  label: { marginHorizontal: space.lg },
  track: { flexDirection: 'row', borderRadius: radius.md, padding: 3 },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: space.xs,
    borderRadius: radius.md - 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  note: {
    flexDirection: 'row',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md - 2,
  },
  input: { minHeight: 52, paddingHorizontal: space.lg, paddingVertical: space.md },
  foot: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  save: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
})
