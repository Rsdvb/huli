// What the owner's settings say of Claude Code's sub-agents, auto-compact window and prompt cache,
// for the CLI in a VM. Kite sends them with each prompt (`kite/claude`), and the CLI takes them as
// it starts. Nothing but these goes in: the names of the variables are written here, not read.

const efforts = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const word = (value) =>
  typeof value === 'string' && value.length <= 256 && /^[^\s,\p{Cc}]+$/u.test(value)
const whole = (value, least, most) => Number.isInteger(value) && value >= least && value <= most
const isWindow = (value) => whole(value, 100_000, 1_000_000)
const record = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}

/** As `SUBAGENTS_AT_ONCE` in src/shared/claude-subagents.ts, for a Kite that sends nothing. */
const atOnce = 3
const maxModels = 50

/** The settings to give the CLI: `env` for the sub-agents, the rest under its own names. */
export function savingSettings(sent) {
  const given = record(sent)
  const env = {}
  // Null is the user's choice of Claude Code's own limit; anything else unknown is the default.
  if (given.subagentsAtOnce !== null)
    env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS = String(
      whole(given.subagentsAtOnce, 1, 64) ? given.subagentsAtOnce : atOnce,
    )
  if (given.subagentsNest !== true) env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = '1'
  if (word(given.subagentModel)) {
    env.CLAUDE_CODE_SUBAGENT_MODEL = given.subagentModel
    env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE = '1'
  }
  if (efforts.has(given.subagentEffort)) env.CLAUDE_CODE_SUBAGENT_EFFORT = given.subagentEffort
  const models = Object.entries(record(given.modelWindows))
    .filter(([name, size]) => word(name) && isWindow(size))
    .slice(0, maxModels)
    .map(([name, size]) => [name, { autoCompactWindow: size }])
  return {
    ...(isWindow(given.autoCompactWindow) ? { autoCompactWindow: given.autoCompactWindow } : {}),
    ...(models.length ? { modelSettings: Object.fromEntries(models) } : {}),
    ...(given.promptCacheTtl === '5m' || given.promptCacheTtl === '1h'
      ? { promptCacheTtl: given.promptCacheTtl }
      : {}),
    env,
  }
}
