import { Shield01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { SectionDef } from './model'
import { IsolationPanel } from './isolation-panel'

export function useIsolationSection(): SectionDef {
  const { t } = useTranslation('settings')
  return {
    id: 'isolation',
    title: t('sections.isolation'),
    description: t('pages.isolation'),
    icon: Shield01Icon,
    rows: [
      {
        id: 'spaces',
        setting: 'isolation.spaces',
        // It draws cards of its own.
        group: { id: 'spaces', label: t('sections.isolation'), plain: true, unlabeled: true },
        layout: 'custom',
        render: () => <IsolationPanel />,
      },
    ],
  }
}
