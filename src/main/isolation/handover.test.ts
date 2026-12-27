import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import {
  hostAttachments,
  hostNotes,
  misplaced,
  skillHead,
  withNotes,
} from '../../../tools/isolation/handover.mjs'
import {
  bashPath,
  bashTool,
  directRequest,
  runWindows,
} from '../../../tools/isolation/direct-ssh.mjs'
import { expandCommand, hostCommands } from '../../../tools/isolation/host-commands.mjs'
import { promptContent } from '../../../tools/isolation/messages.mjs'

const folder = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kite 交接 ')))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  return dir
}
const put = (file: string, body: string) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, body)
}

test('a chat starts with the instructions and skills of this computer', () => {
  const root = folder()
  const home = join(root, 'home')
  const project = join(root, 'work', 'app')
  mkdirSync(project, { recursive: true })
  // A real user's own files may lie above the temporary folder.
  expect(hostNotes(project, home)).not.toContain(root)
  put(join(home, '.claude', 'CLAUDE.md'), '\ufeff全局规则')
  put(join(root, 'work', 'CLAUDE.md'), '上级规则')
  put(join(project, 'CLAUDE.local.md'), '本地规则')
  put(join(project, 'CLAUDE.md'), 'x'.repeat(70_000))
  const skill = (dir: string, head: string) =>
    put(
      join(dir, '.claude', 'skills', head.split('\n')[0]!, 'SKILL.md'),
      `---\n${head.slice(head.indexOf('\n') + 1)}\n---\n技能正文不该出现`,
    )
  skill(home, 'a\nname: 建模\ndescription: >\n  第一行\n  第二行')
  skill(home, 'b\nname: hidden\ndescription: no\ndisable-model-invocation: true')
  skill(home, '.trash\nname: old\ndescription: gone')
  skill(project, 'c\ndescription: "quoted"')
  const notes = hostNotes(project, home)
  const at = ['全局规则', '上级规则', '本地规则', '- 建模 ('].map((s) => notes.indexOf(s))
  expect(at.every((n, i) => n > (at[i - 1] ?? 0))).toBe(true)
  expect(notes).toContain('): 第一行 第二行')
  expect(notes).toContain('- c (')
  expect(notes).toContain('): quoted')
  expect(notes).toContain('Read ' + join(project, 'CLAUDE.md'))
  expect(notes).not.toMatch(/xxxxxx|- hidden|- old|技能正文不该出现/)
  expect(skillHead('no head')).toBeNull()
})

test('the notes go first, once until they change, and never before a command', () => {
  const s: { notes?: string } = {}
  const turn: { notes?: string } = {}
  const say = (text: string, notes = 'n') =>
    withNotes(s, turn, [{ type: 'text', text }], notes).map((b: { text: string }) => b.text)
  expect(say('/compact')).toEqual(['/compact'])
  expect(say('hi')).toEqual(['n', 'hi'])
  // The first try never reached the CLI, so the next one brings them again.
  expect(say('hi')).toEqual(['n', 'hi'])
  s.notes = turn.notes
  expect(say('again')).toEqual(['again'])
  expect(say('again', 'm')).toEqual(['m', 'again'])
  expect(say('again', '')).toEqual(['again'])
})

test('attachments reach the host tools only with the grant', () => {
  const base = join(folder(), 'kept')
  const old = join(base, '00000000-0000-0000-0000-000000000000')
  mkdirSync(old, { recursive: true })
  utimesSync(old, 1, 1)
  const place = folder()
  const content = promptContent([
    { type: 'resource_link', uri: pathToFileURL(place).href },
    { type: 'resource', resource: { uri: 'kite-file:///%2E%2E%2Fa.pdf', blob: 'AABh' } },
  ])
  expect(content[0]).toEqual({ type: 'link', path: place })
  expect(() => hostAttachments(content, false, base)).toThrow('完全访问')
  expect(hostAttachments(content.slice(1), false, base)).toEqual(content.slice(1))
  expect(existsSync(old)).toBe(true)
  const [link, note, file] = hostAttachments(content, true, base)
  expect(link.text).toContain(place)
  expect(file).toEqual(content[1])
  const saved = /: (.*)\]$/.exec(note.text)![1]!
  expect(saved.startsWith(base)).toBe(true)
  expect(readFileSync(saved, 'base64')).toBe('AABh')
  expect(existsSync(old)).toBe(false)
})

test('a VM tool aimed at the host is sent to the right one, and only once', () => {
  const seen = new Set<string>()
  const there = process.platform === 'darwin' ? '/Users/a/b.txt' : 'C:\\work\\b.txt'
  expect(misplaced(seen, 'Read', { file_path: there })).toContain('read_host_file')
  expect(misplaced(seen, 'Read', { file_path: there })).toBeNull()
  expect(misplaced(seen, 'Bash', { command: 'cat "' + there + '"' })).toContain('shell')
  for (const command of ['ls /tmp', 'curl https://example.org/a', 'echo a:b'])
    expect(misplaced(seen, 'Bash', { command })).toBeNull()
  expect(misplaced(seen, 'WebFetch', { url: there })).toBeNull()
})

test('Git Bash is listed only where it is installed and granted', async () => {
  const list = async (windows: boolean) => {
    const reply = await directRequest(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      async () => true,
      async () => ({ text: '' }),
      { ssh: false, windows },
    )
    return JSON.stringify(reply).includes('"' + bashTool + '"')
  }
  expect(await list(true)).toBe(!!bashPath())
  expect(await list(false)).toBe(false)
})

test.runIf(!!bashPath())(
  'Git Bash keeps quotes, folder and exit code, and leaves nothing of Kite behind',
  async () => {
    const dir = folder()
    mkdirSync(join(dir, '子 目录'))
    const run = (command: string) =>
      runWindows({
        command,
        dir,
        bash: true,
        signal: new AbortController().signal,
        validate: async () => {},
      })
    const script = `x='a "b" $c'
printf '%s\\n' "$x" '中文 \\ %'
cat <<'END'
"one"  two
END
env | grep -c '^KITE_'
cd '子 目录'`
    const moved = await run(script)
    expect(moved.text.trimEnd().split(/\r?\n/)).toEqual([
      'a "b" $c',
      '中文 \\ %',
      '"one"  two',
      '0',
    ])
    expect(moved.folder).toBe(join(dir, '子 目录'))
    const failed = await run('echo 原因 >&2; exit 3')
    expect(failed).toMatchObject({ code: 3, failed: true, folder: dir })
    expect(failed.text).toContain('原因')
    expect((await run('if then')).failed).toBe(true)
  },
)

test('slash commands, skills and plugins of this computer run with their words filled in', () => {
  const root = folder()
  const home = join(root, 'home')
  const project = join(root, 'app')
  const own = join(home, '.claude')
  const plugin = join(root, 'plugins', 'tools')
  put(join(own, 'commands', 'fix.md'), '用户的')
  put(
    join(own, 'commands', 'git', 'sync.md'),
    '---\ndescription: 同步\nargument-hint: "[分支]"\n---\n拉取',
  )
  put(
    join(own, 'skills', 'model', 'SKILL.md'),
    '---\ndescription: 建模\n---\n见 ${CLAUDE_SKILL_DIR}/a.py',
  )
  put(
    join(own, 'skills', 'quiet', 'SKILL.md'),
    '---\ndescription: x\nuser-invocable: false\n---\nx',
  )
  put(join(project, '.claude', 'commands', 'fix.md'), '修 $0，再看 $ARGUMENTS[1]，共 $9 元')
  put(join(plugin, 'commands', 'check.md'), '# 检查\n看一遍')
  put(join(plugin, 'skills', 'draw', 'SKILL.md'), '---\ndescription: 画图\n---\n画')
  const enabled = (on: boolean) =>
    put(join(own, 'settings.json'), JSON.stringify({ enabledPlugins: { 'tools@shop': on } }))
  put(
    join(own, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'tools@shop': [{ scope: 'user', installPath: plugin }] } }),
  )
  enabled(false)
  expect([...hostCommands(project, home).keys()].sort()).toEqual(['fix', 'git:sync', 'model'])
  expect(hostNotes(project, home)).not.toContain('tools:draw')
  enabled(true)
  const all = hostCommands(project, home)
  expect(all.get('tools:check')?.description).toBe('检查')
  expect(all.get('git:sync')).toMatchObject({ description: '同步', hint: '[分支]' })
  expect(all.has('tools:draw')).toBe(true)
  expect(hostNotes(project, home)).toContain('- tools:draw (')

  const run = (text: string) => {
    const content = [{ type: 'image' }, { type: 'text', text }]
    const [image, block] = expandCommand(content, project, home)
    expect(image).toBe(content[0])
    return (block as { text: string }).text
  }
  // The project's own command wins, words in quotes stay together, and a price is no argument.
  expect(run('/fix "a b" c')).toContain('修 a b，再看 c，共 $9 元')
  expect(run('/git:sync main')).toMatch(/拉取\n\nARGUMENTS: main$/)
  expect(run('/model')).toContain('见 ' + join(own, 'skills', 'model') + '/a.py')
  for (const other of ['/compact', '/quiet', '/etc/hosts 是什么', '看 /fix'])
    expect(run(other)).toBe(other)
})
