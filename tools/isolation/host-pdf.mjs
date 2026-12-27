// Shows pages of a PDF on this computer as images, drawn by what the system ships.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** Pages in one call, which keeps the reply within what the CLI takes from a tool. */
export const PDF_PAGES = 8
const SIDE = 1500
const PAGE_BYTES = 700 * 1024

/** First and last page from "3" or "2-6", or null. Without it, the first ones. */
export function pageRange(value) {
  if (value === undefined) return [1, PDF_PAGES]
  const match =
    typeof value === 'string' && /^([1-9]\d{0,4})(?:\s*-\s*([1-9]\d{0,4}))?$/.exec(value)
  if (!match) return null
  const first = Number(match[1])
  const last = Number(match[2] ?? first)
  return last >= first ? [first, Math.min(last, first + PDF_PAGES - 1)] : null
}

// The paths arrive in the environment, so no part of them is parsed as script. A page is a PNG
// while that is small, which keeps text sharp, and a JPEG otherwise.
const windowsScript = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$all=[WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$typed=$all | Where-Object { $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
$plain=$all | Where-Object { -not $_.IsGenericMethod } | Select-Object -First 1
$file=[IO.File]::OpenRead($env:KITE_PDF_IN)
try {
  $source=[IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
  $task=$typed.MakeGenericMethod([Windows.Data.Pdf.PdfDocument]).Invoke($null,@([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($source)))
  try { $task.Wait() } catch { if($_.Exception.ToString() -match '8007052B') { exit 4 }; exit 5 }
  $pdf=$task.Result
  if($pdf.IsPasswordProtected) { exit 4 }
  # Sizes are given before the scaling of the display, which a small page tells.
  $page=$pdf.GetPage(0)
  $options=New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $options.DestinationWidth=[uint32]100
  $image=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $plain.Invoke($null,@($page.RenderToStreamAsync($image,$options))).Wait()
  $image.Seek(0)
  $head=New-Object byte[] 24
  $null=[IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($image).Read($head,0,24)
  $side=[uint32]([int]$env:KITE_PDF_SIDE*100/[Math]::Max(100,$head[18]*256+$head[19]))
  $image.Dispose(); $page.Dispose()
  $last=[Math]::Min([int]$env:KITE_PDF_LAST,[int]$pdf.PageCount)
  for($n=[int]$env:KITE_PDF_FIRST; $n -le $last; $n++) {
    $page=$pdf.GetPage($n-1)
    foreach($jpeg in $false,$true) {
      $options=New-Object Windows.Data.Pdf.PdfPageRenderOptions
      if($page.Size.Width -ge $page.Size.Height) { $options.DestinationWidth=$side }
      else { $options.DestinationHeight=$side }
      if($jpeg) { $options.BitmapEncoderId=[Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId }
      $image=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      $plain.Invoke($null,@($page.RenderToStreamAsync($image,$options))).Wait()
      if($jpeg -or $image.Size -le [int]$env:KITE_PDF_LIMIT) { break }
      $image.Dispose()
    }
    $image.Seek(0)
    $out=[IO.File]::Create((Join-Path $env:KITE_PDF_OUT ([string]$n)))
    try { [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($image).CopyTo($out) } finally { $out.Dispose() }
    $image.Dispose(); $page.Dispose()
  }
  [Console]::Out.Write('pages '+$pdf.PageCount)
} finally { $file.Dispose() }
`

const macScript = `
ObjC.import('Quartz'); ObjC.import('AppKit')
function run([input, out, first, last, side, limit]) {
  const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(input))
  if (pdf.isNil()) return 'broken'
  if (pdf.isLocked) return 'locked'
  const total = Number(pdf.pageCount)
  for (let n = Number(first); n <= Math.min(Number(last), total); n++) {
    const page = pdf.pageAtIndex(n - 1)
    const box = page.boundsForBox($.kPDFDisplayBoxCropBox).size
    const turned = Math.abs(Number(page.rotation)) % 180 === 90
    const width = turned ? box.height : box.width
    const height = turned ? box.width : box.height
    const scale = Number(side) / Math.max(width, height)
    const image = page.thumbnailOfSizeForBox($.NSMakeSize(width * scale, height * scale), $.kPDFDisplayBoxCropBox)
    const bitmap = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation)
    let data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}))
    if (Number(data.length) > Number(limit))
      data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({}))
    data.writeToFileAtomically(out + '/' + n, true)
  }
  return 'pages ' + total
}
`

async function draw(input, dir, [first, last], signal) {
  const options = { cwd: dir, signal, timeout: 60000, windowsHide: true, shell: false }
  if (process.platform === 'darwin')
    return run(
      '/usr/bin/osascript',
      [
        ...['-l', 'JavaScript', '-e', macScript, input, dir],
        ...[first, last, SIDE, PAGE_BYTES].map(String),
      ],
      { ...options, env: { PATH: '/usr/bin:/bin', TMPDIR: dir, LANG: 'en_US.UTF-8' } },
    )
  const root = process.env.SystemRoot
  return run(
    path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsScript],
    {
      ...options,
      env: {
        SystemRoot: root,
        WINDIR: root,
        PATH: path.join(root, 'System32'),
        TEMP: dir,
        TMP: dir,
        KITE_PDF_IN: input,
        KITE_PDF_OUT: dir,
        KITE_PDF_FIRST: String(first),
        KITE_PDF_LAST: String(last),
        KITE_PDF_SIDE: String(SIDE),
        KITE_PDF_LIMIT: String(PAGE_BYTES),
      },
    },
  )
}

/**
 * The pages as images, how many there are, or why there are none: 'locked', 'broken' or 'system'
 * when this computer has nothing to draw them with.
 * @param {Buffer} bytes @param {number[]} range @param {AbortSignal} signal
 */
export async function drawPages(bytes, range, signal) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return { problem: 'system' }
  const dir = await mkdtemp(path.join(tmpdir(), 'kite-pdf-'))
  try {
    const input = path.join(dir, 'in.pdf')
    await writeFile(input, bytes, { mode: 0o600, signal })
    const done = await draw(input, dir, range, signal).catch((error) => {
      signal.throwIfAborted()
      return { stdout: { 4: 'locked', 5: 'broken' }[error?.code] ?? 'system' }
    })
    const said = done.stdout.trim()
    const total = Number(/^pages (\d+)$/.exec(said)?.[1])
    if (!total) return { problem: said === 'locked' || said === 'system' ? said : 'broken' }
    const pages = []
    for (let n = range[0]; n <= Math.min(range[1], total); n++)
      pages.push({ page: n, bytes: await readFile(path.join(dir, String(n))) })
    return { total, pages }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
}
