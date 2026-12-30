// What a Claude Code agent's sub-agents may use, as the computer's settings keep it by agent: how
// many run at once, whether they start more of their own, and the model and effort they run at.

import { useState } from 'react'
import type { ClaudeCompactRow } from '@shared/agent-host'
import { KNOWN_CLAUDE_MODELS } from '@shared/agents'
import {
  SUBAGENT_EFFORTS,
  SUBAGENT_MODEL_ALIASES,
  SUBAGENTS_AT_ONCE,
  SUBAGENTS_AT_ONCE_STEPS,
  subagentsAtOnce,
  withoutSubagentDefaults,
  type SubagentEffort,
  type SubagentSettings,
} from '@shared/claude-subagents'
import { CLAUDE_RUN_DEFAULTS, isDefaultClaudeRun } from '@shared/settings'
import type { AgentId } from '@shared/thread'
import { Sheet, type SheetItem } from '../components/Sheet'
import { haptic } from '../ui/haptics'
import { ListGroup, ListRow } from '../ui/ListRow'
import { fail, SwitchRow, useConnected, useHostSettings } from './kit'

const EFFORT_NAMES: Record<SubagentEffort, string> = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
}
const FOLLOW = '由 Claude Code 决定'
const NO_LIMIT = '不另外限制'

const countName = (count: number): string =>
  count === SUBAGENTS_AT_ONCE ? `${count} 个（默认）` : `${count} 个`

export function ClaudeSubagentGroup({
  agentId,
  models,
}: {
  agentId: AgentId
  /** The models Claude Code lists by name. */
  models: readonly ClaudeCompactRow[]
}) {
  const settings = useHostSettings()
  const connected = useConnected()
  const [picker, setPicker] = useState<{ title: string; items: SheetItem[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const runs = settings.value?.general.claudeRuns
  // The computer has not answered yet, or is too old to keep these.
  if (!runs) return null

  const run = { ...CLAUDE_RUN_DEFAULTS, ...runs[agentId] }
  const disabled = !connected || busy
  const save = async (change: SubagentSettings) => {
    const next = { ...runs }
    const changed = withoutSubagentDefaults({ ...run, ...change })
    if (isDefaultClaudeRun(changed)) delete next[agentId]
    else next[agentId] = changed
    setBusy(true)
    try {
      await settings.update({ general: { claudeRuns: next } })
      haptic.success()
    } catch (failure) {
      fail('没能保存', failure)
    } finally {
      setBusy(false)
    }
  }

  const count = subagentsAtOnce(run)
  const steps: number[] = [...SUBAGENTS_AT_ONCE_STEPS]
  if (count !== null && !steps.includes(count)) steps.push(count)
  steps.sort((a, b) => a - b)

  const model = run.subagentModel ?? null
  const listed = [
    ...SUBAGENT_MODEL_ALIASES.map((alias) => ({ id: alias.id, name: `${alias.name}（最新）` })),
    ...models.map((row) => ({ id: row.model, name: row.name ?? row.model })),
  ]
  const nameOf = (id: string): string =>
    listed.find((entry) => entry.id === id)?.name ??
    KNOWN_CLAUDE_MODELS.find((known) => known.id === id)?.name ??
    id
  if (model !== null && !listed.some((entry) => entry.id === model)) {
    listed.push({ id: model, name: nameOf(model) })
  }
  const effort = run.subagentEffort ?? null

  return (
    <>
      <ListGroup
        header="子代理"
        footer="子代理各自消耗额度，同时开得越多，5 小时额度用得越快。选了模型后，所有子代理都用它。改动从下一个会话起生效，隔离对话也跟随 Claude Code 的这份设置。"
      >
        <ListRow
          title="同时最多运行"
          value={count === null ? NO_LIMIT : countName(count)}
          chevron
          disabled={disabled}
          onPress={() =>
            setPicker({
              title: '同时最多运行几个子代理',
              items: [
                ...steps.map((step) => ({
                  key: String(step),
                  label: countName(step),
                  checked: count === step,
                  onPress: () => void save({ subagentsAtOnce: step }),
                })),
                {
                  key: 'none',
                  label: NO_LIMIT,
                  detail: 'Claude Code 自己最多同时开 64 个',
                  checked: count === null,
                  onPress: () => void save({ subagentsAtOnce: null }),
                },
              ],
            })
          }
        />
        <SwitchRow
          title="子代理可以再开子代理"
          value={run.subagentsNest === true}
          disabled={disabled}
          onChange={(on) => void save({ subagentsNest: on })}
        />
        <ListRow
          title="子代理的模型"
          value={model === null ? FOLLOW : nameOf(model)}
          chevron
          disabled={disabled}
          onPress={() =>
            setPicker({
              title: '子代理的模型',
              items: [
                {
                  key: 'follow',
                  label: FOLLOW,
                  checked: model === null,
                  onPress: () => void save({ subagentModel: null }),
                },
                ...listed.map((entry) => ({
                  key: entry.id,
                  label: entry.name,
                  checked: model === entry.id,
                  onPress: () => void save({ subagentModel: entry.id }),
                })),
              ],
            })
          }
        />
        <ListRow
          title="子代理的思考强度"
          value={effort === null ? FOLLOW : EFFORT_NAMES[effort]}
          chevron
          disabled={disabled}
          onPress={() =>
            setPicker({
              title: '子代理的思考强度',
              items: [
                {
                  key: 'follow',
                  label: FOLLOW,
                  checked: effort === null,
                  onPress: () => void save({ subagentEffort: null }),
                },
                ...SUBAGENT_EFFORTS.map((level) => ({
                  key: level,
                  label: EFFORT_NAMES[level],
                  checked: effort === level,
                  onPress: () => void save({ subagentEffort: level }),
                })),
              ],
            })
          }
        />
      </ListGroup>
      <Sheet
        visible={picker !== null}
        title={picker?.title}
        items={picker?.items ?? []}
        onClose={() => setPicker(null)}
      />
    </>
  )
}
