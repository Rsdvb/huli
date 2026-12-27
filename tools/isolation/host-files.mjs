// Files on the host in place, for chats that hold the host command grant. The shell could do the
// same. These need no quoting, keep line endings and say exactly what they changed.
import { lstat, mkdir, open, readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'

const READ_BYTES = 32 * 1024 * 1024
const WRITE_CHARS = 1024 * 1024
const SHOWN_CHARS = 1024 * 1024
const SEARCH_BYTES = 4 * 1024 * 1024
const OUTPUT_CHARS = 60_000
const LINE_CHARS = 2000
const SEARCH_MS = 45_000
const SKIPPED = new Set([
  'node_modules',
  '.git',
  '$recycle.bin',
  'system volume information',
  '__pycache__',
])

/** A reason that is safe to show, without system errors. */
export class FileError extends Error {}
const need = (ok, message) => {
  if (!ok) throw new FileError(message)
}

const where = {
  type: 'string',
  minLength: 1,
  maxLength: 4096,
  description: 'Absolute host path, or a path relative to the original host project.',
}
// Claude Code sends several reads at once only when a tool says it changes nothing.
const tool = (name, description, properties, required, readOnlyHint = false) => ({
  name,
  description,
  ...(readOnlyHint ? { annotations: { readOnlyHint } } : {}),
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
})
export const fileSchemas = [
  tool(
    'read_host_file',
    'Read a text file on the host in place, with line numbers, or list a folder. Prefer this over a shell command. Use offset and limit for a long file. For images and PDF files use view_host_image.',
    {
      path: where,
      offset: { type: 'integer', minimum: 1, description: 'First line, from 1.' },
      limit: { type: 'integer', minimum: 1, maximum: 5000, description: 'Lines, 2000 if omitted.' },
    },
    ['path'],
    true,
  ),
  tool(
    'edit_host_file',
    'Replace exact text in a UTF-8 file on the host in place. Read the file first. old_string must match once, without line numbers, unless replace_all is true. Line endings and any byte order mark are kept.',
    {
      path: where,
      old_string: { type: 'string', minLength: 1, maxLength: WRITE_CHARS },
      new_string: { type: 'string', maxLength: WRITE_CHARS },
      replace_all: { type: 'boolean' },
    },
    ['path', 'old_string', 'new_string'],
  ),
  tool(
    'write_host_file',
    'Create a UTF-8 text file on the host, with any missing folders. An existing file is only replaced when overwrite is true. Prefer edit_host_file for a change to a file.',
    {
      path: where,
      content: { type: 'string', maxLength: WRITE_CHARS },
      overwrite: { type: 'boolean' },
    },
    ['path', 'content'],
  ),
  tool(
    'search_host_files',
    'Find files on the host by name, or lines that contain exact text. Give text, glob or both. Skips node_modules, .git, links, binary files and stored keys.',
    {
      text: { type: 'string', minLength: 1, maxLength: 1000, description: 'Literal, on one line.' },
      glob: {
        type: 'string',
        minLength: 1,
        maxLength: 300,
        description: 'Such as *.ts, src/**/*.tsx or *.{js,mjs}.',
      },
      path: { ...where, description: 'File or folder to search, the host project if omitted.' },
      ignore_case: { type: 'boolean' },
    },
    [],
    true,
  ),
]
export const fileTools = new Set(fileSchemas.map((s) => s.name))

/** The arguments when they fit the tool's own schema, or null. */
export function fileArgs(name, args) {
  const schema = fileSchemas.find((s) => s.name === name)?.inputSchema
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return null
  if (schema.required.some((key) => args[key] === undefined)) return null
  for (const [key, value] of Object.entries(args)) {
    const rule = Object.hasOwn(schema.properties, key) ? schema.properties[key] : null
    if (!rule) return null
    if (
      rule.type === 'integer'
        ? !Number.isSafeInteger(value) || value < rule.minimum || value > (rule.maximum ?? Infinity)
        : typeof value !== rule.type
    )
      return null
    if (
      typeof value === 'string' &&
      (value.length < (rule.minLength ?? 0) || value.length > rule.maxLength)
    )
      return null
  }
  if (name === 'search_host_files' && !args.text && !args.glob) return null
  return args
}

const titles = {
  read_host_file: '读取本机文件',
  edit_host_file: '修改本机文件',
  write_host_file: '写入本机文件',
  search_host_files: '搜索本机文件',
}
const kinds = { read_host_file: 'read', search_host_files: 'search' }
export const fileKind = (name) => kinds[name] ?? 'edit'
export function fileTitle(name, args) {
  const subject = args && (name === 'search_host_files' ? (args.text ?? args.glob) : args.path)
  if (typeof subject !== 'string') return titles[name]
  const shown = (name === 'search_host_files' ? subject : path.basename(subject))
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .slice(0, 120)
  return titles[name] + ' · ' + shown
}

// A search never spills keys and sign-ins into the chat. Named on their own they open like any file,
// as they do for a Claude that runs on this computer.
const privateFolder = /^(\.ssh|\.gnupg|\.aws|\.azure|\.kube)$/i
const privateFile =
  /^(\.credentials\.json|\.git-credentials|[._]netrc|id_(rsa|dsa|ecdsa|ed25519)(_sk)?|.+\.(pfx|p12|kdbx|ppk))$/i
export function isPrivate(file) {
  const parts = file.split(/[\\/]/)
  return parts.some((p) => privateFolder.test(p)) || privateFile.test(parts.at(-1))
}

function resolvePath(dir, value) {
  const windows = process.platform === 'win32'
  need(
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) &&
      !/^[\\/]{2}[?.][\\/]/.test(value) &&
      (!windows || !value.replace(/^[a-zA-Z]:[\\/]/, '').includes(':')),
    '路径无效。请用绝对路径或项目内的相对路径。',
  )
  const file = path.resolve(dir, value)
  need(
    !windows ||
      !file
        .split(path.sep)
        .slice(1)
        .some((p) => /[ .]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)),
    '路径无效，包含系统保留的名称。',
  )
  return file
}

/** Where the path really leads, or null when nothing is there. */
async function existing(file) {
  return realpath(file).catch((error) => {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw reason(error)
  })
}

function reason(error) {
  if (error instanceof FileError || error?.name === 'AbortError') return error
  const text = {
    ENOENT: '文件不存在。',
    EACCES: '没有访问权限。',
    EPERM: '没有访问权限，或文件为只读。',
    EBUSY: '文件正被其他程序占用。',
    EEXIST: '文件已存在。',
    ENOSPC: '磁盘空间不足。',
    ENOTDIR: '上级路径不是文件夹。',
  }[error?.code]
  return new FileError(text ?? '本机文件操作失败，请核对文件状态后再试。')
}

const strict = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Text and how it was stored, or null for a binary file. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return { text: bytes.subarray(2).toString('utf16le'), encoding: 'UTF-16' }
  if (bytes.subarray(0, 8192).includes(0)) return null
  const mark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  try {
    const text = strict().decode(mark ? bytes.subarray(3) : bytes)
    return { text, encoding: 'UTF-8', mark, editable: true }
  } catch {
    try {
      const text = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
      return { text, encoding: 'GB18030' }
    } catch {
      return null
    }
  }
}

function endings(text) {
  const all = text.split('\n').length - 1
  const crlf = text.split('\r\n').length - 1
  return !crlf ? 'LF' : crlf === all ? 'CRLF' : 'mixed'
}

function numbered(lines, first) {
  let out = ''
  let shown = 0
  for (const line of lines) {
    const row =
      first +
      shown +
      '\t' +
      (line.length > LINE_CHARS
        ? line.slice(0, LINE_CHARS) + '…（本行共 ' + line.length + ' 个字符）'
        : line)
    if (out && out.length + row.length > OUTPUT_CHARS) break
    out += (out ? '\n' : '') + row
    shown++
  }
  return { out, shown }
}

function splitLines(text) {
  const lines = text.split(/\r?\n/)
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

async function list(file, signal) {
  const entries = await readdir(file, { withFileTypes: true })
  signal.throwIfAborted()
  const rows = entries
    .map((e) => e.name + (e.isDirectory() ? path.sep : e.isSymbolicLink() ? ' →' : ''))
    .sort((a, b) => a.localeCompare(b))
  const more = rows.length - 500
  return [
    file + ' · ' + rows.length + ' 项',
    ...rows.slice(0, 500),
    ...(more > 0 ? ['…还有 ' + more + ' 项，请用 search_host_files 按名称查找。'] : []),
  ].join('\n')
}

async function load(real, signal) {
  const stat = await lstat(real)
  need(stat.isFile(), '这不是普通文件。')
  need(stat.size <= READ_BYTES, '文件超过 32 MiB。请用本机命令只读取需要的部分。')
  const bytes = await readFile(real, { signal })
  const content = decode(bytes)
  need(content, '这是二进制文件，不能按文本处理。图片和 PDF 请用 view_host_image。')
  return { ...content, stat, bytes }
}

async function read(dir, { path: value, offset = 1, limit = 2000 }, signal) {
  const real = await existing(resolvePath(dir, value))
  need(real, '文件不存在。')
  if ((await lstat(real)).isDirectory()) return list(real, signal)
  const { text, encoding } = await load(real, signal)
  if (!text) return real + ' · 空文件'
  const lines = splitLines(text)
  need(offset <= lines.length, '文件只有 ' + lines.length + ' 行。')
  const { out, shown } = numbered(lines.slice(offset - 1, offset - 1 + limit), offset)
  const last = offset + shown - 1
  return (
    [real, '第 ' + offset + '–' + last + ' 行，共 ' + lines.length + ' 行', encoding, endings(text)]
      .join(' · ')
      .concat('\n', out) +
    (last < lines.length ? '\n…后面还有内容，用 offset=' + (last + 1) + ' 继续读取。' : '')
  )
}

const changing = new Map()
/** One change to a file at a time, whichever chat it is for, so that none is written over. */
async function alone(file, work) {
  const key = process.platform === 'linux' ? file : file.toLowerCase()
  const before = changing.get(key)
  const mine = (async () => {
    await before
    return work()
  })()
  const settled = mine.catch(() => {})
  changing.set(key, settled)
  try {
    return await mine
  } finally {
    if (changing.get(key) === settled) changing.delete(key)
  }
}

async function fill(handle, bytes) {
  let at = 0
  while (at < bytes.length)
    at += (await handle.write(bytes, at, bytes.length - at, at)).bytesWritten
  await handle.truncate(bytes.length)
}

/** Writes over a file that still is what was read, keeping its permissions and attributes. */
async function replace(real, before, bytes, old, signal) {
  const handle = await open(real, 'r+')
  try {
    const now = await handle.stat()
    need(
      now.size === before.size && now.mtimeMs === before.mtimeMs,
      '文件刚刚被其他程序修改过，请重新读取后再改。',
    )
    // From here the write finishes, so a cancelled turn never leaves half a file.
    signal.throwIfAborted()
    try {
      await fill(handle, bytes)
    } catch (error) {
      // A full disk, for one. The old text took this room before.
      if (old) await fill(handle, old).catch(() => {})
      throw error
    }
  } finally {
    await handle.close()
  }
}

async function edit(dir, args, signal) {
  const real = await existing(resolvePath(dir, args.path))
  need(real, '文件不存在。新文件请用 write_host_file。')
  return alone(real, () => editFile(real, args, signal))
}
async function editFile(real, args, signal) {
  const { text, encoding, mark, editable, stat, bytes } = await load(real, signal)
  need(
    editable,
    '文件是 ' + encoding + ' 编码，这里只能修改 UTF-8 文件。请用本机命令并保留原编码。',
  )
  const crlf = endings(text) === 'CRLF'
  const plain = (s) => (crlf ? s.replaceAll('\r\n', '\n') : s)
  const body = plain(text)
  const from = plain(args.old_string)
  const to = plain(args.new_string)
  need(from !== to, '新旧内容相同，没有修改。')
  const pieces = body.split(from)
  const count = pieces.length - 1
  need(count, '没有找到要替换的内容。请重新读取文件，核对空格、缩进和换行，不要带行号。')
  need(
    count === 1 || args.replace_all === true,
    '找到 ' + count + ' 处相同内容。请多带几行上下文让它唯一，或把 replace_all 设为 true。',
  )
  const result = pieces.join(to)
  const stored = crlf ? result.replaceAll('\n', '\r\n') : result
  await replace(real, stat, Buffer.from((mark ? '\ufeff' : '') + stored), bytes, signal)
  const line = pieces[0].split('\n').length
  const first = Math.max(1, line - 2)
  const shown = splitLines(result).slice(first - 1, line + Math.min(40, to.split('\n').length) + 2)
  return {
    text:
      real +
      ' · 已替换 ' +
      count +
      ' 处' +
      (count > 1 ? '，第一处如下' : '') +
      '\n' +
      numbered(shown, first).out,
    change: change(real, body, result, line),
  }
}

/** What a card shows of a change, left out when it would be too much to keep. */
function change(file, oldText, newText, line = 1) {
  if ((oldText?.length ?? 0) + newText.length > SHOWN_CHARS) return undefined
  return { path: file, oldText, newText, line }
}

async function write(dir, args, signal) {
  const file = resolvePath(dir, args.path)
  const real = await existing(file)
  return alone(real ?? file, () => writeFileAt(file, args, signal))
}
async function writeFileAt(file, { content, overwrite = false }, signal) {
  const real = await existing(file)
  const total = splitLines(content).length + ' 行'
  if (real) {
    const stat = await lstat(real)
    need(stat.isFile(), '这不是普通文件。')
    need(
      overwrite,
      '文件已存在。确认要整个替换时把 overwrite 设为 true，局部修改请用 edit_host_file。',
    )
    const old = stat.size <= READ_BYTES ? await readFile(real, { signal }) : null
    const was = old?.length ? decode(old) : null
    need(
      !was || was.editable,
      '文件是 ' +
        was?.encoding +
        ' 编码，这里只能写 UTF-8 文件。请用本机命令并保留原编码，确实要换成 UTF-8 时先删除原文件。',
    )
    const before =
      old && old.length <= SHOWN_CHARS ? (was?.text ?? (old.length ? undefined : '')) : undefined
    const mark = was?.mark && !content.startsWith('\ufeff') ? '\ufeff' : ''
    await replace(real, stat, Buffer.from(mark + content), old, signal)
    return {
      text: real + ' · 已覆盖，' + total,
      ...(before === undefined ? {} : { change: change(real, before, content) }),
    }
  }
  signal.throwIfAborted()
  const parent = path.dirname(file)
  await mkdir(parent, { recursive: true })
  // A folder on the way may be a link.
  const target = path.join(await existing(parent), path.basename(file))
  const handle = await open(target, 'wx')
  try {
    await handle.writeFile(content)
  } finally {
    await handle.close()
  }
  return { text: target + ' · 已新建，' + total, change: change(target, null, content) }
}

/** A glob over forward slashes. Without a slash it matches the name in any folder. */
export function globMatcher(glob) {
  const source = glob.replaceAll('\\', '/').replace(/^\.\//, '')
  let out = ''
  let depth = 0
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '*' && source[i + 1] === '*') {
      i++
      if (source[i + 1] === '/') {
        i++
        out += '(?:[^/]+/)*'
      } else out += '.*'
    } else if (c === '*') out += '[^/]*'
    else if (c === '?') out += '[^/]'
    else if (c === '{') {
      depth++
      out += '(?:'
    } else if (c === '}' && depth) {
      depth--
      out += ')'
    } else if (c === ',' && depth) out += '|'
    else out += c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  }
  need(!depth, 'glob 的花括号没有成对。')
  const match = new RegExp('^' + out + '$', process.platform === 'linux' ? 'u' : 'iu')
  return (relative) =>
    match.test(source.includes('/') ? relative : relative.slice(relative.lastIndexOf('/') + 1))
}

async function search(dir, { text, glob, path: value = '.', ignore_case = false }, signal) {
  need(!text || !/[\r\n]/.test(text), '只能搜索一行以内的文字。')
  const root = await existing(resolvePath(dir, value))
  need(root, '要搜索的位置不存在。')
  const fits = glob ? globMatcher(glob) : () => true
  const wanted = ignore_case ? text?.toLowerCase() : text
  const until = Date.now() + SEARCH_MS
  const rows = []
  let size = 0
  let files = 0
  let stopped = ''
  const add = (row) => {
    rows.push(row)
    size += row.length + 1
    if (rows.length >= 300 || size > OUTPUT_CHARS)
      stopped = '结果较多，只列出前 ' + rows.length + ' 条'
  }
  const inspect = async (file, relative) => {
    if (!fits(relative) || isPrivate(file)) return
    if (!text) {
      files++
      return add(relative)
    }
    const stat = await lstat(file).catch(() => null)
    if (!stat?.isFile() || stat.size > SEARCH_BYTES) return
    const content = decode(await readFile(file).catch(() => Buffer.alloc(1)))
    if (!content) return
    const body = ignore_case ? content.text.toLowerCase() : content.text
    if (!body.includes(wanted)) return
    files++
    const lines = splitLines(content.text)
    for (let i = 0; i < lines.length && !stopped; i++)
      if ((ignore_case ? lines[i].toLowerCase() : lines[i]).includes(wanted))
        add(relative + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 300))
  }
  const queue = [root]
  if ((await lstat(root)).isFile()) {
    queue.pop()
    await inspect(root, path.basename(root))
  }
  while (queue.length && !stopped) {
    const folder = queue.shift()
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      signal.throwIfAborted()
      if (Date.now() > until) stopped = '搜索超过 45 秒，结果不完整，请缩小范围'
      if (stopped) break
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name.toLowerCase()) && !privateFolder.test(entry.name))
          queue.push(file)
      } else if (entry.isFile())
        await inspect(file, path.relative(root, file).split(path.sep).join('/'))
    }
  }
  const unit = text ? ' 个文件，' + rows.length + ' 行' : ' 个文件'
  return (
    root +
    ' · ' +
    (rows.length ? '匹配 ' + files + unit : '没有匹配') +
    (stopped ? ' · ' + stopped + '。' : '') +
    (rows.length ? '\n' + rows.join('\n') : '')
  )
}

const actions = {
  read_host_file: read,
  edit_host_file: edit,
  write_host_file: write,
  search_host_files: search,
}
/** Runs one tool. A FileError says why it did not, and that nothing changed. */
export async function runFileTool(dir, name, args, signal) {
  signal.throwIfAborted()
  try {
    const done = await actions[name](dir, args, signal)
    return typeof done === 'string' ? { text: done } : done
  } catch (error) {
    signal.throwIfAborted()
    return { text: reason(error).message, failed: true }
  }
}
