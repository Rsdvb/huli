// How much the session tools take and give.

export const TITLE_CHARS = 120

export const TEXT_CHARS = 100_000

export const LIST_LIMIT = 200

export const LIST_DEFAULT = 50

export const QUERY_CHARS = 200

export const ID_CHARS = 200

export const OPTION_CHARS = 200

export const HOST_CHARS = 200

export const PROJECT_CHARS = 1024

export const LAST_REPLY_BYTES = 8 * 1024

export const MAX_REPLY_LIMIT = 32 * 1024

export const HISTORY_LIMIT = 20

export const HISTORY_DEFAULT = 5

/** One turn, and one page, of the history tool at most. */
export const HISTORY_TURN_BYTES = 24 * 1024

export const HISTORY_PAGE_BYTES = 64 * 1024

/**
 * Huli: why a started session may not start one, worded for the user it should tell, with the
 * ways out, so no agent reports the tool as broken or unavailable.
 */
export const SUB_SESSION_START_REFUSAL =
  'You are a sub-session another session started, and a started session cannot start sessions ' +
  '(max depth is 1). Tell the user exactly this, not that a tool is unavailable: they can make ' +
  "you independent from your session's menu (Make independent; in Chinese 单独拉出来), after " +
  'which you can start sessions, or ask your parent session to start it; your reply reaches the ' +
  'parent when your turn ends.'

/** Caps idle child summaries returned when hitting the unarchived child limit. */
export const MAX_IDLE_CHILD_SUMMARIES = 20

export const CROSS_PROJECT_ARTIFACT_HINT =
  ' Note: artifacts are scoped to their project, so the new session cannot see artifacts from your current project; pass any needed paths or content directly.'

export const CROSS_HOST_ARTIFACT_HINT =
  ' Note: artifacts are scoped to their project and host, so the new session cannot see artifacts from your current project; pass any needed paths or content directly.'

export const MAX_START_REPOSITORIES = 64

export const MAX_BATCH_IDS = 50

// Guards against runaway agent retry loops that repeatedly cold-start a harness after startup
// failures and trigger upstream auth/connection bursts.
export const START_FAILURE_WINDOW_MS = 2 * 60 * 1000

export const START_FAILURE_THRESHOLD = 3

export const START_FAILURE_COOLDOWN_MS = 60 * 1000

export const MAX_START_FAILURE_ENTRIES = 256
