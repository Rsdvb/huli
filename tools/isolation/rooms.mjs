// Chats that use one VM at the same time. Each start reads and changes which folders the VM can
// see, so chats line up for that part alone and then run side by side.
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { check } from './workspaces.mjs'

export class Rooms {
  #lines = new Map()
  #held = new Map()
  #noted = new Map()
  #accepted = new Map()

  /**
   * Waits for the VM's folders to be this caller's to change. The promise gives the function that
   * lets the next one in, or null when the signal ends the wait or it takes longer than `most`.
   * @param {string} profile
   * @param {{ signal?: AbortSignal, most?: number }} [options]
   * @returns {Promise<(() => void) | null>}
   */
  async enter(profile, { signal, most } = {}) {
    if (signal?.aborted) return null
    const line = this.#lines.get(profile)
    if (!line) this.#lines.set(profile, [])
    else {
      let timer, giveUp
      const arrived = await new Promise((done) => {
        const next = () => done(true)
        line.push(next)
        giveUp = () => {
          const at = line.indexOf(next)
          if (at < 0) return
          line.splice(at, 1)
          done(false)
        }
        signal?.addEventListener('abort', giveUp, { once: true })
        if (most) timer = setTimeout(giveUp, most)
      })
      clearTimeout(timer)
      signal?.removeEventListener('abort', giveUp)
      if (!arrived) return null
    }
    let left = false
    return () => {
      if (left) return
      left = true
      const line = this.#lines.get(profile)
      if (line.length) line.shift()()
      else this.#lines.delete(profile)
    }
  }

  /** Keeps a folder shared until the chat's turn ends. */
  hold(session, profile, dir) {
    this.#held.set(session, { profile, dir })
  }
  release(session) {
    this.#held.delete(session)
  }
  /** Folders the other chats of this VM are using. */
  others(session, profile) {
    const held = [...this.#held].filter(([s, use]) => s !== session && use.profile === profile)
    return [...new Set(held.map(([, use]) => use.dir))]
  }

  /** Remembers a folder that was shared from here, which a later start may take back. */
  note(profile, dir) {
    this.#noted.set(profile, (this.#noted.get(profile) ?? new Set()).add(dir))
  }
  noted(profile, dir) {
    return this.#noted.get(profile)?.has(dir) === true
  }
  /** Allows a folder the owner shared elsewhere to stay, without making it ours to take back. */
  accept(profile, dir) {
    this.#accepted.set(profile, (this.#accepted.get(profile) ?? new Set()).add(dir))
  }
  accepted(profile, dir) {
    return this.#accepted.get(profile)?.has(dir) === true
  }

  get busy() {
    return this.#lines.size + this.#held.size > 0
  }
}

const probePrefix = 'kite-model-'
export const probePath = (name = '') => path.join(tmpdir(), probePrefix + name)
/** The empty folder of a model check that Kite did not live to take back. */
function leftover(dir) {
  try {
    return (
      path.dirname(dir) === realpathSync(tmpdir()) && path.basename(dir).startsWith(probePrefix)
    )
  } catch {
    return false
  }
}

/** What one turn may do about the folders of its VM. */
export function turnShares({ rooms, session, profile, shared, trusted }) {
  const beside = (dir) => rooms.others(session, profile).filter((root) => root !== dir)
  /** Shared from here with the owner's word, so it can go once no running chat uses it. */
  const ours = (root) => trusted(root) || leftover(root) || (!shared && rooms.noted(profile, root))
  const rest = (roots, dir) => {
    const used = beside(dir)
    return roots.filter((root) => root !== dir && !used.includes(root))
  }
  const strange = (root) => !ours(root) && !rooms.accepted(profile, root)
  return {
    allowed: (roots, dir) => !rest(roots, dir).some(strange),

    /**
     * Makes the VM have `dir`, take back what idle chats left and keep what the owner shared
     * elsewhere. False when the owner says no or stops the turn. `own` skips the question:
     * 'all' for any change, 'alone' when nothing else is affected. With `alone` the VM ends up
     * with `dir` and nothing else, or the turn does not start.
     */
    async settle({ dir, roots, read, remove, verify, cancelled, own, ask, alone = false }) {
      if (cancelled()) return false
      const foreign = rest(roots, dir).filter(strange)
      const onlyOne = (more) =>
        check(
          !alone || !more,
          '这台虚拟机里还共享着别的文件夹，访客的对话不能开始。请主人在隔离工作台里解除，或等另一个对话结束。',
        )
      onlyOne(foreign.length || beside(dir).length)
      // Other accounts use a shared VM, so nobody can speak for a folder found there.
      check(
        !shared || !foreign.length,
        '当前环境另有共享项目，请先在纸鸢的隔离工作台中解除原共享，或选择独立环境',
      )
      const here = roots.includes(dir) && ours(dir) && !(alone && rest(roots, dir).length)
      if (here && !foreign.length) return true
      const idle = here ? [] : rest(roots, dir).filter(ours)
      const running = here ? [] : beside(dir)
      const list = (dirs) => dirs.join('、')
      if (own !== 'all' && !(own === 'alone' && !idle.length && !foreign.length)) {
        const ok = await ask(
          (foreign.length
            ? '工作台里还共享着 ' + list(foreign) + '，会继续保留，本对话在虚拟机里也能访问。'
            : '') +
            (running.length
              ? '其他对话正在使用 ' + list(running) + '，这些目录会同时共享给虚拟机。'
              : '') +
            (idle.length ? '解除空闲项目 ' + list(idle) + ' 的共享（仍被占用时保留），改为' : ''),
          list(idle),
        )
        if (!ok || cancelled()) return false
      }
      const now = rest(await read(), dir)
      check(
        now.every((root) => idle.includes(root) || foreign.includes(root) || !strange(root)),
        '共享状态已变化，请重新确认',
      )
      verify()
      if (cancelled()) return false
      for (const root of foreign) rooms.accept(profile, root)
      const going = now.filter((root) => idle.includes(root))
      const kept = []
      for (const root of going)
        try {
          await remove(root).catch(async () => {
            // The engine may still be ending the chat that used it. Removing twice does no harm.
            await new Promise((done) => setTimeout(done, 1500))
            if (!cancelled()) await remove(root)
          })
        } catch {
          // A terminal or an editor of the workbench has it open.
          kept.push(root)
        }
      if (cancelled()) return false
      if (going.length) {
        const after = await read()
        check(
          !going.some((root) => after.includes(root) && !kept.includes(root)),
          '原项目仍处于共享状态，已停止切换',
        )
        onlyOne(after.some((root) => root !== dir))
      }
      return !cancelled()
    },
  }
}
