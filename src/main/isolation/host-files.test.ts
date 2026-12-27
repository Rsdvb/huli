import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, type TestContext } from 'vitest'
import {
  fileArgs,
  fileSchemas,
  fileTitle,
  globMatcher,
  isPrivate,
  runFileTool,
} from '../../../tools/isolation/host-files.mjs'
import {
  directRequest,
  isHostTool,
  windowsInstruction,
} from '../../../tools/isolation/direct-ssh.mjs'

function workspace(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite 文件 ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  const dir = join(root, '项目 A')
  mkdirSync(dir)
  const run = (name: string, args: Record<string, unknown>) =>
    runFileTool(dir, name, args, new AbortController().signal) as Promise<{
      text: string
      failed?: boolean
      change?: { path: string; oldText: string | null; newText: string; line: number }
    }>
  return { root, dir, run }
}

test('file tools need the host command grant and valid arguments', async () => {
  const approve = vi.fn(async () => true)
  const execute = vi.fn(async () => ({ text: 'ok' }))
  const call = (name: string, args: unknown, windows = true) =>
    directRequest(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      approve,
      execute,
      { ssh: true, windows },
    )
  expect(await call('read_host_file', { path: 'a' }, false)).toHaveProperty('error')
  expect(await call('read_host_file', { path: 'a', mode: 'x' })).toHaveProperty('error')
  expect(await call('read_host_file', { path: 'a', offset: 0 })).toHaveProperty('error')
  expect(await call('search_host_files', {})).toHaveProperty('error')
  expect(approve).not.toHaveBeenCalled()
  expect(await call('read_host_file', { path: 'a' })).toMatchObject({ result: { isError: false } })
  expect(execute).toHaveBeenCalledWith({ path: 'a' }, 'read_host_file')
  approve.mockResolvedValueOnce(false)
  expect(await call('write_host_file', { path: 'a', content: '' })).toMatchObject({
    result: { isError: true },
  })
  expect(execute).toHaveBeenCalledTimes(1)
  for (const { name } of fileSchemas) {
    expect(isHostTool('mcp__kite_direct__' + name)).toBe(true)
    expect(windowsInstruction).toContain('mcp__kite_direct__' + name)
  }
  expect(isHostTool('mcp__other__read_host_file')).toBe(false)
  expect(fileArgs('edit_host_file', { path: 'a', old_string: '', new_string: 'b' })).toBeNull()
})

test('reads numbered lines in parts, folders and older encodings', async (t) => {
  const { dir, run } = workspace(t)
  writeFileSync(
    join(dir, '长.txt'),
    Array.from({ length: 30 }, (_, i) => '行' + (i + 1)).join('\r\n'),
  )
  const part = await run('read_host_file', { path: '长.txt', offset: 5, limit: 2 })
  expect(part.text).toContain('第 5–6 行，共 30 行 · UTF-8 · CRLF\n5\t行5\n6\t行6\n')
  expect(part.text).toContain('offset=7')
  expect((await run('read_host_file', { path: '长.txt', offset: 99 })).failed).toBe(true)
  writeFileSync(join(dir, 'gbk.txt'), Buffer.from('d6d0cec4', 'hex'))
  expect((await run('read_host_file', { path: 'gbk.txt' })).text).toContain('1\t中文')
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([1, 0, 2]))
  expect((await run('read_host_file', { path: 'bin.dat' })).text).toContain('二进制')
  expect((await run('read_host_file', { path: '.' })).text).toContain('gbk.txt')
  // Kite's own sources can be outside the project, as the shell already allows.
  writeFileSync(join(dir, '..', '外面.txt'), 'x')
  expect((await run('read_host_file', { path: '../外面.txt' })).failed).toBeUndefined()
})

test('an edit keeps line endings and the byte order mark, and must be unambiguous', async (t) => {
  const { dir, run } = workspace(t)
  const file = join(dir, 'a.txt')
  writeFileSync(file, '\ufeffone\r\ntwo\r\ntwo\r\n')
  const edit = (args: object) => run('edit_host_file', { path: file, ...args })
  expect((await edit({ old_string: 'two', new_string: 'x' })).text).toContain('找到 2 处')
  expect((await edit({ old_string: 'none', new_string: 'x' })).failed).toBe(true)
  expect(readFileSync(file, 'utf8')).toBe('\ufeffone\r\ntwo\r\ntwo\r\n')
  const done = await edit({ old_string: 'one\ntwo', new_string: "$& $1\n$'" })
  expect(done.failed).toBeUndefined()
  expect(readFileSync(file, 'utf8')).toBe("\ufeff$& $1\r\n$'\r\ntwo\r\n")
  expect((await edit({ old_string: '$', new_string: '#', replace_all: true })).text).toContain(
    '已替换 3 处',
  )
  const gbk = join(dir, 'gbk.txt')
  writeFileSync(gbk, Buffer.from('d6d0cec4', 'hex'))
  const refused = await run('edit_host_file', { path: gbk, old_string: '中', new_string: '英' })
  expect(refused.failed).toBe(true)
  expect(readFileSync(gbk, 'hex')).toBe('d6d0cec4')
})

test('writing never replaces a file without being told to', async (t) => {
  const { dir, run } = workspace(t)
  const path = '新 目录/深/b.txt'
  expect((await run('write_host_file', { path, content: '甲\n' })).text).toContain('已新建')
  expect((await run('write_host_file', { path, content: '乙' })).failed).toBe(true)
  expect(readFileSync(join(dir, path), 'utf8')).toBe('甲\n')
  await run('write_host_file', { path, content: '乙', overwrite: true })
  expect(readFileSync(join(dir, path), 'utf8')).toBe('乙')
})

test('search finds names and text, and leaves dependencies and secrets out', async (t) => {
  const { dir, run } = workspace(t)
  for (const folder of ['src/deep', 'node_modules/x', '.ssh'])
    mkdirSync(join(dir, folder), { recursive: true })
  for (const file of ['src/a.ts', 'src/deep/b.tsx', 'node_modules/x/c.ts', '.ssh/d.ts'])
    writeFileSync(join(dir, file), 'first\nconst Needle = 1\n')
  const text = await run('search_host_files', { text: 'needle', ignore_case: true })
  expect(text.text).toContain('匹配 2 个文件，2 行')
  expect(text.text).toContain('src/a.ts:2: const Needle = 1')
  expect((await run('search_host_files', { text: 'needle' })).text).toContain('没有匹配')
  const names = await run('search_host_files', { glob: '**/*.{ts,tsx}', path: 'src' })
  expect(names.text.split('\n').slice(1)).toEqual(['a.ts', 'deep/b.tsx'])
  expect(globMatcher('*.ts')('x/y.ts')).toBe(true)
  expect(globMatcher('src/*.ts')('src/x/y.ts')).toBe(false)
  expect(globMatcher('a+(b).ts')('a+(b).ts')).toBe(true)
})

test('opens what is named, refuses devices, and a cancelled call changes nothing', async (t) => {
  const { dir, run } = workspace(t)
  for (const path of ['\\\\?\\C:\\a.txt', '\\\\.\\pipe\\a', 'a\u202eb.txt'])
    expect((await run('write_host_file', { path, content: 'x' })).failed).toBe(true)
  await run('write_host_file', { path: '.ssh/config', content: 'Host a' })
  expect((await run('read_host_file', { path: '.ssh/config' })).text).toContain('1\tHost a')
  expect(isPrivate('C:\\Users\\a\\.claude\\.credentials.json')).toBe(true)
  expect(isPrivate('C:\\work\\credentials.md')).toBe(false)
  const abort = new AbortController()
  abort.abort()
  await expect(
    runFileTool(dir, 'write_host_file', { path: 'a.txt', content: 'x' }, abort.signal),
  ).rejects.toThrow()
  expect((await run('read_host_file', { path: 'a.txt' })).text).toBe('文件不存在。')
})

test('a title names the file and never its contents', () => {
  expect(fileTitle('edit_host_file', { path: 'C:/x/a.ts', old_string: 'private' })).toBe(
    '修改本机文件 · a.ts',
  )
  expect(fileTitle('read_host_file')).toBe('读取本机文件')
})

test('a change says what it replaced, unless that is too much to keep', async (t) => {
  const { dir, run } = workspace(t)
  const file = join(dir, 'a.txt')
  const made = await run('write_host_file', { path: 'a.txt', content: '一\r\n二\r\n三' })
  expect(made.change).toEqual({ path: file, oldText: null, newText: '一\r\n二\r\n三', line: 1 })
  const edit = await run('edit_host_file', { path: 'a.txt', old_string: '二', new_string: '贰' })
  expect(edit.change).toEqual({ path: file, oldText: '一\n二\n三', newText: '一\n贰\n三', line: 2 })
  const over = await run('write_host_file', { path: 'a.txt', content: '新', overwrite: true })
  expect(over.change).toMatchObject({ oldText: '一\r\n贰\r\n三', newText: '新' })
  writeFileSync(join(dir, 'big.txt'), 'x\n'.repeat(700_000) + 'y')
  const big = await run('edit_host_file', { path: 'big.txt', old_string: 'y', new_string: 'z' })
  expect(big.failed).toBeUndefined()
  expect(big.change).toBeUndefined()
  const refused = await run('edit_host_file', { path: 'a.txt', old_string: '无', new_string: 'z' })
  expect(refused).toMatchObject({ failed: true })
  expect(refused.change).toBeUndefined()
})

test('changes to one file at the same moment all arrive', async (t) => {
  const { dir, run } = workspace(t)
  const names = Array.from({ length: 12 }, (_, i) => 'w' + i + ';')
  writeFileSync(join(dir, 'a.txt'), names.join(' '))
  const done = await Promise.all(
    names.map((name) =>
      run('edit_host_file', {
        path: 'a.txt',
        old_string: name,
        new_string: name.toUpperCase() + '长',
      }),
    ),
  )
  expect(done.filter((r) => r.failed)).toEqual([])
  expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe(
    names.map((name) => name.toUpperCase() + '长').join(' '),
  )
})

test('a replaced file keeps its byte order mark, and another encoding is left alone', async (t) => {
  const { dir, run } = workspace(t)
  const over = (path: string) => run('write_host_file', { path, content: '新', overwrite: true })
  writeFileSync(join(dir, 'a.ps1'), '\ufeff旧的')
  expect((await over('a.ps1')).failed).toBeUndefined()
  expect(readFileSync(join(dir, 'a.ps1'), 'utf8')).toBe('\ufeff新')
  writeFileSync(join(dir, 'gbk.bat'), Buffer.from('d6d0cec4', 'hex'))
  expect(await over('gbk.bat')).toMatchObject({ failed: true })
  expect(readFileSync(join(dir, 'gbk.bat'), 'hex')).toBe('d6d0cec4')
  writeFileSync(join(dir, 'empty.txt'), '')
  expect((await over('empty.txt')).change).toMatchObject({ oldText: '', newText: '新' })
})
