import { describe, expect, it } from 'vitest'
import type { LinkState } from '@shared/remote/link'
import type { Welcome } from '@shared/remote/protocol'
import {
  canEditFile,
  EDIT_LIMIT,
  editFailure,
  editProblem,
  editRequest,
  editorText,
  fileText,
  previewEdit,
  type TextFile,
} from '../src/fileEdit'

const connected = (features = ['host-fs']): LinkState => ({
  kind: 'connected',
  session: 1,
  welcome: { role: 'owner', features } as Welcome,
})
const path = 'src/test.ts'
const version = 'b'.repeat(64)
function file(text: string): TextFile {
  return {
    kind: 'text',
    path,
    version,
    editable: true,
    text,
    size: new TextEncoder().encode(text).length,
  }
}

describe('mobile project text edits', () => {
  it('requires a live owner connection with the host capability', () => {
    const base = file('')
    expect(canEditFile(connected(), base, path)).toBe(true)
    for (const state of [
      connected([]),
      connected(['guest', 'host-fs']),
      { kind: 'connecting' as const },
    ]) {
      expect(canEditFile(state, base, path)).toBe(false)
      expect(editRequest(state, '/project', path, base, 'a')).toBeNull()
    }
  })

  it('requires complete, editable UTF-8 text and a real hash', () => {
    const base = file('纸鸢')
    for (const content of [
      null,
      { kind: 'binary' as const, path, size: 1 },
      { kind: 'too-large' as const, path, size: 300000, limit: 1 },
      {
        kind: 'media' as const,
        path,
        media: { kind: 'image' as const, size: 2, mimeType: 'image/png' as const, name: 'a' },
      },
      { ...base, editable: false },
      { ...base, truncated: true },
      { ...base, version: '' },
      { ...base, size: 2 },
      file('a\0b'),
      file('\uD800'),
    ])
      expect(canEditFile(connected(), content, path)).toBe(false)
    expect(canEditFile(connected(), base, path)).toBe(true)
    for (const bad of ['.git/HEAD', 'sub/.GIT/config', '../outside', '/tmp/file', 'C:\\test']) {
      expect(canEditFile(connected(), { ...base, path: bad }, bad)).toBe(false)
    }
  })

  it('counts UTF-8 bytes both before and after editing', () => {
    const full = file('🪁'.repeat(EDIT_LIMIT / 4))
    expect(canEditFile(connected(), full, path)).toBe(true)
    expect(canEditFile(connected(), file(full.text + 'a'), path)).toBe(false)
    expect(editRequest(connected(), '/project', path, full, full.text + 'a')).toBeNull()
    expect(editProblem('字'.repeat(90000))).toContain('256 KiB')
  })

  it('preserves the original BOM and line endings through the native text input', () => {
    for (const raw of ['\uFEFFone\r\ntwo\r\n', 'one\ntwo', 'one\r\ntwo\n', '']) {
      expect(fileText(raw, editorText(raw))).toBe(raw)
    }
    expect(fileText('\uFEFFa\r\nb', 'a\nc\nd')).toBe('\uFEFFa\r\nc\r\nd')
  })

  it('previews unified hunks, changed long-line tails and final newlines', () => {
    const diff = previewEdit('one\ntwo\n', 'one\n三\n')
    expect(diff.rows.map((row) => row.text)).toEqual(['@@ -1,2 +1,2 @@', 'one', 'two', '三'])
    expect([diff.insertions, diff.deletions]).toEqual([1, 1])
    const long = 'a'.repeat(1999) + '🪁' + 'b'.repeat(2200)
    const wrapped = previewEdit(long, long + 'tail')
    expect(
      wrapped.rows
        .filter((row) => row.kind === 'add')
        .map((row) => row.text)
        .join(''),
    ).toBe(long + 'tail')
    expect(wrapped.insertions).toBe(1)
    expect(previewEdit('one', 'one\n').rows.at(-1)?.text).toContain('新增换行')
    expect(previewEdit('one\n', 'one').deletions).toBe(1)
    expect(previewEdit('same', 'same').rows).toEqual([])
  })

  it('only submits the original version, including on retry and clearing a file', () => {
    const base = file('before')
    const makeRequest = () => editRequest(connected(), '/project', path, base, '')
    expect(makeRequest()).toEqual({ projectPath: '/project', path, text: '', version })
    expect(editRequest(connected(), '/project', path, base, 'before')).toBeNull()
    expect(editRequest(connected(), '/project', 'other.ts', base, 'changed')).toBeNull()
    expect(
      editRequest(connected(), '/project', path, { ...base, version: '' }, 'changed'),
    ).toBeNull()
    const error = editFailure({ code: 'conflict', message: 'File has changed' })
    expect(error.conflict).toBe(true)
    expect(error.message).toContain('重新加载')
    expect(makeRequest()?.version).toBe(version)
  })

  it('distinguishes permission, transport and unknown failures from conflicts', () => {
    for (const code of ['restricted', 'forbidden'])
      expect(editFailure({ code })).toEqual({
        conflict: false,
        message: expect.stringContaining('权限'),
      })
    expect(editFailure({ code: 'host_offline' }).message).toContain('没有连上')
    expect(editFailure(null)).toEqual({
      conflict: false,
      message: expect.stringContaining('保存失败'),
    })
  })
})
