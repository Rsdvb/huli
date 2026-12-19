import { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { usePreventRemove } from 'expo-router'
import type { DeviceFileContent } from '@shared/files'
import { Button, confirm } from '../manage/kit'
import { readProjectFile, saveProjectFile, type FileSource } from '../files'
import {
  editFailure,
  editProblem,
  editorText,
  fileText,
  previewEdit,
  type TextFile,
} from '../fileEdit'
import { errorText } from '../git'
import { showNotice } from '../ui/NoticeBar'
import { copyText } from '../ui/session/feedback'
import { baseName } from '../ui/session/format'
import { MONO, useSessionTokens } from '../ui/session/palette'
import { space, type as typeScale } from '../ui/tokens'
import { DiffView } from './DiffView'

export interface EditSession extends FileSource {
  base: TextFile
}

export function ProjectFileEditor({
  source,
  writable,
  close,
}: {
  source: EditSession
  writable: boolean
  close(content?: DeviceFileContent): void
}) {
  const { c, s } = useSessionTokens()
  const insets = useSafeAreaInsets()
  const { base } = source
  const [draft, setDraft] = useState(() => editorText(base.text))
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState<'save' | 'reload' | null>(null)
  const pending = useRef(false)
  const [failure, setFailure] = useState<ReturnType<typeof editFailure> | null>(null)
  const [leaving, setLeaving] = useState(false)
  const text = useMemo(() => fileText(base.text, draft), [base, draft])
  const problem = useMemo(() => editProblem(text), [text])
  const dirty = text !== base.text
  // Keep the diff off the keystroke path. Preview always uses the latest input.
  const [settled, setSettled] = useState(base.text)
  useEffect(() => {
    if (problem || review) return
    const timer = setTimeout(() => setSettled(text), 180)
    return () => clearTimeout(timer)
  }, [text, problem, review])
  const compared = review ? text : settled
  const diff = useMemo(() => previewEdit(base.text, compared), [base, compared])
  const canSave = dirty && writable && !problem && !failure?.conflict && !busy

  const discard = async () =>
    !dirty ||
    confirm({
      title: '放弃未保存的改动？',
      message: '放弃后，手机上的草稿将丢失。',
      confirm: '放弃改动',
    })
  usePreventRemove(!leaving && (dirty || !!busy), ({ repeat }) => {
    if (pending.current) return
    void discard().then((ok) => {
      if (!ok) return
      setLeaving(true)
      repeat()
    })
  })

  const save = async () => {
    if (pending.current || !canSave || !review) return
    pending.current = true
    setBusy('save')
    try {
      const written = await saveProjectFile(source, base, text)
      showNotice({ text: '已保存到电脑', tone: 'success' })
      close(written)
    } catch (error) {
      setFailure(editFailure(error))
    } finally {
      pending.current = false
      setBusy(null)
    }
  }

  const reload = async () => {
    if (
      pending.current ||
      !writable ||
      !(await confirm({
        title: '重新加载电脑上的文件？',
        message: '加载成功后会丢弃当前草稿，电脑上的文件不会被修改。',
        confirm: '重新加载',
      }))
    )
      return
    pending.current = true
    setBusy('reload')
    try {
      close(await readProjectFile(source))
    } catch (error) {
      setFailure({ conflict: true, message: errorText(error, '重新加载失败，已保留草稿。') })
    } finally {
      pending.current = false
      setBusy(null)
    }
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.flex, { paddingTop: insets.top, backgroundColor: c.bg }]}
    >
      <View style={styles.bar}>
        <Button
          label={review ? '返回编辑' : '取消'}
          tone="plain"
          disabled={!!busy}
          onPress={() => {
            if (review) setReview(false)
            else
              void discard().then((ok) => {
                if (ok) close()
              })
          }}
        />
        <View style={styles.flex}>
          <Text
            style={[typeScale.subhead, styles.center, { color: c.text }]}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {baseName(source.path)}
          </Text>
          <Text
            style={[typeScale.footnote, styles.center, { color: c.textSecondary }]}
            numberOfLines={1}
          >
            {review ? '保存预览' : dirty ? '未保存' : '编辑'}
            {dirty && compared === text ? '  +' + diff.insertions + ' −' + diff.deletions : ''}
          </Text>
        </View>
        <Button
          label={review ? '确认保存' : '保存'}
          tone="primary"
          disabled={!canSave}
          busy={busy === 'save'}
          onPress={() => {
            if (review) void save()
            else setReview(true)
          }}
        />
      </View>
      {!writable || problem || failure ? (
        <View style={styles.warning}>
          <Text style={[typeScale.footnote, { color: c.danger }]}>
            {!writable
              ? '连接或项目权限已变化，暂停保存。草稿仍在。'
              : (problem ?? failure?.message)}
          </Text>
          <View style={styles.actions}>
            <Button label="复制草稿" onPress={() => void copyText(text, '已复制草稿')} />
            {failure?.conflict ? (
              <Button
                label="重新加载"
                disabled={!writable || !!busy}
                busy={busy === 'reload'}
                onPress={() => void reload()}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      <View style={[styles.body, { borderColor: s.codeBorder }]}>
        {review ? (
          <DiffView diff={diff} />
        ) : (
          <TextInput
            multiline
            autoFocus
            autoCorrect={false}
            spellCheck={false}
            autoCapitalize="none"
            smartInsertDelete={false}
            textAlignVertical="top"
            underlineColorAndroid="transparent"
            accessibilityLabel="文件内容"
            value={draft}
            onChangeText={(value) => {
              setDraft(value)
              if (failure && !failure.conflict) setFailure(null)
            }}
            style={[styles.input, { color: c.text, paddingBottom: insets.bottom + space.lg }]}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', padding: space.sm, gap: space.xs },
  center: { textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  warning: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.sm },
  body: { flex: 1, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, padding: space.lg, fontFamily: MONO, fontSize: 15, lineHeight: 22 },
})
