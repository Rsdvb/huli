// Huli: `kettu demo`, the review demo computer's commands (tools/huli/README.md, Review demo
// computer): its code as a QR code, in the terminal and as a PNG, a new code in place of it, the
// reset to its seed, and making its account with an invite.

import { writeFile } from 'node:fs/promises'
import type { AccountFetch } from '@shared/account-api'
import { callControl, type DemoLink } from './control'
import { demoConfig, qrPng, resetDemoData } from './demo'
import { terminalQr } from './pair'
import { registerWithInvite } from './password-sign-in'

export class DemoFailure extends Error {}

/** What `kettu demo code` and `kettu demo rotate` print, and the PNG they save when asked. */
export async function showDemoCode(
  answer: DemoLink & { forgotten?: number },
  png: string | null,
  write: (text: string) => void,
): Promise<number> {
  if (answer.forgotten !== undefined) {
    write(`A new demo code replaced the old one, which takes no device from now on.\n`)
    if (answer.forgotten > 0) write(`Removed ${answer.forgotten} paired devices.\n`)
  }
  const { link } = answer
  if (!link) {
    throw new DemoFailure(
      'The demo shows no code yet: remote access is starting, or it is not signed in to its ' +
        'relay. See kettu status and the logs.',
    )
  }
  write(`${terminalQr(link)}\n\n${link}\n\n`)
  write(`Paired demo devices: ${answer.devices} of ${answer.maxDevices}.\n`)
  if (png) {
    await writeFile(png, qrPng(link), { mode: 0o644 })
    write(`Saved the QR code to ${png}.\n`)
  }
  return 0
}

export async function demoCode(
  socket: string,
  command: { kind: 'demo-code' | 'demo-rotate'; png: string | null; forget?: boolean },
  write: (text: string) => void,
): Promise<number> {
  const answer =
    command.kind === 'demo-code'
      ? await callControl(socket, 'demo.link', undefined)
      : await callControl(socket, 'demo.rotate', { forget: command.forget === true }, 30_000)
  return showDemoCode(answer, command.png, write)
}

/** `kettu demo reset`, with the daemon stopped: the folders it removed, for the owner. */
export async function demoReset(
  data: string,
  env: NodeJS.ProcessEnv,
  running: boolean,
  write: (text: string) => void,
): Promise<number> {
  const config = demoConfig(data, env)
  if (!config) throw new DemoFailure('This daemon is not the review demo: KITE_DEMO is not 1')
  if (running) throw new DemoFailure('Stop the demo daemon first; it holds the sessions open')
  const removed = await resetDemoData(data, config)
  write(
    `Reset the demo: removed ${removed.length ? removed.join(', ') : 'nothing'} and wrote the ` +
      'project afresh. Its next start seeds the sessions.\n',
  )
  return 0
}

/** Standard input's first lines, for what never goes on a command line. */
export async function readLines(input: NodeJS.ReadableStream, count: number): Promise<string[]> {
  let text = ''
  for await (const chunk of input) {
    text += chunk.toString()
    if (text.split('\n').length > count) break
  }
  return text.split(/\r?\n/).slice(0, count)
}

/** `kettu demo register`: the invite, then the password, from standard input. */
export async function demoRegister(
  base: string,
  fetch: AccountFetch,
  username: string,
  input: NodeJS.ReadableStream,
  write: (text: string) => void,
): Promise<number> {
  const [invite = '', password = ''] = (await readLines(input, 2)).map((line) => line.trim())
  if (!invite || !password) {
    throw new DemoFailure('Give the invite, then the password, on standard input, a line each')
  }
  await registerWithInvite({ base, fetch, invite, username, password })
  write(`Made the account ${username}.\n`)
  return 0
}
