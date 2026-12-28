// What runs in the hidden page that draws a reply's diagrams and SVG pictures (DrawingHost.tsx),
// after Mermaid. `draw(job)` answers with the picture's SVG, its size and a PNG of it. The page
// loads nothing: its Content-Security-Policy allows no address but `data:`.

/* global window, document, DOMParser, XMLSerializer, Image, mermaid */
;(() => {
  const post = (value) => window.ReactNativeWebView.postMessage(JSON.stringify(value))

  const UNITS = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }
  const lengthOf = (value) => {
    const m = /^\s*(\d+\.?\d*|\.\d+)\s*([a-z]*)\s*$/i.exec(value ?? '')
    const unit = m && UNITS[m[2].toLowerCase()]
    return unit ? Number(m[1]) * unit : 0
  }

  /**
   * The text's first `<svg>`, read as HTML, which takes what agents write for a web page and what
   * Mermaid's labels hold, and given a size of its own, since a picture has no page to fill.
   */
  function read(text, boxed) {
    const svg = new DOMParser().parseFromString(text, 'text/html').querySelector('svg')
    if (!svg) throw new Error('No SVG')
    const box = (svg.getAttribute('viewBox') ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const boxWidth = box[2] > 0 ? box[2] : 0
    const boxHeight = box[3] > 0 ? box[3] : 0
    let width = boxed ? 0 : lengthOf(svg.getAttribute('width'))
    let height = boxed ? 0 : lengthOf(svg.getAttribute('height'))
    if (!width && !height) {
      width = boxWidth || 300
      height = boxHeight || 150
    } else if (!width) width = boxHeight ? (height * boxWidth) / boxHeight : height
    else if (!height) height = boxWidth ? (width * boxHeight) / boxWidth : width
    svg.setAttribute('width', String(width))
    svg.setAttribute('height', String(height))
    if (boxed) svg.removeAttribute('style')
    for (const label of svg.querySelectorAll('foreignObject')) {
      if (!label.hasAttribute('overflow')) label.setAttribute('overflow', 'visible')
    }
    return { svg, width, height, xml: new XMLSerializer().serializeToString(svg) }
  }

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const swatch = canvas.getContext('2d', { willReadFrequently: true })

  /** How light a color is, 0 to 1; null for none and for one that is mostly see-through. */
  function lightness(color) {
    if (!color || /^(?:none|transparent|inherit|url\()/i.test(color.trim())) return null
    swatch.clearRect(0, 0, 1, 1)
    swatch.fillStyle = '#010203'
    swatch.fillStyle = color === 'currentColor' ? '#000' : color
    if (swatch.fillStyle === '#010203') return null
    swatch.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data
    return a < 128 ? null : (0.299 * r + 0.587 * g + 0.114 * b) / 255
  }

  const styled = (node, name) =>
    node.getAttribute(name) ??
    new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(
      node.getAttribute('style') ?? '',
    )?.[1] ??
    null

  /** Whether the picture is dark lines on nothing, which a dark page hides. */
  function needsPaper({ svg, width, height }) {
    if (lightness(styled(svg, 'background-color') ?? styled(svg, 'background')) !== null) {
      return false
    }
    const first = svg.querySelector(':scope > rect')
    if (first && lightness(styled(first, 'fill')) !== null) {
      const covers = (value, whole) => value === '100%' || parseFloat(value) >= whole * 0.9
      const box = (svg.getAttribute('viewBox') ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number)
      if (
        covers(first.getAttribute('width'), box[2] || width) &&
        covers(first.getAttribute('height'), box[3] || height)
      ) {
        return false
      }
    }
    let dark = false
    for (const node of svg.querySelectorAll(
      'path,rect,circle,ellipse,line,polyline,polygon,text',
    )) {
      const fill = styled(node, 'fill')
      const stroke = styled(node, 'stroke')
      if (!fill && !stroke && !/^(?:line|rect|polyline)$/i.test(node.tagName)) dark = true
      for (const color of [fill, stroke]) {
        const light = lightness(color)
        if (light !== null && light > 0.72) return false
        if (light !== null && light < 0.34) dark = true
      }
    }
    return dark
  }

  // What every phone's canvas takes.
  const MOST_SIDE = 8192
  const MOST_AREA = 14e6

  /** The picture as a PNG `scale` pixels to its point; null when the page may not read it back. */
  async function png({ xml, width, height }, scale) {
    const image = new Image()
    const loaded = new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('The SVG is not well formed'))
    })
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
    await loaded
    const sharp = Math.min(
      scale,
      MOST_SIDE / Math.max(width, height),
      Math.sqrt(MOST_AREA / (width * height)),
    )
    const sheet = document.createElement('canvas')
    sheet.width = Math.max(1, Math.round(width * sharp))
    sheet.height = Math.max(1, Math.round(height * sharp))
    try {
      sheet.getContext('2d').drawImage(image, 0, 0, sheet.width, sheet.height)
      return sheet.toDataURL('image/png').split(',')[1] ?? null
    } catch {
      // Some engines let no picture with HTML in it be read back.
      return null
    } finally {
      sheet.width = sheet.height = 0
    }
  }

  window.draw = async (job) => {
    try {
      let text = job.source
      if (job.config) {
        mermaid.initialize(job.config)
        const id = `drawing-${job.id}`
        try {
          text = (await mermaid.render(id, job.source)).svg
        } finally {
          document.getElementById(`d${id}`)?.remove()
          document.getElementById(id)?.remove()
        }
      }
      const picture = read(text, !!job.config)
      const { xml, width, height } = picture
      const zoom = Math.min(1, Math.max(job.least, job.fit / width))
      post({
        id: job.id,
        xml,
        width,
        height,
        paper: !job.config && needsPaper(picture),
        png: await png(picture, zoom * job.ratio),
      })
    } catch (error) {
      post({ id: job.id, error: String(error?.message ?? error).slice(0, 600) })
    }
  }
  post({ ready: true })
})()
