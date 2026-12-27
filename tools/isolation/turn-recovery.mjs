// What a turn does when Claude Code loses the model in the middle of it. The CLI repeats a request
// by itself and ends the turn once that does not help. Its process and the conversation are still
// there, so the turn can go on with one more message instead of failing in front of the user.
import { UserError } from './workspaces.mjs'

const WAITS = [2000, 8000, 20_000]
// However often a long turn gets further in between, it ends some time.
const MOST = 10

const network =
  /\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b/
const dropped = /connection (?:error|dropped|lost|closed|to the api was lost)|socket hang up/i
const textOf = (result) => (typeof result?.result === 'string' ? result.result : '')

/** Whether the turn ended because the model could not be reached, not because it refused. */
export function lostConnection(result) {
  if (!result?.is_error || result.api_error_status != null) return false
  if (result.api_error) return result.api_error === 'connection_failed'
  const text = textOf(result)
  return /^API Error\b/.test(text) && (network.test(text) || dropped.test(text))
}

/** The CLI's own line about a failed request, which it sends like a reply. */
export const isErrorLine = (msg) =>
  msg.type === 'assistant' &&
  msg.message?.model === '<synthetic>' &&
  /^API Error\b/.test(msg.message.content?.[0]?.text ?? '')

const goOn =
  '[Kite: the network connection to the model dropped and is back. This message is automatic, the user did not write it. Go on with the task from where you stopped. Do not repeat finished steps or what you already said. A tool call that has no result did not run. If you are not sure whether a change was made, check it first.]'

const joined = (blocks) => ['', '\n', '\n\n'].map((by) => blocks.join(by).trim())

/**
 * How the turn ended, as ACP names it, or null when it failed. Claude Code at times calls a turn
 * an error that finished: its result then only repeats the reply, which `reply` holds.
 */
export function stopOf(result, reply, code) {
  if (!result) return null
  if (result.stop_reason === 'max_tokens' || result.stop_reason === 'refusal')
    return result.stop_reason
  if (result.subtype === 'error_max_turns') return 'max_turn_requests'
  if (result.subtype !== 'success') return null
  if (!result.is_error) return code ? null : 'end_turn'
  const text = textOf(result).replace(/\r\n?/g, '\n').trim()
  const finished =
    result.api_error_status == null &&
    !result.api_error &&
    !result.errors?.some((e) => typeof e === 'string' && e.trim()) &&
    ['completed', undefined, null].includes(result.terminal_reason) &&
    ['end_turn', 'stop_sequence', undefined, null].includes(result.stop_reason) &&
    text &&
    reply &&
    !reply.tools &&
    [...joined(reply.texts), reply.texts.at(-1)?.trim()].includes(text)
  return finished ? 'end_turn' : null
}

/** Why a turn did not finish, as the user can act on it. `resumed` is how often it went on. */
export function unfinished(result, resumed = 0) {
  const status = result?.api_error_status
  const text = textOf(result)
  if (lostConnection(result)) {
    const code = network.exec(text)?.[1]
    return new UserError(
      '网络连接中断' +
        (code ? '（' + code + '）' : '') +
        (resumed ? '，自动续接 ' + resumed + ' 次后仍未恢复' : '') +
        '。已完成的步骤都保留着，网络恢复后发送“继续”即可。',
    )
  }
  if (
    status === 401 ||
    result?.api_error === 'authentication_failed' ||
    /^Not logged in\b/.test(text)
  )
    return new UserError('这个账号的登录已失效，请在隔离工作台重新登录后再试。')
  if (status === 429)
    return new UserError('这个账号的额度已用完或请求过多，请稍后再试，或换一个隔离账号。')
  if (status >= 500)
    return new UserError(
      'Claude 服务暂时不可用（' + status + '）。已完成的步骤都保留着，请稍后发送“继续”。',
    )
  return new UserError('隔离引擎未完成本轮，请检查工作台解锁、账号授权和网络状态')
}

/** Lets one turn go on after a lost connection. `publish` tells Kite what the turn waits for. */
export function createRecovery({ publish, waits = WAITS }) {
  let row = 0
  let total = 0
  let timer
  let reply
  const retrying = (attempt, most, delay, error) =>
    publish({
      sessionUpdate: 'api_retry',
      attempt,
      maxRetries: most,
      ...(delay > 0 ? { retryDelayMs: delay } : {}),
      ...(error ? { error } : {}),
    })
  return {
    get count() {
      return total
    },
    /** The model's last message, as far as `stopOf` needs it. */
    get reply() {
      return reply
    },
    observe(msg) {
      if (msg.parent_tool_use_id) return
      // The model answered, so the next loss is a new one.
      if (msg.type === 'assistant' && !msg.aborted && msg.message?.model !== '<synthetic>') {
        row = 0
        // The CLI sends each block of one message by itself.
        const { id, content } = msg.message ?? {}
        if (!reply || !id || reply.id !== id) reply = { id, texts: [], tools: false }
        for (const block of Array.isArray(content) ? content : []) {
          if (block?.type === 'text' && block.text) reply.texts.push(block.text)
          if (/tool_use$/.test(block?.type)) reply.tools = true
        }
      }
      if (msg.type === 'system' && msg.subtype === 'api_retry')
        retrying(
          msg.attempt,
          msg.max_retries,
          msg.retry_delay_ms,
          msg.error_status ? 'HTTP ' + msg.error_status : '',
        )
    },
    /** Whether the turn goes on. `send` is called with the message once it is time. */
    resume(result, send) {
      if (!lostConnection(result) || row >= waits.length || total >= MOST) return false
      const delay = waits[row++]
      total++
      retrying(row, waits.length, delay, network.exec(textOf(result))?.[1])
      clearTimeout(timer)
      timer = setTimeout(() => send(goOn), delay)
      return true
    },
    stop() {
      clearTimeout(timer)
    },
  }
}
