// The cards that wait for the user: a choice, several questions, values to change, things only they
// can do, and words that go out in their name. What they press goes to the agent as their message,
// in the words the desktop's cards send, so either knows a card the other answered.

import { useRef, useState } from 'react'
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import {
  formatNumber,
  isCurrency,
  listOf,
  namesOf,
  plainCell,
  withUnit,
  type ReplyCard,
} from '@shared/reply-cards'
import {
  formLines,
  outputsOf,
  readFields,
  valueOf,
  written,
  type CardValue,
  type Field,
  type Output,
} from '@shared/reply-cards/read-fields'
import { DONE, draftBody, manyOf, readHow, readQuestions } from '@shared/reply-cards/readers'
import type { CardMemory } from '../../ui/session/cards'
import { WORDS } from '../../ui/session/cards'
import { copyText, haptic } from '../../ui/session/feedback'
import { G, Icon } from '../../ui/session/icons'
import { MONO } from '../../ui/session/palette'
import { PressScale } from '../../ui/session/Press'
import {
  CardButton,
  CardFoot,
  CardText,
  NUMBERS,
  Suggested,
  TEXT,
  Tick,
  useCard,
  WaitRows,
} from './parts'

/** One of several ways, or some of them, for the user to pick. */
export function Choice(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory, remember, send } = useCard()
  const { c, s } = look.t
  const many = manyOf(card)
  const names = card.rows.map((row) => row[0] ?? '')
  const best = namesOf(card.set.best, names)
  const said =
    memory.picked?.options ?? namesOf(card.set.checked ?? (many ? undefined : card.set.best), names)
  // In the card's order, whatever order they were pressed in.
  const picked = names.filter((name) => said.includes(name))
  const press = (name: string) => {
    haptic.pick()
    const options = !many
      ? [name]
      : picked.includes(name)
        ? picked.filter((other) => other !== name)
        : [...picked, name]
    remember({ picked: { options } })
  }
  const answer = picked.map(plainCell).join(WORDS.listSeparator)
  return (
    <View>
      <View style={styles.options} accessibilityRole={many ? 'none' : 'radiogroup'}>
        {card.rows.map((row, i) => {
          const [name = '', why = '', cost = ''] = row
          const on = picked.includes(name)
          // A long third cell is more of the explanation, not a cost to set beside the name.
          const long = cost.length > 14
          const more = [why, long ? cost : ''].filter(Boolean).join(' · ')
          return (
            <Pressable
              key={i}
              disabled={!card.done || !send}
              onPress={() => press(name)}
              accessibilityRole={many ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: on, disabled: !card.done || !send }}
              accessibilityLabel={[plainCell(name), more].filter(Boolean).join('，')}
              style={({ pressed }) => [
                styles.option,
                {
                  borderColor: on ? c.accent : c.border,
                  backgroundColor: on ? s.accentSoft : pressed ? c.fill : undefined,
                },
              ]}
            >
              <Tick on={on} many={many} />
              <View style={styles.fill}>
                <View style={styles.optionHead}>
                  <View style={styles.shrink}>
                    <CardText text={name} style={TEXT.name} />
                  </View>
                  {best.includes(name) ? <Suggested /> : null}
                </View>
                {more ? <CardText text={more} quiet style={TEXT.detail} /> : null}
              </View>
              {!long && cost ? (
                <Text style={[TEXT.small, styles.cost, { color: c.textSecondary }]}>{cost}</Text>
              ) : null}
            </Pressable>
          )
        })}
        {card.done ? null : <WaitRows count={3 - card.rows.length} height={50} />}
      </View>
      {send ? (
        <CardFoot hint={card.set.note ?? '也可以直接在下面回复你的想法'}>
          <CardButton
            disabled={!card.done || picked.length === 0}
            onPress={() => send(answer, answer)}
            label={
              picked.length === 0
                ? many
                  ? '选好了'
                  : '选一个'
                : (card.set.submit ?? (many ? `做这 ${picked.length} 件` : `就用「${answer}」`))
            }
          />
        </CardFoot>
      ) : null}
    </View>
  )
}

/** Several questions answered in one go. One left open is the agent's to decide. */
export function Ask(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory, remember, send } = useCard()
  const { c, s } = look.t
  const questions = readQuestions(card)
  // The questions whose own answer is being written, though still empty.
  const [writing, setWriting] = useState<ReadonlySet<number>>(new Set())
  const pickedOf = (i: number) => memory.picked?.[i] ?? questions[i]!.suggested
  const typedOf = (i: number) => memory.typed?.[i]?.trim() ?? ''
  const change = (i: number, picked: readonly string[] | null, typed: string | null) =>
    remember({
      ...(picked ? { picked: { ...memory.picked, [i]: picked } } : {}),
      ...(typed !== null ? { typed: { ...memory.typed, [i]: typed } } : {}),
    })
  const press = (i: number, option: string) => {
    haptic.pick()
    const picked = pickedOf(i)
    const on = picked.includes(option)
    if (questions[i]!.many) {
      change(i, on ? picked.filter((other) => other !== option) : [...picked, option], null)
      return
    }
    setWriting((was) => new Set([...was].filter((other) => other !== i)))
    change(i, on ? [] : [option], '')
  }
  const answers = questions.map((question, i) => {
    const picked = pickedOf(i)
    return [...question.options.filter((option) => picked.includes(option)), typedOf(i)].filter(
      Boolean,
    )
  })
  const open = answers.filter((answer) => answer.length === 0).length
  const submit = () => {
    const said = answers.map((answer) => answer.join(WORDS.listSeparator) || '你来定')
    send?.(questions.map(({ text }, i) => `${text} ${said[i]!}`).join('\n'), said.join(' · '))
  }
  const hint =
    card.done && open > 0
      ? `还有 ${open} 个没选，会由我来定`
      : (card.set.note ??
        (questions.some(({ suggested }) => suggested.length > 0)
          ? '先按我的建议选好了，可以改'
          : ''))
  return (
    <View>
      <View style={styles.questions}>
        {questions.map((question, i) => (
          <View key={i} style={styles.question}>
            <View style={styles.optionHead}>
              <View style={styles.shrink}>
                <CardText text={question.text} style={TEXT.name} />
              </View>
              {question.many ? (
                <Text style={[TEXT.small, { color: c.textTertiary }]}>可多选</Text>
              ) : null}
            </View>
            {question.detail ? <CardText text={question.detail} quiet style={TEXT.detail} /> : null}
            <View style={styles.chips}>
              {question.options.map((option) => {
                const on = pickedOf(i).includes(option)
                return (
                  <Pressable
                    key={option}
                    disabled={!card.done || !send}
                    onPress={() => press(i, option)}
                    accessibilityRole={question.many ? 'checkbox' : 'radio'}
                    accessibilityState={{ checked: on }}
                    style={[
                      styles.chip,
                      {
                        borderColor: on ? c.accent : c.border,
                        backgroundColor: on ? s.accentSoft : c.fill,
                      },
                    ]}
                  >
                    <Text style={[TEXT.body, { color: on ? c.accent : c.text }]}>
                      {plainCell(option)}
                    </Text>
                  </Pressable>
                )
              })}
              {send &&
              card.done &&
              !writing.has(i) &&
              !typedOf(i) &&
              question.options.length > 0 ? (
                <Pressable
                  onPress={() => {
                    if (!question.many) change(i, [], null)
                    setWriting((was) => new Set(was).add(i))
                  }}
                  accessibilityRole="button"
                  style={[styles.chip, { borderColor: c.border, borderStyle: 'dashed' }]}
                >
                  <Text style={[TEXT.body, { color: c.textSecondary }]}>其他…</Text>
                </Pressable>
              ) : null}
            </View>
            {send &&
            card.done &&
            (writing.has(i) || typedOf(i) || question.options.length === 0) ? (
              <TextInput
                value={memory.typed?.[i] ?? ''}
                onChangeText={(text) => change(i, null, text)}
                autoFocus={writing.has(i)}
                placeholder="写你的答案"
                placeholderTextColor={c.textTertiary}
                selectionColor={c.accent}
                accessibilityLabel={question.text}
                returnKeyType="done"
                style={[
                  styles.input,
                  { color: c.text, borderColor: c.border, backgroundColor: c.fill },
                ]}
              />
            ) : null}
          </View>
        ))}
        {card.done ? null : <WaitRows count={3 - questions.length} height={58} />}
      </View>
      {send ? (
        <CardFoot hint={hint}>
          <CardButton
            disabled={!card.done}
            onPress={submit}
            label={card.set.submit ?? '就按这些'}
          />
        </CardFoot>
      ) : null}
    </View>
  )
}

/** The rows ticked now: those the user ticked, else those the agent says are done. */
export const tickedOf = (card: ReplyCard, memory: CardMemory): number[] =>
  memory.picked?.done?.map(Number) ??
  card.rows.flatMap((row, i) => (row.length > 1 && DONE.test(row.at(-1)!) ? [i] : []))

/** What only the user can do. Done, the agent goes on from there. */
export function Todo(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory, remember, send } = useCard()
  const { c } = look.t
  const ticked = tickedOf(card, memory)
  const total = card.rows.length
  const press = (i: number) => {
    haptic.pick()
    const next = ticked.includes(i) ? ticked.filter((other) => other !== i) : [...ticked, i]
    remember({ picked: { done: next.map(String) } })
  }
  const submit = () => {
    const items = card.rows
      .filter((_, i) => ticked.includes(i))
      .map((row) => plainCell(row[0] ?? ''))
      .join(WORDS.listSeparator)
    send?.(
      `${items}：做完了`,
      ticked.length === total ? WORDS.todoAll(total) : WORDS.todoSome(ticked.length),
    )
  }
  return (
    <View>
      <View style={styles.todos}>
        {card.rows.map((row, i) => {
          const on = ticked.includes(i)
          const [name = '', how = '', ...rest] = row
          const note = rest.filter((cell) => cell !== '' && !DONE.test(cell)).join(' · ')
          return (
            <View key={i} style={styles.todo}>
              <Pressable
                disabled={!card.done || !send}
                onPress={() => press(i)}
                hitSlop={6}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={styles.todoPress}
              >
                <Tick on={on} many />
                <Text
                  style={[
                    TEXT.name,
                    styles.fill,
                    { color: on ? c.textTertiary : c.text },
                    on && styles.struck,
                  ]}
                >
                  {plainCell(name)}
                </Text>
              </Pressable>
              {how !== '' && !DONE.test(how) ? (
                <View style={styles.todoMore}>
                  <HowTo cell={how} />
                </View>
              ) : null}
              {note ? (
                <View style={styles.todoMore}>
                  <CardText text={note} quiet style={TEXT.detail} />
                </View>
              ) : null}
            </View>
          )
        })}
        {card.done ? null : <WaitRows count={3 - total} height={46} />}
      </View>
      {send ? (
        <CardFoot hint={card.set.note ?? '做完打勾，我接着往下做'}>
          <CardButton
            disabled={!card.done || ticked.length === 0}
            onPress={submit}
            label={
              ticked.length > 0 && ticked.length < total
                ? `做完这 ${ticked.length} 件了`
                : (card.set.submit ?? '都做完了')
            }
          />
        </CardFoot>
      ) : null}
    </View>
  )
}

/** How to do it: words, or a value or command to copy. */
function HowTo(props: { cell: string }) {
  const { c, s } = useCard().look.t
  const how = readHow(props.cell)
  if (how.kind === 'text') return <CardText text={how.text} quiet style={TEXT.detail} />
  const value = how.kind === 'command' ? how.command : how.value
  return (
    <View style={styles.how}>
      <Pressable
        onPress={() => void copyText(value)}
        accessibilityRole="button"
        accessibilityLabel={`复制 ${value}`}
        style={[styles.value, { backgroundColor: s.code, borderColor: s.codeBorder }]}
      >
        <Text style={[styles.mono, styles.fill, { color: c.text }]}>{value}</Text>
        <Icon icon={G.copy} size={13} color={c.textTertiary} />
      </Pressable>
      {how.kind === 'command' && how.note ? (
        <CardText text={how.note} quiet style={TEXT.detail} />
      ) : null}
    </View>
  )
}

const TONES = ['短一点', '正式一点', '换个说法']

/** Words that go out in the user's name. What goes on is the text as they left it. */
export function Draft(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory, remember, send } = useCard()
  const { c, s } = look.t
  const [editing, setEditing] = useState(false)
  const wrote = draftBody(card)
  const body = memory.body ?? wrote
  const { to, cc, subject, kind = '' } = card.set
  const mono = /^(?:commit|提交)/i.test(kind)
  const edited = body.trim() !== wrote
  const heads = [
    { name: '收件人', value: listOf(to).join('、') },
    { name: '抄送', value: listOf(cc).join('、') },
    { name: '主题', value: subject ?? '' },
  ].filter(({ value }) => value !== '')
  const text = [mono ? styles.mono : TEXT.body, { color: c.text }]
  const submit = () =>
    send?.(
      edited ? `${WORDS.sayEdited}\n\n${body.trim()}` : to ? WORDS.saySend : WORDS.sayUse,
      to ? WORDS.sent : WORDS.used,
    )
  return (
    <View>
      {heads.length > 0 ? (
        <View style={styles.heads}>
          {heads.map(({ name, value }) => (
            <View key={name} style={styles.head}>
              <Text style={[TEXT.detail, styles.headName, { color: c.textTertiary }]}>{name}</Text>
              <Text style={[TEXT.detail, styles.fill, { color: c.text }]}>{value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {editing ? (
        <TextInput
          value={body}
          onChangeText={(next) => remember({ body: next })}
          onBlur={() => setEditing(false)}
          autoFocus
          multiline
          scrollEnabled={false}
          selectionColor={c.accent}
          accessibilityLabel="正文"
          style={[...text, styles.body, { backgroundColor: s.code, borderColor: c.accent }]}
        />
      ) : (
        <Pressable
          disabled={!card.done || !send}
          onPress={() => setEditing(true)}
          accessibilityRole={send ? 'button' : undefined}
          accessibilityHint={send ? '点按修改正文' : undefined}
          style={[styles.body, { backgroundColor: s.code, borderColor: s.codeBorder }]}
        >
          <Text style={text}>{body}</Text>
          {!card.done && body === '' ? <WaitRows count={3} height={24} /> : null}
        </Pressable>
      )}
      {card.done ? (
        <View style={styles.draftFoot}>
          {send ? (
            <View style={styles.chips}>
              {(card.set.tone ? listOf(card.set.tone) : TONES).map((how) => (
                <Pressable
                  key={how}
                  onPress={() => send(`草稿${how}${edited ? `\n\n${body.trim()}` : ''}`, how)}
                  accessibilityRole="button"
                  style={[styles.tone, { backgroundColor: c.fill }]}
                >
                  <Text style={[TEXT.detail, { color: c.textSecondary }]}>{how}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <CardFoot {...(card.set.note ? { hint: card.set.note } : {})}>
            <CardButton quiet label="复制" onPress={() => void copyText(body)} />
            {send ? (
              <CardButton label={card.set.submit ?? (to ? '发送' : '就用这份')} onPress={submit} />
            ) : null}
          </CardFoot>
        </View>
      ) : null}
    </View>
  )
}

/** Values the user may change, with what comes of them worked out as they do. */
export function Form(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory, remember, send } = useCard()
  const fields = readFields(card)
  const outputs = card.done ? outputsOf(card, fields, memory) : []
  const changed = fields.some((field) => valueOf(field, memory) !== field.start)
  const submit = () => {
    const lines = formLines(fields, memory, { on: '开', off: '关' })
    send?.(
      `${card.set.submit ?? '按这些数重新算：'}\n${lines
        .map(({ name, value }) => `- ${name}: ${value}`)
        .join('\n')}`,
      lines.map(({ name, value }) => `${name} ${value}`).join(' · '),
    )
  }
  return (
    <View>
      <View style={styles.fields}>
        {fields.map((field) => (
          <FieldRow
            key={field.key}
            field={field}
            value={valueOf(field, memory)}
            disabled={!card.done}
            onChange={(value) => remember({ values: { ...memory.values, [field.key]: value } })}
          />
        ))}
        {card.done ? null : <WaitRows count={3 - fields.length} />}
      </View>
      {outputs.length > 0 ? (
        <View style={[styles.outputs, { backgroundColor: look.t.c.fill }]}>
          <Outputs outputs={outputs} changed={changed} />
        </View>
      ) : null}
      {send ? (
        <CardFoot {...(card.set.note ? { hint: card.set.note } : {})}>
          {changed ? (
            <CardButton quiet label="还原" onPress={() => remember({ values: {} })} />
          ) : null}
          <CardButton
            disabled={!card.done}
            onPress={submit}
            label={card.set.submit ?? '按这些数重新算'}
          />
        </CardFoot>
      ) : null}
    </View>
  )
}

function amount(text: string, unit: string): string {
  if (isCurrency(unit)) return `${unit}${text}`
  return unit ? `${text}${unit === '%' ? '' : ' '}${unit}` : text
}

function Outputs(props: { outputs: readonly Output[]; changed: boolean }) {
  const { c } = useCard().look.t
  const [first, ...rest] = props.outputs as [Output, ...Output[]]
  const by = withUnit(formatNumber(Math.abs(first.change)), first.unit)
  const note =
    first.change !== 0
      ? `比原来${first.change > 0 ? '多' : '少'} ${by}`
      : props.changed
        ? '和原来一样'
        : ''
  return (
    <>
      <Text style={[TEXT.detail, { color: c.textSecondary }]}>{first.name}</Text>
      <Text style={[styles.total, NUMBERS, { color: c.text }]}>
        {amount(first.text, first.unit)}
      </Text>
      {note ? <Text style={[TEXT.small, { color: c.textSecondary }]}>{note}</Text> : null}
      {rest.map((output) => (
        <View key={output.name} style={styles.output}>
          <Text style={[TEXT.detail, styles.fill, { color: c.textSecondary }]}>{output.name}</Text>
          <Text style={[TEXT.detail, NUMBERS, { color: c.text, fontWeight: '600' }]}>
            {amount(output.text, output.unit)}
          </Text>
        </View>
      ))}
    </>
  )
}

function FieldRow(props: {
  field: Field
  value: CardValue
  disabled: boolean
  onChange: (value: CardValue) => void
}) {
  const { field, value, disabled, onChange } = props
  const { c, s } = useCard().look.t
  const { name, unit, start, control } = field
  const number = typeof value === 'number' ? value : 0
  const label = <Text style={[TEXT.body, styles.fill, { color: c.text }]}>{name}</Text>
  switch (control.type) {
    case 'range':
      return (
        <View style={styles.range}>
          <View style={styles.field}>
            {label}
            <Text style={[TEXT.body, NUMBERS, { color: c.text, fontWeight: '600' }]}>
              {amount(formatNumber(number), unit)}
            </Text>
          </View>
          <Slider
            name={name}
            value={number}
            start={Number(start)}
            min={control.min}
            max={control.max}
            step={control.step}
            said={withUnit(formatNumber(number), unit)}
            disabled={disabled}
            onChange={onChange}
          />
        </View>
      )
    case 'number': {
      const least = typeof start === 'number' && start >= 0 ? 0 : -Infinity
      const bump = (by: number) => {
        haptic.pick()
        onChange(+Math.max(least, number + by).toFixed(6))
      }
      return (
        <View style={styles.field}>
          {label}
          <Bump
            icon="minus"
            label={`减少${name}`}
            disabled={disabled}
            onPress={() => bump(-control.step)}
          />
          <Text style={[TEXT.body, NUMBERS, styles.count, { color: c.text }]}>
            {amount(written(number), unit)}
          </Text>
          <Bump
            icon="plus"
            label={`增加${name}`}
            disabled={disabled}
            onPress={() => bump(control.step)}
          />
        </View>
      )
    }
    case 'switch':
      return (
        <View style={styles.field}>
          {label}
          <Switch
            value={value === true}
            disabled={disabled}
            onValueChange={onChange}
            trackColor={{ true: c.accent, false: c.fillStrong }}
            accessibilityLabel={name}
          />
        </View>
      )
    case 'pick':
      return (
        <View style={styles.range}>
          {label}
          <View style={styles.chips}>
            {control.options.map((option) => {
              const on = value === option
              return (
                <Pressable
                  key={option}
                  disabled={disabled}
                  onPress={() => {
                    haptic.pick()
                    onChange(option)
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  style={[
                    styles.chip,
                    {
                      borderColor: on ? c.accent : c.border,
                      backgroundColor: on ? s.accentSoft : c.fill,
                    },
                  ]}
                >
                  <Text style={[TEXT.body, { color: on ? c.accent : c.text }]}>{option}</Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      )
    case 'text':
      return (
        <View style={styles.range}>
          {label}
          <TextInput
            value={String(value)}
            onChangeText={onChange}
            editable={!disabled}
            placeholder={control.hint}
            placeholderTextColor={c.textTertiary}
            selectionColor={c.accent}
            accessibilityLabel={name}
            returnKeyType="done"
            style={[
              styles.input,
              { color: c.text, borderColor: c.border, backgroundColor: c.fill },
            ]}
          />
        </View>
      )
  }
}

function Bump(props: {
  icon: 'minus' | 'plus'
  label: string
  disabled: boolean
  onPress(): void
}) {
  const { c } = useCard().look.t
  return (
    <PressScale
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      style={[styles.bump, { backgroundColor: c.fillStrong }]}
    >
      <Text style={[styles.bumpText, { color: c.text }]}>{props.icon === 'minus' ? '−' : '+'}</Text>
    </PressScale>
  )
}

const KNOB = 24

/** A value dragged along its range; the small mark is where the agent put it. */
function Slider(props: {
  name: string
  value: number
  start: number
  min: number
  max: number
  step: number
  said: string
  disabled: boolean
  onChange(value: number): void
}) {
  const { min, max, step, disabled, onChange } = props
  const { c, s } = useCard().look.t
  const [width, setWidth] = useState(0)
  const drag = useRef({ x: 0, page: 0 })
  const room = Math.max(1, width - KNOB)
  const placeOf = (value: number) =>
    Math.max(0, Math.min(1, (value - min) / (max - min || 1))) * room
  const settle = (value: number) => {
    const stepped = min + Math.round((value - min) / step) * step
    const next = +Math.max(min, Math.min(max, stepped)).toFixed(6)
    if (next !== props.value) onChange(next)
  }
  const at = (x: number) => settle(min + ((x - KNOB / 2) / room) * (max - min))
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled}
      // The conversation under it does not take a drag along it for a scroll.
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        drag.current = { x: event.nativeEvent.locationX, page: event.nativeEvent.pageX }
        at(drag.current.x)
      }}
      onResponderMove={(event) => at(drag.current.x + event.nativeEvent.pageX - drag.current.page)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={props.name}
      accessibilityValue={{ text: props.said }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) =>
        settle(props.value + (event.nativeEvent.actionName === 'increment' ? step : -step))
      }
      style={[styles.slider, disabled && styles.disabled]}
    >
      <View pointerEvents="none" style={[styles.sliderTrack, { backgroundColor: c.fillStrong }]}>
        <View
          style={{
            height: '100%',
            borderRadius: 2,
            width: placeOf(props.value),
            backgroundColor: c.accent,
          }}
        />
      </View>
      {width > 0 && props.value !== props.start ? (
        <View
          pointerEvents="none"
          style={[
            styles.sliderStart,
            { left: placeOf(props.start) + KNOB / 2 - 1, backgroundColor: c.textTertiary },
          ]}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          styles.knob,
          {
            left: placeOf(props.value),
            backgroundColor: s.onScrim,
            shadowColor: c.shadow,
            borderColor: c.border,
          },
        ]}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  options: { gap: 8 },
  option: {
    flexDirection: 'row',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  optionHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  cost: { paddingTop: 2 },
  questions: { gap: 18 },
  question: { gap: 7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 13,
    minHeight: 36,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
  },
  todos: { gap: 14 },
  todo: { gap: 6 },
  todoPress: { flexDirection: 'row', gap: 10 },
  todoMore: { paddingLeft: 30 },
  struck: { textDecorationLine: 'line-through' },
  how: { gap: 4 },
  value: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  mono: { fontFamily: MONO, fontSize: 12.5, lineHeight: 18 },
  heads: { gap: 4, paddingBottom: 10 },
  head: { flexDirection: 'row', gap: 10 },
  headName: { width: 46 },
  body: {
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  draftFoot: { paddingTop: 10 },
  tone: { borderRadius: 14, paddingHorizontal: 11, minHeight: 28, justifyContent: 'center' },
  fields: { gap: 14 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  range: { gap: 6 },
  count: { minWidth: 48, textAlign: 'center', fontWeight: '600' },
  bump: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  bumpText: { fontSize: 19, lineHeight: 23, fontWeight: '500' },
  slider: { height: 36, justifyContent: 'center' },
  disabled: { opacity: 0.5 },
  sliderTrack: {
    height: 4,
    borderRadius: 2,
    marginHorizontal: KNOB / 2,
    overflow: 'hidden',
  },
  sliderStart: { position: 'absolute', width: 2, height: 12, borderRadius: 1 },
  knob: {
    position: 'absolute',
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  outputs: { borderRadius: 12, padding: 13, marginTop: 14, gap: 2 },
  output: { flexDirection: 'row', gap: 10, paddingTop: 7 },
  total: { fontSize: 24, lineHeight: 31, fontWeight: '700' },
})
