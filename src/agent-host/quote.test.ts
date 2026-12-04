// Unit tests for POSIX, PowerShell, and CMD command formatting.

import { describe, expect, it } from 'vitest'
import {
  formatCommand,
  formatCommandForShell,
  quoteCmd,
  quotePosix,
  quotePowerShell,
} from './quote'
import { forWindowsShell } from '../terminal-host/shell'

describe('formatCommand', () => {
  it('writes POSIX lines on macOS and Linux', () => {
    expect(
      formatCommand(
        { command: '/opt/x/claude', args: ['auth', 'login'], env: { A: 'b c' } },
        'darwin',
      ),
    ).toBe(`A='b c' /opt/x/claude auth login`)
  })

  it('writes PowerShell lines on Windows, without &&', () => {
    const line = formatCommand(
      {
        command: 'C:\\Users\\Ann\\.local\\bin\\claude.exe',
        args: ['auth', 'login', '--console'],
        env: { CLAUDE_CODE_EXECUTABLE: 'C:\\Users\\Ann\\.local\\bin\\claude.exe' },
      },
      'win32',
    )
    expect(line).toBe(
      "$env:CLAUDE_CODE_EXECUTABLE = 'C:\\Users\\Ann\\.local\\bin\\claude.exe'; " +
        'C:\\Users\\Ann\\.local\\bin\\claude.exe auth login --console',
    )
    expect(line).not.toContain('&&')
  })

  it('runs a quoted program through the call operator', () => {
    expect(
      formatCommand({ command: "C:\\Program Files\\Ann's\\x.exe", args: ['a b'] }, 'win32'),
    ).toBe("& 'C:\\Program Files\\Ann''s\\x.exe' 'a b'")
  })

  it("names npm's .cmd shim, not the .ps1 the execution policy refuses", () => {
    expect(formatCommand({ command: 'npm', args: ['install', '-g', 'x@1'] }, 'win32')).toBe(
      'npm.cmd install -g x@1',
    )
  })

  it('quotes what PowerShell would read as syntax', () => {
    for (const arg of ['a,b', '@x', '#x', '$x', 'a;b', 'a&b', 'a|b', '(x)', '{x}', 'a`b', '"x"']) {
      expect(quotePowerShell(arg)).toBe(`'${arg}'`)
    }
    expect(quotePowerShell("it's")).toBe("'it''s'")
    expect(quotePowerShell('')).toBe("''")
    expect(quotePowerShell('--console')).toBe('--console')
  })

  it('keeps an environment value from expanding', () => {
    expect(formatCommand({ command: 'x', args: [], env: { A: "$HOME'`" } }, 'win32')).toBe(
      "$env:A = '$HOME''`'; x",
    )
  })
})

describe('forWindowsShell', () => {
  const line = '$env:A = \'b\'; x "q"'

  it('leaves the line to PowerShell', () => {
    expect(forWindowsShell(line, 'pwsh')).toBe(line)
    expect(forWindowsShell(line, 'powershell')).toBe(line)
  })

  it('hands it to Windows PowerShell from cmd.exe', () => {
    expect(forWindowsShell(line, 'cmd')).toBe(
      `powershell -NoProfile -Command "$env:A = 'b'; x \\"q\\""`,
    )
  })

  it('hands it to Windows PowerShell from a POSIX shell', () => {
    expect(forWindowsShell(line, 'bash')).toBe(
      `powershell.exe -NoProfile -Command ${quotePosix(line)}`,
    )
  })
})

describe('shell command quoting and formatting', () => {
  it('formats POSIX commands with inline env vars', () => {
    expect(
      formatCommand(
        {
          command: '/usr/local/bin/agy',
          args: ['acp', '--login', '--gemini-dir', "/Users/o'neil/.gemini"],
          env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
        },
        'darwin',
      ),
    ).toBe(
      "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 /usr/local/bin/agy acp --login --gemini-dir '/Users/o'\\''neil/.gemini'",
    )
  })

  it('formats Windows commands in PowerShell syntax by default (#3294)', () => {
    const cmd = formatCommand(
      {
        command: 'C:\\Program Files\\Antigravity\\agy.exe',
        args: ['acp', '--login', '--gemini-dir', "C:\\Users\\O'Neil\\.kettu\\agents\\agy\\.gemini"],
        env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
      },
      'win32',
    )
    expect(cmd).toBe(
      "$env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'; & 'C:\\Program Files\\Antigravity\\agy.exe' acp --login --gemini-dir 'C:\\Users\\O''Neil\\.kettu\\agents\\agy\\.gemini'",
    )
    expect(cmd).not.toContain(' && ')
    expect(cmd).not.toContain('set "')
  })

  it('supports explicit CMD formatting as a fallback', () => {
    const cmd = formatCommandForShell(
      {
        command: 'C:\\Program Files\\Antigravity\\agy.exe',
        args: ['acp', '--login', '--gemini-dir', 'C:\\Users\\Me\\.gemini'],
        env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
      },
      'cmd',
    )
    expect(cmd).toBe(
      'set "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1" && "C:\\Program Files\\Antigravity\\agy.exe" acp --login --gemini-dir C:\\Users\\Me\\.gemini',
    )
  })

  it('quotes special tokens safely across shells', () => {
    expect(quotePosix('plain')).toBe('plain')
    expect(quotePosix('=zsh')).toBe("'=zsh'")
    expect(quotePowerShell('C:\\agy.exe')).toBe('C:\\agy.exe')
    expect(quotePowerShell('$env:FOO')).toBe("'$env:FOO'")
    expect(quoteCmd('a&b')).toBe('"a&b"')
  })
})
