// What a chat takes along: files into the VM and, with the host command grant, what a Claude that
// runs on this computer starts with.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { frontMatter, skillFolders } from './host-commands.mjs'
import { UserError } from './workspaces.mjs'

const ignore = () => {}
const DAY = 24 * 60 * 60_000
const NOTE_CHARS = 60_000
const SKILL_CHARS = 12_000

// Materialize only bytes already granted by the attachment store. The
// adapter never opens a URI or mounts an attachment's containing directory.
const receiveFiles = String.raw`
import base64, json, os, pathlib, sys
folder=pathlib.Path('/tmp')/sys.argv[1]
folder.mkdir(mode=0o700)
for part in json.load(sys.stdin):
    name=part['name']
    if not name or pathlib.Path(name).name!=name or name in ('.','..'):
        raise ValueError()
    with (folder/name).open('xb') as stream:
        stream.write(base64.b64decode(part['data'],validate=True))
print("saved",flush=True)
`

export async function guestFiles(content, cli, env, signal) {
  const parts = []
  const folder = 'kite-' + randomUUID()
  const prepared = content.map((b) => {
    if (b.type !== 'file') return b
    const name = String(parts.length + 1) + '-' + b.name
    parts.push({ name, data: b.data })
    return { type: 'text', text: '[User attachment in this VM: /tmp/' + folder + '/' + name + ']' }
  })
  if (!parts.length) return content
  signal.throwIfAborted()
  await new Promise((resolve, reject) => {
    const child = execFile(
      cli,
      [
        'run',
        '--workdir',
        '/',
        '/usr/bin/env',
        '-i',
        'PATH=/usr/bin:/bin',
        '/usr/bin/python3',
        '-I',
        '-c',
        receiveFiles,
        folder,
      ],
      {
        cwd: path.dirname(cli),
        env,
        signal,
        windowsHide: true,
        timeout: 60000,
        maxBuffer: 16384,
        shell: false,
      },
      (error, output) => {
        if (error || output.trim() !== 'saved')
          reject(new UserError('未能将所选附件复制到虚拟机，请检查虚拟机和剩余空间。'))
        else resolve()
      },
    )
    child.stdin.on('error', ignore)
    child.stdin.end(JSON.stringify(parts))
  })
  return prepared
}

const text = (value) => ({ type: 'text', text: value })
const read = (file) => {
  try {
    return readFileSync(file, 'utf8').replace(/^\ufeff/, '')
  } catch {
    return ''
  }
}
const names = (dir) => {
  try {
    return readdirSync(dir).filter((name) => !name.startsWith('.'))
  } catch {
    return []
  }
}

/** The folders from the drive down to the project, whose instructions all apply. */
function above(project) {
  const folders = [project]
  while (path.dirname(folders[0]) !== folders[0]) folders.unshift(path.dirname(folders[0]))
  return folders
}

/** Name and description from the head of a SKILL.md, or null when it is not for the model. */
export function skillHead(source) {
  const { field } = frontMatter(source)
  const description = field('description')
  if (!description || field('disable-model-invocation') === 'true') return null
  return { name: field('name'), description }
}

/** The instructions and skills set up on this computer for Claude, or '' when there are none. */
export function hostNotes(project, home = homedir()) {
  const settings = path.join(home, '.claude')
  const files = new Set([path.join(settings, 'CLAUDE.md')])
  for (const dir of above(project))
    for (const name of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'])
      files.add(path.join(dir, name))
  const parts = []
  let room = NOTE_CHARS
  for (const file of files) {
    const body = read(file).trim()
    if (!body) continue
    if (body.length > room) {
      parts.push('Read ' + file + ' before you start, it is too long to show here.')
      continue
    }
    room -= body.length
    parts.push('Contents of ' + file + ':\n\n' + body)
  }
  const skills = new Map()
  room = SKILL_CHARS
  for (const [prefix, dir] of skillFolders(project, home))
    for (const name of names(dir)) {
      const file = path.join(dir, name, 'SKILL.md')
      const head = skillHead(read(file))
      if (!head) continue
      const about = head.description.slice(0, 500)
      const called = prefix + (head.name || name)
      const row = '- ' + called + ' (' + file + '): ' + about
      room -= row.length
      if (room > 0) skills.set(called, row)
    }
  if (skills.size)
    parts.push(
      'Skills on this computer. When a task fits one, read its SKILL.md with read_host_file first and follow it. Its scripts and references are beside it on the host.\n' +
        [...skills.values()].join('\n'),
    )
  if (!parts.length) return ''
  return (
    '<system-reminder>\nThe user set this up on this computer for Claude. It applies here as it does to a Claude that runs on the computer. Paths are host paths. A line with @path includes that file, so read it as well.\n\n' +
    parts.join('\n\n') +
    '\n</system-reminder>'
  )
}

/** Attachments as the host tools can use them. Without the grant no host path means anything. */
export function hostAttachments(content, windows, base = path.join(tmpdir(), 'kite-attachments')) {
  if (!content.some((b) => b.type === 'file' || b.type === 'link')) return content
  if (!windows) {
    if (content.some((b) => b.type === 'link'))
      throw new UserError(
        '文件夹和超过 15 MiB 的文件不会复制进虚拟机。请在「隔离权限」中选择完全访问，直接使用本机上的文件，或压缩、拆分后再发。',
      )
    return content
  }
  for (const name of names(base)) {
    const old = path.join(base, name)
    if (/^[0-9a-f-]{36}$/.test(name) && Date.now() - statSync(old).mtimeMs > 7 * DAY)
      rmSync(old, { recursive: true, force: true })
  }
  const dir = path.join(base, randomUUID())
  let count = 0
  return content.flatMap((b) => {
    if (b.type === 'link')
      return [text('[The user attached this path on this computer: ' + b.path + ']')]
    if (b.type !== 'file') return [b]
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, ++count + '-' + b.name.replace(/\.+$/, ''))
    writeFileSync(file, Buffer.from(b.data, 'base64'), { flag: 'wx', mode: 0o600 })
    return [text('[User attachment on this computer: ' + file + ']'), b]
  })
}

/**
 * Puts the notes ahead of the first message, and again when they changed or were compacted. The
 * turn holds them until the CLI has the message, since one that fails has to send them again.
 */
export function withNotes(s, turn, content, notes) {
  const said = content.findLast((b) => b.type === 'text')?.text ?? ''
  if (!notes || s.notes === notes || said.trimStart().startsWith('/')) return content
  turn.notes = notes
  return [text(notes), ...content]
}

// Tools of the VM that would only miss when the task is on the host. Read and Bash stay, for
// attachments and work that is really in the VM.
export const spareTools = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Glob', 'Grep']

const hostPath =
  process.platform === 'darwin'
    ? /(^|[\s"'=(])\/(Users|Applications|Volumes)\//
    : /(^|[\s"'=(])([a-z]:[\\/]|\/[a-z]\/Users\/|\/mnt\/[a-z]\/)/i
/**
 * Why a VM tool cannot do what it was asked, when it names a place on the host. A second identical
 * call goes through, since a script can also just mention such a path.
 */
export function misplaced(seen, name, input) {
  const target = name === 'Bash' ? input.command : name === 'Read' ? input.file_path : null
  if (typeof target !== 'string' || !hostPath.test(target) || seen.has(target)) return null
  seen.add(target)
  return (
    'This tool runs inside the VM, where that host path does not exist. Use ' +
    (name === 'Read' ? 'read_host_file or view_host_image' : 'the shell tool for this computer') +
    ' from the kite_direct server.'
  )
}
