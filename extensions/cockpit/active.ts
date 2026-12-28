import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const stepMs = 60_000

const ActiveDoc = defineDoc<{ places: Record<string, number> }>({
  kind: 'cockpit.active',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ places: {} }),
  checkpointWhen: checkpointEvery(100),
})

export async function lastActive(harness: Harness) {
  const doc = await harness.snapshot(ActiveDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  return doc?.places ?? {}
}

export async function rememberActive(
  harness: Harness,
  place: string,
  times: (number | null)[],
  now = Date.now(),
) {
  const newest = Math.max(0, ...times.filter((at): at is number => at !== null && at <= now))
  const isNews = (known = 0) => newest - known >= stepMs
  if (!isNews((await lastActive(harness))[place])) return
  await harness.commit(async (tx) => {
    const doc = await tx.doc(ActiveDoc, ROOT_CONVERSATION_ID)
    if (isNews(doc.places[place])) doc.places[place] = newest
  }, BACKGROUND_CONTEXT)
}
