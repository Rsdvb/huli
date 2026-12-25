import { Delete02Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { RecycleBinPage } from './recycle-bin-section'
import type { GroupDef, SectionDef } from './model'

export function useRecycleBinSection(): SectionDef {
  const { t } = useTranslation('settings')
  const list: GroupDef = {
    id: 'recycle-bin',
    label: t('recycleBin.group'),
    unlabeled: true,
    plain: true,
  }
  return {
    id: 'recycle-bin',
    title: t('sections.recycle-bin'),
    description: t('pages.recycle-bin'),
    icon: Delete02Icon,
    rows: [
      {
        id: 'recycle-bin',
        setting: 'recycle-bin.items',
        group: list,
        layout: 'bare',
        render: () => <RecycleBinPage />,
      },
    ],
  }
}
