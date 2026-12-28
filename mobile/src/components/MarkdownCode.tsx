// A reply's code in a card: its language or file, a copy button and a light tint, a long one
// folded.

import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { ContextMenu } from '../ui/ContextMenu'
import { LongPressView } from '../ui/LongPressView'
import type { MenuNode } from '../ui/menu'
import { textKey, useDisclosure } from '../ui/session/disclosure'
import { copyText } from '../ui/session/feedback'
import { knownFileRef, openFile } from '../ui/session/fileRefs'
import { highlight } from '../ui/session/highlight'
import { G, Icon } from '../ui/session/icons'
import type { Look } from '../ui/session/look'
import { MONO } from '../ui/session/palette'
import { PressScale } from '../ui/session/Press'
import { selectText } from '../ui/session/SelectText'

/** Blocks longer than this many lines start folded, showing FOLDED_LINES of them. */
const FOLD_OVER = 20
const FOLDED_LINES = 7

const QUOTED = /\b(?:title|file|filename|name)=(?:"([^"]+)"|'([^']+)'|(\S+))/
const PATHLIKE = /^(?:[\w.~@-]+[\\/])*[\w.@-]*\.[\w-]+$|^(?:[\w.~@-]+[\\/])+[\w.@-]+$/

/** The file a fence names: `title="src/a.ts"`, a path in its meta, or `ts:src/a.ts`. */
function fenceFileName(language: string, meta: string): string | null {
  const colon = language.indexOf(':')
  if (colon > 0 && colon < language.length - 1) return language.slice(colon + 1)
  if (!meta) return null
  const quoted = QUOTED.exec(meta)
  if (quoted) return quoted[1] ?? quoted[2] ?? quoted[3] ?? null
  for (const word of meta.trim().split(/\s+/)) {
    if (word.startsWith('{') || word.includes('=')) continue
    if (PATHLIKE.test(word)) return word
  }
  return null
}

export function CodeBlock(props: { lang: string; meta: string; text: string; look: Look }) {
  const { c, s } = props.look.t
  const [copied, setCopied] = useState(false)
  const [folded, setFolded] = useDisclosure(`code-folded:${textKey(props.text)}`, true)
  const colon = props.lang.indexOf(':')
  const language = colon > 0 ? props.lang.slice(0, colon) : props.lang
  const file = fenceFileName(props.lang, props.meta)
  const start = /\bstartLine=(\d+)/.exec(props.meta)
  const firstLine = start ? Number(start[1]) : null
  const lines = useMemo(() => props.text.replace(/\n$/, '').split('\n'), [props.text])
  const foldable = lines.length > FOLD_OVER
  const shown =
    foldable && folded ? lines.slice(0, FOLDED_LINES).join('\n') : props.text.replace(/\n$/, '')
  const shownCount = foldable && folded ? FOLDED_LINES : lines.length
  // Colored once the list is idle: a block that mounts as the conversation scrolls draws plain
  // text first, and its colors follow in a render that waits for a quiet moment.
  const colored = useDeferredValue(shown, null)
  const highlighted = useMemo(
    () => (colored === null ? null : highlight(colored, language)),
    [colored, language],
  )
  const tokens = colored === shown ? highlighted : null
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    void copyText(props.text, null).then(setCopied)
  }
  const refs = props.look.refs
  const fileRef = file ? knownFileRef(file, refs) : null
  const menu: MenuNode[] = [
    { key: 'copy', label: '复制代码', icon: 'doc.on.doc', onPress: copy },
    {
      key: 'select',
      label: '选择文本',
      icon: 'character.cursor.ibeam',
      onPress: () => selectText({ text: props.text.replace(/\n$/, ''), mono: true }),
    },
  ]
  const head = (
    <View style={[styles.codeHead, { borderBottomColor: s.codeBorder }]}>
      <Text
        style={[
          styles.codeLang,
          { color: fileRef ? c.tint : c.textSecondary, flexShrink: 1 },
          file ? { textTransform: 'none' } : null,
        ]}
        numberOfLines={1}
        ellipsizeMode="head"
        {...(fileRef && refs
          ? { onPress: () => openFile(refs.sessionId, fileRef.path, firstLine ?? fileRef.line) }
          : {})}
      >
        {file ?? (language || '代码')}
      </Text>
      <PressScale
        onPress={copy}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="复制代码"
        style={styles.codeCopy}
      >
        <Icon
          icon={copied ? G.copied : G.copy}
          size={13}
          color={copied ? c.success : c.textSecondary}
        />
        <Text style={[styles.codeLang, { color: copied ? c.success : c.textSecondary }]}>
          {copied ? '已复制' : '复制'}
        </Text>
      </PressScale>
    </View>
  )
  const rowContent = (
    <>
      {firstLine !== null && (
        <Text style={[styles.codeText, styles.gutter, { color: c.textTertiary }]}>
          {Array.from({ length: shownCount }, (_, i) => firstLine + i).join('\n')}
        </Text>
      )}
      {/* The rest of the row and no wider, so lines longer than it scroll rather than run past
          the block's edge, where it clips them. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.codeScroll}
        contentContainerStyle={[styles.codeBody, firstLine !== null && { paddingLeft: 8 }]}
      >
        <Text style={[styles.codeText, { color: c.text }]}>
          {tokens
            ? tokens.map((token, i) =>
                token.kind === 'plain' ? (
                  token.text
                ) : (
                  <Text
                    key={i}
                    style={{
                      color: s.syntax[token.kind],
                      fontStyle: token.kind === 'comment' ? 'italic' : 'normal',
                    }}
                  >
                    {token.text}
                  </Text>
                ),
              )
            : shown}
        </Text>
      </ScrollView>
    </>
  )
  const rowStyle = [styles.codeRow, { backgroundColor: s.code }]
  return (
    <View style={[styles.code, { backgroundColor: s.code, borderColor: s.codeBorder }]}>
      {head}
      <ContextMenu items={menu}>
        {(longPress) => (
          <LongPressView onLongPress={longPress} delayLongPress={350} style={rowStyle}>
            {rowContent}
          </LongPressView>
        )}
      </ContextMenu>
      {foldable && (
        <Pressable
          onPress={() => {
            setFolded((v) => !v)
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          style={({ pressed }) => [
            styles.codeMore,
            { borderTopColor: s.codeBorder, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Icon
            icon={G.down}
            size={11}
            color={c.tint}
            style={folded ? undefined : { transform: [{ rotate: '180deg' }] }}
          />
          <Text style={[styles.codeMoreText, { color: c.tint }]}>
            {folded ? `再显示 ${lines.length - FOLDED_LINES} 行` : '收起'}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  code: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  codeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 12,
    paddingRight: 10,
    height: 34,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  codeLang: { fontSize: 12, fontWeight: '500', textTransform: 'lowercase' },
  codeCopy: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  codeBody: { paddingHorizontal: 12, paddingVertical: 10 },
  codeRow: { flexDirection: 'row' },
  codeScroll: { flex: 1 },
  gutter: {
    paddingLeft: 10,
    paddingVertical: 10,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  codeText: { fontFamily: MONO, fontSize: 13, lineHeight: 20 },
  codeMore: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 34,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  codeMoreText: { fontSize: 12.5, fontWeight: '600' },
})
