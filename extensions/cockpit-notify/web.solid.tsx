import { defineWebExtension, provide } from '@/sdk/solid'
import { CockpitInboxNotice, CockpitWithAlerts } from '../cockpit/ui.solid.tsx'
import { settingsSection } from '../settings/ui.solid.tsx'
import { DeviceSettings, DeviceSummary, NoDevice, Waiting, WithAlerts } from './notice.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [Waiting] },
  provides: [
    provide(CockpitInboxNotice, () => () => NoDevice),
    provide(CockpitWithAlerts, () => () => WithAlerts),
    settingsSection({
      id: 'cockpit-notify',
      title: 'Notifications',
      order: 44,
      summary: DeviceSummary,
      body: DeviceSettings,
    }),
  ],
})
