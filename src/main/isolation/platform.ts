import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { createInterface } from 'node:readline'
import { engineEnvironment, isolationRuntime, pipeName, platformHelper } from './runtime'
import { idFormat } from './profile'

const listeners = new Map<string, { service: Server; ready: Promise<void> }>()

// Native clone actions may only raise an existing, verified profile. No path,
// command, argument or connection credential is accepted from this pipe.
export function listenForClones(root: string, show: (id: string) => void): Promise<void> {
  const active = listeners.get(root)
  if (active) return active.ready
  let service: Server
  const listener = new Promise<void>((resolve, reject) => {
    service = createServer((socket) => {
      let value = ''
      socket.setTimeout(3000, () => socket.destroy())
      socket.on('error', () => socket.destroy())
      socket.on('data', (data: Buffer) => {
        value += data.toString('latin1')
        if (value.length > 10) socket.destroy()
      })
      socket.on('end', () => {
        if (idFormat.test(value)) show(value)
      })
    })
    service.on('error', () => {
      listeners.delete(root)
      reject(Error('failed'))
    })
    service.maxConnections = 8
    service.listen('\\\\.\\pipe\\' + pipeName(root), () => {
      service.unref()
      resolve()
    })
  })
  listeners.set(root, { service: service!, ready: listener })
  return listener
}

export function closeListener(): void {
  for (const entry of listeners.values()) entry.service.close()
  listeners.clear()
}

export function encode(text: string): string {
  return Buffer.from(text).toString('base64')
}

// Keep Win32 clipboard polling off the UI thread. The helper has no shared
// state across windows. Paths and recovery keys only travel through stdio.
export class Platform {
  private worker?: ChildProcessWithoutNullStreams
  private pending: {
    resolve: (s: string) => void
    reject: (e: Error) => void
    timer: NodeJS.Timeout
  }[] = []
  constructor(private config: string) {}

  private serial = 0
  private start(helper: string) {
    const { bundle } = isolationRuntime()
    const worker = spawn(helper, ['--platform'], {
      cwd: bundle,
      windowsHide: true,
      env: engineEnvironment(this.config),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.worker = worker
    const lost = () => {
      if (this.worker === worker) this.close()
    }
    worker.on('error', lost)
    worker.on('close', lost)
    worker.stdin.on('error', lost)
    worker.stderr.resume()
    const lines = createInterface({ input: worker.stdout })
    lines.on('line', (line) => {
      if (this.worker !== worker) return
      const item = this.pending.shift()
      if (!item) return lost()
      clearTimeout(item.timer)
      if (line.startsWith('ok ')) item.resolve(line.slice(3))
      else item.reject(Error('failed'))
    })
    return worker
  }

  async request(command: string): Promise<string> {
    if (this.pending.length >= 12 || /[\r\n]/.test(command)) throw Error('invalid')
    const serial = this.serial
    const helper = this.worker ? '' : await platformHelper()
    if (serial !== this.serial) throw Error('closed')
    const worker = this.worker ?? this.start(helper)
    return new Promise<string>((resolve, reject) => {
      this.pending.push({ resolve, reject, timer: setTimeout(() => this.close(), 8000) })
      worker.stdin.write(command + '\n')
    })
  }

  close(): void {
    this.serial++
    const worker = this.worker
    this.worker = undefined
    worker?.stdin.end()
    for (const item of this.pending.splice(0)) {
      clearTimeout(item.timer)
      item.reject(Error('closed'))
    }
  }
}
