// The requests `codex app-server` sends for the user to answer, as Kettu's permission requests:
// each option is a decision the request lists, under the option ids codex-acp used.

import type {
  FormValues,
  PendingPermission,
  PendingQuestion,
  PermissionKind,
  QuestionAnswer,
  ToolContent,
  ToolEntry,
} from '@shared/thread'
import { commandSteps, unsafeArgvPrefix, unsafeCommand } from '../command-safety'
import type { OptionAnswer, PermissionAnswer, PermissionRequest } from '../connection'
import type { RiskSubject } from '../risk/classify'
import { formFields, isWebUrl } from '../elicitation'
import { hasMessage, t } from '../i18n'
import { answerWords } from '../question-answers'
import { findActiveToolEntryId, type MapperContext, type MapperOutput } from '../session-updates'
import { replyText, type AsyncQuestionItem, type QuestionReply } from './async-questions'
import { fenced } from '../session-updates'
import { commandFacts, type ThreadMapper } from './mapper'
import type {
  AdditionalPermissions,
  CommandExecutionApprovalDecision,
  CommandExecutionRequestApprovalParams,
  FileChangeRequestApprovalParams,
  FileSystemSandboxEntry,
  JsonValue,
  McpServerElicitationRequestParams,
  PermissionsRequestApprovalParams,
  RequestId,
  ToolRequestUserInputParams,
} from './protocol'

type Option = PendingPermission['options'][number]

/** A request for the user and what each answer sends back. */
export interface Approval {
  request: PermissionRequest
  respond(answer: OptionAnswer): unknown
  /** What a reply to the request's questions sends back, for a request that carries them. */
  answerQuestions?(answers: QuestionAnswer[]): unknown
  /** What a submitted form sends back, for a request that carries one. */
  answerForm?(values: FormValues): unknown
  /** The status its entry takes once answered, for a request no item of Codex's settles. */
  settled?(answer: PermissionAnswer): ToolEntry['status']
}

const KIND_ORDER: Record<PermissionKind, number> = {
  allow_once: 0,
  allow_always: 1,
  reject_once: 2,
  reject_always: 3,
}

// Stopping to say what to do instead comes before denying and going on, as the cards put it.
const rank = (option: Option): number =>
  KIND_ORDER[option.kind] - (option.id === 'cancel' ? 0.5 : 0)

function ordered(options: Option[]): Option[] {
  return options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => rank(a.option) - rank(b.option) || a.index - b.index)
    .map(({ option }) => option)
}

function output(): MapperOutput {
  return { patches: [], effects: [] }
}

function permissionsText(permissions: AdditionalPermissions | null | undefined): ToolContent[] {
  const lines: string[] = []
  if (permissions?.network?.enabled) lines.push(t('codex.approval.network'))
  for (const file of permissions?.fileSystem?.read ?? []) {
    lines.push(t('codex.approval.read', { path: file }))
  }
  for (const file of permissions?.fileSystem?.write ?? []) {
    lines.push(t('codex.approval.write', { path: file }))
  }
  // Huli: Codex 0.170 lists paths with their access instead, globs and special places among them.
  for (const entry of permissions?.fileSystem?.entries ?? []) {
    const path = sandboxPath(entry.path)
    if (path === null) continue
    if (entry.access === 'read') lines.push(t('codex.approval.read', { path }))
    else if (entry.access === 'write') lines.push(t('codex.approval.write', { path }))
    else if (entry.access === 'deny') lines.push(t('codex.approval.deny', { path }))
  }
  return lines.length > 0
    ? [{ type: 'markdown', markdown: lines.map((l) => `- ${l}`).join('\n') }]
    : []
}

/** Huli: a path of a sandbox entry as the card names it: the path, the glob, or the place. */
function sandboxPath(path: FileSystemSandboxEntry['path'] | null | undefined): string | null {
  switch (path?.type) {
    case 'path':
      return path.path
    case 'glob_pattern':
      return path.pattern
    case 'special': {
      const { kind, subpath } = path.value
      if (kind === 'unknown') return path.value.path ?? null
      const key = `codex.approval.place.${kind}`
      const place = hasMessage(key) ? t(key as 'codex.approval.place.root') : kind
      return subpath ? `${place}/${subpath}` : place
    }
    default:
      return null
  }
}

/**
 * Whether a command is one never to allow for the session: the script inside the shell Codex runs
 * it in, as it reports `/bin/zsh -lc '...'`, or the command itself. Unsafe when there is none.
 */
export function unsafeSessionCommand(command: string | null | undefined): boolean {
  if (!command) return true
  const steps = commandSteps(command)
  const [shell, flag, script, ...more] = steps?.length === 1 ? steps[0]! : []
  if (
    shell !== undefined &&
    /(?:^|\/)(?:bash|zsh|sh)$/.test(shell) &&
    (flag === '-c' || flag === '-lc') &&
    script !== undefined &&
    more.length === 0
  ) {
    return unsafeCommand(script)
  }
  return unsafeCommand(command)
}

/**
 * Huli: wider sandbox rights as what they open, for their risk: a special place or a path this
 * cannot read counts as the whole file system.
 */
export function grantSubject(permissions: AdditionalPermissions | null | undefined): RiskSubject {
  const reads = [...(permissions?.fileSystem?.read ?? [])]
  const writes = [...(permissions?.fileSystem?.write ?? [])]
  for (const entry of permissions?.fileSystem?.entries ?? []) {
    const where =
      entry.path?.type === 'path'
        ? entry.path.path
        : entry.path?.type === 'glob_pattern'
          ? entry.path.pattern
          : '/'
    if (entry.access === 'read') reads.push(where)
    else if (entry.access === 'write') writes.push(where)
  }
  return { kind: 'grant', network: permissions?.network?.enabled === true, reads, writes }
}

/**
 * Huli: what a command's request does: the network it asks for, the rights it widens, or the
 * command itself in the folder it names. Codex sends the command as its words joined as a POSIX
 * shell quotes them, `bash -lc '...'` or `powershell.exe -Command '...'`, whose script is read in
 * its own shell.
 */
export function commandSubject(params: CommandExecutionRequestApprovalParams): RiskSubject {
  const network = params.networkApprovalContext
  if (network) return { kind: 'fetch', url: `${network.protocol}://${network.host}` }
  if (params.additionalPermissions) return grantSubject(params.additionalPermissions)
  if (!params.command) return { kind: 'other' }
  return {
    kind: 'command',
    command: params.command,
    shell: 'posix',
    ...(params.cwd ? { cwd: params.cwd } : {}),
  }
}

/** An option for a decision; null for one to leave out, such as remembering an unsafe command. */
function commandOption(
  decision: CommandExecutionApprovalDecision,
  index: number,
  unsafe: boolean,
): { option: Option; decision: CommandExecutionApprovalDecision } | null {
  if (decision === 'accept') {
    return {
      option: { id: 'allow_once', name: t('codex.approval.allowOnce'), kind: 'allow_once' },
      decision,
    }
  }
  if (decision === 'acceptForSession') {
    if (unsafe) return null
    return {
      option: {
        id: 'allow_for_session',
        name: t('codex.approval.allowSession'),
        kind: 'allow_always',
      },
      decision,
    }
  }
  if (decision === 'decline') {
    return {
      option: { id: 'decline', name: t('codex.approval.decline'), kind: 'reject_once' },
      decision,
    }
  }
  if (decision === 'cancel') {
    return {
      option: { id: 'cancel', name: t('codex.approval.cancel'), kind: 'reject_once' },
      decision,
    }
  }
  if ('acceptWithExecpolicyAmendment' in decision) {
    const words = decision.acceptWithExecpolicyAmendment.execpolicy_amendment
    if (unsafeArgvPrefix(words)) return null
    return {
      option: {
        id: 'accept_execpolicy_amendment',
        name: t('codex.approval.allowPrefix', { command: words.join(' ') }),
        kind: 'allow_always',
      },
      decision,
    }
  }
  if ('applyNetworkPolicyAmendment' in decision) {
    const amendment = decision.applyNetworkPolicyAmendment.network_policy_amendment
    const allow = amendment.action === 'allow'
    return {
      option: {
        id: `apply_network_policy_amendment:${index}`,
        name: t(allow ? 'codex.approval.allowHost' : 'codex.approval.denyHost', {
          host: amendment.host,
        }),
        kind: allow ? 'allow_always' : 'reject_always',
      },
      decision,
    }
  }
  return null
}

/** The decisions to offer when the request lists none, as Codex's own clients do. */
function commandDecisions(
  params: CommandExecutionRequestApprovalParams,
): CommandExecutionApprovalDecision[] {
  if (params.availableDecisions && params.availableDecisions.length > 0)
    return params.availableDecisions
  if (params.additionalPermissions) return ['accept', 'cancel']
  const decisions: CommandExecutionApprovalDecision[] = ['accept', 'acceptForSession']
  if (params.proposedExecpolicyAmendment?.length) {
    decisions.push({
      acceptWithExecpolicyAmendment: { execpolicy_amendment: params.proposedExecpolicyAmendment },
    })
  }
  for (const amendment of params.proposedNetworkPolicyAmendments ?? []) {
    decisions.push({ applyNetworkPolicyAmendment: { network_policy_amendment: amendment } })
  }
  return [...decisions, 'decline', 'cancel']
}

export function commandApproval(
  params: CommandExecutionRequestApprovalParams,
  mapper: ThreadMapper,
  ctx: MapperContext,
): Approval {
  if (params.kind === 'writeStdin' || params.kind === 'humanCommand') {
    return checkpointApproval(params, mapper, ctx, params.kind)
  }
  const out = output()
  const network = params.networkApprovalContext
  const facts = params.command
    ? commandFacts(params.command, params.cwd ?? '', params.commandActions)
    : null
  const content = [
    ...(network
      ? [{ type: 'markdown' as const, markdown: t('codex.approval.networkHost', network) }]
      : []),
    ...permissionsText(params.additionalPermissions),
  ]
  const started = findActiveToolEntryId(ctx, params.itemId) !== null
  const entryId = mapper.tool(ctx, out, params.itemId, {
    ...(started
      ? {}
      : {
          title: network
            ? t('codex.approval.networkTitle', network)
            : (facts?.title ?? t('codex.tool.runCommand')),
          toolKind: facts?.toolKind ?? 'execute',
          status: 'pending',
          locations: facts?.locations ?? [],
          ...(facts?.rawInput !== undefined ? { rawInput: facts.rawInput } : {}),
        }),
    ...(content.length > 0 ? { content } : {}),
    ...(params.reason ? { description: params.reason } : {}),
  })
  const unsafe = unsafeSessionCommand(params.command)
  const choices = commandDecisions(params)
    .map((decision, index) => commandOption(decision, index, unsafe))
    .filter((choice) => choice !== null)
  const options = ordered(choices.map((choice) => choice.option))
  const shell =
    ctx.platform === 'win32' && !/^(?:\/bin\/)?(?:bash|zsh|sh)\b/.test(params.command ?? '')
      ? ('powershell' as const)
      : undefined
  return {
    request: {
      toolCallId: params.itemId,
      toolEntryId: entryId,
      output: out,
      options,
      subject: commandSubject(params),
      ...(shell ? { shell } : {}),
    },
    respond: (answer) => {
      const chosen =
        answer === 'cancelled'
          ? null
          : choices.find((choice) => choice.option.id === answer.optionId)
      return { decision: chosen?.decision ?? 'cancel' }
    },
  }
}

/**
 * Huli: a request about a command that is not the command's own first approval: input Codex wants
 * to type into a command that runs already, or a checkpoint that asks the user again. Each is a card
 * of its own beside the command's row, which it would otherwise look like approving again.
 */
function checkpointApproval(
  params: CommandExecutionRequestApprovalParams,
  mapper: ThreadMapper,
  ctx: MapperContext,
  kind: 'writeStdin' | 'humanCommand',
): Approval {
  const out = output()
  const callId = `${params.itemId}:${kind}:${params.approvalId ?? params.turnId}`
  const command = ctx.thread.byId[`t:${params.itemId}`]
  const running = command?.kind === 'tool' ? (command.rawInput ?? command.title) : null
  const facts = params.command
    ? commandFacts(params.command, params.cwd ?? '', params.commandActions)
    : null
  const shown = facts?.rawInput ?? running
  const entryId = mapper.tool(ctx, out, callId, {
    ...(kind === 'writeStdin'
      ? {
          title: t('codex.approval.stdinTitle'),
          toolKind: 'other',
          ...(shown ? { content: [{ type: 'markdown', markdown: fenced(shown) }] } : {}),
        }
      : {
          title: facts?.title ?? t('codex.tool.runCommand'),
          toolKind: facts?.toolKind ?? 'execute',
          locations: facts?.locations ?? [],
          ...(facts?.rawInput !== undefined ? { rawInput: facts.rawInput } : {}),
        }),
    status: 'pending',
    description: params.reason || t(`codex.approval.${kind}Reason`),
  })
  const choices = commandDecisions(params)
    .filter((decision) => decision === 'accept' || decision === 'decline' || decision === 'cancel')
    .map((decision, index) => commandOption(decision, index, true))
    .filter((choice) => choice !== null)
  const options = ordered(choices.map((choice) => choice.option))
  const subject: RiskSubject = kind === 'writeStdin' ? { kind: 'input' } : commandSubject(params)
  return {
    request: { toolCallId: callId, toolEntryId: entryId, output: out, options, subject },
    respond: (answer) => {
      const chosen =
        answer === 'cancelled'
          ? null
          : choices.find((choice) => choice.option.id === answer.optionId)
      return { decision: chosen?.decision ?? 'cancel' }
    },
    settled: (answer) => {
      const chosen =
        answer !== 'cancelled' && 'optionId' in answer
          ? choices.find((choice) => choice.option.id === answer.optionId)
          : undefined
      return chosen?.decision === 'accept' ? 'completed' : 'cancelled'
    },
  }
}

export function fileChangeApproval(
  params: FileChangeRequestApprovalParams,
  mapper: ThreadMapper,
  ctx: MapperContext,
): Approval {
  const out = output()
  const started = findActiveToolEntryId(ctx, params.itemId) !== null
  const entryId = mapper.tool(ctx, out, params.itemId, {
    ...(started ? {} : { title: t('codex.tool.editFiles'), toolKind: 'edit', status: 'pending' }),
    ...(params.reason ? { description: params.reason } : {}),
  })
  const options: Option[] = ordered([
    { id: 'allow_once', name: t('codex.approval.allowEdit'), kind: 'allow_once' },
    { id: 'allow_for_session', name: t('codex.approval.allowSession'), kind: 'allow_always' },
    { id: 'decline', name: t('codex.approval.decline'), kind: 'reject_once' },
    { id: 'cancel', name: t('codex.approval.cancel'), kind: 'reject_once' },
  ])
  const decisions: Record<string, string> = {
    allow_once: 'accept',
    allow_for_session: 'acceptForSession',
    decline: 'decline',
    cancel: 'cancel',
  }
  // Write access to a folder for the rest of the session is wider than the edit it comes with.
  const grant: RiskSubject | null = params.grantRoot
    ? { kind: 'grant', network: false, reads: [], writes: [params.grantRoot] }
    : null
  return {
    request: {
      toolCallId: params.itemId,
      toolEntryId: entryId,
      output: out,
      options,
      ...(grant ? { subject: grant } : {}),
    },
    respond: (answer) => ({
      decision: answer === 'cancelled' ? 'cancel' : (decisions[answer.optionId] ?? 'cancel'),
    }),
  }
}

export function permissionsApproval(
  params: PermissionsRequestApprovalParams,
  mapper: ThreadMapper,
  ctx: MapperContext,
): Approval {
  const out = output()
  const entryId = mapper.tool(ctx, out, params.itemId, {
    title: t('codex.approval.permissionsTitle'),
    // Never an edit or a command, so a routine's scope never answers it.
    toolKind: 'other',
    status: 'pending',
    content: permissionsText(params.permissions),
    ...(params.reason ? { description: params.reason } : {}),
  })
  const options: Option[] = [
    { id: 'allow_permissions_turn', name: t('codex.approval.allowTurn'), kind: 'allow_once' },
    {
      id: 'allow_permissions_session',
      name: t('codex.approval.allowSession'),
      kind: 'allow_always',
    },
    { id: 'reject_permissions', name: t('codex.approval.decline'), kind: 'reject_once' },
  ]
  return {
    request: {
      toolCallId: params.itemId,
      toolEntryId: entryId,
      output: out,
      options,
      subject: grantSubject(params.permissions),
    },
    respond: (answer) => {
      const id = answer === 'cancelled' ? 'reject_permissions' : answer.optionId
      if (id === 'allow_permissions_turn') return { permissions: params.permissions, scope: 'turn' }
      if (id === 'allow_permissions_session') {
        return { permissions: params.permissions, scope: 'session' }
      }
      return { permissions: {}, scope: 'turn' }
    },
  }
}

/** What Something else answers, so Codex stops to read the user's own words. */
export const ANSWER_IN_REPLY =
  'The user will answer this question in their own words in their next message. Stop here and wait for it.'

/**
 * The questions of one ask as a question card, each with its choices and, where Codex lets the
 * user write an answer or offers no choices, a field for it. The options are the first question's
 * choices and Something else, for a client that sends only an option id. Null without a question.
 */
export function userInputApproval(
  params: ToolRequestUserInputParams,
  mapper: ThreadMapper,
  ctx: MapperContext,
): Approval | null {
  const asked = params.questions
  const first = asked[0]
  if (!first) return null
  const out = output()
  const entryId = mapper.tool(ctx, out, params.itemId, {
    title: first.header || first.question,
    toolKind: 'other',
    status: 'pending',
    question: first.question || first.header,
  })
  const questions: PendingQuestion[] = asked.map((question) => {
    const choices = question.options ?? []
    return {
      header: question.header,
      question: question.question,
      multiSelect: false,
      options: choices.map((choice) => ({
        label: choice.label,
        ...(choice.description ? { description: choice.description } : {}),
      })),
      allowsText: question.isOther || choices.length === 0,
      secret: question.isSecret,
    }
  })
  const choices = first.options ?? []
  const options: Option[] = [
    ...choices.map((choice, index) => ({
      id: `answer:${index}`,
      name: choice.label,
      kind: 'allow_once' as const,
      ...(choice.description ? { description: choice.description } : {}),
    })),
    { id: 'other', name: t('question.other'), kind: 'reject_once' },
  ]
  return {
    request: { toolCallId: params.itemId, toolEntryId: entryId, output: out, options, questions },
    respond: (answer) => {
      if (answer === 'cancelled') return { answers: {} }
      const id = answer.optionId
      const choice = id.startsWith('answer:') ? choices[Number(id.slice('answer:'.length))] : null
      const text = choice ? choice.label : id === 'other' ? ANSWER_IN_REPLY : null
      return text === null ? { answers: {} } : { answers: { [first.id]: { answers: [text] } } }
    },
    answerQuestions: (answers) => {
      const given: Record<string, { answers: string[] }> = {}
      for (const answer of answers) {
        const question = asked[answer.question]
        const pending = questions[answer.question]
        if (!question || !pending) continue
        const words = answerWords(pending, answer)
        if (words.length > 0) given[question.id] = { answers: words }
      }
      return { answers: given }
    },
    // Codex sends no item/completed for requestUserInput; settle the entry once answered or skipped.
    settled: (answer) => (answer === 'cancelled' ? 'cancelled' : 'completed'),
  }
}

/** A question Codex asks without waiting, and the message that answers it. */
export interface AsyncApproval {
  request: PermissionRequest
  /** The reply to send for the user's answer; null when nothing was answered. */
  reply(answer: PermissionAnswer): string | null
}

/**
 * The questions of `request_user_input_async` as a question card that outlasts the turn, since
 * Codex waits for nothing: the user may write an answer to any of them.
 */
export function asyncQuestionApproval(
  item: AsyncQuestionItem,
  mapper: ThreadMapper,
  ctx: MapperContext,
): AsyncApproval {
  const asked = item.questions
  const first = asked[0]!
  const out = output()
  const entryId = mapper.tool(ctx, out, item.id, {
    title: first.title,
    toolKind: 'other',
    status: 'completed',
    question: first.title,
  })
  const questions: PendingQuestion[] = asked.map((question) => ({
    header: '',
    question: question.title,
    multiSelect: false,
    options: (question.options ?? []).map((label) => ({ label })),
    allowsText: true,
    secret: false,
  }))
  const choices = first.options ?? []
  const options: Option[] = [
    ...choices.map((label, index) => ({
      id: `answer:${index}`,
      name: label,
      kind: 'allow_once' as const,
    })),
    { id: 'other', name: t('question.other'), kind: 'reject_once' },
  ]
  return {
    request: {
      toolCallId: item.id,
      toolEntryId: entryId,
      output: out,
      options,
      questions,
      nonBlocking: true,
    },
    reply: (answer) => {
      if (answer === 'cancelled' || 'unsupported' in answer) return null
      const given: QuestionReply[] = []
      if ('answers' in answer) {
        for (const picked of answer.answers) {
          const question = questions[picked.question]
          const words = question ? answerWords(question, picked) : []
          if (question && words.length > 0) {
            given.push({
              itemId: item.id,
              index: picked.question,
              question: question.question,
              answer: words.join(', '),
            })
          }
        }
      } else if ('optionId' in answer && answer.optionId.startsWith('answer:')) {
        const label = choices[Number(answer.optionId.slice('answer:'.length))]
        if (label !== undefined) {
          given.push({ itemId: item.id, index: 0, question: first.title, answer: label })
        }
      }
      return given.length > 0 ? replyText(given) : null
    },
  }
}

/** The status an MCP server's request leaves its entry in; Codex reports no page as done. */
function elicitationStatus(answer: PermissionAnswer): ToolEntry['status'] {
  return answer === 'cancelled' || 'unsupported' in answer ? 'cancelled' : 'completed'
}

const APPROVAL_KIND_KEY = 'codex_approval_kind'
const APPROVAL_KIND_MCP_TOOL_CALL = 'mcp_tool_call'
const REQUIRES_USER_INPUT_KEY = 'codex_requires_user_input'
const PERSIST_KEY = 'persist'
const PERSIST_SESSION = 'session'
const PERSIST_ALWAYS = 'always'
const TOOL_NAME_KEY = 'tool_name'
const TOOL_TITLE_KEY = 'tool_title'
const CANCELLATION_REASON_KEY = 'codex_approval_cancellation_reason'

function elicitationMetaObject(
  meta: JsonValue | null | undefined,
): Record<string, JsonValue> | null {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return null
  return meta as Record<string, JsonValue>
}

function supportsPersistMode(
  meta: Record<string, JsonValue> | null,
  expected: typeof PERSIST_SESSION | typeof PERSIST_ALWAYS,
): boolean {
  const persist = meta?.[PERSIST_KEY]
  if (typeof persist === 'string') return persist === expected
  if (Array.isArray(persist)) return persist.some((value) => value === expected)
  return false
}

/**
 * Whether an `mcpServer/elicitation/request` is Codex's MCP tool-call approval envelope
 * (`_meta.codex_approval_kind === 'mcp_tool_call'` with an empty form schema and no explicit
 * user-input requirement), rather than an interactive MCP form or OAuth URL elicitation.
 */
export function isMcpToolCallApproval(params: McpServerElicitationRequestParams): boolean {
  if (params.mode === 'url' || params.mode === 'openai/userVerification') return false
  if (!isEmptySchema(params.requestedSchema)) return false
  const meta = elicitationMetaObject(params._meta)
  if (!meta) return false
  if (meta[APPROVAL_KIND_KEY] !== APPROVAL_KIND_MCP_TOOL_CALL) return false
  return meta[REQUIRES_USER_INPUT_KEY] !== true
}

/**
 * An MCP server's request: a form to fill in, a page to open, or a message to confirm. Null for a
 * form Kettu cannot show, and for a page that is not a web page, which are declined unasked.
 */
export interface ElicitationApprovalOptions {
  /**
   * Whether Codex can persist an `allow_always` approval for this server (requires the server to be
   * configured in `config.toml` or an enabled plugin; dynamically thread-injected MCP servers such
   * as `kettu` only support session-scoped persistence).
   */
  allowAlways?: boolean
}

export function elicitationApproval(
  params: McpServerElicitationRequestParams,
  requestId: RequestId,
  mapper: ThreadMapper,
  ctx: MapperContext,
  approvalOptions?: ElicitationApprovalOptions,
): Approval | null {
  const server = params.serverName
  const toolCallId = `elicitation:${String(requestId)}`
  if (params.mode === 'url') {
    if (!isWebUrl(params.url)) return null
    const out = output()
    const entryId = mapper.tool(ctx, out, toolCallId, {
      title: t('elicitation.urlTitle', { server }),
      toolKind: 'other',
      status: 'pending',
      content: params.message ? [{ type: 'markdown', markdown: params.message }] : [],
      elicitation: { server, kind: 'url', url: params.url },
    })
    const options: Option[] = [
      { id: 'accept', name: t('elicitation.open'), kind: 'allow_once' },
      { id: 'decline', name: t('elicitation.decline'), kind: 'reject_once' },
    ]
    return {
      request: {
        toolCallId,
        toolEntryId: entryId,
        output: out,
        options,
        elicitation: { kind: 'url', server, message: params.message, url: params.url },
      },
      // Opening the page is the user's; the answer only says they agreed to.
      respond: (answer) => ({
        action:
          answer === 'cancelled' ? 'cancel' : answer.optionId === 'accept' ? 'accept' : 'decline',
        content: null,
        _meta: null,
      }),
      settled: elicitationStatus,
    }
  }
  if (params.mode !== 'openai/userVerification' && !isEmptySchema(params.requestedSchema)) {
    const fields = formFields(params.requestedSchema)
    if (!fields) return null
    const out = output()
    const entryId = mapper.tool(ctx, out, toolCallId, {
      title: t('elicitation.formTitle', { server }),
      toolKind: 'other',
      status: 'pending',
      content: params.message ? [{ type: 'markdown', markdown: params.message }] : [],
      elicitation: { server, kind: 'form' },
    })
    const options: Option[] = [
      { id: 'accept', name: t('elicitation.submit'), kind: 'allow_once' },
      { id: 'decline', name: t('elicitation.decline'), kind: 'reject_once' },
    ]
    return {
      request: {
        toolCallId,
        toolEntryId: entryId,
        output: out,
        options,
        elicitation: { kind: 'form', server, message: params.message, fields },
      },
      // The host takes a form's submission only with its values, so an option declines.
      respond: (answer) => ({
        action: answer !== 'cancelled' && answer.optionId === 'decline' ? 'decline' : 'cancel',
        content: null,
        _meta: null,
      }),
      answerForm: (values) => ({ action: 'accept', content: values, _meta: null }),
      settled: elicitationStatus,
    }
  }
  const message = params.mode === 'openai/userVerification' ? params.description : params.message
  const meta = elicitationMetaObject(params._meta)
  const mcpToolApproval = isMcpToolCallApproval(params)
  const toolName =
    typeof meta?.[TOOL_NAME_KEY] === 'string' && meta[TOOL_NAME_KEY].trim() !== ''
      ? meta[TOOL_NAME_KEY].trim()
      : typeof meta?.[TOOL_TITLE_KEY] === 'string' && meta[TOOL_TITLE_KEY].trim() !== ''
        ? meta[TOOL_TITLE_KEY].trim()
        : null
  const allowSession = supportsPersistMode(meta, PERSIST_SESSION)
  const allowAlways =
    (approvalOptions?.allowAlways ?? true) && supportsPersistMode(meta, PERSIST_ALWAYS)
  const out = output()
  const entryId = mapper.tool(ctx, out, toolCallId, {
    title:
      mcpToolApproval && toolName
        ? t('codex.approval.mcpToolTitle', { server, tool: toolName })
        : t('codex.approval.elicitationTitle', { server }),
    toolKind: 'other',
    status: 'pending',
    content: message ? [{ type: 'markdown', markdown: message }] : [],
  })
  // An MCP cancel dismisses the request without stopping the turn, so it is not ranked as a stop.
  const options: Option[] = ordered([
    {
      id: 'allow_once',
      name: mcpToolApproval ? t('codex.approval.allowOnce') : t('codex.approval.accept'),
      kind: 'allow_once',
    },
    ...(allowSession
      ? [
          {
            id: 'allow_session',
            name: t('codex.approval.allowSession'),
            kind: 'allow_always' as const,
          },
        ]
      : []),
    ...(allowAlways
      ? [
          {
            id: 'allow_always',
            name: t('codex.approval.allowAlways'),
            kind: 'allow_always' as const,
          },
        ]
      : []),
    { id: 'decline', name: t('codex.approval.decline'), kind: 'reject_once' },
    { id: 'dismiss', name: t('codex.approval.dismiss'), kind: 'reject_once' },
  ])
  const mcpRawInput =
    meta && 'tool_arguments' in meta
      ? meta.tool_arguments
      : meta && 'arguments' in meta
        ? meta.arguments
        : undefined
  return {
    request: {
      toolCallId,
      toolEntryId: entryId,
      output: out,
      options,
      subject: { kind: 'mcp', server, tool: 'confirm' },
      ...(mcpToolApproval && toolName
        ? {
            mcpTool: {
              server,
              tool: toolName,
              ...(mcpRawInput !== undefined ? { rawInput: mcpRawInput } : {}),
            },
          }
        : {}),
    },
    respond: (answer) => {
      if (answer === 'cancelled') {
        return {
          action: 'cancel',
          content: null,
          _meta: mcpToolApproval ? { [CANCELLATION_REASON_KEY]: 'interrupted' } : null,
        }
      }
      if (answer.optionId === 'allow_once') {
        return { action: 'accept', content: {}, _meta: null }
      }
      if (answer.optionId === 'allow_session') {
        return { action: 'accept', content: {}, _meta: { [PERSIST_KEY]: PERSIST_SESSION } }
      }
      if (answer.optionId === 'allow_always') {
        return { action: 'accept', content: {}, _meta: { [PERSIST_KEY]: PERSIST_ALWAYS } }
      }
      if (answer.optionId === 'decline') {
        return { action: 'decline', content: null, _meta: null }
      }
      return {
        action: 'cancel',
        content: null,
        _meta: mcpToolApproval ? { [CANCELLATION_REASON_KEY]: 'user' } : null,
      }
    },
    settled: elicitationStatus,
  }
}

function isEmptySchema(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return true
  const properties = (schema as { properties?: unknown }).properties
  return (
    typeof properties !== 'object' || properties === null || Object.keys(properties).length === 0
  )
}

/** What a request for a session Kettu does not have gets: never an approval. */
export function refusal(method: string): unknown {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { decision: 'decline' }
    case 'item/permissions/requestApproval':
      return { permissions: {}, scope: 'turn' }
    case 'item/tool/requestUserInput':
      return { answers: {} }
    case 'mcpServer/elicitation/request':
      return { action: 'decline', content: null, _meta: null }
    default:
      return null
  }
}
