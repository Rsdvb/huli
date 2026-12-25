// Test the pinned, public Debian image with the shipped QEMU. No networking,
// shares, user VM disks, account setup, or writes to the cache.
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
const expected =
  '7ae53e9dbee282bfc16f289dec483dde3a8598769c38a267948310f7a2a52c662620198603bc52c142627efba379863d16079698a10b34102d55bcedd40e8d32'
if (process.platform !== 'win32' || !process.argv[2])
  throw Error('Supply the cached Debian 13 amd64 base image on Windows')
const folder = await mkdtemp(resolve('../kite-boot-'))
const image = join(folder, 'debian.qcow2')
const log = join(folder, 'serial.txt')
const base = resolve(process.argv[3] ?? 'resources/kite-isolation/runtime/qemu')
let child
try {
  await copyFile(process.argv[2], image)
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(image)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw Error('Unexpected base image')
  const started = Date.now()
  child = spawn(
    join(base, 'qemu-system-x86_64.exe'),
    [
      '-L',
      join(base, 'share'),
      '-machine',
      'q35,accel=whpx,kernel-irqchip=off',
      '-cpu',
      'qemu64',
      '-smp',
      '2',
      '-m',
      '1024',
      '-display',
      'none',
      '-nic',
      'none',
      '-serial',
      'file:serial.txt',
      '-qmp',
      'stdio',
      '-no-reboot',
      '-drive',
      'file=debian.qcow2,format=qcow2,if=virtio,snapshot=on',
    ],
    {
      cwd: folder,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        TEMP: folder,
        TMP: folder,
        PATH: process.env.SystemRoot + '\\System32',
      },
    },
  )
  let error = ''
  child.on('error', (e) => {
    error = e.message
  })
  child.stderr.on('data', (b) => {
    error = (error + String(b)).slice(-600)
  })
  child.stdout.resume()
  child.stdin.on('error', () => {})
  child.stdin.write('{"execute":"qmp_capabilities"}\n')
  let boot = false,
    serial = ''
  for (let n = 0; n < 150; n++) {
    await wait(1000)
    serial = await readFile(log, 'utf8').catch(() => '')
    if (/Debian GNU\/Linux 13.*ttyS0| login:/.test(serial)) {
      boot = true
      break
    }
    if (child.exitCode !== null) break
  }
  console.log('WHPX offline test', {
    ms: Date.now() - started,
    boot,
    linux: serial.includes('Linux version'),
    debian: serial.includes('Debian GNU/Linux 13'),
  })
  if (!boot) {
    console.log(error, serial.slice(-320))
    process.exitCode = 1
  }
} finally {
  if (child && child.exitCode === null) {
    child.stdin.end('{"execute":"quit"}\n')
    for (let i = 0; i < 30 && child.exitCode === null; i++) await wait(100)
    if (child.exitCode === null) {
      child.kill()
      await wait(500)
    }
  }
  for (const f of [image, log])
    await unlink(f).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  await rmdir(folder).catch(() => console.warn('Inspect test directory', folder))
}
