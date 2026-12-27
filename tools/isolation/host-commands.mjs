// The slash commands and skills set up on this computer, for a chat with the host command grant.
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const MOST = 200
const BODY_CHARS = 100_000
const read = (file) => {
  try {
    return readFileSync(file, 'utf8').replace(/^\ufeff/, '')
  } catch {
    return ''
  }
}
const entries = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'))
  } catch {
    return []
  }
}
const json = (file) => {
  try {
    return JSON.parse(read(file))
  } catch {
    return null
  }
}

/** A Markdown file's own words, and the fields at its head. */
export function frontMatter(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  const head = match?.[1] ?? ''
  return {
    has: !!match,
    body: source.slice(match?.[0].length ?? 0).trim(),
    field(key) {
      const found = new RegExp('^' + key + ':[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)', 'm').exec(head)?.[1]
      return (found ?? '')
        .replace(/^[>|][+-]?\s*/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2')
    },
  }
}

/** Folders of the plugins that are turned on, by plugin name. */
export function pluginFolders(project, home) {
  const settings = path.join(home, '.claude')
  const on = {}
  for (const file of [
    path.join(settings, 'settings.json'),
    path.join(project, '.claude', 'settings.json'),
    path.join(project, '.claude', 'settings.local.json'),
  ])
    Object.assign(on, json(file)?.enabledPlugins)
  const installed = json(path.join(settings, 'plugins', 'installed_plugins.json'))?.plugins ?? {}
  const found = new Map()
  for (const [id, enabled] of Object.entries(on)) {
    if (enabled !== true || !Object.hasOwn(installed, id)) continue
    const copies = [installed[id]].flat().filter((c) => typeof c?.installPath === 'string')
    const own = copies.find((c) => c.projectPath && path.relative(c.projectPath, project) === '')
    const copy = own ?? copies.find((c) => !c.projectPath)
    if (copy) found.set(id.split('@')[0], copy.installPath)
  }
  return found
}

/** Every place skills are read from, with what their names start with. */
export function skillFolders(project, home) {
  return [
    ['', path.join(home, '.claude', 'skills')],
    ...[...pluginFolders(project, home)].map(([name, dir]) => [
      name + ':',
      path.join(dir, 'skills'),
    ]),
    ['', path.join(project, '.claude', 'skills')],
  ]
}

const usable = /^[\p{L}\p{N}_][\p{L}\p{N}_:.-]{0,99}$/u

/** Commands by name. The project's own win over the user's. */
export function hostCommands(project, home = homedir()) {
  const found = new Map()
  const add = (name, file, dir) => {
    if (!usable.test(name) || (found.size >= MOST && !found.has(name))) return
    const { has, body, field } = frontMatter(read(file))
    if (!body || (dir && !has) || field('user-invocable') === 'false') return
    const first = body
      .split('\n', 1)[0]
      .replace(/^#+\s*/, '')
      .trim()
    found.set(name, {
      name,
      file,
      dir,
      description: (field('description') || first).slice(0, 300),
      hint: field('argument-hint').slice(0, 100),
    })
  }
  const commands = (dir, prefix, depth = 0) => {
    for (const entry of entries(dir)) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory() && depth < 3) commands(full, prefix + entry.name + ':', depth + 1)
      else if (/\.md$/i.test(entry.name)) add(prefix + entry.name.slice(0, -3), full)
    }
  }
  for (const [name, dir] of pluginFolders(project, home))
    commands(path.join(dir, 'commands'), name + ':')
  for (const [prefix, dir] of skillFolders(project, home))
    for (const { name } of entries(dir))
      add(prefix + name, path.join(dir, name, 'SKILL.md'), path.join(dir, name))
  commands(path.join(home, '.claude', 'commands'), '')
  commands(path.join(project, '.claude', 'commands'), '')
  return found
}

const split = (text) =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])

/** What a command says once the user's words are in it. */
export function fillCommand(body, args, dir) {
  const words = split(args)
  let used = false
  const put = (value) => {
    used = true
    return value
  }
  // Counted from 0. One the user left out stays as it is written, like a price would.
  const filled = body
    .replaceAll('${CLAUDE_SKILL_DIR}', () => dir ?? '')
    .replace(/\$ARGUMENTS\[(\d{1,3})\]|\$ARGUMENTS\b|\$(\d{1,3})(?!\w)/g, (all, at, nth) => {
      if (at === undefined && nth === undefined) return put(args)
      const word = words[at ?? nth]
      return word === undefined ? all : put(word)
    })
  return used || !args ? filled : filled + '\n\nARGUMENTS: ' + args
}

/** Puts a command's own instructions in the place of `/name`, or returns the content as it is. */
export function expandCommand(content, project, home = homedir()) {
  const at = content.findIndex((b) => b.type === 'text' && b.text.trimStart().startsWith('/'))
  const typed = /^\s*\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(content[at]?.text ?? '')
  const command = typed && hostCommands(project, home).get(typed[1])
  if (!command) return content
  const { body } = frontMatter(read(command.file))
  const args = (typed[2] ?? '').trim()
  const text =
    '[The user ran /' +
    command.name +
    ' as set up on this computer in ' +
    command.file +
    '. Follow it. Its paths are host paths' +
    (command.dir ? ', and its scripts and references are in ' + command.dir : '') +
    '. Where it has !`command`, run that on this computer first and use the output. Where it has @path, read that host file.]\n\n' +
    fillCommand(body.slice(0, BODY_CHARS), args, command.dir)
  return content.with(at, { type: 'text', text })
}
