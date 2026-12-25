// Both simulator jobs pair a throwaway phone with their own fake agent. The CLI needs an
// explicit --yes without a terminal. Never opt in for the user's default daemon.
import { spawn } from 'node:child_process'
import { isAbsolute, join } from 'node:path'

export function pairSimulator(openLink) {
  const { OUT, KETTU_DAEMON_DATA, KETTU_FAKE_AGENT } = process.env
  if (
    !OUT ||
    !isAbsolute(OUT) ||
    KETTU_DAEMON_DATA !== join(OUT, 'daemon') ||
    KETTU_FAKE_AGENT !== join(OUT, 'fake-agent', 'fake-agent.mjs')
  ) {
    throw new Error('Pairing requires the simulator daemon and fake agent')
  }

  const child = spawn(process.execPath, ['out/daemon/main.cjs', 'pair', '--link', '--yes'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let seen = ''
  let opened = false
  // The link and the computer's addresses must stay out of public logs, including errors.
  child.stdout.on('data', (chunk) => {
    if (opened) return
    seen += chunk.toString()
    const link = /(\S+\/pair#\S+)\r?\n/.exec(seen)?.[1]
    if (!link) return
    opened = true
    try {
      openLink(link)
      console.log('Opened the pairing link in the simulator.')
    } catch {
      console.error('Could not open the pairing link in the simulator.')
      child.kill()
      process.exitCode = 1
    }
  })
  const timer = setTimeout(() => {
    console.error(opened ? 'The simulator did not pair in time.' : 'The daemon showed no link.')
    child.kill()
    process.exitCode = 1
  }, 180_000)
  child.on('close', (code) => {
    clearTimeout(timer)
    if (code === 0 && opened && !process.exitCode) {
      console.log('Paired.')
    } else {
      console.error('Simulator pairing failed.')
      process.exitCode = 1
    }
  })
}
