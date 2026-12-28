import { defineWebExtension, FilePreview, provide } from '@/sdk/solid'
import { CockpitPages } from '../cockpit/ui.solid.tsx'
import { pictureAt } from './attach.web.ts'
import { ReceiptLine } from './composer.solid.tsx'
import { ReceiptEntry } from './drafts.web.ts'
import { LandedPage } from './landed.solid.tsx'
import { LanePage } from './lane.solid.tsx'
import { Note } from './note.solid.tsx'
import { NewLane } from './new-lane.solid.tsx'
import { newLane, offered } from './new-lane.web.ts'
import { PushEntry, PushLine } from './push.solid.tsx'
import { NoteEntry, SentEntry } from './refs.ts'
import { Sent } from './sent.solid.tsx'
import { NewEntry, NewLine } from './seen.solid.tsx'

const chat = { page: 'agent' as const, component: LanePage }
const landed = { page: 'landed' as const, component: LandedPage }

export default defineWebExtension({
  provides: [
    provide(CockpitPages, () => () => chat),
    provide(CockpitPages, () => () => landed),
    provide(FilePreview, () => () => pictureAt),
  ],
  slots: { overlay: NewLane },
  commands: [
    {
      id: 'cockpit.new-lane',
      title: 'New lane',
      everywhere: true,
      when: ({ surface }) => surface === 'cockpit' && offered.get(),
      run: () => newLane.set(true),
    },
  ],
  entries: {
    [NoteEntry.kind]: Note,
    [SentEntry.kind]: Sent,
    [NewEntry.kind]: NewLine,
    [ReceiptEntry.kind]: ReceiptLine,
    [PushEntry.kind]: PushLine,
  },
})
