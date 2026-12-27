// Reduces an image on the host with the decoder the system ships. No added dependency.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
// 5 MB once in base64, the smallest limit among the services a model is reached through.
const OUTPUT_BYTES = 3.75 * 1024 * 1024
const STEPS = [1, 0.8, 0.6, 0.4]

/** Pixel size from the header, without decoding. Null when the header is not understood. */
export function imageSize(bytes, mimeType) {
  const found = (width, height) => (width > 0 && height > 0 ? { width, height } : null)
  try {
    if (mimeType === 'image/png') return found(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
    if (mimeType === 'image/gif') return found(bytes.readUInt16LE(6), bytes.readUInt16LE(8))
    if (mimeType === 'image/webp') {
      const kind = bytes.toString('latin1', 12, 16)
      if (kind === 'VP8X') return found(bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1)
      if (kind === 'VP8 ')
        return found(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff)
      if (kind === 'VP8L') {
        const bits = bytes.readUInt32LE(21)
        return found((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      return null
    }
    // JPEG segments up to the frame header. The scan that follows it is never searched.
    for (let at = 2; bytes[at] === 0xff;) {
      const marker = bytes[at + 1]
      if (marker === 0xff) {
        at += 1
        continue
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return found(bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5))
      const length = bytes.readUInt16BE(at + 2)
      if (length < 2 || marker === 0xda) return null
      at += 2 + length
    }
  } catch {
    // A truncated header.
  }
  return null
}

// The paths arrive in the environment, so no part of them is parsed as script. Formats with an
// alpha channel stay PNG while they fit. A photo's EXIF rotation is applied, as it is not kept.
const windowsScript = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase
$stream=[IO.File]::OpenRead($env:KITE_IMAGE_IN)
try {
  $frame=[Windows.Media.Imaging.BitmapDecoder]::Create($stream,'PreservePixelFormat,DelayCreation','None').Frames[0]
  $turn=0
  try { switch([int]$frame.Metadata.GetQuery('/app1/ifd/{ushort=274}')) { 3 {$turn=180} 6 {$turn=90} 8 {$turn=270} } } catch {}
  $longest=[Math]::Max($frame.PixelWidth,$frame.PixelHeight)
  $alpha=$frame.Format.ToString() -match 'Bgra|Rgba|Indexed'
  foreach($step in $env:KITE_IMAGE_STEPS.Split(',')) {
    $scale=[Math]::Min(1.0,[double]$step/$longest)
    $image=New-Object Windows.Media.Imaging.TransformedBitmap $frame,(New-Object Windows.Media.ScaleTransform $scale,$scale)
    if($turn) { $image=New-Object Windows.Media.Imaging.TransformedBitmap $image,(New-Object Windows.Media.RotateTransform $turn) }
    foreach($png in $(if($alpha){$true,$false}else{,$false})) {
      if($png) { $encoder=New-Object Windows.Media.Imaging.PngBitmapEncoder; $source=$image }
      else {
        $encoder=New-Object Windows.Media.Imaging.JpegBitmapEncoder
        $encoder.QualityLevel=90
        $source=New-Object Windows.Media.Imaging.FormatConvertedBitmap $image,([Windows.Media.PixelFormats]::Bgr24),$null,0
      }
      $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($source))
      $memory=New-Object IO.MemoryStream
      $encoder.Save($memory)
      if($memory.Length -le [int]$env:KITE_IMAGE_LIMIT) {
        [IO.File]::WriteAllBytes($env:KITE_IMAGE_OUT,$memory.ToArray())
        exit 0
      }
    }
  }
  exit 3
} finally { $stream.Dispose() }
`

async function shrinkWindows(input, output, sides, options) {
  const root = process.env.SystemRoot
  await run(
    path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsScript],
    {
      ...options,
      env: {
        SystemRoot: root,
        WINDIR: root,
        PATH: path.join(root, 'System32'),
        TEMP: path.dirname(input),
        TMP: path.dirname(input),
        KITE_IMAGE_IN: input,
        KITE_IMAGE_OUT: output,
        KITE_IMAGE_STEPS: sides.join(','),
        KITE_IMAGE_LIMIT: String(OUTPUT_BYTES),
      },
    },
  )
}

async function shrinkMac(input, output, sides, options, photo) {
  const env = { PATH: '/usr/bin:/bin', TMPDIR: path.dirname(input), LANG: 'en_US.UTF-8' }
  for (const side of sides)
    for (const format of photo ? ['jpeg'] : ['png', 'jpeg']) {
      const quality = format === 'jpeg' ? ['-s', 'formatOptions', '90'] : []
      await run(
        '/usr/bin/sips',
        ['-s', 'format', format, ...quality, '-Z', String(side), input, '--out', output],
        { ...options, env },
      )
      if ((await stat(output)).size <= OUTPUT_BYTES) return
    }
  throw Error()
}

/** The image within `side` and the size every service takes. Rejects when it cannot be made. */
export async function shrinkImage(bytes, mimeType, size, side, signal) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') throw Error()
  // sips also enlarges, so a step never exceeds the image itself.
  const start = Math.min(side, size ? Math.max(size.width, size.height) : side)
  const sides = STEPS.map((step) => Math.max(1, Math.round(start * step)))
  const dir = await mkdtemp(path.join(tmpdir(), 'kite-view-'))
  try {
    const input = path.join(dir, 'in.' + mimeType.slice('image/'.length))
    const output = path.join(dir, 'out')
    await writeFile(input, bytes, { mode: 0o600, signal })
    const options = { cwd: dir, signal, timeout: 30000, windowsHide: true, shell: false }
    if (process.platform === 'win32') await shrinkWindows(input, output, sides, options)
    else await shrinkMac(input, output, sides, options, mimeType === 'image/jpeg')
    const reduced = await readFile(output)
    if (!reduced.length || reduced.length > OUTPUT_BYTES) throw Error()
    return reduced
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
}
