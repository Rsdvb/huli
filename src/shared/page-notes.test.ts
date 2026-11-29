import { describe, expect, it } from 'vitest'
import {
  isPageNote,
  pageNotesMessage,
  parsePageNotes,
  parseSourceText,
  parseStylesText,
  sourceText,
  stylesText,
  type PageNote,
  type PageNoteLabels,
} from './page-notes'
import type { Attachment } from './thread'

const shot: Attachment = {
  id: 'att-1',
  type: 'image',
  name: 'element-localhost-5173.png',
  uri: null,
  mimeType: 'image/png',
  size: 1234,
  sent: null,
  thumb: null,
  blob: null,
}

/** A note as the pane's pick mode wrote it into a draft. */
const note = (more: Partial<PageNote> = {}): PageNote => ({
  id: 'n1',
  url: 'http://localhost:5173/login',
  title: 'Login',
  selector: '#login > button.primary',
  label: 'button.primary',
  text: 'Sign in',
  box: { x: 10, y: 21, width: 100, height: 32 },
  viewport: { width: 1280, height: 800 },
  shot,
  comment: 'Make it blue',
  at: 5,
  ...more,
})

const labels: PageNoteLabels = {
  intro: (count) => `Comments on the page (${count}):`,
  page: 'Page',
  selector: 'Selector',
  text: 'Text',
  box: (box, viewport) =>
    `Box: ${box.width}×${box.height} at ${box.x},${box.y} in ${viewport.width}×${viewport.height}`,
  shot: (index) => `Screenshot: image ${index}`,
}

describe('page notes', () => {
  it('reads back from a draft', () => {
    const kept = note({ source: { file: 'src/Login.tsx', line: 12, column: 5, from: 'react' } })
    expect(isPageNote(kept)).toBe(true)
    expect(parsePageNotes([kept, { ...kept, id: '' }, 'x'])).toEqual([kept])
    expect(isPageNote({ ...kept, shot: { id: 'x' } })).toBe(false)
    expect(isPageNote({ ...kept, selector: '' })).toBe(false)
    expect(isPageNote({ ...kept, styles: { 'Not A Name': 'x' } })).toBe(false)
    expect(parsePageNotes(null)).toEqual([])
  })

  it('writes the message with each element, its image and the comment', () => {
    const first = note({ comment: ' Make it blue ' })
    const second = note({
      id: 'n2',
      comment: 'Hide this',
      shot: null,
      text: '',
      label: 'div`x`',
      selector: 'div',
    })
    const third = note({ id: 'n3', comment: 'Bigger' })
    expect(pageNotesMessage([first, second, third], labels, 2)).toBe(
      [
        'Comments on the page (3):',
        [
          '### 1. `button.primary`',
          '',
          '- Page: http://localhost:5173/login',
          '- Selector: `#login > button.primary`',
          '- Text: `Sign in`',
          '- Box: 100×32 at 10,21 in 1280×800',
          '- Screenshot: image 2',
          '',
          'Make it blue',
        ].join('\n'),
        [
          '### 2. `` div`x` ``',
          '',
          '- Page: http://localhost:5173/login',
          '- Selector: `div`',
          '- Box: 100×32 at 10,21 in 1280×800',
          '',
          'Hide this',
        ].join('\n'),
        [
          '### 3. `button.primary`',
          '',
          '- Page: http://localhost:5173/login',
          '- Selector: `#login > button.primary`',
          '- Text: `Sign in`',
          '- Box: 100×32 at 10,21 in 1280×800',
          '- Screenshot: image 3',
          '',
          'Bigger',
        ].join('\n'),
      ].join('\n\n'),
    )
  })
})

describe("a picked element's source and styles", () => {
  it('read back from the text they are written as', () => {
    const source = { file: 'C:/app/src/Login.tsx', line: 12, column: 5, from: 'react' } as const
    expect(parseSourceText(sourceText(source), 'react')).toEqual(source)
    expect(parseSourceText('src/App.vue', 'vue')).toEqual({
      file: 'src/App.vue',
      line: null,
      column: null,
      from: 'vue',
    })
    expect(parseSourceText('src/App.vue:3', 'elsewhere')).toBeNull()
    const styles = { display: 'flex', color: 'rgb(0, 0, 0)' }
    expect(parseStylesText(stylesText(styles))).toEqual(styles)
    expect(parseStylesText('display')).toBeNull()
  })
})
