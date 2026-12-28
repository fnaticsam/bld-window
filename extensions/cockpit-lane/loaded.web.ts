import type { EntryRecord } from '@earendil-works/pi-durable'
import { foreignConversation, parseEntryId } from '../../lib/ids.shared.ts'
import { isMessage } from './messages.shared.ts'
import { NoteEntry } from './refs.ts'
import type { Session } from './refs.ts'

export type Loaded = {
  session: string
  entries: EntryRecord[]
  before?: string
  skipped: number
  skippedEarlier: number
}

const unchanged = (known: EntryRecord | undefined, next: EntryRecord) =>
  known && JSON.stringify(known) === JSON.stringify(next) ? known : next

export function withLatest(loaded: Loaded | undefined, latest: Session): Loaded {
  const { session, entries, before, skipped } = latest
  const newest = loaded?.entries.at(-1)?.id
  const missedSome = before !== undefined && (newest === undefined || Number(before) > newest)
  if (!loaded || loaded.session !== session || missedSome)
    return { session, entries, before, skipped, skippedEarlier: 0 }
  const known = new Map(loaded.entries.map((entry) => [entry.id, entry]))
  const [first] = entries
  const earlier = first ? loaded.entries.filter((entry) => entry.id < first.id) : loaded.entries
  const goesBack = (loaded.entries[0]?.id ?? Infinity) <= (first?.id ?? Infinity)
  return {
    ...loaded,
    entries: [...earlier, ...entries.map((entry) => unchanged(known.get(entry.id), entry))],
    before: goesBack ? loaded.before : before,
    skipped,
  }
}

export function withEarlier(
  loaded: Loaded,
  page: { entries: EntryRecord[]; before?: string; skipped: number },
): Loaded {
  const first = loaded.entries[0]?.id ?? Infinity
  return {
    ...loaded,
    entries: [...page.entries.filter((entry) => entry.id < first), ...loaded.entries],
    before: page.before,
    skippedEarlier: loaded.skippedEarlier + page.skipped,
  }
}

export const hasMessage = ({ entries }: Loaded) => entries.some(isMessage)

export const fromLastMessage = (said: EntryRecord): EntryRecord[] => [
  said,
  {
    id: parseEntryId(said.id + 1),
    conversationId: foreignConversation,
    kind: NoteEntry.kind,
    data: { label: 'Steps after this are left out here' },
  },
]
