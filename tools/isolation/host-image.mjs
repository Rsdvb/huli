import { lstat, open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { constants } from 'node:fs'
import { drawPages, PDF_PAGES, pageRange } from './host-pdf.mjs'
import { imageSize, shrinkImage } from './image-shrink.mjs'

// Sent unchanged up to this size and side. The side is the most a model resolves, and stays
// under the limit for requests that carry many images.
const ORIGINAL_BYTES = 5 * 1024 * 1024
export const VIEW_SIDE = 2576
const SOURCE_BYTES = 64 * 1024 * 1024
const SOURCE_PIXELS = 200_000_000
// The model API refuses a longer side.
const MODEL_SIDE = 8000

/** A reason that is safe to show, without paths or system errors. */
export class ImageError extends Error {}

export const imageSchema = {
  name: 'view_host_image',
  annotations: { readOnlyHint: true },
  description:
    'View one existing image or PDF on this computer directly, without a VM share or staging. Pass an absolute path or one relative to the original project. PNG, JPEG, GIF, WebP or PDF up to 64 MiB. A large image is reduced automatically and the file is not changed. To read fine detail, crop that area to a temporary file and view it. A PDF is shown page by page, up to ' +
    PDF_PAGES +
    ' pages at a time, so use pages to go on. Sends image content to the model.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', minLength: 1, maxLength: 4096 },
      pages: { type: 'string', maxLength: 11, description: 'For a PDF, such as 3 or 9-16.' },
    },
    required: ['path'],
    additionalProperties: false,
  },
}

/** The path of an image, or that of a PDF with the pages asked for. Null when it is neither. */
export function viewArgs(args) {
  if (!/\.pdf$/i.test(args?.path ?? '')) return imagePath(args)
  const { pages, ...rest } = args
  const range = pageRange(pages)
  const path = imagePath({ ...rest, path: rest.path + '.png' })
  return range && path ? { path: rest.path, range } : null
}

export function imagePath(args) {
  const value = args?.path
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4096 ||
    Array.isArray(args) ||
    Object.keys(args).length !== 1 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(value) ||
    /^[\\/]{2}[?.][\\/]/.test(value) ||
    value.replace(/^[a-zA-Z]:[\\/]/, '').includes(':') ||
    !/\.(?:png|jpe?g|gif|webp)$/i.test(value)
  )
    return null
  return value
}

function mime(bytes) {
  const h = bytes.subarray(0, 12).toString('hex')
  if (h.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (h.startsWith('ffd8ff')) return 'image/jpeg'
  if (/^47494638(37|39)61/.test(h)) return 'image/gif'
  if (/^52494646[0-9a-f]{8}57454250$/.test(h)) return 'image/webp'
  throw Error()
}

// Only read a regular file, wherever the path leads. Do not open devices or pass bytes to shell
// arguments.
export async function readHostImage(dir, value, signal, shrink = shrinkImage) {
  signal.throwIfAborted()
  if (!imagePath({ path: value })) throw Error()
  return fitImage(await readWhole(dir, value, signal), signal, shrink)
}

const problems = {
  locked: '这个 PDF 有打开密码，无法直接查看。',
  broken: 'PDF 已损坏或格式不受支持。',
  system: '系统无法显示这个 PDF。可以在本机用命令提取文字或转成图片再看。',
}
/** The pages asked for as one reply, each under its number. */
export async function readHostPdf(dir, { path: value, range }, signal) {
  const bytes = await readWhole(dir, value, signal)
  if (!bytes.subarray(0, 1024).includes('%PDF-')) throw new ImageError(problems.broken)
  const { total, pages, problem } = await drawPages(bytes, range, signal)
  signal.throwIfAborted()
  if (problem) throw new ImageError(problems[problem])
  if (!pages.length) throw new ImageError('这个 PDF 只有 ' + total + ' 页。')
  const last = pages.at(-1).page
  return {
    type: 'image',
    blocks: [
      ...pages.flatMap(({ page, bytes: image }) => [
        { type: 'text', text: '第 ' + page + ' 页' },
        { type: 'image', mimeType: mime(image), data: image.toString('base64') },
      ]),
      {
        type: 'text',
        text:
          '共 ' +
          total +
          ' 页。' +
          (last < total ? '后面的页用 pages=' + (last + 1) + '-… 查看。' : ''),
      },
    ],
  }
}

async function readWhole(dir, value, signal) {
  const named = path.resolve(dir, value)
  if (
    process.platform === 'win32' &&
    named
      .split(path.sep)
      .slice(1)
      .some((p) => /[ .]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))
  )
    throw Error()
  const file = await realpath(named)
  const before = await lstat(file)
  if (!before.isFile() || before.size < 12) throw Error()
  if (before.size > SOURCE_BYTES)
    throw new ImageError('文件超过 64 MiB。请先在本机生成较小的预览图，再查看预览图。')
  signal.throwIfAborted()
  let bytes
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const stat = await handle.stat()
    if (
      !stat.isFile() ||
      stat.dev !== before.dev ||
      stat.ino !== before.ino ||
      stat.size !== before.size
    )
      throw Error()
    bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw Error()
      offset += bytesRead
    }
    signal.throwIfAborted()
    const after = await handle.stat()
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw Error()
  } finally {
    await handle.close()
  }
  return bytes
}

async function fitImage(bytes, signal, shrink) {
  const mimeType = mime(bytes)
  const original = { type: 'image', mimeType, data: '' }
  const size = imageSize(bytes, mimeType)
  const side = size ? Math.max(size.width, size.height) : 0
  const small = bytes.length <= ORIGINAL_BYTES
  if (small && side <= VIEW_SIDE) return { ...original, data: bytes.toString('base64') }
  if (size && size.width * size.height > SOURCE_PIXELS)
    throw new ImageError('图片像素过多。请先在本机裁剪或生成较小的预览图。')
  const reduced = await shrink(bytes, mimeType, size, VIEW_SIDE, signal).catch(() => null)
  signal.throwIfAborted()
  if (reduced) {
    const type = mime(reduced)
    const now = imageSize(reduced, type)
    const label = (s) => (s ? s.width + '×' + s.height : '未知尺寸')
    return {
      type: 'image',
      mimeType: type,
      data: reduced.toString('base64'),
      note:
        '原图 ' +
        label(size) +
        '，已缩小为 ' +
        label(now) +
        ' 供查看，原文件未改动。需要细节时请裁剪局部再看。',
    }
  }
  // No system decoder for this file. The original can still go if the model takes it.
  if (small && side <= MODEL_SIDE) return { ...original, data: bytes.toString('base64') }
  throw new ImageError('系统无法缩小这张图片。请先在本机转换为较小的 PNG 或 JPEG。')
}
