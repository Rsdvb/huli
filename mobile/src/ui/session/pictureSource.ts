// Where a picture a reply writes comes from: its own bytes, or a file of the session's folder.

import type { PreviewTarget } from '../../preview/preview'
import { fileRefOf, type FileRefsContext } from './fileRefs'
import { extensionOf } from './format'

export type PictureSource = { uri: string } | PreviewTarget

const DRAWN = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'heic', 'heif', 'svg'])
const INLINE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i
/** A picture written into the text past this is not decoded. */
const INLINE_MOST = 8 * 1024 * 1024

/**
 * The picture `href` names, when the phone can show it where it stands; null for one on the web,
 * which would tell its server that the reply was read, and for one outside the folder.
 */
export function pictureSource(
  href: string,
  look: { image?: (href: string) => string | null; refs: FileRefsContext | null },
): PictureSource | null {
  if (look.image) {
    const uri = look.image(href)
    return uri ? { uri } : null
  }
  if (INLINE.test(href)) return href.length <= INLINE_MOST ? { uri: href } : null
  const { refs } = look
  if (!refs?.root) return null
  const ref = fileRefOf(href.trim().replace(/ /g, '%20'), refs)
  if (!ref || !DRAWN.has(extensionOf(ref.path))) return null
  return { sessionId: refs.sessionId, path: ref.path }
}
