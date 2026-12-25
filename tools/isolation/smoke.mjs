// Scratch-only smoke. No installed Kite, real agents, prompts or credentials.
/* global window, document */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import electron from 'electron'
const dir = mkdtempSync(resolve('../kite-check-'))
const server = createServer()
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
const env = {}
for (const [key, val] of Object.entries(process.env)) {
  if (
    /^(systemroot|windir|comspec|pathext|programfiles(\(x86\))?|programdata|username|systemdrive|number_of_processors|processor_architecture)$/i.test(
      key,
    )
  )
    env[key] = val
}
for (const [key, name] of Object.entries({
  KETTU_USER_DATA: 'data',
  HOME: 'home',
  USERPROFILE: 'home',
  APPDATA: 'home/AppData/Roaming',
  LOCALAPPDATA: 'home/AppData/Local',
  CLAUDE_CONFIG_DIR: 'claude',
  CODEX_HOME: 'codex',
  DSH_HOME: 'dsh',
  GEMINI_CLI_HOME: 'gemini',
  KITE_CLAUDE_DESKTOP_DATA: 'desktop',
  TEMP: 'tmp',
  TMP: 'tmp',
})) {
  env[key] = join(dir, name)
  mkdirSync(env[key], { recursive: true })
}
Object.assign(env, {
  KITE_TEST_WINDOW: 'background',
  REMOTE_DEBUGGING_PORT: String(port),
  CLAUDE_CODE_EXECUTABLE: join(dir, 'none.exe'),
  CODEX_PATH: join(dir, 'none.exe'),
  PATH: [
    process.env.SystemRoot,
    join(process.env.SystemRoot, 'System32'),
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
  ].join(';'),
})
writeFileSync(
  join(env.KETTU_USER_DATA, 'settings.json'),
  JSON.stringify({
    version: 1,
    initialSetup: { done: true },
    onboarding: { done: true },
    general: { defaultAgent: 'fake-agent', language: 'zh-CN' },
  }),
)
const child = spawn(
  electron,
  ['.', '--lang=zh-CN', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port],
  { env, windowsHide: true, stdio: 'ignore' },
)
console.log('scratch', dir)
let browser, page
const call = (request) => page.evaluate((request) => window.kettu.app.isolation(request), request)
try {
  const helper = resolve('resources/Cage.exe')
  const dummy = '12345678-'.repeat(7) + '12345678'
  const keyfile = join(dir, 'test-only.txt')
  const save = 'save ' + Buffer.from(keyfile).toString('base64') + ' ' + dummy + '\n'
  const records = execFileSync(helper, ['--platform'], {
    env,
    windowsHide: true,
    timeout: 10000,
    encoding: 'utf8',
    input: save + save,
  })
  assert.deepEqual(records.trim().split(/\r?\n/), ['ok saved', 'failed'])
  assert.equal(readFileSync(keyfile, 'utf8'), dummy + '\n')
  console.log('native helper, private file and overwrite guard OK')
  const address = 'http://127.0.0.1:' + port
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) break
    if (
      await fetch(address + '/json/version')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await wait(250)
  }
  browser = await chromium.connectOverCDP(address, { timeout: 2500 })
  const pages = () => browser.contexts().flatMap((c) => c.pages())
  for (let i = 0; i < 60; i++) {
    for (const p of pages()) {
      if (await p.evaluate(() => !!window.kettu?.app?.isolation).catch(() => false)) {
        page = p
        break
      }
    }
    if (page) break
    await wait(250)
  }
  assert.ok(page, 'desktop preload')
  const initial = await call({ action: 'list' })
  console.log('initial', initial)
  assert.deepEqual(initial, { spaces: [] })
  await wait(1800)
  await page.keyboard.press('Control+,')
  await wait(1200)
  const label = page.getByText(/^(隔离环境|Isolation)$/).first()
  const visible = await label.isVisible()
  if (visible) await label.click({ timeout: 2000 })
  await wait(700)
  console.log('settings', visible, (await page.locator('body').innerText()).slice(-240))
  await page.screenshot({ path: join(dir, 'settings.png') })
  const agent = await page.evaluate(async () => {
    const list = await window.kettu.agents.request('agents.list')
    const item = list.find((a) => a.id === 'plugin~pca9e00000001-isolated')
    return (
      item && {
        name: item.name,
        installed: item.installed,
        available: item.available,
        state: item.state,
        disabled: item.disabled,
      }
    )
  })
  console.log('ACP agent', agent)
  assert.ok(agent && !agent.disabled && agent.state !== 'not-installed' && agent.state !== 'error')
  const project = join(dir, 'scratch-project')
  mkdirSync(project)
  const controls = await page.evaluate(async (projectPath) => {
    const agentId = 'plugin~pca9e00000001-isolated'
    const refreshed = await window.kettu.agents.request('agents.refreshOptions', { agentId })
    await window.kettu.agents.request('agents.readOptions', { agentId, projectPath })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const options = await window.kettu.agents.request('agents.options')
    const agent = (await window.kettu.agents.request('agents.list')).find((a) => a.id === agentId)
    return {
      refreshed,
      state: agent?.state,
      known: options.map((a) => a.agentId),
      controls: options.find((a) => a.agentId === agentId)?.config.map((c) => c.id),
    }
  }, project)
  console.log('ACP controls', controls)
  assert.ok(['model', 'effort', 'cage-environment'].every((id) => controls.controls?.includes(id)))
  const ids = []
  for (const name of ['WorkA', 'WorkB', 'Group']) {
    const r = await call({ action: 'create', name, ...(name === 'Group' ? { shared: true } : {}) })
    console.log('create', r)
    const entry = r.spaces.find((s) => s.name === name)
    assert.ok(entry?.opened)
    assert.equal(!!entry.shared, name === 'Group')
    ids.push(entry.id)
  }
  assert.equal((await call({ action: 'create', name: 'worka' })).error, 'duplicate')
  assert.equal((await call({ action: 'open', id: '..' })).error, 'invalid')
  await wait(3000)
  const spaces = pages().filter((p) => p.url().startsWith('http://localhost:'))
  console.log(
    'windows',
    spaces.length,
    'origins',
    new Set(spaces.map((p) => new URL(p.url()).origin)).size,
  )
  for (const [i, p] of spaces.entries()) {
    const safe = await p.evaluate(async () => ({
      title: document.title,
      body: document.body.innerText.slice(0, 120),
      preload: typeof window.kettu,
      node: typeof window.require,
      native: typeof window.cageNativeBridge?.postMessage,
      managed: await window.cageNativeBridge
        ?.postMessage({ action: 'appUpdate', operation: 'status' })
        .then((value) => value?.phase),
      forbidden: await window.cageNativeBridge?.postMessage({ action: 'run' }).then(
        () => false,
        () => true,
      ),
      supported: await window.cageNativeBridge
        ?.postMessage({ action: 'accountDevice', operation: 'status' })
        .then((value) => value?.supported),
    }))
    console.log('isolation screen', safe)
    assert.equal(safe.preload, 'undefined')
    assert.equal(safe.node, 'undefined')
    assert.equal(safe.native, 'function')
    assert.equal(safe.managed, 'managed')
    assert.equal(safe.forbidden, true)
    assert.equal(safe.supported, false)
    const session = await p.context().newCDPSession(p)
    const trusted = (
      await session.send('Network.getCookies', { urls: [new URL(p.url()).origin + '/'] })
    ).cookies.some((c) => c.name.endsWith('-desktop'))
    await session.detach()
    console.log('trusted window', trusted)
    assert.ok(trusted)
    assert.ok(safe.body.length > 5)
    await p.screenshot({ path: join(dir, 'environment-' + i + '.png') })
  }
  assert.equal(spaces.length, 3)
  assert.equal(new Set(spaces.map((p) => new URL(p.url()).origin)).size, 3)
  await spaces[0].evaluate(() => {
    document.cookie = 'isolation_probe=one; Path=/'
  })
  assert.equal(await spaces[1].evaluate(() => document.cookie.includes('isolation_probe=')), false)
  const before = new URL(spaces[0].url()).origin
  await spaces[0].evaluate(() => window.cageNativeBridge.postMessage({ action: 'reconnect' }))
  for (let i = 0; i < 60 && !spaces[0].isClosed(); i++) await wait(250)
  assert.ok(spaces[0].isClosed())
  assert.ok(!spaces[1].isClosed() && !spaces[2].isClosed())
  const renewed = pages().find((p) => p.url().startsWith(before + '/'))
  assert.ok(renewed)
  await renewed.waitForFunction(() => !!window.cageNativeBridge, {}, { timeout: 6000 })
  assert.equal(await renewed.evaluate(() => document.cookie.includes('isolation_probe=')), false)
  console.log('fresh partition after reconnect OK')
  const view = await call({ action: 'list' })
  assert.ok(view.spaces.every((s) => s.state === 'setup'))
  await page
    .getByRole('button', { name: /^(Refresh|刷新)$/ })
    .first()
    .click({ timeout: 3000 })
  await wait(900)
  await page.screenshot({ path: join(dir, 'spaces.png') })
  await page.setViewportSize({ width: 920, height: 700 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.dataset.theme = 'dark'
  })
  await wait(350)
  await page.screenshot({ path: join(dir, 'narrow.png') })
  const [first, second, group] = ids
  assert.ok(!(await call({ action: 'stop', id: group })).error)
  const root = join(dir, 'data-Isolation')
  const config = join(root, 'clones', group, 'config.json')
  const pipe =
    'kite-space-' + createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 32)
  execFileSync(helper, [], {
    env: { ...env, CLAUDE_CAGE_CONFIG: config, KITE_ISOLATION_PIPE: pipe },
    windowsHide: true,
    timeout: 6000,
  })
  let reopened = false
  for (let i = 0; i < 35 && !reopened; i++) {
    await wait(400)
    reopened = (await call({ action: 'list' })).spaces.some((s) => s.id === group && s.opened)
  }
  assert.ok(reopened, 'native clone request')
  assert.ok(!(await call({ action: 'stop', id: group })).error)
  console.log('native clone handoff OK')
  const stopped = await call({ action: 'stop', id: first })
  console.log('stop A', stopped)
  assert.ok(!stopped.error && stopped.spaces.find((s) => s.id === second)?.opened)
  const other = await call({ action: 'stop', id: second })
  assert.ok(!other.error && other.spaces.every((s) => !s.opened))
  assert.ok(visible, 'settings navigation')
  console.log('SMOKE OK')
} catch (error) {
  console.error('Smoke failed', error.name, String(error.message).split('\n')[0].slice(0, 120))
  process.exitCode = 1
} finally {
  const folder = join(dir, 'data-Isolation', 'clones')
  for (const id of existsSync(folder) ? readdirSync(folder) : []) {
    if (!/^[0-9a-f]{10}$/.test(id)) continue
    const config = join(folder, id, 'config.json')
    try {
      execFileSync(resolve('resources/kite-isolation/cage.exe'), ['prepare-update', '--json'], {
        env: { ...env, CLAUDE_CAGE_CONFIG: config },
        windowsHide: true,
        stdio: 'ignore',
        timeout: 45000,
      })
    } catch {
      console.warn('Check scratch service', id)
    }
  }
  await browser?.close().catch(() => {})
  if (child.exitCode === null) child.kill()
}
