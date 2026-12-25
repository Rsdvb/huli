// Hand-written guards for every request on the agent host port. A validator returns a fresh
// params object with only the known fields, or throws `invalid_params` before anything runs.

import {
  SYNC_ID,
  SYNC_MAX_CHANGES,
  SYNC_MAX_SNIPPETS,
  SYNC_NAME_CHARS,
  SYNC_PATH_CHARS,
  SYNC_SNIPPET_BODY_CHARS,
  SYNC_SNIPPET_TITLE_CHARS,
  type SyncChange,
  type SyncSnippet,
} from '@shared/agent-sync'
import { IMAGE_CLEAR_DAYS } from '@shared/data-usage'
import { GITHUB_ISSUE_URL, githubReferenceOf } from '@shared/git'
import type { Platform } from '@shared/platform'
import { BIN_KEY_CHARS, MAX_BIN_KEYS, parseBinKey } from '@shared/recycle-bin'
import { MAX_SECRET_FIELDS, MAX_SECRET_VALUE, SECRET_NAME } from '@shared/secret-request'
import { invalidParams } from './errors'
import { networkValidators } from './node-proxy/validate'
import { nodeRuntimeValidators } from './node-runtime/validate'
import { isAbsolutePath } from './paths'
import { folderValidators } from './session-folders'
import { moveValidators } from './session-move/validate'
import {
  ID_CHARS,
  TEXT_CHARS,
  URL_CHARS,
  absolutePath,
  agentId,
  count,
  fields,
  flag,
  isRecord,
  none,
  optionalString,
  sessionId,
  string,
  type Fields,
} from './validate/fields'
import { baseRef } from './validate/git'
import { configValues } from './validate/sessions'
import { agentsValidators } from './validate/methods/agents'
import { artifactsValidators } from './validate/methods/artifacts'
import { botsValidators } from './validate/methods/bots'
import { computerValidators } from './validate/methods/computer'
import { libraryValidators } from './validate/methods/library'
import { marketValidators } from './validate/methods/market'
import { projectsValidators } from './validate/methods/projects'
import { remindersValidators } from './validate/methods/reminders'
import { sessionsValidators } from './validate/methods/sessions'
import { tasksValidators } from './validate/methods/tasks'
import type { Validators } from './validate/methods/types'

const SYNC_PREVIEW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HISTORY_COPY_SESSIONS = 20_000
const HISTORY_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const HISTORY_PLAN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Huli: the recycle bin's keys of a request, each naming a kind, once each. */
function binKeys(o: Fields): string[] {
  const keys = o.keys
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_BIN_KEYS) {
    throw invalidParams(`keys must be an array of 1 to ${MAX_BIN_KEYS} recycle bin keys`)
  }
  return [
    ...new Set(
      keys.map((key: unknown, index) => {
        if (
          typeof key !== 'string' ||
          key.length > BIN_KEY_CHARS ||
          key.includes('\0') ||
          parseBinKey(key) === null
        ) {
          throw invalidParams(`keys[${index}] must be a recycle bin key`)
        }
        return key
      }),
    ),
  ]
}

function syncPlace(o: Fields, key: string, platform: Platform): string {
  const value = string(o, key, SYNC_PATH_CHARS)
  if (value.includes('\0') || !isAbsolutePath(value, platform)) {
    throw invalidParams(`${key} must be an absolute path`)
  }
  return value
}

function syncName(o: Fields, key: string): string {
  const value = string(o, key, SYNC_NAME_CHARS)
  if (/\p{Cc}/u.test(value)) throw invalidParams(`${key} must be on one line`)
  return value
}

function syncSkill(o: Fields): string {
  const value = syncName(o, 'skill')
  if (value === '.' || value === '..' || /[\\/:*?"<>|]/.test(value) || value.startsWith('.')) {
    throw invalidParams('skill must be the name of one folder')
  }
  return value
}

function syncSnippetIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > SYNC_MAX_SNIPPETS) {
    throw invalidParams(`snippetIds must be a list of at most ${SYNC_MAX_SNIPPETS}`)
  }
  const ids = value.map((id) => {
    if (typeof id !== 'string' || !SYNC_ID.test(id)) throw invalidParams('a snippet id is not one')
    return id
  })
  return [...new Set(ids)]
}

function syncChanges(value: unknown, platform: Platform): SyncChange[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > SYNC_MAX_CHANGES) {
    throw invalidParams(`changes must be a list of 1 to ${SYNC_MAX_CHANGES}`)
  }
  return value.map((item): SyncChange => {
    const o = fields(item)
    switch (o.kind) {
      case 'mcp-add':
        return {
          kind: 'mcp-add',
          server: syncName(o, 'server'),
          from: syncPlace(o, 'from', platform),
          to: syncPlace(o, 'to', platform),
        }
      case 'mcp-remove':
        return {
          kind: 'mcp-remove',
          server: syncName(o, 'server'),
          place: syncPlace(o, 'place', platform),
        }
      case 'skill-copy':
        return {
          kind: 'skill-copy',
          skill: syncSkill(o),
          from: syncPlace(o, 'from', platform),
          to: syncPlace(o, 'to', platform),
        }
      case 'instructions':
        return {
          kind: 'instructions',
          place: syncPlace(o, 'place', platform),
          snippetIds: syncSnippetIds(o.snippetIds),
        }
      default:
        throw invalidParams('kind must be mcp-add, mcp-remove, skill-copy or instructions')
    }
  })
}

function syncSnippets(value: unknown): SyncSnippet[] {
  if (!Array.isArray(value) || value.length > SYNC_MAX_SNIPPETS) {
    throw invalidParams(`snippets must be a list of at most ${SYNC_MAX_SNIPPETS}`)
  }
  const seen = new Set<string>()
  return value.map((item) => {
    const o = fields(item)
    const id = string(o, 'id', 64)
    if (!SYNC_ID.test(id) || seen.has(id)) throw invalidParams('a snippet id is not one, or twice')
    seen.add(id)
    const title = o.title
    const body = o.body
    if (typeof title !== 'string' || title.length > SYNC_SNIPPET_TITLE_CHARS) {
      throw invalidParams(`title must be at most ${SYNC_SNIPPET_TITLE_CHARS} characters`)
    }
    if (typeof body !== 'string' || body.length > SYNC_SNIPPET_BODY_CHARS) {
      throw invalidParams(`body must be at most ${SYNC_SNIPPET_BODY_CHARS} characters`)
    }
    return { id, title, body }
  })
}

function historyFolder(o: Fields, key: string, platform: Platform): string {
  const value = absolutePath(o, key, platform)
  if (value.split(/[\\/]/).includes('..')) throw invalidParams(`${key} must not contain ..`)
  if (platform === 'win32' && /^[\\/]{2}[.?][\\/]/.test(value)) {
    throw invalidParams(`${key} must be a folder, not a device path`)
  }
  return value
}

export function createValidators(platform: Platform): Validators {
  return {
    ...agentsValidators(platform),
    ...marketValidators(platform),
    ...libraryValidators(platform),
    ...botsValidators(platform),
    ...remindersValidators,
    ...projectsValidators(platform),
    ...sessionsValidators(platform),
    ...computerValidators(),
    ...tasksValidators(platform),
    ...artifactsValidators(platform),
    // Huli: standalone methods outside upstream area groups
    'sync.read': none,
    'sync.preview': (params) => ({ changes: syncChanges(fields(params).changes, platform) }),
    'sync.apply': (params) => {
      const previewId = string(fields(params), 'previewId', 64)
      if (!SYNC_PREVIEW_ID.test(previewId)) throw invalidParams('previewId is not a preview')
      return { previewId }
    },
    'sync.saveSnippets': (params) => ({ snippets: syncSnippets(fields(params).snippets) }),
    'theme.answerChange': (params) => {
      const o = fields(params)
      if (o.decision !== 'apply' && o.decision !== 'keep') {
        throw invalidParams('decision must be apply or keep')
      }
      return {
        sessionId: sessionId(o),
        entryId: string(o, 'entryId', ID_CHARS),
        decision: o.decision,
      }
    },
    'theme.undoChange': (params) => {
      const o = fields(params)
      return { sessionId: sessionId(o), entryId: string(o, 'entryId', ID_CHARS) }
    },
    'secrets.answer': (params) => {
      const o = fields(params)
      if (o.decision !== 'provide' && o.decision !== 'decline') {
        throw invalidParams('decision must be provide or decline')
      }
      const values: Record<string, string> = {}
      if (o.values !== undefined) {
        if (!isRecord(o.values)) throw invalidParams('values must be an object')
        const entries = Object.entries(o.values)
        if (entries.length > MAX_SECRET_FIELDS) throw invalidParams('values lists too many fields')
        for (const [name, value] of entries) {
          if (!SECRET_NAME.test(name)) {
            throw invalidParams('values names a field that is no variable')
          }
          if (typeof value !== 'string' || value.length > MAX_SECRET_VALUE * 2) {
            throw invalidParams(`values.${name} must be a text`)
          }
          values[name] = value
        }
      }
      let useSaved: string[] | undefined
      if (o.useSaved !== undefined) {
        if (
          !Array.isArray(o.useSaved) ||
          o.useSaved.length > MAX_SECRET_FIELDS ||
          !o.useSaved.every((name) => typeof name === 'string' && SECRET_NAME.test(name))
        ) {
          throw invalidParams('useSaved must list field names')
        }
        useSaved = o.useSaved as string[]
      }
      if (o.save !== undefined && typeof o.save !== 'boolean') {
        throw invalidParams('save must be true or false')
      }
      return {
        sessionId: sessionId(o),
        entryId: string(o, 'entryId', ID_CHARS),
        decision: o.decision,
        ...(o.decision === 'provide' ? { values } : {}),
        ...(useSaved && o.decision === 'provide' ? { useSaved } : {}),
        ...(o.save === true && o.decision === 'provide' ? { save: true } : {}),
      }
    },
    'sandbox.containerStatus': none,
    'sandbox.pullImage': none,
    'sandbox.removeImage': none,
    'webReader.status': none,
    'webReader.install': none,
    'webReader.cancel': none,
    'webReader.remove': none,
    'bin.list': none,
    'bin.restore': (params) => {
      const o = fields(params)
      const project = o.project
      if (project !== undefined && project !== 'restore' && project !== 'noProject') {
        throw invalidParams('project must be restore or noProject')
      }
      return { keys: binKeys(o), ...(project === undefined ? {} : { project }) }
    },
    'bin.purge': (params) => ({ keys: binKeys(fields(params)) }),
    'bin.empty': none,
    'github.issues': (params) => {
      const o = fields(params)
      if (o.filter !== 'mine' && o.filter !== 'all') {
        throw invalidParams('filter must be mine or all')
      }
      return { projectPath: absolutePath(o, 'projectPath', platform), filter: o.filter }
    },
    'github.startIssue': (params) => {
      const o = fields(params)
      const url = string(o, 'url', URL_CHARS)
      if (!GITHUB_ISSUE_URL.test(url) || githubReferenceOf(url)?.kind !== 'issue') {
        throw invalidParams('url is not a GitHub issue')
      }
      const options = o.options === undefined ? undefined : configValues(o.options)
      let worktree: { base: string } | undefined
      if (o.worktree !== undefined) worktree = { base: baseRef(fields(o.worktree), 'base') }
      return {
        projectPath: absolutePath(o, 'projectPath', platform),
        url,
        agentId: agentId(o),
        ...(options === undefined ? {} : { options }),
        ...(worktree === undefined ? {} : { worktree }),
      }
    },
    'storage.usage': none,
    'storage.clearImages': (params) => {
      const o = fields(params)
      if (o.scope !== 'archived' && o.scope !== 'older') {
        throw invalidParams('scope must be archived or older')
      }
      const days = count(o, 'days')
      if (!(IMAGE_CLEAR_DAYS as readonly number[]).includes(days)) {
        throw invalidParams(`days must be one of ${IMAGE_CLEAR_DAYS.join(', ')}`)
      }
      return { scope: o.scope, days, dryRun: flag(o, 'dryRun') }
    },
    'agentHistory.list': (params) => {
      const o = fields(params)
      const cursor = optionalString(o, 'cursor', TEXT_CHARS)
      if (o.source !== undefined && (o.source !== 'claude-desktop' || o.folder !== undefined)) {
        throw invalidParams('source must be claude-desktop, without a folder')
      }
      return {
        agentId: agentId(o),
        ...(cursor !== undefined ? { cursor } : {}),
        ...(o.folder !== undefined ? { folder: historyFolder(o, 'folder', platform) } : {}),
        ...(o.source !== undefined ? { source: 'claude-desktop' as const } : {}),
      }
    },
    'agentHistory.planCopy': (params) => {
      const o = fields(params)
      const ids = o.sessionIds
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > HISTORY_COPY_SESSIONS) {
        throw invalidParams(`sessionIds must be a list of 1 to ${HISTORY_COPY_SESSIONS} ids`)
      }
      return {
        agentId: agentId(o),
        folder: historyFolder(o, 'folder', platform),
        sessionIds: ids.map((id: unknown) => {
          if (typeof id !== 'string' || !HISTORY_SESSION_ID.test(id)) {
            throw invalidParams('sessionIds must hold session ids')
          }
          return id
        }),
      }
    },
    'agentHistory.copy': (params) => {
      const token = string(fields(params), 'token', ID_CHARS)
      if (!HISTORY_PLAN.test(token)) {
        throw invalidParams('token must be a plan agentHistory.planCopy made')
      }
      return { token }
    },
    ...folderValidators,
    ...networkValidators,
    ...nodeRuntimeValidators,
    ...moveValidators(platform),
  }
}
