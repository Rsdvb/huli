import { fileURLToPath } from 'node:url'
import { check, UserError } from './workspaces.mjs'

export function promptContent(blocks) {
  check(Array.isArray(blocks) && blocks.length, '请输入消息')
  let bytes = 0,
    count = 0
  let files = 0,
    links = 0
  const result = blocks.map((b) => {
    if (b?.type === 'resource_link') {
      // Only a chat with the host command grant can use it, which the turn decides.
      let target = ''
      try {
        target = fileURLToPath(b.uri)
      } catch {
        // Not a file on this computer.
      }
      check(
        target && !/[\p{C}\p{Zl}\p{Zp}]/u.test(target) && ++links <= 20,
        '附件路径无效，请重新选择。',
      )
      return { type: 'link', path: target }
    }
    if (b?.type === 'resource') {
      const r = b.resource
      if (typeof r?.text === 'string') {
        bytes += Buffer.byteLength(r.text)
        check(bytes <= 15728640, '附件过大，请分批发送。')
        return { type: 'text', text: '[User attachment]\n' + r.text }
      }
      check(
        typeof r?.blob === 'string' &&
          typeof r.uri === 'string' &&
          r.uri.startsWith('kite-file:///') &&
          r.blob.length <= 20971520 &&
          ++files <= 20,
        '请重新选择文件，每次最多 20 个。',
      )
      const data = Buffer.from(r.blob, 'base64')
      bytes += data.length
      check(
        data.toString('base64') === r.blob && bytes <= 15728640,
        '文件内容无效或超过 15 MiB，请分批发送。',
      )
      let label
      try {
        label = decodeURIComponent(r.uri.slice('kite-file:///'.length))
      } catch {
        throw new UserError('附件名称无效，请重新选择。')
      }
      const name =
        Array.from(label.replace(/[^\p{L}\p{N}_.-]/gu, '_'))
          .slice(-55)
          .join('') || 'file'
      return { type: 'file', name, data: r.blob }
    }
    if (b?.type === 'text' && typeof b.text === 'string') return { type: 'text', text: b.text }
    check(
      b?.type === 'image' &&
        typeof b.data === 'string' &&
        b.data.length > 0 &&
        ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(b.mimeType),
      '仅支持文字和 PNG、JPEG、GIF、WebP 图片。',
    )
    check(++count <= 20 && b.data.length <= 6990508, '每条消息最多 20 张图片，每张不超过 5 MiB。')
    const image = Buffer.from(b.data, 'base64')
    bytes += image.length
    check(
      image.length <= 5242880 && bytes <= 15728640,
      '每张图片不能超过 5 MiB，每条消息图片合计不超过 15 MiB。',
    )
    const header = image.subarray(0, 12).toString('hex')
    const valid =
      b.mimeType === 'image/png'
        ? header.startsWith('89504e470d0a1a0a')
        : b.mimeType === 'image/jpeg'
          ? header.startsWith('ffd8ff')
          : b.mimeType === 'image/gif'
            ? /^47494638(37|39)61/.test(header)
            : /^52494646[0-9a-f]{8}57454250$/.test(header)
    check(valid && image.toString('base64') === b.data, '图片数据无效或格式不符，请重新选择。')
    return { type: 'image', source: { type: 'base64', media_type: b.mimeType, data: b.data } }
  })
  check(count || files || links || result.some((b) => b.text?.trim()), '请输入消息')
  return result
}

export function steer(s, p) {
  // Never start a second process or interpret host commands as guest input.
  // A normal queued turn performs file staging and handles local commands.
  const next = { outcome: 'promptRequired' }
  if (!s.turn?.steer || s.turn.cancelled) return next
  const input = promptContent(p.prompt)
  if (
    input.some(
      (b) =>
        b.type === 'file' ||
        b.type === 'link' ||
        (b.type === 'text' && b.text.trimStart().startsWith('/')),
    )
  )
    return next
  return s.turn.steer(input) ? { outcome: 'injected' } : next
}
