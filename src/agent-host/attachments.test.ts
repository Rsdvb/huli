// A device's uploads as the agent host takes them: only a plain file of the remote host's upload
// folder, by its name; a large one moved in and linked unread, a small one added as bytes are.

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ATTACHMENT_BYTES,
  EMBED_BYTES,
  PROMPT_BYTES,
  promptShare,
  sentBytes,
} from '@shared/attachments'
import { UPLOADS_FOLDER } from '@shared/remote/streams'

const reads = vi.hoisted(() => ({ files: [] as string[] }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    readFile: (file: string, ...rest: unknown[]) => {
      reads.files.push(String(file))
      return (fs.readFile as (...args: unknown[]) => Promise<Buffer>)(file, ...rest)
    },
  }
})

const { Attachments, blockBytes, sendAttachment } = await import('./attachments')

let dir = ''
let uploads = ''
let store: InstanceType<typeof Attachments>
let next = 0

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'kettu-attachments-'))
  uploads = path.join(dir, ...UPLOADS_FOLDER)
  await mkdir(uploads, { recursive: true })
  store = new Attachments({ userDataPath: dir, log: () => {} })
  await store.load()
  reads.files.length = 0
})

afterEach(async () => {
  await store.flush()
  await rm(dir, { recursive: true, force: true })
})

/** Puts `data` in the upload folder as the remote host names an upload's file. */
async function uploaded(data: Uint8Array): Promise<string> {
  const name = `${(next++).toString(16).padStart(32, '0')}.part`
  await writeFile(path.join(uploads, name), data)
  return name
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

describe('a device upload', () => {
  it('past the memory bound is moved in and linked, never read whole', async () => {
    const data = new Uint8Array(ATTACHMENT_BYTES + 1).fill(7)
    const upload = await uploaded(data)
    const attachment = await store.addUpload(
      { upload, mimeType: 'video/mp4', name: 'clip.mp4' },
      null,
    )
    expect(attachment).toMatchObject({ type: 'file', mimeType: 'video/mp4', size: data.length })
    expect(await readdir(uploads)).toEqual([])
    const saved = `${sha256(data)}.mp4`
    expect((await readdir(path.join(dir, 'attachments'))).sort()).toEqual([saved])

    const record = store.get(attachment.id)
    const sent = await sendAttachment(store, record, {
      image: true,
      embeddedContext: true,
    } as never)
    expect(sent.block).toMatchObject({ type: 'resource_link', name: 'clip.mp4', size: data.length })
    const copy = fileURLToPath((sent.block as { uri: string }).uri)
    expect(path.dirname(copy)).toBe(path.join(dir, 'attachments', 'sent'))
    expect((await stat(copy)).size).toBe(data.length)
    await expect(store.read(attachment.id)).rejects.toMatchObject({ code: 'invalid_params' })
    expect(reads.files).toEqual([])
  })

  it('within the memory bound is read once and added as bytes are', async () => {
    const upload = await uploaded(new TextEncoder().encode('# Notes\nline two\n'))
    const attachment = await store.addUpload(
      { upload, mimeType: 'text/x-markdown', name: 'notes.md' },
      null,
    )
    expect(attachment).toMatchObject({ type: 'text', mimeType: 'text/markdown', size: 17 })
    expect(reads.files).toHaveLength(1)
    expect(await readdir(uploads)).toEqual([])
    // Only the saved text stays; the file taken from the upload folder went.
    expect(await readdir(path.join(dir, 'attachments'))).toHaveLength(1)
  })

  it('is only a plain file of the upload folder, by a name the remote host gives', async () => {
    const outside = path.join(dir, 'secret.txt')
    await writeFile(outside, 'keep out')
    const add = (upload: string) =>
      store.addUpload({ upload, mimeType: 'text/plain', name: 'x' }, null)
    await expect(add('../secret.txt')).rejects.toMatchObject({ code: 'invalid_params' })
    await expect(add(outside)).rejects.toMatchObject({ code: 'invalid_params' })
    await expect(add(`${'f'.repeat(32)}.part`)).rejects.toMatchObject({ code: 'not_found' })
    const folder = `${'e'.repeat(32)}.part`
    await mkdir(path.join(uploads, folder))
    await expect(add(folder)).rejects.toMatchObject({ code: 'invalid_params' })
    const linked = `${'d'.repeat(32)}.part`
    const made = await symlink(outside, path.join(uploads, linked)).then(
      () => true,
      () => false, // Windows without the right to make links.
    )
    if (made) await expect(add(linked)).rejects.toMatchObject({ code: 'invalid_params' })
    const empty = await uploaded(new Uint8Array(0))
    await expect(add(empty)).rejects.toMatchObject({ code: 'invalid_params' })
    expect(reads.files).toEqual([])
  })
})

const tempDirs: string[] = []

async function createStore(): Promise<{ dir: string; store: InstanceType<typeof Attachments> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'kettu-attachments-test-'))
  tempDirs.push(dir)
  const store = new Attachments({ userDataPath: dir, log: () => {} })
  await store.load()
  return { dir, store }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('Attachments 大文本与远端字节附件处理', () => {
  it('远端上传超过内联阈值的大 XML 文件应存为 file 并以 resource_link 发送且不计入 PROMPT_BYTES', async () => {
    const { store } = await createStore()
    // 构造约 12 MB 的 XML（过去会触发 10 MB promptTooLarge 并整段塞进上下文）
    const payload = `<root><data>${'A'.repeat(12 * 1024 * 1024)}</data></root>`
    const bytes = new TextEncoder().encode(payload)

    const added = await store.add(
      {
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        mimeType: 'application/xml',
        name: 'payload.xml',
      },
      null,
    )

    expect(added.type).toBe('file')
    expect(added.mimeType).toBe('application/xml')
    expect(added.size).toBe(bytes.byteLength)
    expect(added.thumb).toBeNull()
    expect(promptShare(added)).toBe(0)

    const sent = await sendAttachment(store, store.get(added.id), {
      image: true,
      audio: false,
      embeddedContext: true,
    })
    expect(sent.changes.sent).toBe('linked')
    expect(sent.block.type).toBe('resource_link')
    expect(blockBytes(sent.block)).toBe(0)
    if (sent.block.type === 'resource_link') {
      expect(sent.block.name).toBe('payload.xml')
      expect(sent.block.mimeType).toBe('application/xml')
      expect(sent.block.uri.endsWith('.xml')).toBe(true)
      const saved = await readFile(fileURLToPath(sent.block.uri), 'utf8')
      expect(saved.length).toBe(payload.length)
    }
  })

  it('无扩展名的超大粘贴文本应存为 file 并在落盘时按 MIME 补全 .txt 后缀', async () => {
    const { store } = await createStore()
    const bigPaste = 'x'.repeat(EMBED_BYTES + 1024)
    const bytes = new TextEncoder().encode(bigPaste)

    const added = await store.add(
      {
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        mimeType: 'text/plain',
        name: 'Pasted text 1',
      },
      null,
    )

    expect(added.type).toBe('file')
    expect(promptShare(added)).toBe(0)

    const sent = await sendAttachment(store, store.get(added.id), {
      image: true,
      audio: false,
      embeddedContext: true,
    })
    expect(sent.changes.sent).toBe('linked')
    expect(sent.block.type).toBe('resource_link')
    if (sent.block.type === 'resource_link') {
      expect(sent.block.uri.endsWith('.txt')).toBe(true)
    }
  })

  it('非 UTF-8 编码（例如 GBK）的文本类文件应优雅降级为 file 链接而不拒绝上传', async () => {
    const { store } = await createStore()
    // 含合法 XML 头与 GBK 非法 UTF-8 字节序列
    const gbkBytes = new Uint8Array([
      0x3c, 0x61, 0x3e, 0xd6, 0xd0, 0xce, 0xc4, 0x3c, 0x2f, 0x61, 0x3e,
    ])

    const added = await store.add(
      {
        bytes: gbkBytes.buffer,
        mimeType: 'application/xml',
        name: 'legacy-gbk.xml',
      },
      null,
    )

    expect(added.type).toBe('file')
    expect(added.mimeType).toBe('application/xml')
    expect(added.size).toBe(gbkBytes.byteLength)

    const sent = await sendAttachment(store, store.get(added.id), {
      image: true,
      audio: false,
      embeddedContext: true,
    })
    expect(sent.changes.sent).toBe('linked')
    expect(sent.block.type).toBe('resource_link')
    if (sent.block.type === 'resource_link') {
      expect(sent.block.uri.endsWith('.xml')).toBe(true)
    }
  })

  it('不超过内联阈值的有效 UTF-8 小文本文件仍保持 text 类型并内联发送', async () => {
    const { store } = await createStore()
    const xml = '<root><item>ok</item></root>'
    const bytes = new TextEncoder().encode(xml)

    const added = await store.add(
      {
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        mimeType: 'application/xml',
        name: 'small.xml',
      },
      null,
    )

    expect(added.type).toBe('text')
    expect(added.thumb).toContain('data:text/plain;charset=utf-8;lines=1,')
    expect(promptShare(added)).toBe(bytes.byteLength)

    const sent = await sendAttachment(store, store.get(added.id), {
      image: true,
      audio: false,
      embeddedContext: true,
    })
    expect(sent.changes.sent).toBe('embedded')
    expect(sent.block.type).toBe('resource')
    if (sent.block.type === 'resource') {
      expect(sent.block.resource.text).toBe(xml)
      expect(sent.block.resource.uri.endsWith('.xml')).toBe(true)
    }
  })

  it('历史遗留的超大 text 记录在 promptShare 中记为 0 并在发送时兜底转为 resource_link', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'kettu-attachments-legacy-'))
    tempDirs.push(dir)

    const largeText = 'L'.repeat(EMBED_BYTES + 4096)
    const raw = Buffer.from(largeText, 'utf8')
    const { createHash } = await import('node:crypto')
    const hash = createHash('sha256').update(raw).digest('hex')

    await mkdir(path.join(dir, 'attachments'), { recursive: true })
    await mkdir(path.join(dir, 'state'), { recursive: true })
    await writeFile(path.join(dir, 'attachments', `${hash}.xml`), raw)
    await writeFile(
      path.join(dir, 'state', 'attachments.json'),
      JSON.stringify({
        version: 1,
        attachments: [
          {
            id: 'legacy-1',
            type: 'text',
            name: 'legacy.xml',
            mimeType: 'application/xml',
            size: raw.byteLength,
            hash,
            path: null,
            thumb: 'data:text/plain;charset=utf-8;lines=1,LLL',
            addedAt: Date.now(),
            extension: '.xml',
          },
        ],
      }),
    )

    const store = new Attachments({ userDataPath: dir, log: () => {} })
    await store.load()
    const view = store.view('legacy-1')

    expect(view.type).toBe('text')
    expect(promptShare(view)).toBe(0)

    const sent = await sendAttachment(store, store.get('legacy-1'), {
      image: true,
      audio: false,
      embeddedContext: true,
    })
    expect(sent.changes.sent).toBe('linked')
    expect(sent.block.type).toBe('resource_link')
    expect(blockBytes(sent.block)).toBe(0)
  })

  it('PROMPT_BYTES 放宽至 20 MB 后可容纳多张合规压缩图片', () => {
    expect(PROMPT_BYTES).toBe(20 * 1024 * 1024)
    // 3 张 3.75 MB 的满额合规图片，base64 后共 15 MB，可在 20 MB 内正常发送
    const threeImages =
      promptShare({ type: 'image', mimeType: 'image/jpeg', size: 3.75 * 1024 * 1024 }) * 3
    expect(threeImages).toBe(sentBytes(3.75 * 1024 * 1024) * 3)
    expect(threeImages).toBeLessThanOrEqual(PROMPT_BYTES)
  })
})
