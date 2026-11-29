// Pairs the simulator's app with the daemon started by run.sh: runs `kettu pair`, launches the app
// with the code as its -huliPair argument (iOS asks before it opens a huli:// link, and a
// simulator has no camera), and answers the daemon's questions as its owner would.
// Usage: node pair.mjs <simulator udid>. Huli's own; see tools/huli/README.md.

import { execFileSync, spawn } from 'node:child_process'

const udid = process.argv[2]
if (!udid) throw new Error('Usage: node pair.mjs <udid>')

const child = spawn(process.execPath, ['out/daemon/main.cjs', 'pair'], {
  env: process.env,
  stdio: ['pipe', 'pipe', 'inherit'],
})
let seen = ''
let launched = false
let added = false
let named = false
// How far it came, for a run that fails to tell where; never the code or the addresses.
let stage = 'the daemon showed no code'
// Nothing of what the daemon prints goes to the log, which a public repository shows: it holds
// the code and the computer's addresses.
child.stdout.on('data', (chunk) => {
  const text = chunk.toString()
  seen += text
  // The whole link: the line ends after it.
  const link = /(\S+\/pair#\S+)\r?\n/.exec(seen)?.[1]
  if (link && !launched) {
    launched = true
    try {
      execFileSync('xcrun', ['simctl', 'terminate', udid, 'io.github.rsdvb.huli'], {
        stdio: 'ignore',
      })
    } catch {
      // Not running yet.
    }
    execFileSync('xcrun', [
      'simctl',
      'launch',
      udid,
      'io.github.rsdvb.huli',
      '-huliNoAsk',
      'YES',
      '-huliPair',
      link,
    ])
    stage = 'the app was launched with the code, but never reached the daemon with it'
    console.log('The daemon showed a code; the app was launched with it.')
  }
  if (!added && /Add this device\?/.test(seen)) {
    added = true
    const verified = /Verification code: \d{3} \d{3}/.test(seen)
    stage = 'the app used the code, and the device was not added'
    console.log(
      `The app used the code; adding it (${verified ? 'with' : 'WITHOUT'} a verification code).`,
    )
    child.stdin.write('y\n')
  }
  if (added && !named && /Name: /.test(seen.slice(seen.indexOf('Add this device?')))) {
    named = true
    child.stdin.write('\n')
  }
})
const timer = setTimeout(() => {
  console.error(`No device paired within 3 minutes: ${stage}.`)
  child.kill()
  process.exit(1)
}, 180_000)
child.on('exit', (code) => {
  clearTimeout(timer)
  console.log(code === 0 ? 'Paired.' : `kettu pair ended with ${code}: ${stage}.`)
  process.exit(code ?? 1)
})
