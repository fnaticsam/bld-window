import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { chatNamed } from '../../lib/chat-lane.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { LaneLine, LastActive } from './refs.ts'

type Marks = {
  since: number
  places: Record<string, { looked?: number; lanes: Record<string, number> }>
}

const mostMarks = 100
const mostAnswers = 10
const aheadMs = 60_000

const SeenDoc = defineDoc<Marks>({
  kind: 'cockpit.seen',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ since: Date.now(), places: {} }),
  checkpointWhen: checkpointEvery(100),
})

export async function readMarks(harness: Harness): Promise<Marks> {
  const read = () => harness.snapshot(SeenDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  const known = await read()
  if (known) return known
  await harness.commit((tx) => tx.doc(SeenDoc, ROOT_CONVERSATION_ID), BACKGROUND_CONTEXT)
  return (await read())!
}

export const seenAt = ({ since, places }: Marks, place: string, lane: string) =>
  places[place]?.lanes[lane] ?? since

export const lookedAt = ({ since, places }: Marks, ids: string[]): LastActive =>
  Object.fromEntries(ids.map((id) => [id, places[id]?.looked ?? since]))

export async function markSeen(
  harness: Harness,
  { place, lane, at }: { place: string; lane?: string; at: unknown },
  known: { places: string[]; lanes: { id: string }[] },
  now = Date.now(),
) {
  if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 1 || at > now + aheadMs)
    throw new Error('Give at as the time of what was seen, in milliseconds and not in the future.')
  const of = lane && (chatNamed(lane)?.lane ?? lane)
  if (lane && !known.lanes.some(({ id }) => id === of))
    throw new Error('This lane is no longer in the list.')
  await harness.commit(async (tx) => {
    const { places } = await tx.doc(SeenDoc, ROOT_CONVERSATION_ID)
    for (const id of Object.keys(places)) if (!known.places.includes(id)) delete places[id]
    places[place] ??= { lanes: {} }
    const marks = places[place]
    if (!lane) marks.looked = Math.max(marks.looked ?? 0, at)
    else marks.lanes[lane] = Math.max(marks.lanes[lane] ?? 0, at)
    const newest = Object.keys(marks.lanes).toSorted((a, b) => marks.lanes[b] - marks.lanes[a])
    for (const id of newest.slice(mostMarks)) delete marks.lanes[id]
  }, BACKGROUND_CONTEXT)
}

type Kept = { session: string; times: number[]; line?: LaneLine }

export function answersKept() {
  const kept = new Map<string, Map<string, Kept>>()
  return {
    add(place: string, lane: string, session: string, times: number[], line?: LaneLine) {
      const lanes = kept.get(place) ?? new Map<string, Kept>()
      const last = lanes.get(lane)
      const known = last?.session === session ? last : undefined
      const all = new Set([...(known?.times ?? []), ...times])
      kept.set(place, lanes)
      lanes.set(lane, {
        session,
        times: [...all].toSorted((a, b) => b - a).slice(0, mostAnswers),
        line: known?.line && !(line && line.at >= known.line.at) ? known.line : line,
      })
    },
    unseen<T extends { id: string }>(marks: Marks, place: string, listed: T[]) {
      const lanes = kept.get(place)
      for (const id of lanes?.keys() ?? [])
        if (!listed.some((lane) => lane.id === id)) lanes!.delete(id)
      return listed.map((lane) => {
        const read = lanes?.get(lane.id)
        const at = seenAt(marks, place, lane.id)
        return read
          ? { ...lane, unseen: read.times.filter((time) => time > at).length, line: read.line }
          : lane
      })
    },
  }
}
