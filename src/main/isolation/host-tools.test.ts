import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test, vi, type TestContext } from 'vitest'
import {
  ImageError,
  readHostImage,
  readHostPdf,
  VIEW_SIDE,
  viewArgs,
} from '../../../tools/isolation/host-image.mjs'
import { imageSize } from '../../../tools/isolation/image-shrink.mjs'
import {
  bashPath,
  clippedOutput,
  directRequest,
  runWindows,
} from '../../../tools/isolation/direct-ssh.mjs'
import { promptContent } from '../../../tools/isolation/messages.mjs'

const onWindows = test.runIf(process.platform === 'win32')

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'kite 工具 '))
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

function png(width: number, height: number, noise = false) {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  const row = width * 3 + 1
  const pixels = noise ? randomBytes(row * height) : Buffer.alloc(row * height, 90)
  for (let y = 0; y < height; y++) pixels[y * row] = 0
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const live = () => new AbortController().signal

test('image headers give the pixel size of every accepted format', () => {
  expect(imageSize(png(30, 20), 'image/png')).toEqual({ width: 30, height: 20 })
  const gif = Buffer.from('4749463839611e001400', 'hex')
  expect(imageSize(gif, 'image/gif')).toEqual({ width: 30, height: 20 })
  // An EXIF segment ahead of the frame header, as cameras write.
  const jpeg = Buffer.from('ffd8ffe10006aabbccddffc0000b080014001e01011100', 'hex')
  expect(imageSize(jpeg, 'image/jpeg')).toEqual({ width: 30, height: 20 })
  const webp = Buffer.alloc(30)
  webp.write('RIFF')
  webp.write('WEBPVP8X', 8)
  webp.writeUIntLE(29, 24, 3)
  webp.writeUIntLE(19, 27, 3)
  expect(imageSize(webp, 'image/webp')).toEqual({ width: 30, height: 20 })
  expect(imageSize(jpeg.subarray(0, 12), 'image/jpeg')).toBeNull()
})

test('only images past the limits are reduced, and a missing decoder never blocks a usable one', async (t) => {
  const dir = workspace(t)
  const small = png(40, 30)
  writeFileSync(join(dir, 'small.png'), small)
  writeFileSync(join(dir, 'wide.png'), png(VIEW_SIDE + 1, 2))
  writeFileSync(join(dir, 'vast.png'), png(8001, 2))
  const shrink = vi.fn(async () => small)
  const see = (name: string, reduce: typeof shrink = shrink) =>
    readHostImage(dir, name, live(), reduce as never)
  expect(await see('small.png')).toEqual({
    type: 'image',
    mimeType: 'image/png',
    data: small.toString('base64'),
  })
  expect(shrink).not.toHaveBeenCalled()
  const reduced = await see('wide.png')
  expect(shrink).toHaveBeenCalledTimes(1)
  expect(reduced).toMatchObject({ data: small.toString('base64') })
  const reply = await directRequest(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'view_host_image', arguments: { path: 'wide.png' } },
    },
    async () => true,
    async () => reduced,
    { ssh: false, windows: true },
  )
  expect(reply).toMatchObject({
    result: {
      isError: false,
      content: [
        { type: 'image', mimeType: 'image/png' },
        { type: 'text', text: expect.stringContaining('2577×2') },
      ],
    },
  })
  const none = vi.fn(async () => {
    throw Error('no codec')
  })
  expect(await see('wide.png', none)).toMatchObject({ mimeType: 'image/png' })
  await expect(see('vast.png', none)).rejects.toBeInstanceOf(ImageError)
})

onWindows('a real image over 5 MiB is reduced in place of being refused', async (t) => {
  const dir = workspace(t)
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  vi.stubEnv('TEMP', temp)
  vi.stubEnv('TMP', temp)
  t.onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const source = png(3000, 1500, true)
  expect(source.length).toBeGreaterThan(5 * 1024 * 1024)
  const file = join(dir, '大 图.png')
  writeFileSync(file, source)
  const view = await readHostImage(dir, '大 图.png', live())
  const bytes = Buffer.from(view.data, 'base64')
  expect(bytes.length).toBeLessThanOrEqual(3.75 * 1024 * 1024)
  const size = imageSize(bytes, view.mimeType)!
  expect(size.width).toBeLessThanOrEqual(VIEW_SIDE)
  expect(size.width / size.height).toBeCloseTo(2, 1)
  expect(readFileSync(file).equals(source)).toBe(true)
  expect(readdirSync(temp)).toEqual([])
})

onWindows('an image keeps its proportions at any reduction', async (t) => {
  const dir = workspace(t)
  for (const [width, height, wide, high] of [
    [5152, 1000, 2576, 500],
    [600, 6000, 258, 2576],
    [2700, 2700, 2576, 2576],
  ] as const) {
    writeFileSync(join(dir, 'a.png'), png(width, height))
    const view = await readHostImage(dir, 'a.png', live())
    const size = imageSize(Buffer.from(view.data, 'base64'), view.mimeType)!
    expect(Math.abs(size.width - wide)).toBeLessThanOrEqual(1)
    expect(Math.abs(size.height - high)).toBeLessThanOrEqual(1)
  }
})

onWindows('host commands find programs by name and report why they failed', async (t) => {
  const dir = workspace(t)
  const run = (command: string) =>
    runWindows({ command, dir, signal: live(), validate: async () => {} })
  vi.stubEnv('KITE_TEST_SECRET', 'hidden')
  t.onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  expect((await run('node -p "6*7"')).text.trim()).toBe('42')
  expect((await run('"[$env:KITE_TEST_SECRET]"')).text.trim()).toBe('[]')
  // A variable set for the user reaches a command as it reaches a new terminal.
  expect(
    (
      await run('"$env:Path".Length -gt 0 -and -not (Get-Variable found -ErrorAction Ignore)')
    ).text.trim(),
  ).toBe('True')
  const failed = await run("'先输出'; throw '具体原因'")
  expect(failed.failed).toBe(true)
  expect(failed.text).toContain('先输出')
  expect(failed.text).toContain('具体原因')
  const long = await run("'开头'; 'x' * 200000; '结尾'")
  expect(long.failed).toBeUndefined()
  expect(long.text).toMatch(/^开头[\s\S]*省略 \d+ 个字符[\s\S]*结尾\s*$/)
  expect(long.text.length).toBeLessThan(66000)
})

onWindows('a command that npm installed runs by its name', async (t) => {
  const dir = workspace(t)
  writeFileSync(join(dir, 'hello.ps1'), "'from ' + $args[0]")
  const run = (command: string) =>
    runWindows({ command, dir, signal: live(), validate: async () => {} })
  expect((await run('.\\hello.ps1 npm')).text.trim()).toBe('from npm')
  expect((await run('npm --version')).text.trim()).toMatch(/^\d+\.\d+/)
})

onWindows('a command past its time ends with the programs it started', async (t) => {
  const dir = workspace(t)
  const script = "require('fs').writeFileSync('pid',String(process.pid));setInterval(()=>{},1000)"
  writeFileSync(join(dir, 'wait.cjs'), script)
  const result = await runWindows({
    command: 'node wait.cjs',
    dir,
    signal: live(),
    validate: async () => {},
    limit: 5000,
  })
  expect(result.failed).toBe(true)
  expect(result.text).toContain('已停止')
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
  expect(pid).toBeGreaterThan(0)
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 5000)
})

test('long output keeps both ends and short output is untouched', () => {
  const short = clippedOutput(4, 4)
  short.add('abc')
  short.add('defgh')
  expect(short.text()).toBe('abcdefgh')
  const long = clippedOutput(4, 4)
  for (let i = 0; i < 50; i++) long.add('0123456789')
  expect(long.text()).toBe('0123\n…省略 492 个字符…\n6789')
})

test('a message takes as many images as the composer allows', () => {
  const image = { type: 'image', mimeType: 'image/png', data: png(1, 1).toString('base64') }
  expect(promptContent(Array(20).fill(image))).toHaveLength(20)
  expect(() => promptContent(Array(21).fill(image))).toThrow('20 张')
})

function pdf(pages: number) {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ')}]>>`,
    ...Array(pages).fill('<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 400]>>'),
  ]
  let body = '%PDF-1.4\n'
  const at = objects.map((object, i) => {
    const start = body.length
    body += `${i + 1} 0 obj${object}endobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  const size = objects.length + 1
  const start = body.length
  body += `xref\n0 ${size}\n0000000000 65535 f \n${at.join('')}`
  return body + `trailer<</Size ${size}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`
}

test('a PDF is asked for by pages and an image is not', () => {
  expect(viewArgs({ path: 'a.pdf' })).toEqual({ path: 'a.pdf', range: [1, 8] })
  expect(viewArgs({ path: 'C:\\a.PDF', pages: '9-40' })).toEqual({
    path: 'C:\\a.PDF',
    range: [9, 16],
  })
  expect(viewArgs({ path: 'a.pdf', pages: '3' })).toEqual({ path: 'a.pdf', range: [3, 3] })
  for (const pages of ['0', '5-2', '1,3', 'x', 3])
    expect(viewArgs({ path: 'a.pdf', pages })).toBeNull()
  expect(viewArgs({ path: 'a.png' })).toBe('a.png')
  for (const bad of [
    { path: 'a.png', pages: '1' },
    { path: '\\\\?\\a.pdf' },
    { path: 'a.txt' },
    {},
  ])
    expect(viewArgs(bad)).toBeNull()
})

onWindows(
  'the pages of a PDF arrive as images under their numbers',
  async (t) => {
    const dir = workspace(t)
    writeFileSync(join(dir, '文 件.pdf'), pdf(10))
    const read = (name: string, range: number[]) => readHostPdf(dir, { path: name, range }, live())
    const { blocks } = await read('文 件.pdf', [2, 3])
    expect(blocks.map((b) => ('text' in b ? b.text : b.type))).toEqual([
      '第 2 页',
      'image',
      '第 3 页',
      'image',
      '共 10 页。后面的页用 pages=4-… 查看。',
    ])
    const page = blocks[1] as { mimeType: string; data: string }
    const size = imageSize(Buffer.from(page.data, 'base64'), page.mimeType)!
    expect(size.height / size.width).toBeCloseTo(2, 1)
    // The scaling of the display does not make it larger.
    expect(Math.abs(size.height - 1500)).toBeLessThan(40)
    await expect(read('文 件.pdf', [11, 11])).rejects.toThrow('只有 10 页')
    writeFileSync(join(dir, 'bad.pdf'), '%PDF-1.4 不是真的')
    await expect(read('bad.pdf', [1, 1])).rejects.toThrow('已损坏')
    writeFileSync(join(dir, 'text.pdf'), '只是一段普通的文字而已')
    await expect(read('text.pdf', [1, 1])).rejects.toBeInstanceOf(ImageError)
  },
  60_000,
)

test.runIf(process.platform === 'darwin' || !!bashPath())(
  'a command ends with its shell, not with a server it left running',
  async (t) => {
    const began = Date.now()
    const result = await runWindows({
      command: 'sleep 8 & echo started',
      dir: workspace(t),
      signal: live(),
      validate: async () => {},
      bash: process.platform !== 'darwin',
    })
    expect(result.text.trim()).toBe('started')
    expect(Date.now() - began).toBeLessThan(6500)
  },
)
