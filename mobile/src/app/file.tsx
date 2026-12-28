// One file of a session's folder: its text in monospace with line numbers, scrolled
// sideways rather than wrapped, and a button that copies it all. Markdown, a diagram and an SVG
// show as what they describe first (components/FilePreview.tsx), with their text a tap away. A file
// that is no text, or too long to show, opens in the system's viewer instead; any can go to another
// app.

import { useCallback, useMemo, useState, type ReactElement } from 'react'
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useCachedProjectFiles, useProjectFile } from '../files'
import { canEditFile } from '../fileEdit'
import { ArchiveFiles } from '../components/ArchiveFiles'
import { FilePreview, filePreviewKind } from '../components/FilePreview'
import { ProjectFileEditor, type EditSession } from '../components/ProjectFileEditor'
import { formatBytes } from '../attachments'
import { Button } from '../manage/kit'
import { previewFile as preview } from '../preview/preview'
import { SHARE_LABEL } from '../preview/PreviewSheet'
import { sessionFolder } from '../git'
import { sameFields, useHostSelector, useHostState, useLink, useMay, type HostData } from '../host'
import { ContextMenu } from '../ui/ContextMenu'
import { SegmentedControl, type Segment } from '../ui/SegmentedControl'
import { copyText } from '../ui/session/feedback'
import { baseName, dirName } from '../ui/session/format'
import { GlassHeader } from '../ui/session/GlassHeader'
import { G, Icon } from '../ui/session/icons'
import { MONO, useSessionTokens } from '../ui/session/palette'
import { plainText } from '../ui/session/plainText'
import { RoundButton } from '../ui/session/Press'
import { selectText } from '../ui/session/SelectText'
import { StateView } from '../ui/session/StateView'
import { FONT_SCALE } from '../ui/tokens'

type Shown = 'preview' | 'text'

const SHOWN: readonly Segment<Shown>[] = [
  { key: 'preview', label: '预览' },
  { key: 'text', label: '源码' },
]
/** Text past this opens as text: drawing it would hold the phone up. */
const DRAWN_CHARS = 600_000

export default function FileScreen() {
  const { id, path, line } = useLocalSearchParams<{ id: string; path: string; line?: string }>()
  const { c, s } = useSessionTokens()
  const link = useLink()
  const insets = useSafeAreaInsets()
  // Only the session's folder, so its every turn and status does not draw the file again.
  const { known, folder } = useHostSelector(
    useCallback(
      (d: HostData) => {
        const summary = d.sessions.get(id)
        // A session started with no project has a folder of its own, where its files are.
        return { known: summary !== undefined, folder: summary ? sessionFolder(summary) : null }
      },
      [id],
    ),
    sameFields,
  )
  // The lines follow the system's text size up to the dense cap, and their rows grow with them;
  // React Native scales a line height with its text, so the styles keep the unscaled one.
  const scale = Math.min(useWindowDimensions().fontScale, FONT_SCALE.dense)
  const rowHeight = Math.ceil(LINE * scale)
  const state = useHostState()
  const [editing, setEditing] = useState<EditSession | null>(null)
  const { content, error, reload, accept } = useProjectFile(link, folder, path)
  const [copied, setCopied] = useState(false)
  // Huli: a guest held to a folder reads its files; their agent alone writes there.
  const mayWrite = useMay('files.write')
  const editable = useMemo(
    () => mayWrite && canEditFile(state, content, path),
    [mayWrite, state, content, path],
  )

  const listed = useCachedProjectFiles(link, folder)
  const files = useMemo(() => (listed ? new Set(listed.paths) : null), [listed])
  const drawn = filePreviewKind(path)
  // A reference to a line is about the text.
  const [chosen, setChosen] = useState<Shown | null>(null)
  const long = content?.kind === 'text' && content.text.length > DRAWN_CHARS
  const shown: Shown = drawn === null ? 'text' : (chosen ?? (line || long ? 'text' : 'preview'))
  const picture = drawn === 'svg' && content?.kind === 'media'

  const lines = useMemo(
    () => (content?.kind === 'text' ? content.text.split(/\r?\n/) : []),
    [content],
  )
  const gutter = String(lines.length).length
  // A reference to a line opens the file a few lines above it.
  const target = line ? Math.min(Math.max(0, Number(line) - 4), Math.max(0, lines.length - 1)) : 0
  const marked = line ? Number(line) - 1 : -1
  const selectAll = () => {
    if (content?.kind !== 'text') return
    const read = shown === 'preview' && drawn === 'markdown'
    selectText({
      text: read ? plainText(content.text) : content.text,
      mono: !read,
      title: baseName(path),
    })
  }

  if (editing) {
    const current = editing.link === link && editing.folder === folder && editing.path === path
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <ProjectFileEditor
          source={editing}
          writable={current && editable && editing.base === content}
          close={(next) => {
            if (current && next) accept(editing, next)
            setEditing(null)
          }}
        />
      </>
    )
  }

  let body: ReactElement
  if (error) {
    body = <StateView text={error} tone="danger" retry={reload} />
  } else if (known && !folder) {
    body = <StateView text="这个会话没有项目，没有可看的文件。" icon={G.folder} />
  } else if (!content) {
    body = <StateView loading />
  } else if (folder && drawn && (picture || (content.kind === 'text' && shown === 'preview'))) {
    body = (
      <FilePreview
        kind={drawn}
        sessionId={id}
        folder={folder}
        known={files}
        path={path}
        text={content.kind === 'text' ? content.text : null}
        bottom={insets.bottom}
      />
    )
  } else if (content.kind === 'text') {
    body = (
      <ScrollView horizontal bounces={false} contentContainerStyle={{ minWidth: '100%' }}>
        <FlatList
          data={lines}
          keyExtractor={(_, index) => String(index)}
          initialNumToRender={60}
          maxToRenderPerBatch={80}
          windowSize={21}
          {...(target > 0 && Number.isFinite(target)
            ? {
                initialScrollIndex: target,
                getItemLayout: (_: unknown, index: number) => ({
                  length: rowHeight,
                  offset: rowHeight * index,
                  index,
                }),
              }
            : {})}
          contentContainerStyle={[styles.code, { paddingBottom: insets.bottom + EDGE }]}
          renderItem={({ item, index }) => (
            <ContextMenu
              items={[
                {
                  key: 'copy',
                  label: '复制这一行',
                  icon: 'doc.on.doc',
                  onPress: () => void copyText(item),
                },
                { key: 'select', label: '选择文本', icon: 'text.cursor', onPress: selectAll },
              ]}
            >
              {(longPress) => (
                <Pressable
                  {...(longPress ? { onLongPress: longPress, delayLongPress: 350 } : {})}
                  style={[
                    styles.line,
                    { height: rowHeight, backgroundColor: c.bg },
                    index === marked && { backgroundColor: s.inlineCode },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={FONT_SCALE.dense}
                    style={[
                      styles.number,
                      { color: c.textTertiary, width: (gutter * 8 + 8) * scale },
                    ]}
                  >
                    {index + 1}
                  </Text>
                  <Text
                    maxFontSizeMultiplier={FONT_SCALE.dense}
                    style={[styles.text, { color: c.text }]}
                  >
                    {item || ' '}
                  </Text>
                </Pressable>
              )}
            </ContextMenu>
          )}
        />
      </ScrollView>
    )
  } else {
    const archived = content.kind !== 'media' && content.archive ? content : null
    const text =
      content.kind === 'too-large'
        ? `这个文件有 ${formatBytes(content.size)}，超过了 ${formatBytes(content.limit)}，这里不显示，可以用系统的预览打开。`
        : content.kind === 'binary'
          ? `这是一个二进制文件（${formatBytes(content.size)}），没法当作文本显示，可以用系统的预览打开。`
          : '这是一个媒体文件，可以用系统的预览打开。'
    body = (
      <View style={styles.other}>
        {archived?.archive ? (
          <ArchiveFiles archive={archived.archive} size={archived.size} />
        ) : (
          <StateView text={text} icon={G.file} />
        )}
        <View style={[styles.otherButtons, { paddingBottom: insets.bottom + 24 }]}>
          <Button
            label="预览"
            tone="primary"
            icon="doc"
            wide
            onPress={() => preview({ sessionId: id, path }, 'view')}
          />
          <Button
            label={SHARE_LABEL}
            icon="external"
            wide
            onPress={() => preview({ sessionId: id, path }, 'share')}
          />
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <GlassHeader
        title={baseName(path)}
        subtitle={dirName(path) || (folder ? baseName(folder) : null)}
        subtitlePath
        right={
          content?.kind === 'text' ? (
            <View style={styles.actions}>
              <RoundButton
                tone="glass"
                size={44}
                onPress={() => preview({ sessionId: id, path }, 'share')}
                accessibilityLabel={SHARE_LABEL}
              >
                <Icon icon={G.share} size={17} color={c.text} />
              </RoundButton>
              <RoundButton tone="glass" size={44} onPress={selectAll} accessibilityLabel="选择文本">
                <Icon icon={G.select} size={17} color={c.text} />
              </RoundButton>
              <RoundButton
                tone="glass"
                size={44}
                onPress={() =>
                  void copyText(content.text).then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1500)
                  })
                }
                accessibilityLabel="复制全文"
              >
                <Icon icon={copied ? G.copied : G.copy} size={17} color={c.text} />
              </RoundButton>
            </View>
          ) : null
        }
      />
      {folder && content?.kind === 'text' && (editable || drawn) ? (
        <View style={styles.edit}>
          {drawn ? (
            <View style={styles.choice}>
              <SegmentedControl<Shown> segments={SHOWN} value={shown} onChange={setChosen} />
            </View>
          ) : null}
          <Text style={{ color: c.textSecondary, flex: 1 }} numberOfLines={1}>
            {formatBytes(content.size)}
            {drawn ? '' : ' · UTF-8'}
          </Text>
          {editable ? (
            <Button
              label="编辑"
              onPress={() => {
                if (canEditFile(link.state, content, path))
                  setEditing({ link, folder, path, base: content })
              }}
            />
          ) : null}
        </View>
      ) : null}
      <View style={[styles.frame, { borderColor: s.codeBorder }]}>{body}</View>
    </View>
  )
}

/** A line's height at the system's own text size. */
const LINE = 18
/** Room above the first line and below the last, over the home indicator. */
const EDGE = 10

const styles = StyleSheet.create({
  edit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  choice: { width: 160 },
  frame: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', gap: 8 },
  other: { flex: 1 },
  otherButtons: { paddingHorizontal: 24, gap: 10 },
  code: { paddingTop: EDGE, paddingRight: 16 },
  line: { flexDirection: 'row' },
  number: { fontFamily: MONO, fontSize: 12, lineHeight: LINE, textAlign: 'right', marginRight: 10 },
  text: { fontFamily: MONO, fontSize: 12.5, lineHeight: LINE },
})
