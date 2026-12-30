// Huli: what a Claude Code agent's sub-agents may use, on its page: how many run at once, whether
// they start more of their own, and the model and effort they run at.

import { useTranslation } from 'react-i18next'
import type { ClaudeCompactRow } from '@shared/agent-host'
import { KNOWN_CLAUDE_MODELS } from '@shared/agents'
import {
  isSubagentEffort,
  SUBAGENT_EFFORTS,
  SUBAGENT_MODEL_ALIASES,
  SUBAGENTS_AT_ONCE,
  SUBAGENTS_AT_ONCE_STEPS,
  subagentsAtOnce,
} from '@shared/claude-subagents'
import type { AgentId } from '@shared/thread'
import { useAction } from './agent-helpers'
import { SettingSelect, SettingSwitch } from './controls'
import { BlockLine, RowShell, RowText } from './rows'
import { useClaudeRun } from './use-claude-run'

const CLAUDE_CODE = ''
const NO_LIMIT = 'none'

export function ClaudeSubagentRows({
  agentId,
  models,
}: {
  agentId: AgentId
  /** The models Claude Code lists by name. */
  models: readonly ClaudeCompactRow[]
}) {
  const { t } = useTranslation('settings')
  const [save, busy, error] = useAction()
  const [run, write] = useClaudeRun(agentId)
  const count = subagentsAtOnce(run)
  const steps: number[] = [...SUBAGENTS_AT_ONCE_STEPS]
  if (count !== null && !steps.includes(count)) steps.push(count)
  steps.sort((a, b) => a - b)

  const model = run.subagentModel ?? null
  const listed = [
    ...SUBAGENT_MODEL_ALIASES.map((alias) => ({
      value: alias.id,
      label: t('agents.claudeSettings.subagents.model.latest', { name: alias.name }),
    })),
    ...models.map((row) => ({ value: row.model, label: row.name ?? row.model })),
  ]
  const modelOptions = [
    { value: CLAUDE_CODE, label: t('agents.claudeSettings.subagents.follow') },
    ...listed,
    ...(model !== null && !listed.some((option) => option.value === model)
      ? [
          {
            value: model,
            label: KNOWN_CLAUDE_MODELS.find((known) => known.id === model)?.name ?? model,
          },
        ]
      : []),
  ]

  const atOnceName = t('agents.claudeSettings.subagents.atOnce.name')
  const nestName = t('agents.claudeSettings.subagents.nest.name')
  const modelName = t('agents.claudeSettings.subagents.model.name')
  const effortName = t('agents.claudeSettings.subagents.effort.name')

  return (
    <RowShell id="subagents">
      <div className="k-block">
        <BlockLine
          text={
            <RowText
              name={atOnceName}
              description={t('agents.claudeSettings.subagents.atOnce.description')}
            />
          }
        >
          <SettingSelect
            label={atOnceName}
            value={count === null ? NO_LIMIT : String(count)}
            disabled={busy}
            options={[
              ...steps.map((step) => ({
                value: String(step),
                label:
                  step === SUBAGENTS_AT_ONCE
                    ? t('agents.claudeSettings.subagents.atOnce.default', { n: step })
                    : String(step),
              })),
              { value: NO_LIMIT, label: t('agents.claudeSettings.subagents.atOnce.none') },
            ]}
            onChange={(next) =>
              save(() => write({ subagentsAtOnce: next === NO_LIMIT ? null : Number(next) }))
            }
          />
        </BlockLine>
        <BlockLine
          text={
            <RowText
              name={nestName}
              description={t('agents.claudeSettings.subagents.nest.description')}
            />
          }
        >
          <SettingSwitch
            label={nestName}
            checked={run.subagentsNest === true}
            disabled={busy}
            onChange={(next) => save(() => write({ subagentsNest: next }))}
          />
        </BlockLine>
        <BlockLine
          text={
            <RowText
              name={modelName}
              description={t('agents.claudeSettings.subagents.model.description')}
            />
          }
        >
          <SettingSelect
            label={modelName}
            value={model ?? CLAUDE_CODE}
            disabled={busy}
            options={modelOptions}
            onChange={(next) =>
              save(() => write({ subagentModel: next === CLAUDE_CODE ? null : next }))
            }
          />
        </BlockLine>
        <BlockLine
          text={
            <RowText
              name={effortName}
              description={t('agents.claudeSettings.subagents.effort.description')}
            />
          }
        >
          <SettingSelect
            label={effortName}
            value={run.subagentEffort ?? CLAUDE_CODE}
            disabled={busy}
            options={[
              { value: CLAUDE_CODE, label: t('agents.claudeSettings.subagents.follow') },
              ...SUBAGENT_EFFORTS.map((effort) => ({
                value: effort,
                label: t(`agents.claudeSettings.subagents.effort.${effort}`),
              })),
            ]}
            onChange={(next) =>
              save(() => write({ subagentEffort: isSubagentEffort(next) ? next : null }))
            }
          />
        </BlockLine>
      </div>
      {error && (
        <p role="status" className="k-row-note k-error" data-wrap="">
          {error}
        </p>
      )}
    </RowShell>
  )
}
