import { defineWebExtension, provide } from '@/sdk/solid'
import { CockpitPages } from '../cockpit/ui.solid.tsx'
import { SystemPage } from './system.solid.tsx'

const page = { page: 'system' as const, component: SystemPage }

export default defineWebExtension({ provides: [provide(CockpitPages, () => () => page)] })
