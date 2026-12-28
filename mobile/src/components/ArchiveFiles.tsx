// Huli: what a zip holds, in place of saying that it is no text, as the desktop's file panel lists
// it (features/files/archive-files.tsx): its files with their sizes. Nothing in it is unpacked.

import { useMemo } from 'react'
import { FlatList, StyleSheet, Text, View } from 'react-native'
import type { ArchiveListing } from '@shared/archive-listing'
import { formatBytes } from '../attachments'
import { baseName, dirName } from '../ui/session/format'
import { G, Icon } from '../ui/session/icons'
import { useSessionTokens } from '../ui/session/palette'

export function ArchiveFiles(props: { archive: ArchiveListing; size: number }) {
  const { c } = useSessionTokens()
  const { archive } = props
  const files = useMemo(
    () => [...archive.files].sort((a, b) => a.path.localeCompare(b.path, 'zh', { numeric: true })),
    [archive],
  )
  const more = archive.count - files.length
  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={files}
      keyExtractor={(_, index) => String(index)}
      initialNumToRender={30}
      ListHeaderComponent={
        <View style={styles.head}>
          <Text style={[styles.title, { color: c.text }]}>里面有 {archive.count} 个文件</Text>
          <Text style={[styles.small, { color: c.textSecondary }]}>
            压缩包 {formatBytes(props.size)}，解开后 {formatBytes(archive.unpacked)}
          </Text>
        </View>
      }
      renderItem={({ item }) => {
        const folder = dirName(item.path)
        return (
          <View
            style={styles.row}
            accessible
            accessibilityLabel={`${item.path}，${formatBytes(item.size)}`}
          >
            <Icon icon={G.file} size={15} color={c.textTertiary} />
            <View style={styles.name}>
              <Text style={[styles.text, { color: c.text }]} numberOfLines={1}>
                {baseName(item.path)}
              </Text>
              {folder ? (
                <Text
                  style={[styles.small, { color: c.textTertiary }]}
                  numberOfLines={1}
                  ellipsizeMode="head"
                >
                  {folder}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.small, { color: c.textTertiary }]}>{formatBytes(item.size)}</Text>
          </View>
        )
      }}
      ListFooterComponent={
        more > 0 ? (
          <Text style={[styles.more, styles.small, { color: c.textTertiary }]}>
            还有 {more} 个文件没有列出
          </Text>
        ) : undefined
      }
    />
  )
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  head: { paddingVertical: 14, gap: 2 },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 4 },
  name: { flex: 1, minWidth: 0 },
  text: { fontSize: 15, lineHeight: 20 },
  small: { fontSize: 12.5, lineHeight: 17, fontVariant: ['tabular-nums'] },
  more: { paddingVertical: 12 },
})
