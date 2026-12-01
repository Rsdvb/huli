// Huli: node-pty's Windows kill (1.1.0) forks its `conpty_console_list_agent` to list the
// processes on the shell's console, then closes that console in the same tick. By the time the
// agent starts, the console and the shell are gone, so its AttachConsole fails and Node prints the
// uncaught error to the stderr it shares with the terminal host: once for every terminal closed,
// archived or deleted. The kill itself has worked by then. This holds back such a block of lines
// and drops it when it is that error alone; any other block is written as it came.

/** The first line Node prints for an uncaught error in the agent: its file and line. */
const START = /[\\/]conpty_console_list_agent\.js:\d+$/
/** The last: the runtime's version. */
const END = /^Node\.js v\d/
const KNOWN = 'Error: AttachConsole failed'
/** A block that runs longer is not the one known, and is written out. */
const MAX_LINES = 40

export interface LineFilter {
  line(text: string): void
  /** The stream ended: what is held back is written. */
  end(): void
}

/** Passes each line of a host's stderr to `write`, but node-pty's known AttachConsole block. */
export function withoutConsoleListNoise(write: (line: string) => void): LineFilter {
  let held: string[] | null = null
  const release = () => {
    const lines = held ?? []
    held = null
    for (const line of lines) write(line)
  }
  return {
    line(text) {
      if (!held) {
        if (START.test(text)) held = [text]
        else write(text)
        return
      }
      held.push(text)
      if (END.test(text)) {
        if (held.some((line) => line.trim() === KNOWN)) held = null
        else release()
      } else if (held.length >= MAX_LINES) {
        release()
      }
    },
    end: release,
  }
}
