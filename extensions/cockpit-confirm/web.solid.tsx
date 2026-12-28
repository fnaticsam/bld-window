import { defineWebExtension } from '@/sdk/solid'
import { settingsSection } from '../settings/ui.solid.tsx'
import { Keys, KeysSummary } from './keys.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'cockpit-confirm',
      title: 'Approvals',
      order: 45,
      summary: KeysSummary,
      body: Keys,
    }),
  ],
})
