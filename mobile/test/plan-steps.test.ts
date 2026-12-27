// Huli: what the thread's rows and the plan's panel show of the agent's commands and steps.

import { expect, it } from 'vitest'
import { foldedSteps, planCounts, type PlanItems } from '../src/ui/session/plan'
import { commandHead } from '../src/ui/session/work'

const plan = (marks: string): PlanItems =>
  [...marks].map((mark, i) => ({
    content: `step ${i + 1}`,
    status: mark === 'x' ? 'completed' : mark === '>' ? 'in_progress' : 'pending',
  })) as PlanItems

it('counts steps worked on at once', () => {
  expect(planCounts(plan('>>>-'))).toEqual({ done: 0, doing: 3 })
  expect(planCounts(plan('xx>-'))).toEqual({ done: 2, doing: 1 })
})

it('folds the finished start of a long plan alone', () => {
  expect(foldedSteps(plan('xxxxx>--'))).toBe(4)
  expect(foldedSteps(plan('xxxx>-'))).toBe(0)
  expect(foldedSteps(plan('xx>x----'))).toBe(0)
  expect(foldedSteps(plan('xxxxxxxx'))).toBe(0)
})

it('names a command by what it runs', () => {
  expect(commandHead("@'\nimport sqlite3\nprint(1)\n'@ | python -")).toBe(
    'python - \u00b7 import sqlite3',
  )
  expect(commandHead('@"\r\n\r\nhello\r\n"@')).toBe('hello')
  expect(commandHead("@'")).toBe("@'")
  expect(commandHead("Set-Location -LiteralPath 'E:\\a b'; git status")).toBe('git status')
  expect(commandHead("Set-Location 'E:\\a'\n@'\nselect 1\n'@ | sqlite3 a.db")).toBe(
    'sqlite3 a.db \u00b7 select 1',
  )
  expect(commandHead('cd src && npm test')).toBe('npm test')
  expect(commandHead('cd src')).toBe('cd src')
  expect(
    commandHead('$ErrorActionPreference="Continue"\n[Console]::OutputEncoding=$utf8; npm test'),
  ).toBe('npm test')
  expect(commandHead('cd /c/a; export LC_ALL=C.UTF-8; git status')).toBe('git status')
  expect(commandHead('cd src | cat')).toBe('cd src | cat')
  expect(commandHead("python3 - <<'PY'\nprint(1)\nPY")).toBe("python3 - <<'PY'")
})
