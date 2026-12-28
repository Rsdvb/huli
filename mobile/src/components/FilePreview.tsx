// Huli: a file of a session's folder as what it describes rather than its text: Markdown as replies
// are drawn, and a diagram or an SVG as its picture. Its links and pictures start from the file's
// own folder, and a link to a heading further down goes there.

import { useCallback, useId, useMemo, useRef } from 'react'
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native'
import { FileRefs } from '../ui/session/fileRefs'
import {
  findHeading,
  headingSlug,
  RevealContext,
  SeekContext,
  type AnchorTarget,
} from '../ui/session/anchors'
import { extensionOf } from '../ui/session/format'
import { inline, parseBlocks, splitReply, type ReplyPart } from '../ui/session/markdown'
import { withFrontMatter, withReferences } from '../ui/session/markdownFile'
import { inlineText } from '../ui/session/markdownInline'
import { partGap } from '../ui/session/look'
import { MONO, useSessionTokens } from '../ui/session/palette'
import { FONT_SCALE } from '../ui/tokens'
import { DrawnBlock } from './DrawnBlock'
import { Markdown } from './Markdown'
import { ReplyPicture } from './ReplyPicture'

export type FilePreviewKind = 'markdown' | 'mermaid' | 'svg'

const KINDS: Readonly<Record<string, FilePreviewKind>> = {
  md: 'markdown',
  markdown: 'markdown',
  mmd: 'mermaid',
  mermaid: 'mermaid',
  svg: 'svg',
}

/** What a file is drawn as, by its name; null for one shown as its text alone. */
export function filePreviewKind(path: string): FilePreviewKind | null {
  const extension = extensionOf(path)
  return Object.hasOwn(KINDS, extension) ? KINDS[extension]! : null
}

/** Room above a heading a link went to. */
const ANCHOR_ROOM = 12
/** How often a heading is looked for once the list has moved to its part. */
const LOOKS = 8

const holdsHeading = (part: ReplyPart, slug: string): boolean =>
  part.text.includes('#') || /<h[1-6]|^\s*(?:=+|-+)\s*$/im.test(part.text)
    ? parseBlocks(part.text).some(
        (block) => block.kind === 'heading' && headingSlug(inlineText(inline(block.text))) === slug,
      )
    : false

export function FilePreview(props: {
  kind: FilePreviewKind
  sessionId: string
  /** The session's folder and its files, once read. */
  folder: string
  known: ReadonlySet<string> | null
  path: string
  /** The file's text; null for an SVG the computer describes as a picture. */
  text: string | null
  bottom: number
}) {
  const { kind, sessionId, folder, known, path, text } = props
  const { c } = useSessionTokens()
  const refs = useMemo(
    () => ({ sessionId, root: folder, known, base: path.split('/').slice(0, -1).join('/') }),
    [sessionId, folder, known, path],
  )
  if (kind === 'markdown') {
    return (
      <FileRefs.Provider value={refs}>
        <MarkdownFile text={text ?? ''} bottom={props.bottom} />
      </FileRefs.Provider>
    )
  }
  return (
    <ScrollView contentContainerStyle={[styles.picture, { paddingBottom: props.bottom + 24 }]}>
      {text === null ? (
        <ReplyPicture source={{ sessionId, path }} alt="" />
      ) : (
        <DrawnBlock
          kind={kind}
          source={text}
          open={false}
          code={
            <Text
              selectable
              maxFontSizeMultiplier={FONT_SCALE.dense}
              style={[styles.code, { color: c.text }]}
            >
              {text}
            </Text>
          }
        />
      )}
    </ScrollView>
  )
}

function MarkdownFile(props: { text: string; bottom: number }) {
  const { text } = props
  const scope = useId()
  const parts = useMemo(() => splitReply(withReferences(withFrontMatter(text))).parts, [text])
  const list = useRef<FlatList<ReplyPart>>(null)
  const scrolled = useRef(0)

  const reveal = useCallback((target: AnchorTarget) => {
    const frame = list.current?.getNativeScrollRef() as unknown as AnchorTarget | null
    frame?.measureInWindow((_left, top) => {
      target.measureInWindow((_x, y) => {
        const offset = Math.max(0, scrolled.current + y - top - ANCHOR_ROOM)
        list.current?.scrollToOffset({ offset, animated: true })
      })
    })
  }, [])

  // A heading further down than the list has drawn: go to its part, then to it once it is there.
  const seek = useCallback(
    (slug: string) => {
      const index = parts.findIndex((part) => holdsHeading(part, slug))
      if (index === -1) return false
      list.current?.scrollToIndex({ index, animated: false })
      let left = LOOKS
      const look = () => {
        const target = findHeading(scope, slug)
        if (target) reveal(target)
        else if (left-- > 0) setTimeout(look, 80)
      }
      setTimeout(look, 80)
      return true
    },
    [parts, reveal, scope],
  )

  return (
    <RevealContext value={reveal}>
      <SeekContext value={seek}>
        <FlatList
          ref={list}
          data={parts}
          keyExtractor={(part) => String(part.index)}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={9}
          scrollEventThrottle={32}
          onScroll={(event) => {
            scrolled.current = event.nativeEvent.contentOffset.y
          }}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            // Its place is only known near what is drawn, so go about there and ask again.
            list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
            setTimeout(() => list.current?.scrollToIndex({ index, animated: false }), 60)
          }}
          contentContainerStyle={[styles.article, { paddingBottom: props.bottom + 32 }]}
          renderItem={({ item }) => (
            <View style={item.index > 0 ? { marginTop: partGap(item.joint) } : undefined}>
              <Markdown
                markdown={item.text}
                anchors={scope}
                flow
                {...(item.index > 0 ? { continues: true } : {})}
              />
            </View>
          )}
        />
      </SeekContext>
    </RevealContext>
  )
}

const styles = StyleSheet.create({
  article: {
    width: '100%',
    maxWidth: 740,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  picture: { flexGrow: 1, padding: 20, justifyContent: 'center' },
  code: { fontFamily: MONO, fontSize: 12.5, lineHeight: 18 },
})
