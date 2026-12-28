import { describe, expect, it } from 'vitest'
import { spokenLanguage, spokenText } from './spoken-text'

describe('spokenText', () => {
  it('reads the words, without marks, code blocks, pictures and addresses', () => {
    const reply = [
      '## Done',
      'I fixed **two** bugs in `sum.ts`, see [the docs](https://example.com/a).',
      '',
      '```ts',
      'const a = 1',
      '```',
      '![shot](a.png)',
      '- More at https://example.com/x?y=1 today',
      '---',
      '| Name | Size |',
      '| --- | ---: |',
      '| a.txt | 5 |',
    ].join('\n')
    expect(spokenText(reply)).toEqual([
      'Done',
      'I fixed two bugs in sum.ts, see the docs.',
      'More at today',
      'Name , Size',
      'a.txt , 5',
    ])
  })

  it('reads what a card says rather than passing it over as code', () => {
    const card = '```ui steps\ntitle: Release\n| Step | State |\n|---|---|\n| Build | done |\n```'
    const said = spokenText(card).join(' ')
    expect(said).toContain('Release')
    expect(said).toContain('Build')
    expect(said).not.toContain('```')
  })

  it('cuts a long passage at its sentences, and one with no end by length', () => {
    const sentence = '\u8fd9\u662f\u4e00\u53e5\u8bdd\u3002'
    const parts = spokenText(sentence.repeat(100))
    expect(parts.every((part) => part.length <= 220 && part.endsWith('\u3002'))).toBe(true)
    expect(parts.join('')).toBe(sentence.repeat(100))
    expect(spokenText('a'.repeat(500)).map((part) => part.length)).toEqual([220, 220, 60])
  })

  it('says nothing of a reply that is code alone, also one whose block never closes', () => {
    expect(spokenText('```\nls\n```')).toEqual([])
    expect(spokenText('~~~\nls')).toEqual([])
  })
})

describe('spokenLanguage', () => {
  it('goes by the script, else the language of the interface', () => {
    expect(spokenLanguage('\u5df2\u4fee\u597d sum.ts', 'en')).toBe('zh')
    expect(spokenLanguage('\u4fee\u6b63\u3057\u307e\u3057\u305f', 'zh-CN')).toBe('ja')
    expect(spokenLanguage('Done.', 'zh-CN')).toBe('en')
    expect(spokenLanguage('Fertig.', 'de')).toBe('de')
  })
})
