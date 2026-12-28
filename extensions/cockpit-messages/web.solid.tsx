import { defineWebExtension, keepLast, provide, ROOT, useAction } from '@/sdk/solid'
import { CockpitHealth, CockpitPages } from '../cockpit/ui.solid.tsx'
import { Health } from './health.solid.tsx'
import { MessagesPage } from './messages.solid.tsx'
import { LaneMessageEntry, MessagesOfferedAction } from './refs.ts'
import { LaneMessageRow } from './row.solid.tsx'

function page() {
  const read = useAction(MessagesOfferedAction, null, { conversation: ROOT, onError: keepLast })
  return () => {
    const offered = read.data()?.offered
    if (offered === false) return null
    return {
      page: 'messages' as const,
      component: MessagesPage,
      ...(offered ? { inboxTab: 'Agent to agent' } : {}),
    }
  }
}

export default defineWebExtension({
  provides: [provide(CockpitPages, page), provide(CockpitHealth, () => () => Health)],
  entries: { [LaneMessageEntry.kind]: LaneMessageRow },
})
