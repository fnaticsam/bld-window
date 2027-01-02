import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { PlaceSetting, ServerLane } from './api.ts'
import { shownLane, takesMessages } from '../../lib/lane-name.shared.ts'
import type { Freshness, LeadKind, MainLead } from './refs.ts'

export type Chosen = {
  lane: string
  host: string
  name: string
  lead: LeadKind | null
  session: string | null
}

const MainsDoc = defineDoc<{ places: Record<string, Chosen> }>({
  kind: 'cockpit.mains',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ places: {} }),
  checkpointWhen: checkpointEvery(100),
})

export async function chosenMain(harness: Harness, place: string): Promise<Chosen | undefined> {
  const doc = await harness.snapshot(MainsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  return doc?.places[place]
}

export const chooseMain = (harness: Harness, place: string, { id, host, name, lead }: ServerLane) =>
  harness.commit(async (tx) => {
    const doc = await tx.doc(MainsDoc, ROOT_CONVERSATION_ID)
    if (doc.places[place]?.lane !== id)
      doc.places[place] = { lane: id, host, name, lead, session: null }
  }, BACKGROUND_CONTEXT)

export async function rememberSession(
  harness: Harness,
  place: string,
  lane: string,
  session: string,
) {
  const chosen = await chosenMain(harness, place)
  if (chosen?.lane !== lane || chosen.session === session) return
  await harness.commit(async (tx) => {
    const doc = await tx.doc(MainsDoc, ROOT_CONVERSATION_ID)
    if (doc.places[place]?.lane === lane) doc.places[place].session = session
  }, BACKGROUND_CONTEXT)
}

const goneLane = (place: string, chosen: Chosen, state: 'offline' | 'unknown'): ServerLane => ({
  id: chosen.lane,
  place,
  host: chosen.host,
  name: chosen.name,
  lead: chosen.lead,
  state,
  task: null,
  lastActivity: null,
  questions: null,
  prs: null,
  workers: null,
  workersComplete: false,
  workersOlder: null,
  tmux: null,
  thread: null,
  port: null,
  ended: null,
})

export function eachOnce<T extends Pick<ServerLane, 'id' | 'state'>>(lanes: T[]): T[] {
  const rank = ({ state }: T) => (state === 'offline' ? 0 : state === 'unknown' ? 1 : 2)
  const kept = new Map(lanes.toSorted((a, b) => rank(a) - rank(b)).map((lane) => [lane.id, lane]))
  return lanes.filter((lane) => kept.get(lane.id) === lane)
}

export function withMain(
  place: Pick<PlaceSetting, 'id' | 'title'>,
  lanes: ServerLane[],
  hosts: { host: string; freshness: Freshness }[],
  chosen: Chosen | undefined,
): { lanes: ServerLane[]; main: MainLead } {
  if (!chosen) {
    const unread = hosts.flatMap(({ freshness }) =>
      freshness.state === 'unavailable' ? [freshness.reason] : [],
    )
    return {
      lanes,
      main: lanes.length
        ? { state: 'choose', reason: `Agent has no lane to open yet in ${place.title}.` }
        : { state: 'none', reason: [`No lane of ${place.title} is known.`, ...unread].join(' ') },
    }
  }
  const listed = lanes.find((lane) => lane.id === chosen.lane)
  const host = hosts.find((item) => item.host === chosen.host)?.freshness
  const readable = host !== undefined && host.state !== 'unavailable'
  const main = listed ?? goneLane(place.id, chosen, readable ? 'offline' : 'unknown')
  const over = main.state === 'offline'
  const { closable: _never, ...kept } = main
  const shown =
    over && takesMessages(kept.lead) && takesMessages(chosen.lead)
      ? { ...kept, ended: chosen.session }
      : kept
  return {
    lanes: listed ? lanes.map((lane) => (lane.id === shown.id ? shown : lane)) : [shown, ...lanes],
    main: {
      state: over ? 'ended' : 'set',
      lane: shown.id,
      reason: over
        ? `${shownLane({ lane: shown.name, label: shown.label })} has ended. You chose it, so it stays here until you choose another lane.`
        : `You chose it as the main lane of ${place.title}.`,
    },
  }
}
