// Open the daemon's code in the emulator's app as a huli://pair link.
import { execFileSync } from 'node:child_process'
import { pairSimulator } from '../pair-simulator.mjs'

pairSimulator((link) => {
  const code = link.split('#')[1]
  if (!code || code.includes("'")) throw new Error('Unexpected pairing code')
  execFileSync(
    'adb',
    [
      'shell',
      `am start -W -a android.intent.action.VIEW -d 'huli://pair#${code}' io.github.rsdvb.huli`,
    ],
    { stdio: 'ignore' },
  )
})
