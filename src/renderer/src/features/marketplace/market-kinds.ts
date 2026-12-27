// The kinds of the Marketplace, in the order they stand in everywhere.

import {
  ChartColumnIcon,
  Flowchart01Icon,
  PaintBoardIcon,
  PlugSocketIcon,
  PuzzleIcon,
  SparklesIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import type { PublishableKind } from '@shared/market-publish'
import type { SortableMarketCategory } from '@shared/marketplace-discover'
import { COMMUNITY_MARKETPLACE } from '@renderer/stores/marketplace'

export const KIND_ORDER: readonly SortableMarketCategory[] = [
  'mcp',
  'skills',
  'workflow',
  'plugins',
  'themes',
  'cards',
]

/**
 * The kinds Discover lists. Huli: themes and cards come from the community alone, so they are left
 * out while it is; Installed still lists the user's own.
 */
export const DISCOVER_KINDS: readonly SortableMarketCategory[] = COMMUNITY_MARKETPLACE
  ? KIND_ORDER
  : KIND_ORDER.filter((kind) => kind !== 'themes' && kind !== 'cards')

export const KIND_ICON: Record<SortableMarketCategory, IconSvgElement> = {
  mcp: PlugSocketIcon,
  skills: SparklesIcon,
  workflow: Flowchart01Icon,
  plugins: PuzzleIcon,
  themes: PaintBoardIcon,
  cards: ChartColumnIcon,
}

/** What each kind is listed as; the packs of Bot avatars are listed apart from the themes. */
export const LISTED_AS: Record<SortableMarketCategory, PublishableKind> = {
  mcp: 'mcp-server',
  skills: 'skill',
  workflow: 'workflow',
  plugins: 'agent-plugin',
  themes: 'theme',
  cards: 'card',
}
