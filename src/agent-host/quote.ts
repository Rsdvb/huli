// Shell quoting for commands shown to the user or typed into a terminal.

import type { Platform } from '@shared/platform'

export type ShellKind = 'posix' | 'powershell' | 'cmd'

// A leading `=` expands in zsh and `^` is a zsh glob operator, so neither is left bare.
const POSIX_SAFE = /^[A-Za-z0-9_\-+.,/:@%][A-Za-z0-9_\-+=.,/:@%]*$/
// cmd.exe treats these specially outside quotes; whitespace splits arguments.
const CMD_UNSAFE = /[\s&|<>()^"%!,;=]/
// PowerShell's argument mode: a comma makes an array, `@` splats, `#` comments, `$` expands, and
// quotes, braces, parentheses, `;`, `&`, `|`, `<`, `>` and backticks are its syntax.
const POWERSHELL_SAFE = /^[A-Za-z0-9_\-+./:\\=%~][A-Za-z0-9_\-+./:\\=%~@]*$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
// npm's shims come as `.ps1` beside `.cmd`, and PowerShell picks the script, which Windows
// PowerShell's default execution policy refuses to run.
const NODE_SHIMS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'corepack'])

/** POSIX shells: single quotes, with embedded single quotes closed, escaped and reopened. */
export function quotePosix(arg: string): string {
  if (arg !== '' && POSIX_SAFE.test(arg)) return arg
  return `'${arg.replace(/'/g, `'\\''`)}'`
}

/** cmd.exe: double quotes, with embedded double quotes doubled. Windows paths cannot hold `"`. */
export function quoteCmd(arg: string): string {
  if (arg !== '' && !CMD_UNSAFE.test(arg)) return arg
  return `"${arg.replace(/"/g, '""')}"`
}

/** PowerShell: single quotes, which expand nothing, with embedded single quotes doubled. */
export function quotePowerShell(arg: string): string {
  if (arg !== '' && POWERSHELL_SAFE.test(arg)) return arg
  return `'${arg.replace(/'/g, "''")}'`
}

export interface CommandLine {
  command: string
  args: readonly string[]
  env?: Readonly<Record<string, string>>
}

/**
 * `line` as one line for a shell's syntax. PowerShell's also runs in PowerShell 5.1, which has no
 * `&&`; it names npm's `.cmd` shims and keeps environment values from expanding.
 */
export function formatCommandForShell(line: CommandLine, shell: ShellKind): string {
  const env = Object.entries(line.env ?? {})
  if (shell === 'posix') {
    const words = [line.command, ...line.args].map(quotePosix).join(' ')
    if (env.length === 0) return words
    return `${env.map(([name, value]) => `${name}=${quotePosix(value)}`).join(' ')} ${words}`
  }
  if (shell === 'cmd') {
    const words = [line.command, ...line.args].map(quoteCmd).join(' ')
    if (env.length === 0) return words
    return `${env.map(([name, value]) => `set ${quoteCmd(`${name}=${value}`)}`).join(' && ')} && ${words}`
  }
  const program = NODE_SHIMS.has(line.command) ? `${line.command}.cmd` : line.command
  const quoted = quotePowerShell(program)
  // A quoted program is a string to PowerShell until the call operator runs it.
  const head = quoted === program ? program : `& ${quoted}`
  const words = [head, ...line.args.map(quotePowerShell)].join(' ')
  if (env.length === 0) return words
  const sets = env.map(([name, value]) => {
    const variable = ENV_NAME.test(name)
      ? `$env:${name}`
      : `\${env:${name.replace(/[{}`]/g, '`$&')}}`
    return `${variable} = '${value.replace(/'/g, "''")}'`
  })
  return `${sets.join('; ')}; ${words}`
}

/**
 * The command as one line for the shell a terminal runs: POSIX on macOS and Linux, PowerShell on
 * Windows, where Kettu's terminal starts pwsh or Windows PowerShell and so does Windows Terminal.
 */
export function formatCommand(line: CommandLine, platform: Platform, shell?: ShellKind): string {
  return formatCommandForShell(line, shell ?? (platform === 'win32' ? 'powershell' : 'posix'))
}
