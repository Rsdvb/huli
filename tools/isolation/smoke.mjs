// Scratch-only smoke. No installed Kite, real agents, prompts or credentials.
/* global window, document */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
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
  const hasIsolatedAgent = () =>
    page.evaluate(async () => {
      const agents = await window.kettu.agents.request('agents.list')
      return agents.some((a) => a.id === 'plugin~pca9e00000001-isolated')
    })
  const enable = { action: 'activation', source: 'enable', confirmed: true }
  const disable = { ...enable, source: 'disable' }
  const dormant = await call({ action: 'list' })
  assert.equal(dormant.activation, 'available')
  assert.equal(await hasIsolatedAgent(), false)
  assert.equal(existsSync(join(dir, 'data-Isolation')), false)
  assert.equal((await call({ ...enable, confirmed: false })).error, 'invalid')
  assert.equal((await call({ action: 'create', name: 'hidden' })).error, 'unavailable')
  await wait(1300)
  await page.keyboard.press('Control+,')
  const section = page.getByText(/^(隔离环境|Isolation)$/).first()
  await section.click({ timeout: 7000 })
  const enableButton = page.getByRole('button', { name: /^启用隔离环境$|^Enable isolation$/ })
  await enableButton.waitFor({ state: 'visible', timeout: 5000 })
  await page.screenshot({ path: join(dir, 'activate.png') })
  await enableButton.click()
  await page.locator('[data-isolation-setup]').waitFor({ state: 'hidden', timeout: 6500 })
  const initial = await call({ action: 'list' })
  console.log('opt-in and disabled state OK')
  console.log('initial', initial)
  assert.deepEqual(initial.spaces, [])
  assert.equal(initial.engine?.active, 3)
  assert.equal(initial.engine?.rejected, false)
  assert.equal(initial.engine?.alerts, false)
  assert.equal((await call({ action: 'list', checkAlerts: true })).engine?.checking, false)
  assert.equal((await call({ action: 'engineAlerts', enabled: 'false' })).error, 'invalid')
  await wait(1800)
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
  const openDock = page.getByRole('button', { name: /^(在纸鸢中查看|Show in Kite)$/ }).first()
  const dock = page.locator('[data-isolation-dock]')
  const moved = pages().filter((p) => p.url().startsWith('http://localhost:'))
  for (const p of moved)
    await p.evaluate(() => {
      document.cookie = 'move_probe=1; Path=/'
    })
  await openDock.click({ timeout: 3000 })
  await dock.waitFor({ state: 'visible', timeout: 8000 })
  await wait(800)
  const dockedId = await dock.getAttribute('data-isolation-dock')
  assert.ok(ids.includes(dockedId))
  assert.equal(
    (await call({ action: 'layout', id: dockedId, key: '0'.repeat(32), rect: null })).error,
    'stale',
  )
  const attached = async () =>
    Promise.all(
      moved.map((p) =>
        p.evaluate(() => ({
          width: window.innerWidth,
          visible: window.cageWindowVisible,
          cookie: document.cookie.includes('move_probe=1'),
        })),
      ),
    )
  const sizes = await attached()
  console.log('docked', sizes)
  assert.ok(sizes.every((s) => s.cookie))
  await page.screenshot({ path: join(dir, 'dock.png') })
  await dock
    .getByRole('button', { name: /^(管理隔离环境|Manage isolation)$/ })
    .click({ timeout: 3000 })
  await openDock.waitFor({ state: 'visible', timeout: 4000 })
  await wait(500)
  const hidden = await attached()
  assert.equal(hidden.filter((s) => s.visible === false).length, 1)
  const active = hidden.findIndex((s) => s.visible === false)
  assert.equal(sizes[active].visible, true)
  await page.keyboard.press('Escape')
  await wait(400)
  if (await openDock.isVisible()) {
    await page
      .getByRole('button', { name: /^(关闭|关闭设置|Close|Close settings)$/ })
      .last()
      .click({ timeout: 3000 })
  }
  await openDock.waitFor({ state: 'hidden', timeout: 3000 })
  await page.screenshot({ path: join(dir, 'return.png') })
  await moved[active].waitForFunction(
    () => window.cageWindowVisible === true,
    {},
    { timeout: 5000 },
  )
  assert.equal((await attached())[active].visible, true)
  await moved[active].screenshot({ path: join(dir, 'guest.png') })
  await dock
    .getByRole('button', { name: /^(移到独立窗口|Move to separate window)$/ })
    .click({ timeout: 3000 })
  await dock.waitFor({ state: 'hidden', timeout: 6000 })
  assert.ok((await attached()).every((s) => s.cookie && s.visible))
  console.log('dock, overlay, pop-out and cookie continuity OK')
  assert.equal((await call({ action: 'link' })).error, 'invalid')
  assert.equal((await call({ action: 'unlink' })).error, 'invalid')
  const fakeId = await page.evaluate(async (path) => {
    const { agents } = window.kettu
    const agentsList = await agents.request('agents.list')
    if (!agentsList.some((a) => a.id === 'fake-agent')) return
    await agents.request('projects.add', { path })
    const made = await agents.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: path,
      prompt: [{ type: 'text', text: 'hello' }],
    })
    return made.id
  }, project)
  assert.ok(fakeId)
  await page
    .locator('[data-session-id="' + fakeId + '"]')
    .first()
    .click({ timeout: 6000 })
  await wait(750)
  await page.setViewportSize({ width: 1350, height: 810 })
  if (!(await page.locator('.kp-pane').first().isVisible()))
    await page.getByRole('button', { name: '显示侧边面板' }).first().click({ timeout: 3500 })
  await wait(600)
  await page.screenshot({ path: join(dir, 'side.png') })
  const web = page.getByText('网页', { exact: true }).first()
  if (!(await web.isVisible()))
    await page.getByRole('button', { name: '在侧边面板里打开' }).first().click({ timeout: 3000 })
  await web.click({ timeout: 3000 })
  const switcher = page.locator('button.k-ext-switcher:visible').first()
  await switcher.click({ timeout: 5000 })
  await page.getByRole('menuitem', { name: /WorkA/ }).first().click({ timeout: 5000 })
  await page.locator('.kp-pane [data-isolation-dock]').waitFor({ state: 'visible', timeout: 5000 })
  assert.equal(await dock.getAttribute('data-isolation-dock'), ids[0])
  await wait(700)
  const control = dock.locator('[data-browser-route]')
  await control.waitFor({ state: 'visible', timeout: 5000 })
  assert.equal(await control.getAttribute('data-browser-route'), 'host')
  await control.getByRole('button', { name: '改用隔离浏览器' }).click({ timeout: 3000 })
  await control.getByRole('button', { name: '确认切换' }).click({ timeout: 3000 })
  await wait(500)
  assert.equal((await call({ action: 'browserMode', session: fakeId })).browserMode, 'host')
  assert.equal(
    (
      await call({
        action: 'browserGuest',
        session: fakeId,
        key: '0'.repeat(32),
        id: ids[0],
        confirmed: true,
      })
    ).error,
    'stale',
  )
  assert.equal((await call({ action: 'power', id: ids[0] })).error, 'notReady')
  assert.equal(
    (
      await call({
        action: 'chatAccess',
        id: ids[0],
        token: '0'.repeat(64),
        allow: true,
        confirmed: true,
      })
    ).error,
    'invalid',
  )
  assert.equal(
    (
      await call({
        action: 'chatAccess',
        id: ids[2],
        token: '0'.repeat(64),
        allow: true,
        confirmed: true,
      })
    ).error,
    'notReady',
  )
  console.log('browser and chat guards on empty environments OK')
  await wait(800)
  await page.screenshot({ path: join(dir, 'side-docked.png') })
  const side = await attached()
  const inPane = side.findIndex((s) => s.width < 1100 && s.visible)
  assert.ok(
    inPane !== -1 && side[inPane].cookie,
    'guest view lives inside the narrow browser panel',
  )
  await moved[inPane].screenshot({ path: join(dir, 'side-guest.png') })
  console.log('browser guest sizes', side)
  await dock
    .getByRole('button', { name: /移到独立窗口|Move to separate window/ })
    .click({ timeout: 3000 })
  await switcher.waitFor({ state: 'visible', timeout: 5000 })
  assert.ok((await attached()).every((s) => s.cookie && s.visible))
  console.log('browser menu, side pane and host restore OK')
  const [first, second, group] = ids
  assert.equal((await call(disable)).error, 'busy')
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
  await wait(600)
  const off = await call(disable)
  assert.equal(off.activation, 'available')
  for (let i = 0; i < 24 && (await hasIsolatedAgent()); i++) await wait(150)
  assert.equal(await hasIsolatedAgent(), false)
  assert.equal((await call({ action: 'list' })).spaces.length, 0)
  const desktop = join(root, 'clones', first, 'desktop-entry')
  const foreign = join(desktop, 'control.json')
  mkdirSync(desktop, { recursive: true })
  writeFileSync(foreign, '{}', { flag: 'wx' })
  try {
    assert.equal((await call(enable)).error, 'legacyBusy')
    assert.equal(await hasIsolatedAgent(), false)
  } finally {
    unlinkSync(foreign)
  }
  const again = await call(enable)
  assert.deepEqual(again.spaces.map((s) => s.id).sort(), [...ids].sort())
  writeFileSync(foreign, '{}', { flag: 'wx' })
  try {
    const state = (await call({ action: 'list' })).spaces.find((s) => s.id === first)
    assert.equal(state.state, 'external')
    for (const action of ['open', 'stop']) {
      assert.equal((await call({ action, id: first })).error, 'legacyBusy')
    }
    assert.equal(readFileSync(foreign, 'utf8'), '{}')
  } finally {
    unlinkSync(foreign)
  }
  console.log('other edition workbench protected OK')
  for (let i = 0; i < 24 && !(await hasIsolatedAgent()); i++) await wait(150)
  assert.equal(await hasIsolatedAgent(), true)
  console.log('disable and re-enable preserved all profiles OK')
  assert.ok(visible, 'settings navigation')
  console.log('SMOKE OK')
} catch (error) {
  await page?.screenshot({ path: join(dir, 'error.png') }).catch(() => {})
  console.error(
    'Smoke failed',
    error.name,
    String(error.message).split('\n')[0].slice(0, 120),
    String(error.stack).match(/smoke\.mjs:\d+/)?.[0],
  )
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
