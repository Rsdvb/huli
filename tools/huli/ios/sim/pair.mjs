// A simulator has no camera and iOS asks before it opens a huli:// link.
import { execFileSync } from 'node:child_process'
import { pairSimulator } from '../../pair-simulator.mjs'

const udid = process.argv[2]
if (!udid) throw new Error('Usage: node pair.mjs <udid>')

pairSimulator((link) => {
  try {
    execFileSync('xcrun', ['simctl', 'terminate', udid, 'io.github.rsdvb.huli'], {
      stdio: 'ignore',
    })
  } catch {
    // Not running yet.
  }
  execFileSync(
    'xcrun',
    ['simctl', 'launch', udid, 'io.github.rsdvb.huli', '-huliNoAsk', 'YES', '-huliPair', link],
    { stdio: 'ignore' },
  )
})
