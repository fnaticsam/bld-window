import { PanelsTopLeft } from '@lucide/solid'
import { defineWebExtension, PaletteItems, provide, useViewport } from '@/sdk/solid'
import { CockpitNavigation, CockpitSidebarFoot } from '../cockpit/ui.solid.tsx'
import { SettingsFillPhone, SettingsLeftOut, settingsSection } from '../settings/ui.solid.tsx'
import { keepDraftsInApp } from './app-drafts.web.ts'
import './cockpit.css'
import { findable } from './find.web.ts'
import { Foot } from './foot.solid.tsx'
import { Frame } from './frame.solid.tsx'
import { LeadName, LeadNameSummary } from './lead-name.solid.tsx'
import { navigation, toggleSidebar } from './navigation.web.ts'
import { startTrail } from './trail.web.ts'

const otherAgent = ['memory', 'models', 'accounts', 'agents', 'claude-code', 'extensions']

keepDraftsInApp()
startTrail()

export default defineWebExtension({
  provides: [
    provide(CockpitNavigation, navigation),
    provide(CockpitSidebarFoot, () => () => Foot),
    provide(PaletteItems, findable),
    settingsSection({
      id: 'cockpit-lead',
      title: 'Lead agent',
      order: 40,
      summary: LeadNameSummary,
      body: LeadName,
    }),
    provide(SettingsFillPhone, () => () => true as const),
    provide(SettingsLeftOut, () => {
      const viewport = useViewport()
      return () => ({
        surface: 'cockpit',
        sections: [...otherAgent, ...(viewport() === 'phone' ? ['editor', 'shortcuts'] : [])],
      })
    }),
  ],
  commands: [
    {
      id: 'cockpit.sidebar',
      title: 'Hide or show the sidebar',
      keys: 'mod+b',
      when: ({ surface }) => surface === 'cockpit',
      run: toggleSidebar,
    },
  ],
  surfaces: [
    {
      id: 'cockpit',
      title: 'Cockpit',
      icon: PanelsTopLeft,
      description: 'Work led by Claude Code, Codex, Gemini and Ultimate, one project at a time',
      ownsTopBar: true,
      component: Frame,
    },
  ],
})
