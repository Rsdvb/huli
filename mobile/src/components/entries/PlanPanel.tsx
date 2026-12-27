// Huli: what the plan's pill opens: how far the plan is, a bar with a part per step, and the steps
// down one line, as the desktop's trail has them. Several steps may be worked on at once, so the
// head counts them and none of the marks turns: the pill's ring is the one thing that moves.

import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { MenuPage } from '../../ui/session/Popover'
import { copyText } from '../../ui/session/feedback'
import { G, Icon } from '../../ui/session/icons'
import { useSessionTokens } from '../../ui/session/palette'
import { foldedSteps, planCounts, planText, type PlanItems } from '../../ui/session/plan'

// Past this many steps a part each is too thin to tell apart, so the bar joins them.
const MAX_PARTS = 16

type StepState = 'done' | 'doing' | 'todo'

const STATE_WORD: Record<StepState, string> = {
  done: '已完成',
  doing: '正在做',
  todo: '未开始',
}

/** A step's state; one left in progress by a turn that ended is not being worked on any more. */
function stateOf(status: PlanItems[number]['status'], running: boolean): StepState {
  if (status === 'completed') return 'done'
  return status === 'in_progress' && running ? 'doing' : 'todo'
}

function PlanBar(props: { states: readonly StepState[] }) {
  const { c } = useSessionTokens()
  const color = { done: c.success, doing: c.tint, todo: c.fillStrong }
  const { states } = props
  const parts: { state: StepState; size: number }[] =
    states.length <= MAX_PARTS
      ? states.map((state) => ({ state, size: 1 }))
      : (['done', 'doing', 'todo'] as const)
          .map((state) => ({ state, size: states.filter((s) => s === state).length }))
          .filter((part) => part.size > 0)
  return (
    <View style={styles.bar}>
      {parts.map((part, i) => (
        <View
          key={i}
          style={[styles.part, { flex: part.size, backgroundColor: color[part.state] }]}
        />
      ))}
    </View>
  )
}

function StepDot(props: { state: StepState }) {
  const { c, s } = useSessionTokens()
  switch (props.state) {
    case 'done':
      return (
        <View style={[styles.dot, { backgroundColor: s.successSoft }]}>
          <Icon icon={G.check} size={10} color={c.success} weight="bold" />
        </View>
      )
    case 'doing':
      return (
        <View style={[styles.dot, { backgroundColor: c.tintSoft }]}>
          <View style={[styles.core, { backgroundColor: c.tint }]} />
        </View>
      )
    case 'todo':
      return (
        <View style={styles.dot}>
          <View style={[styles.hollow, { borderColor: c.textTertiary }]} />
        </View>
      )
  }
}

function PlanPanel(props: { items: PlanItems; running: boolean }) {
  const { c } = useSessionTokens()
  const { items, running } = props
  const [copied, setCopied] = useState(false)
  const [unfolded, setUnfolded] = useState(false)
  const states = items.map((item) => stateOf(item.status, running))
  const { done, doing } = planCounts(items)
  const folded = foldedSteps(items)
  const from = unfolded ? 0 : folded
  const copy = () =>
    void copyText(planText(items), null).then((ok) => {
      if (!ok) return
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    })
  return (
    <View style={styles.panel}>
      <View style={styles.head}>
        <View style={styles.words}>
          <Text style={[styles.title, { color: c.text }]}>任务进度</Text>
          <Text style={[styles.count, { color: c.textSecondary }]}>
            已完成 {done}/{items.length}
            {running && doing > 1 ? ` · ${doing} 项同时进行` : ''}
          </Text>
        </View>
        <Pressable
          onPress={copy}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={copied ? '已复制计划' : '复制计划'}
          style={({ pressed }) => [
            styles.copy,
            { backgroundColor: pressed ? c.fillStrong : c.fill },
          ]}
        >
          <Icon
            icon={copied ? G.copied : G.copy}
            size={14}
            color={copied ? c.success : c.textSecondary}
          />
        </Pressable>
      </View>
      <PlanBar states={states} />
      <View>
        {folded > 0 && (
          <Pressable
            onPress={() => setUnfolded((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: unfolded }}
            style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={styles.dot}>
              <Icon
                icon={unfolded ? G.down : G.right}
                size={11}
                color={c.textTertiary}
                weight="semibold"
              />
            </View>
            <Text style={[styles.foldText, { color: c.textSecondary }]}>
              {unfolded ? '收起已完成的步骤' : `前 ${folded} 步已完成`}
            </Text>
          </Pressable>
        )}
        {items.slice(from).map((item, i) => {
          const at = from + i
          const state = states[at]!
          const last = at === items.length - 1
          return (
            <View
              key={at}
              style={styles.step}
              accessible
              accessibilityLabel={`第 ${at + 1} 步，${STATE_WORD[state]}，${item.content}`}
            >
              <View style={styles.rail}>
                <StepDot state={state} />
                {!last && <View style={[styles.line, { backgroundColor: c.borderStrong }]} />}
              </View>
              <Text
                style={[
                  styles.text,
                  !last && styles.gap,
                  state === 'doing' && styles.current,
                  {
                    color:
                      state === 'doing'
                        ? c.text
                        : state === 'todo'
                          ? c.textSecondary
                          : c.textTertiary,
                  },
                ]}
              >
                {item.content}
              </Text>
            </View>
          )
        })}
      </View>
    </View>
  )
}

/** The pill's menu: the plan's progress and steps, with a button that copies them. */
export function planPage(items: PlanItems | null, running: boolean): MenuPage | null {
  if (!items) return null
  return {
    entries: [{ kind: 'custom', key: 'plan', node: <PlanPanel items={items} running={running} /> }],
  }
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  count: { fontSize: 13, lineHeight: 18, marginTop: 1, fontVariant: ['tabular-nums'] },
  copy: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  bar: { flexDirection: 'row', gap: 4 },
  part: { height: 4, borderRadius: 2 },
  step: { flexDirection: 'row', gap: 12 },
  rail: { width: 20, alignItems: 'center' },
  dot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  core: { width: 8, height: 8, borderRadius: 4 },
  hollow: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
  line: { flex: 1, width: 1.5, borderRadius: 1, marginVertical: 3 },
  text: { flex: 1, fontSize: 15, lineHeight: 20 },
  gap: { paddingBottom: 14 },
  current: { fontWeight: '600' },
  fold: { flexDirection: 'row', gap: 12, paddingBottom: 14 },
  foldText: { flex: 1, fontSize: 14, lineHeight: 20 },
})
