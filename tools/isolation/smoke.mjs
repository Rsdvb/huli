// Scratch-only smoke. No installed Kite, real agents, prompts or credentials.
/* global window, document */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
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
    general: { defaultAgent: 'fake-agent' },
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
  for (const name of ['WorkA', 'WorkB']) {
    const r = await call({ action: 'create', name })
    console.log('create', r)
    const entry = r.spaces.find((s) => s.name === name)
    assert.ok(entry?.opened)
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
    const safe = await p.evaluate(() => ({
      title: document.title,
      body: document.body.innerText.slice(0, 120),
      preload: typeof window.kettu,
      node: typeof window.require,
    }))
    console.log('isolation screen', safe)
    assert.equal(safe.preload, 'undefined')
    assert.equal(safe.node, 'undefined')
    assert.ok(safe.body.length > 5)
    await p.screenshot({ path: join(dir, 'environment-' + i + '.png') })
  }
  assert.equal(spaces.length, 2)
  assert.equal(new Set(spaces.map((p) => new URL(p.url()).origin)).size, 2)
  const view = await call({ action: 'list' })
  assert.ok(view.spaces.every((s) => s.state === 'setup'))
  await page
    .getByRole('button', { name: /^(Refresh|刷新)$/ })
    .first()
    .click({ timeout: 3000 })
  await wait(900)
  await page.screenshot({ path: join(dir, 'spaces.png') })
  const [first, second] = ids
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
