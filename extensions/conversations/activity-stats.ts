import type { Context } from '@earendil-works/chord/context'
import type { ConversationId, EntryId, Harness } from '@earendil-works/pi-durable'
import { UsageDoc } from '@earendil-works/pi-durable'
import { isInput } from '../../lib/entries.shared.ts'
import { offsetEntryId, parseEntryId } from '../../lib/ids.shared.ts'
import { yieldToIO } from '../../lib/timers.shared.ts'

type Counts = { turns: number; calls: number; lastAt?: number }
type Checkpoint = Counts & { entry: EntryId }
const histories = new WeakMap<Harness, Map<ConversationId, Checkpoint>>()

export async function activityStats(harness: Harness, ids: ConversationId[], context: Context) {
  let history = histories.get(harness)
  if (!history) histories.set(harness, (history = new Map()))
  const result: Record<string, Counts & { cost: number }> = {}
  for (const id of ids) {
    const conversation = await harness.conversation(id, context)
    if (!conversation) {
      history.delete(id)
      continue
    }
    const beforeOwnEntries = parseEntryId(id)
    let latest: Checkpoint = history.get(id) ?? { turns: 0, calls: 0, entry: beforeOwnEntries }
    let more = true
    while (more) {
      const page = await conversation.entries(
        { minEntryId: offsetEntryId(latest.entry, 1), order: 'ascending' },
        64,
        undefined,
        context,
      )
      const tally = { ...latest }
      for (const entry of page.items) {
        tally.entry = entry.id
        if (isInput(entry)) tally.turns++
        const first = entry.model?.[0]
        if (first?.role === 'assistant')
          for (const block of first.content) if (block.type === 'toolCall') tally.calls++
        for (const message of entry.model ?? [])
          tally.lastAt = Math.max(tally.lastAt ?? message.timestamp, message.timestamp)
      }
      const known = history.get(id)
      latest = known && known.entry >= tally.entry ? known : tally
      history.set(id, latest)
      more = page.next !== undefined
      await yieldToIO()
      context.abortSignal?.throwIfAborted()
    }
    const { turns, calls, lastAt } = latest
    const usage = await harness.snapshot(UsageDoc, id, context)
    const cost = usage
      ? [...Object.values(usage.models), ...Object.values(usage.tools)].reduce(
          (sum, bucket) => sum + bucket.cost.total,
          0,
        )
      : 0
    result[id] = { turns, calls, cost, ...(lastAt === undefined ? {} : { lastAt }) }
  }
  return result
}
