import type { HostRelay } from '@shared/remote/relay'
import type { ListedRegion } from '@shared/remote/relay-regions'
import { cloudEnabled } from '../relayPlan'
import { relayChoices } from '../routeDiag'
import { haptic } from '../ui/haptics'
import { Icon } from '../ui/Icon'
import { ListGroup, ListRow } from '../ui/ListRow'
import { useTokens } from '../ui/tokens'

export function RelayPreference({
  relay,
  regions,
  preferred,
  select,
}: {
  relay: HostRelay
  regions: readonly ListedRegion[]
  preferred?: string | null
  select(id: string | null): void
}) {
  const { c } = useTokens()
  const choices = relayChoices(relay, regions)
  const unavailable = preferred && !choices.some((e) => e.id === preferred)
  return (
    <ListGroup
      header="首选中转节点"
      footer={
        cloudEnabled(relay) && !regions.length
          ? '暂未取得有效的区域清单。连上电脑后会再次检查，已保存的首选节点会保留。'
          : unavailable
            ? '首选节点暂不可用，当前跟随电脑。节点恢复后会再次优先尝试。'
            : '仅在使用中转时生效。首选节点连不上时会尝试其他可用节点。自建中转无需登录 Kite Cloud。'
      }
    >
      {[null, ...choices].map((choice) => {
        const id = choice?.id ?? null
        const selected = id === (preferred ?? null)
        return (
          <ListRow
            key={id ?? 'follow'}
            title={choice?.title ?? '跟随电脑'}
            subtitle={
              choice?.address ??
              (relay.policy?.mode === 'priority' ? '按电脑设定的顺序尝试' : '按连接速度自动择优')
            }
            trailing={
              selected ? (
                <Icon name="check" size={18} color={c.tint} weight="semibold" />
              ) : undefined
            }
            onPress={() => {
              if (selected) return
              haptic.select()
              select(id)
            }}
          />
        )
      })}
    </ListGroup>
  )
}
