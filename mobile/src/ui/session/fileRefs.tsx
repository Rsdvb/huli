// File references in what a session shows, as the desktop's file-refs.ts reads them: `src/x.ts`,
// `./src/x.ts:12`, `src/x.ts#L12`, or an absolute path or a `file:` URI inside the session's
// folder. A reference that names one of the folder's files opens it on the file screen, or in the
// system's viewer when it is a document.

import { createContext, useContext } from 'react'
import { router } from 'expo-router'
import { opensInViewer } from '../../preview/kinds'
import { previewFile } from '../../preview/preview'
import { relativePath } from './format'
import { mayReadFiles } from '../../host'
import { showNotice } from '../NoticeBar'

export interface FileRef {
  /** Relative to the folder's root, with `/`. */
  path: string
  line: number | null
}

export interface FileRefsContext {
  sessionId: string
  /** The session's folder; null for a session without a project. */
  root: string | null
  /** The folder's files, once read; null until then, when nothing reads as a file. */
  known: ReadonlySet<string> | null
  /**
   * For the text of a file, the file's folder, relative to the root and '' at it: where its own
   * links start. None for a reply, whose paths start at the root.
   */
  base?: string
}

export const FileRefs = createContext<FileRefsContext | null>(null)

export function useFileRefs(): FileRefsContext | null {
  return useContext(FileRefs)
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i
const FILE_URI = /^file:/i
const LINE_SUFFIX = /^(.*?)(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)$/

function fileUriPath(uri: string): string | null {
  const match = /^file:\/\/([^/]*)(\/.*)$/i.exec(uri)
  if (!match || (match[1] !== '' && match[1] !== 'localhost')) return null
  try {
    const path = decodeURIComponent(match[2]!)
    return /^\/[a-z]:\//i.test(path) ? path.slice(1) : path
  } catch {
    return null
  }
}

/** A file reference as replies write them; null for anything else, such as a URL. */
export function parseFileRef(text: string, root: string): FileRef | null {
  let value = text.trim()
  if (!value || /\s/.test(value) || value.startsWith('#') || value.startsWith('//')) return null
  if (FILE_URI.test(value)) {
    const path = fileUriPath(value)
    if (path === null) return null
    value = path
  } else {
    if (SCHEME.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null
    try {
      value = decodeURI(value)
    } catch {
      return null
    }
  }
  let line: number | null = null
  const suffix = LINE_SUFFIX.exec(value)
  if (suffix) {
    value = suffix[1]!
    line = Number(suffix[2] ?? suffix[3])
  }
  const inside = relativePath(value, root)
  if (inside !== value) value = inside
  else if (value.startsWith('/') || /^[a-z]:[\\/]/i.test(value)) return null
  value = value.replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  if (!value || value.split('/').includes('..')) return null
  return { path: value, line: line && line > 0 ? line : null }
}

/** A file's link, such as `../img/a.png` or `b.md#setup`, as a path from the root. */
function fromBase(text: string, base: string): string | null {
  const value = text.trim().replace(/[?#](?!L\d).*$/, '')
  if (!value || SCHEME.test(value) || value.startsWith('//')) return null
  // `/docs/a.md` starts at the root, as GitHub reads it.
  const parts = value.startsWith('/') ? [] : base.split('/').filter((part) => part !== '')
  for (const part of value.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/') || null
}

/** The file `text` names, in the folder or not: a path from where the text's own links start. */
export function fileRefOf(text: string, refs: FileRefsContext | null): FileRef | null {
  if (!refs?.root) return null
  const own = refs.base === undefined ? null : fromBase(text, refs.base)
  return parseFileRef(own ?? text, refs.root)
}

/** The reference when it names one of the folder's files, else null. */
export function knownFileRef(text: string, refs: FileRefsContext | null): FileRef | null {
  if (!refs?.root || !refs.known) return null
  const ref = fileRefOf(text, refs)
  if (ref && refs.known.has(ref.path)) return ref
  // What a file writes as code is as often a path from the root.
  const plain = refs.base ? parseFileRef(text, refs.root) : null
  return plain && refs.known.has(plain.path) ? plain : null
}

const foldersKept = new WeakMap<ReadonlySet<string>, ReadonlySet<string>>()

/** Every folder that holds one of the files, each with its trailing `/`. */
export function foldersOf(files: ReadonlySet<string>): ReadonlySet<string> {
  const known = foldersKept.get(files)
  if (known) return known
  const folders = new Set<string>()
  for (const path of files) {
    for (let cut = path.indexOf('/'); cut > 0; cut = path.indexOf('/', cut + 1)) {
      folders.add(path.slice(0, cut + 1))
    }
  }
  foldersKept.set(files, folders)
  return folders
}

/**
 * A path a tool or an edit names, as one of the folder's files relative to it, with `/`; null for
 * one outside the folder. A relative path is the folder's already.
 */
export function folderFile(path: string, root: string | null): string | null {
  if (!root || !path) return null
  const inside = relativePath(path, root)
  if (inside === path && (/^[\\/]/.test(path) || /^[a-z]:[\\/]/i.test(path))) return null
  const value = inside.replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  return value && !value.split('/').includes('..') ? value : null
}

/** Huli: whether the phone may open files of the session's folder, saying so where it may not. */
export function mayOpenFiles(sessionId: string): boolean {
  if (mayReadFiles(sessionId)) return true
  showNotice({ text: '这个文件在主人的电脑里，访客不能打开。', tone: 'warning' })
  return false
}

/**
 * Opens a file of a session's folder: a document, picture or recording in the system's viewer,
 * anything else on the file screen, at a line when one is named.
 */
export function openFile(sessionId: string, path: string, line: number | null = null): void {
  if (!mayOpenFiles(sessionId)) return
  if (opensInViewer(path)) return previewFile({ sessionId, path })
  router.push({
    pathname: '/file',
    params: { id: sessionId, path, ...(line !== null ? { line: String(line) } : {}) },
  })
}
