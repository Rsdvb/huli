import type { AgentProcess } from './service'

export interface SessionGrant {
  cage?: boolean
  token: string
  project: string
  sessionId: string
  /** Tool-list revision bumped when this session's exposed tools change (e.g. step binding). */
  toolsRevision: number
  /** Reaches Kettu's own server too, not only the library's: Kettu's server is on for its agent. */
  own: boolean
  /** Whether the agent process has made at least one authenticated HTTP request to `/mcp`. */
  connected: boolean
  /** Lists the core tools and the gateway to the rest, for an agent that drops tools. */
  gateway: boolean
  /** Lists all but the tiered groups and a gateway to those, for an agent that declares all. */
  tiered: boolean
  /** Its agent loads Kettu's skills, which say what the server's instructions would. */
  skills: boolean
  /** Lists the next-message tool, for an agent that suggests by it. */
  suggests: boolean
  /** Lists Kettu's `set_plan` tool; false for agents that update plans via a built-in tool. */
  plan: boolean
  /** Projects tool inputSchemas to Gemini FunctionDeclaration format on `tools/list`. */
  geminiSchema: boolean
  /** The library servers handed to the session, which the token reaches, by id. */
  servers: Set<string>
  /** Those of them behind the gateway rather than declared, for an agent that drops tools. */
  gated: Set<string>
  /**
   * 首次 attach 时会话可见的记忆是否为空；整个授权期间不再重算，避免工具列表在会话中途变化
   * 而让预先加载的工具块失去 prompt cache。
   */
  memoryEmpty?: Promise<boolean>
}

/** A token for one agent process and folder, whose calls name their session in `_meta`. */
export interface FolderGrant {
  token: string
  project: string
  /** 规范化后的目录键，用于 `folders` 索引定位与清理。 */
  folderKey: string
  process: AgentProcess
  /** The sessions in memory that attached through it. */
  sessions: Set<string>
  /** 当前目录授权内活跃会话的工作流工具暴露形态（普通/步骤/混合）。 */
  workflowExposure: 'ordinary' | 'step' | 'mixed'
  /** 目录工具列表修订号；步骤会话加入或离开导致工具集合变化时递增。 */
  toolsRevision: number
  own: boolean
  connected: boolean
  gateway: boolean
  tiered: boolean
  skills: boolean
  suggests: boolean
  plan: boolean
  geminiSchema: boolean
  servers: Set<string>
  gated: Set<string>
}
