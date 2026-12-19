import type { HostParams } from '@shared/agent-host'
import type { DeviceFileContent } from '@shared/files'
import type { LinkState } from '@shared/remote/link'
import { GUEST_FEATURE } from '@shared/remote/protocol'
import { HOST_FS_FEATURE } from '@shared/remote/streams'
import { diffTexts, type Diff } from './diff'
import { hostErrorText } from './hostErrors'

export type TextFile = Extract<DeviceFileContent, { kind: 'text' }>
export const EDIT_LIMIT = 256 * 1024

// All roles currently say "owner". The server withholds host-fs from
// demos and guests. Older hosts without this signal stay view-only too.
export function canWriteProject(state: LinkState): boolean {
  if (state.kind !== 'connected') return false
  const { role, features } = state.welcome
  return role === 'owner' && !features.includes(GUEST_FEATURE) && features.includes(HOST_FS_FEATURE)
}

export function editProblem(text: string, expectedSize?: number): string | null {
  const size = text.length > EDIT_LIMIT ? text.length : new TextEncoder().encode(text).length
  if (size > EDIT_LIMIT) return '文件超过 256 KiB，无法在手机上保存。'
  if (expectedSize !== undefined && size !== expectedSize) return '文件内容不完整。'
  if (text.includes('\0') || /[\uD800-\uDFFF]/u.test(text))
    return '内容含有无效的文本字符，请检查后再保存。'
  return null
}

export function canEditFile(
  state: LinkState,
  file: (DeviceFileContent & { truncated?: boolean }) | null,
  path: string,
): file is TextFile {
  return (
    canWriteProject(state) &&
    file?.kind === 'text' &&
    file.editable === true &&
    !file.truncated &&
    file.path === path &&
    !path.includes('\\') &&
    !path.includes(':') &&
    path.split('/').every((p) => p && p !== '.' && p !== '..' && p.toLowerCase() !== '.git') &&
    /^[0-9a-f]{64}$/.test(file.version) &&
    Number.isSafeInteger(file.size) &&
    file.size <= EDIT_LIMIT &&
    !editProblem(file.text, file.size)
  )
}

// Preserve the BOM outside the input and use LF while the keyboard is active.
export function editorText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
}

export function fileText(original: string, draft: string): string {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
  const lf = draft.replace(/\r\n/g, '\n')
  if (!original.includes('\r\n')) return bom + lf
  if (!/(^|[^\r])\n/.test(original)) return bom + lf.replace(/\n/g, '\r\n')
  // For a file with mixed endings retain the separator at each line position.
  const endings = original.match(/\r?\n/g)!
  let index = 0
  return bom + lf.replace(/\n/g, () => endings[index++] ?? endings[0]!)
}

export function previewEdit(original: string, text: string): Diff {
  const diff = diffTexts(original, text, { fullLines: true })
  // splitLines deliberately ignores a trailing newline. Show that edit too.
  if (original.endsWith('\n') !== text.endsWith('\n')) {
    const added = text.endsWith('\n')
    diff.rows.push({ kind: 'hunk', text: added ? '文件末尾新增换行' : '文件末尾移除换行' })
    if (!diff.insertions && !diff.deletions) {
      if (added) diff.insertions++
      else diff.deletions++
    }
  }
  if (original !== text && !diff.rows.length) diff.rows.push({ kind: 'hunk', text: '换行符已更改' })
  return diff
}

// Only a non-null original hash is allowed, even after a conflict or a retry.
export function editRequest(
  state: LinkState,
  projectPath: string,
  path: string,
  file: TextFile,
  text: string,
): HostParams<'files.write'> | null {
  if (!projectPath || !canEditFile(state, file, path) || text === file.text || editProblem(text))
    return null
  return { projectPath, path, version: file.version, text }
}

export function editFailure(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'conflict')
    return {
      conflict: true,
      message: '电脑上的文件已更改，未覆盖。可以先复制草稿，再重新加载电脑上的版本。',
    }
  if (code === 'restricted' || code === 'forbidden')
    return { conflict: false, message: '电脑拒绝了写入，请检查文件和设备权限。草稿仍在。' }
  return { conflict: false, message: hostErrorText(error, '保存失败，请稍后重试。') }
}
