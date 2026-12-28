// The user's message in a session, as the desktop's: a soft bubble on the right with its text as
// Markdown, its command, mentions and links as chips that open what they name, cut short past 300
// points with 展开; its pictures as thumbnails and its other attachments as tiles above it; and
// under it when it was sent, whether it was steered into a running turn, and who sent it. Holding
// the bubble offers to copy or select its text.

import { memo, useMemo } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import type { Attachment, ContentRef, FromDevice, FromSession, UserContent } from '@shared/thread'
import { leadingCommand, mentionResolver, type Chip } from '../ui/session/chips'
import { Clamp, clampedText, useClampOpen } from '../ui/session/Clamp'
import { useSessionRows } from '../ui/session/context'
import { ContextMenu } from '../ui/ContextMenu'
import type { MenuNode } from '../ui/menu'
import { copyText } from '../ui/session/feedback'
import {
  foldersOf,
  openFile,
  parseFileRef,
  useFileRefs,
  mayOpenFiles,
} from '../ui/session/fileRefs'
import { momentText } from '../ui/session/format'
import type { MarkdownChips } from '../ui/session/look'
import { G, Icon } from '../ui/session/icons'
import { useSessionTokens } from '../ui/session/palette'
import { PressScale } from '../ui/session/Press'
import { selectText } from '../ui/session/SelectText'
import { RefTiles } from './CarriedRefs'
import { Markdown } from './Markdown'
import { PictureStrip, pictureOf, type Picture } from './Pictures'
import { openUrl } from '../system/openUrl'
import { openSession } from '../openSession'

/** Taller than this, a message is cut short behind 展开. */
const COLLAPSED_HEIGHT = 300

function textOf(content: readonly UserContent[]): string {
  return content
    .filter((c): c is Extract<UserContent, { type: 'text' }> => c.type === 'text')
    .map((c) => c.text)
    .join('\n\n')
}

/** The words a copy takes: the text, and a link's address. */
function copiedText(content: readonly UserContent[]): string {
  return content
    .map((c) => (c.type === 'text' ? c.text : c.ref.kind === 'link' ? c.ref.uri : ''))
    .filter(Boolean)
    .join('\n')
}

export const UserMessage = memo(function UserMessage(props: {
  content: UserContent[]
  at?: number
  steered?: boolean
  device?: FromDevice
  from?: FromSession
  /** The message's entry, under which whether it is shown whole is kept. */
  id?: string
}) {
  const { content } = props
  const { c, s } = useSessionTokens()
  const { sessionId, commands, command, rewind, alsoAsk } = useSessionRows((r) => ({
    sessionId: r.sessionId,
    commands: r.commands,
    command: r.command,
    rewind: r.rewind ?? null,
    alsoAsk: props.id !== undefined && r.alsoAsk?.entryId === props.id ? r.alsoAsk : null,
  }))
  const refs = useFileRefs()
  const text = textOf(content)
  // Read from the content once, so what follows them changes only with it.
  const { carried, attachments, sessions, pictures } = useMemo(() => {
    const carried = content.flatMap((part): ContentRef[] => (part.type === 'ref' ? [part.ref] : []))
    return {
      carried,
      attachments: carried.flatMap((ref): Attachment[] =>
        ref.kind === 'attachment' ? [ref.attachment] : [],
      ),
      // Huli: the other sessions it referenced (@ a session).
      sessions: carried.flatMap((ref) =>
        ref.kind === 'session' ? [{ id: ref.sessionId, name: ref.name }] : [],
      ),
      pictures: carried.map(pictureOf).filter((each): each is Picture => each !== null),
    }
  }, [content])

  // Mentions resolve against what the message carried, then the project's files.
  const mentions = /[@＠]/.test(text)
  const resolve = useMemo(
    () =>
      mentionResolver(
        attachments,
        mentions && refs?.known ? { files: refs.known, folders: foldersOf(refs.known) } : null,
        sessions,
      ),
    [attachments, mentions, refs?.known, sessions],
  )
  const chips = useMemo<MarkdownChips>(
    () => ({
      resolve,
      onOpen: (chip: Chip) => {
        if (chip.kind === 'link') {
          openUrl(chip.url)
          return
        }
        if (chip.kind === 'session') {
          if (chip.sessionId) openSession(chip.sessionId)
          return
        }
        const attachment = chip.attachmentId
          ? attachments.find((a) => a.id === chip.attachmentId)
          : undefined
        let path = chip.path ?? null
        if (attachment?.uri && refs?.root) {
          const inside = parseFileRef(attachment.uri, refs.root)
          path = inside?.path ?? null
        }
        if (!path) {
          if (attachment?.type !== 'image') {
            Alert.alert('打不开', '它不在这个会话的文件夹里，请在电脑上查看。')
          }
          return
        }
        if (chip.kind === 'folder') {
          if (mayOpenFiles(sessionId))
            router.push({ pathname: '/files/[id]', params: { id: sessionId, dir: path } })
        } else {
          const line = chip.lines ? Number(chip.lines.split('–')[0]) : null
          openFile(sessionId, path, line)
        }
      },
    }),
    [resolve, attachments, sessionId, refs?.root],
  )

  // A file a mention names is its chip in the text; pictures stay above as thumbnails.
  const named = useMemo(() => {
    const ids = new Set<string>()
    if (!mentions) return ids
    for (const chip of [...text.matchAll(/[@＠](\S+)/g)]) {
      const target = resolve(chip[1]!.replace(/[.,;:!?)\]}>'"。，；：！？）、]+$/, ''))
      if (target?.attachmentId) ids.add(target.attachmentId)
      if (target?.sessionId) ids.add(target.sessionId)
    }
    return ids
  }, [text, mentions, resolve])
  const tiles = carried.filter(
    (ref): ref is Exclude<ContentRef, { kind: 'image' }> =>
      ref.kind !== 'image' &&
      pictureOf(ref) === null &&
      !(ref.kind === 'attachment' && named.has(ref.attachment.id)) &&
      !(ref.kind === 'session' && named.has(ref.sessionId)),
  )

  // The command the text starts with reads as the composer's: colored, and tapped, it goes into
  // the composer to be sent again.
  const lead = leadingCommand(text, commands ?? [])
  const name = lead ? text.slice(1, lead) : null
  const whole = useClampOpen(`user:${props.id ?? ''}`)
  const body = clampedText(name ? text.slice(lead).replace(/^ /, '') : text, whole)
  const head = name ? (
    <Text
      style={{ color: c.tint, fontWeight: '600' }}
      {...(command ? { onPress: () => command(name) } : {})}
      accessibilityRole={command ? 'button' : undefined}
    >
      <Text style={{ opacity: 0.55 }}>/</Text>
      {name}
      {body ? ' ' : ''}
    </Text>
  ) : undefined

  const note = props.from
    ? props.from.handoff
      ? `接着 ${props.from.title}`
      : `来自 ${props.from.title}`
    : props.device
      ? `从 ${props.device.name} 发送`
      : null

  // Huli: back to this message, with a preview of what leaves and what the files would become.
  const rewindItems: MenuNode[] = []
  const entryId = props.id
  if (rewind && entryId && !props.steered && !props.from) {
    rewindItems.push(
      {
        key: 'edit-from-here',
        label: '从这里重新编辑',
        icon: 'pencil',
        onPress: () => rewind(entryId, 'edit'),
      },
      {
        key: 'rewind-to-here',
        label: '回退到这里',
        icon: 'arrow.uturn.backward',
        onPress: () => rewind(entryId, 'rewind'),
      },
    )
  }

  const menu: MenuNode[] = [
    {
      key: 'copy',
      label: '复制',
      icon: 'doc.on.doc',
      onPress: () => void copyText(copiedText(content)),
    },
    {
      key: 'select',
      label: '选择文本',
      icon: 'character.cursor.ibeam',
      onPress: () => selectText({ text }),
    },
    {
      key: 'markdown',
      label: '复制为 Markdown',
      icon: 'doc.plaintext',
      onPress: () => void copyText(text),
    },
    ...rewindItems,
    ...(alsoAsk
      ? [
          {
            key: 'also-ask',
            label: '也发给别的智能体',
            icon: 'person.2' as const,
            onPress: alsoAsk.open,
          },
        ]
      : []),
  ]

  return (
    <View style={styles.root}>
      {pictures.length > 0 && (
        <View style={styles.wide}>
          <PictureStrip pictures={pictures} align="end" />
        </View>
      )}
      {tiles.length > 0 && <RefTiles refs={tiles} align="end" />}
      {text ? (
        <ContextMenu items={menu} fit="content">
          {(longPress) => {
            const bubble = (
              <Clamp
                maxHeight={COLLAPSED_HEIGHT}
                align="end"
                {...(props.id !== undefined ? { id: `user:${props.id}` } : {})}
              >
                <Markdown markdown={body} chips={chips} head={head} />
              </Clamp>
            )
            // The system's context menu lifts the bubble itself; a press scale of ours under it
            // shrank as a scroll began on the bubble and sprang back as it took over.
            return longPress ? (
              <PressScale
                scale={0.98}
                unstable_pressDelay={120}
                onLongPress={longPress}
                delayLongPress={350}
                style={[styles.bubble, { backgroundColor: s.bubble }]}
              >
                {bubble}
              </PressScale>
            ) : (
              <View style={[styles.bubble, { backgroundColor: s.bubble }]}>{bubble}</View>
            )
          }}
        </ContextMenu>
      ) : null}
      {(props.steered || props.at !== undefined) && (
        <View style={styles.metaRow}>
          {props.steered && (
            <View style={styles.steered}>
              <Icon
                icon={G.child}
                size={11}
                color={c.textTertiary}
                style={{ transform: [{ scaleX: -1 }] }}
              />
              <Text style={[styles.meta, { color: c.textTertiary }]}>已插入当前对话</Text>
            </View>
          )}
          {/* A clock time, as the turn's footer says when it ended: the two read together. */}
          {props.at !== undefined && (
            <Text style={[styles.meta, { color: c.textTertiary }]}>{momentText(props.at)}</Text>
          )}
        </View>
      )}
      {note && <Text style={[styles.meta, { color: c.textTertiary }]}>{note}</Text>}
    </View>
  )
})

const styles = StyleSheet.create({
  root: { alignItems: 'flex-end', gap: 6, paddingLeft: 48 },
  wide: { alignSelf: 'stretch', marginLeft: -48 },
  bubble: {
    borderRadius: 20,
    borderBottomRightRadius: 6,
    paddingHorizontal: 15,
    paddingVertical: 10,
  },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginRight: 4 },
  steered: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  meta: { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
})
