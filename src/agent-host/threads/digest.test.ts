import { describe, expect, it } from 'vitest'
import { compactDiffItem } from '@shared/diff-hunks'
import {
  appendToolOutput,
  applyPatches,
  digestPreview,
  hasToolDigest,
  threadFromSnapshot,
  type DiffContent,
  type ThreadEntry,
  type ToolContent,
  type ToolEntry,
} from '@shared/thread'
import {
  diffCounts,
  DIGEST_DIFF_BYTES,
  DIGEST_INPUT_BYTES,
  DIGEST_OUTPUT_BYTES,
  digestEntries,
  digestEntry,
  isPageDigested,
  LEAN_TITLE_CHARS,
  leanEntries,
  leanEntry,
  markPageDigested,
  PREVIEW_BYTES,
  PREVIEW_LINES,
} from './digest'

const tool = (changes: Partial<ToolEntry> = {}): ToolEntry => ({
  kind: 'tool',
  id: 't1',
  title: 'Run',
  toolKind: 'execute',
  status: 'completed',
  content: [],
  locations: [],
  permission: null,
  permissionResult: null,
  ...changes,
})

const numbered = (count: number, from = 0): string =>
  Array.from({ length: count }, (_, i) => `line ${from + i}\n`).join('')

describe('tool digests', () => {
  it('leaves other entries, short outputs and inputs, small diffs and images alone', () => {
    const agent: ThreadEntry = {
      kind: 'agent',
      id: 'a1',
      markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES * 4),
      attachments: [],
      streaming: false,
    }
    const short = tool({
      rawInput: 'x'.repeat(DIGEST_INPUT_BYTES),
      content: [
        { type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES) },
        { type: 'diff', path: '/p/a.ts', oldText: 'a\n', newText: 'b\n' },
        { type: 'ref', ref: { kind: 'image', mimeType: 'image/png', blob: 'ab'.repeat(32) } },
      ],
    })
    expect(digestEntry(agent)).toBe(agent)
    expect(digestEntry(short)).toBe(short)
  })

  it('turns a long output into its size and lines, by UTF-8 bytes', () => {
    const markdown = 'é'.repeat(DIGEST_OUTPUT_BYTES / 2) + '\nend\n'
    const image: ToolContent = {
      type: 'ref',
      ref: { kind: 'image', mimeType: 'image/png', blob: 'cd'.repeat(32) },
    }
    const entry = tool({ content: [{ type: 'markdown', markdown }, image] })
    expect(digestEntry(entry)).toEqual({
      ...entry,
      content: [{ type: 'digest', of: 'markdown', size: DIGEST_OUTPUT_BYTES + 5, lines: 2 }, image],
    })
    expect(entry.content[0]).toEqual({ type: 'markdown', markdown })
  })

  it('turns a long input into its size and lines in place of rawInput', () => {
    const rawInput = `cat <<EOF\n${'x'.repeat(DIGEST_INPUT_BYTES)}\nEOF`
    const digested = digestEntry(tool({ rawInput, title: 'cat' }))
    expect(digested).not.toHaveProperty('rawInput')
    expect(digested).toMatchObject({
      title: 'cat',
      rawInputDigest: { size: rawInput.length, lines: 3 },
    })
  })

  it('turns a large diff into its path, size and the lines it adds and removes', () => {
    const oldText = numbered(600)
    const newText = numbered(600).replace('line 10\n', 'ten\n').replace('line 500\n', '')
    const digested = digestEntry(
      tool({ toolKind: 'edit', content: [{ type: 'diff', path: '/p/a.ts', oldText, newText }] }),
    )
    expect(digested).toMatchObject({
      content: [
        {
          type: 'digest',
          of: 'diff',
          path: '/p/a.ts',
          size: oldText.length + newText.length,
          added: 1,
          removed: 2,
        },
      ],
    })
    const created = digestEntry(
      tool({
        content: [{ type: 'diff', path: '/p/b.ts', oldText: null, newText: numbered(1000) }],
      }),
    )
    expect(created).toMatchObject({ content: [{ added: 1000, removed: 0 }] })
  })

  it('keeps a call that waits for an answer whole', () => {
    const waiting = tool({
      status: 'pending',
      rawInput: 'x'.repeat(DIGEST_INPUT_BYTES * 2),
      content: [{ type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES * 2) }],
      permission: { requestId: 'r1', options: [] },
    })
    expect(digestEntry(waiting)).toBe(waiting)
  })

  it("keeps a running call's text output whole, so appended output adds to it", () => {
    const running = appendToolOutput(tool({ status: 'in_progress' }), numbered(200)) as ToolEntry
    expect(digestEntry(running)).toBe(running)
    const lean = leanEntry(running)
    expect(lean).toBe(running)
    const thread = threadFromSnapshot({
      session: { id: 's' } as never,
      entries: [lean as ThreadEntry],
      seq: 0,
    })
    const next = applyPatches(thread, [{ op: 'entry.appendOutput', id: 't1', text: 'more\n' }])
    expect(next.byId.t1).toMatchObject({
      content: [{ type: 'markdown', markdown: '```\n' + numbered(200) + 'more\n```' }],
    })
    expect(digestEntry({ ...running, status: 'completed' })).toMatchObject({
      content: [{ type: 'digest', of: 'markdown' }],
    })
  })

  it('keeps inline card tool calls (plans, questions, elicitations, workflows) whole', () => {
    const plan = tool({
      planVersion: 1,
      rawInput: 'x'.repeat(DIGEST_INPUT_BYTES * 2),
      content: [{ type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES * 2) }],
    })
    const workflow = tool({
      title: 'kettu:suggest_workflow',
      rawInput: 'x'.repeat(DIGEST_INPUT_BYTES * 2),
      content: [{ type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES * 2) }],
    })
    expect(digestEntry(plan)).toBe(plan)
    expect(digestEntry(workflow)).toBe(workflow)
  })

  it('digests every entry of a page and keeps the rest of it', () => {
    const long = tool({ rawInput: 'x'.repeat(DIGEST_INPUT_BYTES + 1) })
    const page = { entries: [long], older: 3 }
    const digested = digestEntries(page)
    expect(digested.older).toBe(3)
    expect(digested.entries[0]).toHaveProperty('rawInputDigest')
    expect(page.entries[0]).toBe(long)
  })

  it('skips redundant host-side digest traversal when marked digested by reader worker', () => {
    const long = tool({ rawInput: 'x'.repeat(DIGEST_INPUT_BYTES + 1) })
    const preDigested = markPageDigested({ entries: [digestEntry(long)], older: 5 })
    expect(isPageDigested(preDigested)).toBe(true)
    expect(digestEntries(preDigested as unknown as { entries: ThreadEntry[]; older: number })).toBe(
      preDigested,
    )
  })

  it('keeps workflow suggestion and create_workflow entries whole across all harness title formats', () => {
    const longOutput = `The user sees your suggestion in card wfs-abcdefghij23.\n${'x'.repeat(DIGEST_OUTPUT_BYTES * 2)}`
    const longInput = JSON.stringify({ workflow_id: 'w1', task: 't'.repeat(DIGEST_INPUT_BYTES) })
    for (const title of [
      'mcp__kettu__suggest_workflow',
      'kettu: suggest_workflow',
      'kettu：suggest_workflow',
      'kettu.suggest_workflow',
      'mcp_kettu_suggest_workflow',
      'kettu.list_workflows, kettu.suggest_workflow',
      'mcp__kettu__create_workflow',
    ]) {
      const entry = tool({
        title,
        rawInput: longInput,
        content: [{ type: 'markdown', markdown: longOutput }],
      })
      expect(digestEntry(entry), title).toBe(entry)
    }
  })

  it('keeps report_step and pick_step_agents entries completely whole for remote cards', () => {
    const longOutput = `Report accepted. Facts:\n${'f'.repeat(DIGEST_OUTPUT_BYTES * 2)}`
    const longInput = JSON.stringify({
      outcome: 'Done',
      note: 'n'.repeat(DIGEST_INPUT_BYTES * 2),
    })
    for (const title of ['mcp__kettu__report_step', 'kettu: pick_step_agents']) {
      const entry = tool({
        title,
        rawInput: longInput,
        content: [{ type: 'markdown', markdown: longOutput }],
      })
      expect(digestEntry(entry), title).toBe(entry)
    }
  })

  it('still digests third-party MCP tools that share a workflow tool name', () => {
    const entry = tool({
      title: 'mcp__other__suggest_workflow',
      content: [{ type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES + 10) }],
    })
    expect(digestEntry(entry)).toMatchObject({
      content: [{ type: 'digest', of: 'markdown' }],
    })
  })

  it('经 call_kettu_tool 间接调用的工作流卡片工具不被摘要截断，但仅查询说明或第三方 server 仍照常摘要', () => {
    const longOutput = `The user sees your suggestion in card wfs-abcdefghij23.\n${'x'.repeat(DIGEST_OUTPUT_BYTES * 2)}`
    const viaGateway = tool({
      title: 'mcp__kettu__call_kettu_tool',
      rawInput: JSON.stringify({
        tool: 'suggest_workflow',
        arguments: { workflow_id: 'draft:abcdefgh1234', task: 't'.repeat(DIGEST_INPUT_BYTES) },
      }),
      content: [{ type: 'markdown', markdown: longOutput }],
    })
    expect(digestEntry(viaGateway)).toBe(viaGateway)

    const describeOnly = tool({
      title: 'mcp__kettu__call_kettu_tool',
      rawInput: JSON.stringify({ tool: 'suggest_workflow' }),
      content: [{ type: 'markdown', markdown: 'x'.repeat(DIGEST_OUTPUT_BYTES + 10) }],
    })
    expect(digestEntry(describeOnly)).toMatchObject({
      content: [{ type: 'digest', of: 'markdown' }],
    })
  })
})

describe('lean pages', () => {
  const output = '```\n' + numbered(2000) + '```'

  it("keeps a long output's first and last lines, within their caps", () => {
    const lean = leanEntry(tool({ content: [{ type: 'markdown', markdown: output }] }))
    if (lean.kind !== 'tool') throw new Error('not a tool call')
    const item = lean.content[0]!
    expect(item).toMatchObject({ type: 'digest', of: 'markdown', size: output.length, lines: 2002 })
    if (item.type !== 'digest' || item.of !== 'markdown') throw new Error('not a digest')
    expect(item.head).toBe('```\nline 0\nline 1\nline 2\nline 3')
    expect(item.tail).toBe('line 1996\nline 1997\nline 1998\nline 1999\n```')
    expect(item.head!.split('\n')).toHaveLength(PREVIEW_LINES)
    expect(digestPreview(item)).toBe(`${item.head}\n…\n${item.tail}`)
    // The digests of other pages carry no preview.
    const plain = digestEntry(tool({ content: [{ type: 'markdown', markdown: output }] }))
    if (plain.kind !== 'tool') throw new Error('not a tool call')
    expect(plain.content[0]).not.toHaveProperty('head')
    expect(digestPreview({ type: 'digest', of: 'markdown', size: 9, lines: 1 })).toBeNull()
  })

  it('cuts one long line of a preview at a character, by UTF-8 bytes', () => {
    const line = 'é'.repeat(PREVIEW_BYTES) + 'x' + '\u{1F600}'.repeat(PREVIEW_BYTES)
    const lean = leanEntry(tool({ content: [{ type: 'markdown', markdown: line }] }))
    if (lean.kind !== 'tool' || lean.content[0]?.type !== 'digest') throw new Error('no digest')
    const item = lean.content[0]
    if (item.of !== 'markdown') throw new Error('not markdown')
    expect(item.head).toBe('é'.repeat(PREVIEW_BYTES / 2))
    expect(item.tail).toBe('\u{1F600}'.repeat(PREVIEW_BYTES / 4))
  })

  it('cuts a long title, saying its size, and digests an input as other pages do', () => {
    const title = `Run ${'a'.repeat(LEAN_TITLE_CHARS - 5)}\u{1F600}${'b'.repeat(500)}`
    const rawInput = 'x'.repeat(DIGEST_INPUT_BYTES + 1)
    const lean = leanEntry(tool({ title, rawInput }))
    // The cut falls inside the pair, which is left out whole.
    expect(lean).toMatchObject({
      title: `${title.slice(0, LEAN_TITLE_CHARS - 1)}…`,
      titleSize: Buffer.byteLength(title),
      rawInputDigest: { size: DIGEST_INPUT_BYTES + 1, lines: 1 },
    })
    expect(lean).not.toHaveProperty('rawInput')
    expect(hasToolDigest(lean)).toBe(true)
    // Outside a lean page the title stays whole.
    expect(digestEntry(tool({ title, rawInput }))).toMatchObject({ title })
    expect(leanEntry(tool({ title, rawInput: 'x'.repeat(DIGEST_INPUT_BYTES) }))).toMatchObject({
      rawInput: 'x'.repeat(DIGEST_INPUT_BYTES),
    })
    const short = tool({ title: 'Run ls', rawInput: 'ls' })
    expect(leanEntry(short)).toBe(short)
  })

  it('says a large diff made its file, and keeps a waiting call and other entries whole', () => {
    const made = leanEntry(
      tool({
        toolKind: 'edit',
        content: [{ type: 'diff', path: '/p/b.ts', oldText: null, newText: numbered(1000) }],
      }),
    )
    expect(made).toMatchObject({
      content: [{ of: 'diff', added: 1000, removed: 0, created: true }],
    })
    const changed = leanEntry(
      tool({
        toolKind: 'edit',
        content: [
          { type: 'diff', path: '/p/a.ts', oldText: numbered(600), newText: numbered(601) },
        ],
      }),
    )
    if (changed.kind !== 'tool') throw new Error('not a tool call')
    expect(changed.content[0]).toMatchObject({ of: 'diff', added: 1, removed: 0 })
    expect(changed.content[0]).not.toHaveProperty('created')
    const small = tool({
      content: [{ type: 'diff', path: '/p/a.ts', oldText: 'a\n', newText: 'b\n' }],
    })
    expect(leanEntry(small)).toBe(small)
    const waiting = tool({
      title: 'x'.repeat(LEAN_TITLE_CHARS * 2),
      content: [{ type: 'markdown', markdown: output }],
      permission: { requestId: 'r1', options: [] },
    })
    expect(leanEntry(waiting)).toBe(waiting)
    const agent: ThreadEntry = {
      kind: 'agent',
      id: 'a1',
      markdown: output,
      attachments: [],
      streaming: false,
    }
    const page = leanEntries({ entries: [agent], older: 4 })
    expect(page).toEqual({ entries: [agent], older: 4 })
    expect(page.entries[0]).toBe(agent)
  })

  it('drops a cut title once a patch sets the title', () => {
    const lean = leanEntry(tool({ title: 'x'.repeat(LEAN_TITLE_CHARS * 2) }))
    const thread = threadFromSnapshot({
      session: { id: 's' } as never,
      entries: [lean as ThreadEntry],
      seq: 0,
    })
    const next = applyPatches(thread, [
      { op: 'entry.update', id: 't1', changes: { status: 'completed' } },
    ])
    expect(next.byId.t1).toHaveProperty('titleSize')
    const titled = applyPatches(next, [{ op: 'entry.update', id: 't1', changes: { title: 'Run' } }])
    expect(titled.byId.t1).not.toHaveProperty('titleSize')
    expect(hasToolDigest(titled.byId.t1)).toBe(false)
  })
})

describe('diff counts', () => {
  it('counts the lines of changes far apart as the diff view does', () => {
    const before = numbered(50)
    const after = before.replace('line 3\n', 'three\n').replace('line 40\n', 'line 40\nnew\n')
    expect(diffCounts(before, after)).toEqual({ added: 2, removed: 1 })
    expect(diffCounts(before, before)).toEqual({ added: 0, removed: 0 })
    expect(diffCounts('', 'a\nb')).toEqual({ added: 2, removed: 0 })
    expect(diffCounts('a\nb\n', '')).toEqual({ added: 0, removed: 2 })
  })

  it('gives no counts for a change too large to compare quickly', () => {
    expect(diffCounts(numbered(3000), numbered(3000, 10_000))).toEqual({
      added: null,
      removed: null,
    })
  })

  it('uses O(H) hunk stats and accurate byte sizing for structured diffs without timing out', () => {
    // 构造小体积结构化多 Hunk diff（总字节 <= DIGEST_DIFF_BYTES）：直接保留完整内容，不误摘要。
    const smallStructured: DiffContent = {
      type: 'diff',
      path: '/p/small.ts',
      oldText: '',
      newText: '',
      hunks: [
        { oldStart: 10, newStart: 10, oldText: 'a\nold1\nb\n', newText: 'a\nnew1\nb\n' },
        { oldStart: 80, newStart: 80, oldText: 'c\nold2\nd\n', newText: 'c\nnew2\nextra\nd\n' },
      ],
    }
    const smallEntry = tool({ toolKind: 'edit', content: [smallStructured] })
    expect(digestEntry(smallEntry)).toBe(smallEntry)

    // 构造总字节 > DIGEST_DIFF_BYTES 的多 Hunk 结构化 diff（含多字节中文字符）：精确汇总字节与增删行。
    const filler = '中文上下文填充内容_'.repeat(30)
    const hunks = Array.from({ length: 12 }, (_, idx) => {
      const start = (idx + 1) * 100
      return {
        oldStart: start,
        newStart: start + idx,
        oldText: `${filler}${idx}\nold_line_${idx}\n${filler}end_${idx}\n`,
        newText: `${filler}${idx}\nnew_line_${idx}_a\nnew_line_${idx}_b\n${filler}end_${idx}\n`,
      }
    })
    const expectedBytes = hunks.reduce(
      (sum, h) => sum + Buffer.byteLength(h.oldText) + Buffer.byteLength(h.newText),
      0,
    )
    expect(expectedBytes).toBeGreaterThan(DIGEST_DIFF_BYTES)

    const largeMulti: DiffContent = {
      type: 'diff',
      path: '/p/large-multi.ts',
      oldText: '',
      newText: '',
      hunks,
    }
    const digested = digestEntry(tool({ toolKind: 'edit', content: [largeMulti] }))
    expect(digested).toMatchObject({
      content: [
        {
          type: 'digest',
          of: 'diff',
          path: '/p/large-multi.ts',
          size: expectedBytes,
          added: 24,
          removed: 12,
        },
      ],
    })

    // 通过 compactDiffItem 生成的大文件结构化单 Hunk 同样精确统计，绝不返回 null。
    const hugeLines = Array.from(
      { length: 4000 },
      (_, i) => `const k${i} = "${'x'.repeat(20)}_${i}"\n`,
    )
    const oldBig = hugeLines.join('')
    const newBigLines = [...hugeLines]
    for (let i = 100; i < 320; i++) {
      newBigLines[i] = `const k${i} = "${'y'.repeat(24)}_${i}"\n`
    }
    const newBig = newBigLines.join('')
    const compactedBig = compactDiffItem({
      type: 'diff',
      path: '/p/big.ts',
      oldText: oldBig,
      newText: newBig,
    })
    expect(compactedBig.oldStart).toBeDefined()
    const bigBytes =
      Buffer.byteLength(compactedBig.oldText ?? '') + Buffer.byteLength(compactedBig.newText)
    expect(bigBytes).toBeGreaterThan(DIGEST_DIFF_BYTES)
    const bigDigested = digestEntry(tool({ toolKind: 'edit', content: [compactedBig] }))
    expect(bigDigested).toMatchObject({
      content: [
        {
          type: 'digest',
          of: 'diff',
          path: '/p/big.ts',
          size: bigBytes,
          added: 220,
          removed: 220,
        },
      ],
    })
  })
})
