// The cards of rows: what was found, what is known, how far work is, what was checked, how much is
// used, where to read on, what changed, and pictures. Each reads its table as the desktop's card of
// the same name does (src/shared/reply-cards).

import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { plainCell, stateOf, type CardState, type ReplyCard } from '@shared/reply-cards'
import { countChecks, PARTS, readChecks, type Check } from '@shared/reply-cards/read-checks'
import { readMeters } from '@shared/reply-cards/read-figures'
import {
  readLinks,
  type CardLink,
  type LinkKind,
  type LinkState,
} from '@shared/reply-cards/read-links'
import { readFiles, stepStates, type ChangedFile } from '@shared/reply-cards/readers'
import { focusOf, namesOfRows } from '@shared/reply-cards/series'
import { copyText } from '../../ui/session/feedback'
import { knownFileRef, openFile, parseFileRef } from '../../ui/session/fileRefs'
import { G, Icon, type IconSpec } from '../../ui/session/icons'
import { follow } from '../../ui/session/look'
import { MONO, type SessionTokens } from '../../ui/session/palette'
import { pictureSource } from '../../ui/session/pictureSource'
import { ReplyPicture } from '../ReplyPicture'
import {
  CardText,
  More,
  NUMBERS,
  Rows,
  StateCell,
  stateColor,
  StateIcon,
  TEXT,
  useCard,
  WaitRows,
} from './parts'

/** What was found or what is new, each with a line of its own. */
export function Points(props: { card: ReplyCard }) {
  const { card } = props
  const { c, s } = useCard().look.t
  const focus = focusOf(card, namesOfRows(card))
  return (
    <View style={styles.points}>
      {card.rows.map((row, i) => {
        const loud = focus !== null && row[0] === focus
        return (
          <View key={i} style={styles.point}>
            <View style={[styles.number, { backgroundColor: loud ? s.accentSoft : c.fill }]}>
              <Text style={[styles.numberText, { color: loud ? c.accent : c.textSecondary }]}>
                {i + 1}
              </Text>
            </View>
            <View style={styles.fill}>
              <View style={styles.line}>
                <View style={styles.fill}>
                  <CardText text={row[0] ?? ''} style={TEXT.name} />
                </View>
                {row[2] ? (
                  <CardText text={row[2]} style={{ ...NUMBERS, fontWeight: '600' }} />
                ) : null}
              </View>
              {row[1] ? <CardText text={row[1]} quiet style={TEXT.detail} /> : null}
            </View>
          </View>
        )
      })}
      {card.done ? null : <WaitRows count={3 - card.rows.length} height={44} />}
    </View>
  )
}

/** One thing and what is known about it. What looks like a value to keep is copied by a tap. */
export function Facts(props: { card: ReplyCard }) {
  const { card } = props
  const { c } = useCard().look.t
  return (
    <View>
      <Rows gap={8}>
        {card.rows.map((row, i) => {
          const name = row[0] ?? ''
          const value = [row[1], row[2]].filter(Boolean).join(' · ')
          const text = plainCell(value)
          const state = value.length < 14 && stateOf(value) !== null
          const copies = !state && (/^`[^`]+`$/.test(value) || /^\S*\d\S{5,}$/.test(text))
          return (
            <View key={i} style={styles.fact}>
              <Text style={[TEXT.detail, styles.factName, { color: c.textSecondary }]}>{name}</Text>
              <View style={styles.fill}>
                {state ? <StateCell text={value} /> : <CardText text={value} />}
              </View>
              {copies ? (
                <Pressable
                  onPress={() => void copyText(text)}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={`复制${name}`}
                  style={styles.copy}
                >
                  <Icon icon={G.copy} size={13} color={c.textTertiary} />
                </Pressable>
              ) : null}
            </View>
          )
        })}
      </Rows>
      {card.done ? null : <WaitRows count={3 - card.rows.length} />}
    </View>
  )
}

/** Work in stages: how far it is, and each stage with what it says. */
export function Steps(props: { card: ReplyCard }) {
  const { card } = props
  const { t } = useCard().look
  const { c } = t
  const states = stepStates(card)
  const last = card.rows.length - 1
  return (
    <View style={styles.stack}>
      <View style={styles.bar}>
        {states.map((state, i) => (
          <View
            key={i}
            style={[
              styles.segment,
              { backgroundColor: state === 'wait' ? c.fillStrong : stateColor(state, t) },
            ]}
          />
        ))}
        {card.done ? null : <View style={[styles.segment, { backgroundColor: c.fill }]} />}
      </View>
      <View>
        {card.rows.map((row, i) => (
          <View key={i} style={styles.step}>
            <View style={styles.rail}>
              <View style={styles.stepIcon}>
                <StateIcon state={states[i]!} size={17} />
              </View>
              {i < last ? <View style={[styles.railLine, { backgroundColor: c.border }]} /> : null}
            </View>
            <View style={[styles.fill, i < last && styles.stepGap]}>
              <View style={styles.line}>
                <View style={styles.fill}>
                  <CardText text={row[0] ?? ''} style={TEXT.name} quiet={states[i] === 'wait'} />
                </View>
                {row[3] ? (
                  <Text style={[TEXT.small, NUMBERS, { color: c.textTertiary }]}>{row[3]}</Text>
                ) : null}
              </View>
              {row[2] ? <CardText text={row[2]} quiet style={TEXT.detail} /> : null}
            </View>
          </View>
        ))}
        {card.done ? null : <WaitRows count={3 - card.rows.length} />}
      </View>
    </View>
  )
}

const CHECK_WORDS = { bad: '失败', warn: '要留意', ok: '通过', wait: '没跑' } as const

/** What was checked: how many passed at a glance, what did not in full, the rest folded. */
export function Checks(props: { card: ReplyCard }) {
  const { card } = props
  const { look, memory } = useCard()
  const { c } = look.t
  const checks = readChecks(card)
  const sum = countChecks(checks)
  const parts = PARTS.filter((part) => sum[part] > 0)
  const loud = checks.filter(({ state }) => state !== 'ok')
  const quiet = checks.filter(({ state }) => state === 'ok')
  const folds = card.done && loud.length > 0 && quiet.length > 0 && card.set.open !== 'all'
  const shown = folds && !memory.all ? loud : [...loud, ...quiet]
  const quietCount = quiet.reduce((all, { count, parts: of }) => all + (of ? 1 : count), 0)
  return (
    <View>
      <View style={styles.bar}>
        {parts.map((part) => (
          <View
            key={part}
            style={[
              styles.segment,
              {
                flexGrow: sum[part],
                backgroundColor: part === 'wait' ? c.fillStrong : stateColor(part, look.t),
              },
            ]}
          />
        ))}
      </View>
      <View style={styles.counts}>
        {parts.map((part) => (
          <Text key={part} style={[TEXT.small, { color: c.textSecondary }]}>
            <Text style={{ color: stateColor(part, look.t) }}>● </Text>
            {CHECK_WORDS[part]}{' '}
            <Text style={[NUMBERS, { color: c.text, fontWeight: '600' }]}>{sum[part]}</Text>
          </Text>
        ))}
        {card.set.time ? (
          <Text style={[TEXT.small, { color: c.textTertiary }]}>{card.set.time}</Text>
        ) : null}
      </View>
      <Rows>
        {shown.map((check, i) => (
          <CheckRow key={i} check={check} />
        ))}
      </Rows>
      {card.done ? null : <WaitRows count={1} />}
      {folds ? <More more={`另外 ${quietCount} 项通过`} /> : null}
    </View>
  )
}

const RECEIVED = /^(?:实际|收到|得到|received|actual|got\b|\+)/i

function CheckRow(props: { check: Check }) {
  const { check } = props
  const { c, s } = useCard().look.t
  const [first = '', ...output] = check.detail.split(/\\n|<br\s*\/?>/)
  const aside = [check.count > 1 ? `${check.count} 项` : '', check.aside]
    .filter(Boolean)
    .join(' · ')
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}>
        <StateIcon state={check.state} size={16} />
      </View>
      <View style={styles.fill}>
        <View style={styles.line}>
          <View style={styles.fill}>
            <CardText text={check.name} />
          </View>
          {aside ? (
            <Text style={[TEXT.small, NUMBERS, { color: c.textTertiary }]}>{aside}</Text>
          ) : null}
        </View>
        {first ? <CardText text={first} quiet style={TEXT.detail} /> : null}
        {output.length > 0 ? (
          <View style={[styles.output, { backgroundColor: s.code }]}>
            {output.map((line, i) => (
              <Text
                key={i}
                style={[styles.mono, { color: RECEIVED.test(line) ? c.danger : c.textSecondary }]}
              >
                {line}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  )
}

/** How much of each limit is gone; only what is nearly full has a color of its own. */
export function Usage(props: { card: ReplyCard }) {
  const { card } = props
  const { look } = useCard()
  const { c } = look.t
  return (
    <View style={styles.meters}>
      {readMeters(card).map(({ name, used, limit, percent, level, note }, i) => (
        <View key={i} style={styles.meter}>
          <View style={styles.line}>
            <View style={styles.fill}>
              <CardText text={name} style={TEXT.name} />
            </View>
            {limit ? (
              <Text style={[TEXT.detail, NUMBERS, { color: c.textSecondary }]}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{used}</Text>
                {` / ${limit}`}
              </Text>
            ) : null}
            <Text
              style={[
                TEXT.detail,
                NUMBERS,
                styles.percent,
                { color: level ? stateColor(level, look.t) : c.textSecondary },
              ]}
            >
              {Number.isFinite(percent) ? `${Math.round(percent)}%` : '—'}
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: c.track }]}>
            <View
              style={{
                height: '100%',
                borderRadius: 3,
                width: `${Math.max(0, Math.min(100, percent || 0))}%`,
                backgroundColor: level ? stateColor(level, look.t) : c.tint,
              }}
            />
          </View>
          {note ? <CardText text={note} quiet style={TEXT.detail} /> : null}
        </View>
      ))}
      {card.done ? null : <WaitRows count={3 - card.rows.length} />}
    </View>
  )
}

const LINK_ICONS: Record<LinkKind, IconSpec> = {
  pull: G.pr,
  issue: G.doing,
  commit: G.commit,
  release: G.archive,
  repo: G.branch,
  notion: G.file,
  figma: G.artifact,
  web: G.globe,
}

function linkColor(state: LinkState | undefined, { c, s }: SessionTokens): string {
  return state === 'merged'
    ? s.merged
    : state === 'open'
      ? c.success
      : state === 'closed'
        ? c.danger
        : c.textSecondary
}

const LINKS_FIRST = 6

/** Pull requests, issues, pages and sources, each with where it is and what it is good for. */
export function Links(props: { card: ReplyCard }) {
  const { card } = props
  const { memory } = useCard()
  const links = readLinks(card, null)
  const folds = card.done && links.length > LINKS_FIRST + 1
  const shown = folds && !memory.all ? links.slice(0, LINKS_FIRST) : links
  return (
    <View>
      <Rows>
        {shown.map((link, i) => (
          <LinkRow key={i} link={link} />
        ))}
      </Rows>
      {card.done ? null : <WaitRows count={3 - links.length} height={50} />}
      {folds ? <More more={`另外 ${links.length - LINKS_FIRST} 个`} /> : null}
    </View>
  )
}

function LinkRow(props: { link: CardLink }) {
  const { name, target, said, state, detail } = props.link
  const { look } = useCard()
  const { c } = look.t
  const url = target?.url
  return (
    <Pressable
      onPress={url ? () => follow(url, look) : undefined}
      accessibilityRole={url ? 'link' : undefined}
      style={({ pressed }) => [styles.row, { opacity: pressed && url ? 0.6 : 1 }]}
    >
      <View style={styles.rowIcon}>
        <Icon icon={LINK_ICONS[target?.kind ?? 'web']} size={16} color={linkColor(state, look.t)} />
      </View>
      <View style={styles.fill}>
        <CardText text={name} style={{ ...TEXT.name, ...(url ? { color: c.tint } : {}) }} />
        {target?.place || detail ? (
          <CardText
            text={[target?.place, detail].filter(Boolean).join(' · ')}
            quiet
            style={TEXT.detail}
          />
        ) : null}
      </View>
      {said ? (
        <Text style={[TEXT.small, styles.aside, { color: linkColor(state, look.t) }]}>{said}</Text>
      ) : null}
    </Pressable>
  )
}

const FILES_FIRST = 7
const FILE_ICONS: Record<ChangedFile['change'], IconSpec> = {
  added: G.plus,
  deleted: G.trash,
  modified: G.pencil,
}
export const grouped = (n: number): string => n.toLocaleString('en-US')

/** What changed and by how much. A file of the session's folder opens at a tap. */
export function Files(props: { card: ReplyCard }) {
  const { card } = props
  const { memory } = useCard()
  const files = readFiles(card)
  const folds = card.done && files.length > FILES_FIRST + 1
  const shown = folds && !memory.all ? files.slice(0, FILES_FIRST) : files
  return (
    <View>
      <Rows>
        {shown.map((file, i) => (
          <FileRow key={i} file={file} />
        ))}
      </Rows>
      {card.done ? null : <WaitRows count={3 - files.length} height={44} />}
      {folds ? <More more={`另外 ${files.length - FILES_FIRST} 个文件`} /> : null}
    </View>
  )
}

function FileRow(props: { file: ChangedFile }) {
  const { path, change, added, removed, note } = props.file
  const { look } = useCard()
  const { c } = look.t
  const { refs } = look
  const cut = path.lastIndexOf('/', path.length - 2)
  // One the folder's list does not have opens all the same: the list may not have come yet.
  const ref =
    refs?.root && change !== 'deleted' && !path.endsWith('/')
      ? (knownFileRef(path, refs) ?? parseFileRef(path, refs.root))
      : null
  return (
    <Pressable
      onPress={ref && refs ? () => openFile(refs.sessionId, ref.path, ref.line) : undefined}
      accessibilityRole={ref ? 'link' : undefined}
      style={({ pressed }) => [styles.row, { opacity: pressed && ref ? 0.6 : 1 }]}
    >
      <View style={styles.rowIcon}>
        <Icon
          icon={FILE_ICONS[change]}
          size={14}
          color={change === 'added' ? c.added : change === 'deleted' ? c.removed : c.textSecondary}
        />
      </View>
      <View style={styles.fill}>
        <Text style={[TEXT.name, { color: c.text }]} numberOfLines={1} ellipsizeMode="middle">
          {path.slice(cut + 1)}
        </Text>
        {cut > 0 ? (
          <Text
            style={[TEXT.small, { color: c.textTertiary }]}
            numberOfLines={1}
            ellipsizeMode="head"
          >
            {path.slice(0, cut)}
          </Text>
        ) : null}
        {note ? <CardText text={note} quiet style={TEXT.detail} /> : null}
      </View>
      <DiffCount added={added} removed={removed} />
    </Pressable>
  )
}

/** `+18 −31`; nothing where neither is known. */
export function DiffCount(props: { added: number; removed: number }) {
  const { c } = useCard().look.t
  if (props.added + props.removed === 0) return null
  return (
    <Text style={[TEXT.small, NUMBERS, styles.aside]}>
      {props.added > 0 ? (
        <Text style={{ color: c.added }}>{`+${grouped(props.added)}`}</Text>
      ) : null}
      {props.added > 0 && props.removed > 0 ? ' ' : null}
      {props.removed > 0 ? (
        <Text style={{ color: c.removed }}>{`−${grouped(props.removed)}`}</Text>
      ) : null}
    </Text>
  )
}

/** Where a picture's cell says it is, written bare or as Markdown writes one. */
export const pictureHref = (cell: string): string =>
  (/\(([^)\s]+)\)/.exec(cell)?.[1] ?? cell).replaceAll('`', '').trim()

/** Pictures: one as wide as the card, several in a strip to slide. Each opens at a tap. */
export function Gallery(props: { card: ReplyCard }) {
  const { card } = props
  const { width } = useCard()
  const several = card.rows.length > 1
  const pictures = card.rows.map((row, i) => (
    <View key={i} style={{ width: several ? Math.min(260, width * 0.78) : width, gap: 6 }}>
      <CardPicture href={pictureHref(row[0] ?? '')} name={row[1] ?? ''} />
      {row[1] ? <CardText text={row[1]} style={TEXT.name} /> : null}
      {row[2] ? (
        <CardText text={row.slice(2).filter(Boolean).join(' · ')} quiet style={TEXT.detail} />
      ) : null}
    </View>
  ))
  return (
    <View>
      {several ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.strip}
        >
          {pictures}
        </ScrollView>
      ) : (
        pictures
      )}
      {card.done ? null : <WaitRows count={1 - card.rows.length} height={120} />}
    </View>
  )
}

/** A picture of the session's folder; one the phone does not show in place is a link to it. */
export function CardPicture(props: { href: string; name: string }) {
  const { look } = useCard()
  const source = pictureSource(props.href, look)
  if (source) return <ReplyPicture source={source} alt={props.name} />
  return (
    <Text style={[TEXT.body, { color: look.t.c.tint }]} onPress={() => follow(props.href, look)}>
      {`［图片：${props.name || props.href}］`}
    </Text>
  )
}

export function stepsDone(card: ReplyCard): string {
  const states: CardState[] = stepStates(card)
  return `${states.filter((state) => state === 'ok').length} / ${states.length}`
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  points: { gap: 12 },
  point: { flexDirection: 'row', gap: 10 },
  number: {
    minWidth: 20,
    height: 20,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  numberText: { fontSize: 12, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  factName: { width: '32%', paddingTop: 1 },
  copy: { paddingTop: 4 },
  bar: { flexDirection: 'row', gap: 3, height: 6 },
  segment: { flexGrow: 1, flexBasis: 0, borderRadius: 3 },
  step: { flexDirection: 'row', gap: 10 },
  stepGap: { paddingBottom: 14 },
  rail: { width: 18, alignItems: 'center' },
  stepIcon: { height: 20, justifyContent: 'center' },
  railLine: { flex: 1, width: 1.5, borderRadius: 1, marginVertical: 3 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 2, paddingVertical: 8 },
  row: { flexDirection: 'row', gap: 10 },
  rowIcon: { width: 18, height: 20, alignItems: 'center', justifyContent: 'center' },
  aside: { paddingTop: 2, maxWidth: 120 },
  output: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginTop: 6, gap: 2 },
  mono: { fontFamily: MONO, fontSize: 12, lineHeight: 17 },
  meters: { gap: 14 },
  meter: { gap: 6 },
  percent: { minWidth: 38, textAlign: 'right', fontWeight: '600' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  strip: { gap: 12 },
})
