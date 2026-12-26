import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, onTestFinished, vi } from 'vitest'
import { isolationDesktop, supportsDedicatedVM } from '@shared/isolation'
import {
  checkMacProfileRoot,
  inspectMacEngine,
  rememberMacEngine,
  restoreMacEngine,
} from './mac-engine'
import { desktopPath } from './policy'
import { setIsolationRuntime } from '../../agent-host/host/isolation'

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'Kite Mac ')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const app = join(root, '隔离 引擎.app')
  const bundle = join(app, 'Contents', 'Resources')
  await mkdir(bundle, { recursive: true })
  for (const file of ['cage', 'mihomo'])
    await writeFile(join(bundle, file), 'local-test', { mode: 0o700 })
  return {
    root,
    app,
    bundle,
    verify: vi.fn<(file: string) => Promise<void>>().mockResolvedValue(undefined),
  }
}
it('exposes the desktop bridge only on supported architectures', () => {
  expect(isolationDesktop('darwin', 'arm64')).toBe(true)
  expect(isolationDesktop('darwin', 'x64')).toBe(true)
  expect(isolationDesktop('darwin', 'ia32')).toBe(false)
  expect(isolationDesktop('win32', 'x64')).toBe(true)
  expect(isolationDesktop('win32', 'arm64')).toBe(false)
  expect(isolationDesktop('linux', 'x64')).toBe(false)
  expect(supportsDedicatedVM('standard')).toBe(false)
  expect(supportsDedicatedVM('direct')).toBe(true)
  expect(supportsDedicatedVM(undefined)).toBe(true)
})
it('counts UTF-8 bytes in the Lima build socket before creating an environment', () => {
  expect(() => checkMacProfileRoot('/Users/kite/.kite-vm')).not.toThrow()
  expect(() =>
    checkMacProfileRoot('/Users/kite/Library/Application Support/Huli-Isolation'),
  ).toThrow('socketPath')
  expect(() => checkMacProfileRoot('/Users/' + '汉'.repeat(9) + '/.kite-vm')).toThrow('socketPath')
})
it('preserves spaces on Mac and refuses relative paths, traversal and UNC names', () => {
  const dir = '/Users/me/Library/Application Support/项目 1'
  expect(desktopPath(dir, 'darwin')).toBe(dir)
  expect(() => desktopPath(dir, 'win32')).toThrow()
  for (const value of ['/', 'file', '/a/../b', '/a/./b', '//server/data', '/a\nb', 'C:/test']) {
    expect(() => desktopPath(value, 'darwin')).toThrow()
  }
})
it.each(['standard', 'direct'] as const)(
  'pins a selected %s app and launches only its Mac CLI',
  async (kind) => {
    const { root, app, bundle, verify } = await fixture()
    const selected = await inspectMacEngine(app, verify)
    expect(verify).toHaveBeenCalledWith(app)
    await rememberMacEngine(root, selected, kind)
    const result = await restoreMacEngine(root, verify)
    expect(result).toEqual({ bundle, engineDigest: selected.engineDigest, macEngine: kind })
    const addPluginAgent = vi.fn()
    const agents = { addPluginAgent } as unknown as Parameters<typeof setIsolationRuntime>[0]
    await setIsolationRuntime(agents, { ...result, root, adapter: 'adapter.mjs' })
    const options = addPluginAgent.mock.calls[0]![1]
    expect(options.launchEnv).toMatchObject({
      KITE_ISOLATION_ENGINE: join(bundle, 'cage'),
      KITE_ISOLATION_MAC: kind,
      KITE_ISOLATION_PIN: selected.engineDigest,
      KITE_ISOLATION_HELPER: '',
    })
    await writeFile(join(bundle, 'cage'), 'changed')
    await expect(restoreMacEngine(root, verify)).rejects.toThrow()
  },
)
it('rejects signature errors, missing VM support and redirected bundles', async () => {
  const { root, app, bundle, verify } = await fixture()
  verify.mockRejectedValueOnce(new Error('signature'))
  await expect(inspectMacEngine(app, verify)).rejects.toThrow('signature')
  const alias = join(root, 'substitute.app')
  await symlink(app, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(inspectMacEngine(alias, verify)).rejects.toThrow()
  await rm(join(bundle, 'mihomo'))
  await expect(inspectMacEngine(app, verify)).rejects.toThrow()
  expect(verify).toHaveBeenCalledOnce()
})
