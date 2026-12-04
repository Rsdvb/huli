import { describe, expect, it } from 'vitest'
import { fenceInlineSvg } from './inline-svg'

describe('fenceInlineSvg', () => {
  it('does not treat leading multi-backtick inline code as an opening fence', () => {
    const svg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    const cases = [
      `\`\`\`inline code\`\`\`\n\n${svg}`,
      `\`\`\`\`inline \`\`\`code\`\`\`\`\n\n${svg}`,
      `   \`\`\`inline code\`\`\`\n\n${svg}`,
      `\`\`\`ts \`not-a-fence\`\n\n${svg}`,
    ]

    for (const input of cases) {
      const output = fenceInlineSvg(input, false)
      expect(output, input).toContain(`\`\`\`svg\n${svg}\n\`\`\`\n`)
    }
  })

  it('keeps real backtick fences and tilde fences with backticks in info strings intact', () => {
    const svg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    const after = '<svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg>'

    const backtickFenced = ['```html', svg, '```', '', after].join('\n')
    expect(fenceInlineSvg(backtickFenced, false)).toBe(
      ['```html', svg, '```', '', '```svg', after, '```', ''].join('\n'),
    )

    // CommonMark §4.5: tilde code fence info strings may contain backticks.
    const tildeFenced = ['~~~ ```svg```', svg, '~~~', '', after].join('\n')
    expect(fenceInlineSvg(tildeFenced, false)).toBe(
      ['~~~ ```svg```', svg, '~~~', '', '```svg', after, '```', ''].join('\n'),
    )
  })
})
