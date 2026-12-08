// An agent's interactive card (render_ui). A blocking one that waits is answered from the phone
// when its form is one the phone can draw: text, notes, values, and inputs (text, numbers,
// switches, choices, dates as text). A card with parts the phone cannot draw (a page of its own,
// a table to pick rows from) says to answer it on the computer, and can still be skipped. A passive
// card leaves its title in the thread; it is used on the computer.

import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import {
  evalGenUiCondition,
  interpolateGenUiText,
  type GenUiButtonNode,
  type GenUiNode,
  type GenUiOption,
  type GenUiState,
  type GenUiValue,
} from '@shared/genui'
import type { ThreadEntry } from '@shared/thread'
import { call } from '../../git'
import { useLink } from '../../host'
import { haptic } from '../../ui/session/feedback'
import { G, type IconSpec } from '../../ui/session/icons'
import { useSessionTokens } from '../../ui/session/palette'
import { type Place } from './AccessEntries'
import { AskCard, kit, QuietLine, useSender, WaitingLine, type CardAction } from './kit'

type Entry = Extract<ThreadEntry, { kind: 'genui' }>

const CARD: IconSpec = G.sliders

export function genuiWaits(entry: Entry): boolean {
  return entry.interaction === 'blocking' && entry.status === 'waiting'
}

/** Nodes that only show something and that the phone leaves to the computer. */
const SHOWN_ON_COMPUTER = new Set<GenUiNode['type']>(['chart', 'metric', 'progress', 'table'])

/** Whether the phone can draw every input of the card, so its answer is the whole of it. */
export function phoneDraws(entry: Pick<Entry, 'mode' | 'spec'>): boolean {
  if (entry.mode !== 'spec' || !entry.spec) return false
  const ok = (node: GenUiNode): boolean => {
    switch (node.type) {
      case 'stack':
      case 'grid':
      case 'section':
        return node.children.every(ok)
      case 'tabs':
        return node.tabs.every((tab) => tab.children.every(ok))
      case 'table':
        return (node.selectable ?? 'none') === 'none'
      default:
        return true
    }
  }
  return entry.spec.body.every(ok)
}

/** The card's answer buttons: its footer's, else its body's, else one Submit. */
function submitButtons(entry: Entry): GenUiButtonNode[] {
  const found: GenUiButtonNode[] = [...(entry.spec?.footer?.actions ?? [])]
  if (found.length === 0) {
    const walk = (nodes: readonly GenUiNode[]): void => {
      for (const node of nodes) {
        if (node.type === 'button') found.push(node)
        else if ('children' in node) walk(node.children)
        else if (node.type === 'tabs') for (const tab of node.tabs) walk(tab.children)
      }
    }
    walk(entry.spec?.body ?? [])
  }
  const submits = found.filter((b) => (b.behavior ?? 'submit') === 'submit')
  return submits.length > 0 ? submits : [{ type: 'button', actionId: 'submit', label: '提交' }]
}

function Field(props: { label?: string; children: ReactNode }) {
  const { c } = useSessionTokens()
  return (
    <View style={kit.section}>
      {props.label ? (
        <Text style={[kit.label, { color: c.textSecondary }]}>{props.label}</Text>
      ) : null}
      {props.children}
    </View>
  )
}

function Options(props: {
  options: GenUiOption[]
  picked: string[]
  multiple: boolean
  onChange(next: string[]): void
}) {
  const { c, s } = useSessionTokens()
  return (
    <View style={kit.chips}>
      {props.options.map((option) => {
        const on = props.picked.includes(option.value)
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              haptic.pick()
              props.onChange(
                props.multiple
                  ? on
                    ? props.picked.filter((v) => v !== option.value)
                    : [...props.picked, option.value]
                  : [option.value],
              )
            }}
            accessibilityRole={props.multiple ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: on }}
            style={[
              kit.chip,
              {
                borderColor: on ? c.accent : c.border,
                backgroundColor: on ? s.accentSoft : c.fill,
              },
            ]}
          >
            <Text style={[kit.chipText, { color: on ? c.accent : c.text }]}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function NumberField(props: {
  value: GenUiValue | undefined
  placeholder?: string
  onChange(value: number | null): void
}) {
  const { c } = useSessionTokens()
  const [text, setText] = useState(typeof props.value === 'number' ? String(props.value) : '')
  return (
    <TextInput
      value={text}
      onChangeText={(next) => {
        setText(next)
        const number = Number(next)
        props.onChange(next.trim() === '' || !Number.isFinite(number) ? null : number)
      }}
      keyboardType="decimal-pad"
      placeholder={props.placeholder}
      placeholderTextColor={c.textTertiary}
      style={[kit.field, { color: c.text, borderColor: c.border, backgroundColor: c.fill }]}
    />
  )
}

/** One node of the form; null for what the phone leaves to the computer. */
function Node(props: {
  node: GenUiNode
  state: GenUiState
  set(key: string, value: GenUiValue): void
}): ReactNode {
  const { node, state, set } = props
  const { c } = useSessionTokens()
  if (!evalGenUiCondition(node.visibleWhen, state)) return null
  const text = (template: string) => interpolateGenUiText(template, state)
  const input = [kit.field, { color: c.text, borderColor: c.border, backgroundColor: c.fill }]
  const children = (nodes: readonly GenUiNode[]) =>
    nodes.map((child, i) => <Node key={child.id ?? i} node={child} state={state} set={set} />)
  switch (node.type) {
    case 'stack':
    case 'grid':
      return <View style={styles.group}>{children(node.children)}</View>
    case 'section':
      return (
        <Field label={text(node.title)}>
          {node.subtitle ? (
            <Text style={[kit.hint, { color: c.textTertiary }]}>{text(node.subtitle)}</Text>
          ) : null}
          {children(node.children)}
        </Field>
      )
    case 'tabs':
      return (
        <View style={styles.group}>
          {node.tabs.map((tab) => (
            <Field key={tab.id} label={tab.label}>
              {children(tab.children)}
            </Field>
          ))}
        </View>
      )
    case 'divider':
      return <View style={[styles.divider, { backgroundColor: c.border }]} />
    case 'text':
      return <Text style={[styles.text, { color: c.text }]}>{text(node.content)}</Text>
    case 'callout':
      return (
        <View style={[kit.block, { borderColor: c.border, backgroundColor: c.fill }]}>
          {node.title ? (
            <Text style={[kit.label, { color: c.text }]}>{text(node.title)}</Text>
          ) : null}
          <Text style={[styles.text, { color: c.textSecondary }]}>{text(node.content)}</Text>
        </View>
      )
    case 'badge':
      return <Text style={[kit.hint, { color: c.textSecondary }]}>{text(node.text)}</Text>
    case 'kv':
      return (
        <View style={styles.group}>
          {node.items.map((item, i) => (
            <Text key={i} style={[styles.text, { color: c.textSecondary }]}>
              {text(item.label)}：
              <Text style={{ color: c.text }}>
                {item.value !== undefined ? text(String(item.value)) : '—'}
              </Text>
            </Text>
          ))}
        </View>
      )
    case 'text_input':
    case 'date_picker':
      return (
        <Field label={text(node.label)}>
          <TextInput
            value={typeof state[node.bind] === 'string' ? (state[node.bind] as string) : ''}
            onChangeText={(next) => set(node.bind, next)}
            placeholder={node.type === 'date_picker' ? 'YYYY-MM-DD' : node.placeholder}
            placeholderTextColor={c.textTertiary}
            multiline={node.type === 'text_input' && node.multiline === true}
            {...(node.type === 'text_input' && node.multiline === true
              ? {}
              : { returnKeyType: 'done', submitBehavior: 'blurAndSubmit' })}
            style={input}
          />
        </Field>
      )
    case 'number_input':
    case 'slider':
      return (
        <Field
          label={`${text(node.label)}${node.unit ? `（${node.unit}）` : ''}${
            node.min !== undefined && node.max !== undefined ? ` ${node.min}–${node.max}` : ''
          }`}
        >
          <NumberField
            value={state[node.bind]}
            {...(node.type === 'number_input' && node.placeholder
              ? { placeholder: node.placeholder }
              : {})}
            onChange={(value) => set(node.bind, value)}
          />
        </Field>
      )
    case 'switch':
      return (
        <View style={styles.switchRow}>
          <Text style={[styles.text, { color: c.text, flex: 1 }]}>{text(node.label)}</Text>
          <Switch
            value={state[node.bind] === true}
            onValueChange={(on) => set(node.bind, on)}
            trackColor={{ true: c.accent, false: c.fillStrong }}
            accessibilityLabel={node.label}
          />
        </View>
      )
    case 'segmented':
    case 'select':
    case 'radio_group':
      return (
        <Field {...(node.label ? { label: text(node.label) } : {})}>
          <Options
            options={node.options}
            picked={typeof state[node.bind] === 'string' ? [state[node.bind] as string] : []}
            multiple={false}
            onChange={(next) => set(node.bind, next[0] ?? null)}
          />
        </Field>
      )
    case 'checkbox_group':
      return (
        <Field {...(node.label ? { label: text(node.label) } : {})}>
          <Options
            options={node.options}
            picked={Array.isArray(state[node.bind]) ? (state[node.bind] as string[]) : []}
            multiple
            onChange={(next) => set(node.bind, next)}
          />
        </Field>
      )
    case 'button':
      // The card's own buttons answer it.
      return null
    default:
      if (SHOWN_ON_COMPUTER.has(node.type)) {
        return (
          <Text style={[kit.hint, { color: c.textTertiary }]}>（图表或表格请在电脑上查看）</Text>
        )
      }
      return null
  }
}

export function GenUiEntry(props: { entry: Entry; sessionId: string; place: Place }) {
  const { entry, sessionId } = props
  const link = useLink()
  const sender = useSender(entry.id)
  const { c } = useSessionTokens()
  const [state, setState] = useState<GenUiState>(() => ({ ...entry.state }))
  const waiting = genuiWaits(entry)

  if (waiting) {
    if (props.place === 'thread')
      return <WaitingLine icon={CARD} text={`等你填写：${entry.title}`} />
    const skip: CardAction = {
      key: 'dismiss',
      label: '跳过',
      run: () => call(link, 'genui.dismiss', { sessionId, entryId: entry.id }),
    }
    if (!phoneDraws(entry)) {
      return (
        <AskCard
          icon={CARD}
          title={entry.title}
          body="这张卡片有手机还画不了的部分，请在电脑上填写。也可以跳过，让 Agent 接着做。"
          actions={[skip]}
          sender={sender}
        />
      )
    }
    const set = (key: string, value: GenUiValue) => setState((was) => ({ ...was, [key]: value }))
    const actions: CardAction[] = submitButtons(entry).map((button) => ({
      key: button.actionId,
      label: interpolateGenUiText(button.label, state),
      tone: button.variant === 'danger' ? 'danger' : 'primary',
      ...(button.disabledWhen && evalGenUiCondition(button.disabledWhen, state)
        ? { disabled: true }
        : {}),
      run: () => {
        const template = button.summaryTemplate ?? entry.spec?.footer?.summaryTemplate
        const summary = template ? interpolateGenUiText(template, state).trim() : ''
        return call(link, 'genui.submit', {
          sessionId,
          entryId: entry.id,
          action: button.actionId,
          label: interpolateGenUiText(button.label, state),
          ...(summary ? { summary } : {}),
          state,
        })
      },
    }))
    return (
      <AskCard
        icon={CARD}
        title={entry.title}
        body={entry.spec?.subtitle ? interpolateGenUiText(entry.spec.subtitle, state) : null}
        actions={[skip, ...actions]}
        sender={sender}
      >
        <View style={styles.form}>
          {(entry.spec?.body ?? []).map((node, i) => (
            <Node key={node.id ?? i} node={node} state={state} set={set} />
          ))}
        </View>
      </AskCard>
    )
  }
  if (props.place === 'dock') return null
  if (entry.status === 'submitted') {
    const answer = entry.submission?.summary || entry.submission?.label || '已提交'
    return (
      <QuietLine
        icon={G.done}
        tone="done"
        text={`${entry.title}：${answer}`}
        {...(entry.device ? { detail: `在 ${entry.device.name} 上回答` } : {})}
      />
    )
  }
  if (entry.status === 'dismissed') {
    return <QuietLine icon={G.failed} text={`${entry.title}：已跳过`} />
  }
  return (
    <View style={styles.passive}>
      <QuietLine icon={CARD} text={entry.title} detail="交互卡片，在电脑上使用" />
      {entry.status === 'error' ? (
        <Text style={[kit.hint, { color: c.danger }]}>这张卡片出错了。</Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  form: { marginTop: 8, gap: 4 },
  group: { gap: 6 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 6 },
  text: { fontSize: 14, lineHeight: 20 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  passive: { gap: 2 },
})
