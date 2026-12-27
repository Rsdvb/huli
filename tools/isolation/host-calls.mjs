// What a granted call on this computer does. Authorization stays with the adapter.
import { lstatSync } from 'node:fs'
import { bashTool, clippedOutput, hostPreview, shellTool } from './direct-ssh.mjs'
import { fileKind, fileTitle, fileTools, runFileTool } from './host-files.mjs'
import { imageSchema, readHostImage, readHostPdf } from './host-image.mjs'
import { HostTasks, taskSchema } from './host-tasks.mjs'

const SHOWN = 20_000

/** Everything the host command grant opens, by plain tool name. */
export const hostTools = new Set([
  shellTool,
  bashTool,
  taskSchema.name,
  imageSchema.name,
  ...fileTools,
])

/**
 * Commands, reads and Kite's own tools run side by side. Changes to files, work in windows and
 * remote commands each follow one another.
 */
export function callLane(name, { local, surface }) {
  if (surface) return /^((host|guest)_browser|computer)_/.test(name) ? 'window' : null
  if (!local) return 'remote'
  return name === 'edit_host_file' || name === 'write_host_file' ? 'write' : null
}

/** Output as it is, whatever characters it holds. The card needs less of it than the model. */
function fenced(text) {
  const body =
    text.length > SHOWN ? text.slice(0, SHOWN / 2) + '\n…\n' + text.slice(-SHOWN / 2) : text
  const fence = '`'.repeat(Math.max(2, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length)) + 1)
  return fence + '\n' + body.replace(/\n$/, '') + '\n' + fence
}

export async function hostCall(s, { name, input, background, run, signal, ops }) {
  const { update, monitor, settle, holds } = ops
  if (name === imageSchema.name) {
    await monitor()
    const block = await (input.range ? readHostPdf : readHostImage)(s.dir, input, signal)
    await settle()
    return block
  }
  if (fileTools.has(name)) {
    const kind = fileKind(name)
    update(fileTitle(name, input), { kind })
    await monitor()
    const done = await runFileTool(s.dir, name, input, signal)
    await settle()
    const { change } = done
    if (change)
      update(fileTitle(name, input), {
        kind,
        content: [
          { type: 'diff', path: change.path, oldText: change.oldText, newText: change.newText },
        ],
        locations: [{ path: change.path, line: change.line }],
      })
    return done
  }
  s.hostTasks ??= new HostTasks({ run, output: clippedOutput, changed: ops.tasks })
  if (name === taskSchema.name) {
    await monitor()
    return s.hostTasks.read(input, signal)
  }
  const title = hostPreview(input)
  update(title, { kind: 'execute', rawInput: { command: input } })
  const show = (text) =>
    update(title, { content: [{ type: 'content', content: { type: 'text', text: fenced(text) } }] })
  // Where the last command ended, unless that folder is gone.
  const last = s.hostFolder?.project === s.dir ? s.hostFolder.at : s.dir
  const dir = lstatSync(last, { throwIfNoEntry: false }) ? last : s.dir
  const how = name === bashTool ? { bash: true } : {}
  if (background) {
    await settle()
    const started = s.hostTasks.start({ command: input, dir, title, holds, ...how })
    show(started.text)
    return started
  }
  const output = await run({ command: input, dir, signal, validate: monitor, ...how })
  await settle()
  show(output.text)
  const { folder } = output
  const moved = folder && folder !== dir
  if (moved) s.hostFolder = { project: s.dir, at: folder }
  const notes = [output.text, moved && '[当前目录 ' + folder + ']', s.hostTasks.news()]
  return { ...output, text: notes.filter(Boolean).join('\n') }
}
