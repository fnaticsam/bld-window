import { defineWebExtension } from '@/sdk/solid'
import { settingsSection } from '../settings/ui.solid.tsx'
import { ModelsAndAccounts } from './page.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'cockpit-models',
      title: 'Models & accounts',
      order: 41,
      summary: () => null,
      body: ModelsAndAccounts,
    }),
  ],
})
