import type { EntryRecord } from '@earendil-works/pi-durable'
import { foreignConversation, parseEntryId } from '../../lib/ids.shared.ts'
import { LaneMessageEntry } from '../cockpit-messages/refs.ts'
import type { LaneMessage } from '../cockpit-messages/refs.ts'
import { messageOf } from './drafts.web.ts'

const between = 0.001

const rowOf = (message: LaneMessage, id: number): EntryRecord => ({
  id: parseEntryId(id),
  conversationId: foreignConversation,
  kind: LaneMessageEntry.kind,
  data: {
    message: message.id,
    sender: message.sender,
    from: message.from.name,
    to: message.to.name,
    text: message.text,
    state: message.state,
    at: message.created,
    ...(message.note ? { note: message.note } : {}),
    ...(message.isCut ? { isCut: message.isCut } : {}),
  },
})

export function withOwnerMessages(
  entries: EntryRecord[],
  messages: readonly LaneMessage[],
  { lane, isWhole }: { lane: string; isWhole: boolean },
): EntryRecord[] {
  const shown = new Set(entries.map(messageOf))
  const here = messages
    .filter(({ id, sender, to }) => !shown.has(id) && sender !== 'lane' && to.at?.lane === lane)
    .toSorted((a, b) => a.created - b.created)
  if (!here.length) return entries
  const placed = Map.groupBy(here, ({ created }) =>
    entries.findLastIndex(({ model }) => (model?.[0]?.timestamp ?? Infinity) <= created),
  )
  const rowsAfter = (index: number, from: number) =>
    (placed.get(index) ?? []).map((message, count) => rowOf(message, from + (count + 1) * between))
  return [
    ...(isWhole ? rowsAfter(-1, (entries[0]?.id ?? 2) - 1) : []),
    ...entries.flatMap((entry, index) => [entry, ...rowsAfter(index, entry.id)]),
  ]
}
