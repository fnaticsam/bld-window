import { defineWebExtension, provide } from '@/sdk/solid'
import { CockpitPages } from '../cockpit/ui.solid.tsx'
import { DesignPage } from './design.solid.tsx'
import { DocsPage } from './docs.solid.tsx'

const design = { page: 'design' as const, component: DesignPage }
const docs = { page: 'docs' as const, component: DocsPage }

export default defineWebExtension({
  provides: [provide(CockpitPages, () => () => design), provide(CockpitPages, () => () => docs)],
})
