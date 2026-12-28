import { defineWebExtension, provide } from '@/sdk/solid'
import { CockpitLaneQuestions, CockpitPages } from '../cockpit/ui.solid.tsx'
import { InboxPage, LaneQuestions } from './inbox.solid.tsx'
import './looks.css'

const page = { page: 'inbox' as const, component: InboxPage }

export default defineWebExtension({
  provides: [
    provide(CockpitPages, () => () => page),
    provide(CockpitLaneQuestions, () => () => LaneQuestions),
  ],
})
