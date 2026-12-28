import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { isLeftKnown, stuckId, stuckIn, weekId, weekIn } from './fleet-words.shared.ts'
import type { ReadFleet } from './fleet-words.shared.ts'
import type { Fleet, StuckLane } from './refs.ts'

const hourMs = 60 * 60_000

type Card = { id: string; causes: { cause: string; at: number }[]; left: string | null }
type Kept = { lanes: StuckLane[]; cards: Card[] }

const StuckDoc = defineDoc<Kept>({
  kind: 'cockpit-models.stuck',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ lanes: [], cards: [] }),
  checkpointWhen: checkpointEvery(100),
})

const plain = (doc: Kept | undefined): Kept =>
  doc ? (JSON.parse(JSON.stringify(doc)) as Kept) : { lanes: [], cards: [] }

const isWeek = ({ weekEnds }: Pick<StuckLane, 'weekEnds'>) => weekEnds !== undefined

function weekAfter(before: StuckLane[], fleet: ReadFleet, now: number) {
  const [{ answered, claude }] = fleet.hosts
  const used = fleet.accounts.claude.find(({ name }) => name === claude)
  const found = weekIn(fleet, now)
  if (found) return [found]
  if (used && isLeftKnown(used, fleet, now)) return []
  return before.filter(({ id }) => !answered || id.startsWith(weekId(claude)))
}

function lanesAfter({ lanes: all, cards }: Kept, fleet: Fleet, now: number): StuckLane[] {
  const lanes = all.filter(({ weekEnds }) => weekEnds === undefined || weekEnds > now)
  if (fleet.state === 'off') return []
  if (fleet.state !== 'read') return lanes
  const unread = fleet.hosts.filter((on) => !on.lanes).map(({ host }) => host)
  const unknown = fleet.hosts.flatMap((on) =>
    (on.lanes ?? [])
      .filter(({ next, progress }) => !progress && next !== 'card')
      .map((lane) => stuckId(on, lane)),
  )
  const firstOf = ({ id, cause }: Pick<StuckLane, 'id' | 'cause'>) =>
    cards.find((card) => card.id === id)?.causes.find((each) => each.cause === cause)?.at
  return [
    ...lanes.filter(
      (lane) => !isWeek(lane) && (unread.includes(lane.host) || unknown.includes(lane.id)),
    ),
    ...[...stuckIn(fleet), ...weekAfter(lanes.filter(isWeek), fleet, now)].map((lane) => ({
      ...lane,
      at: firstOf(lane) ?? now,
    })),
  ]
}

function isOver(id: string, fleet: Fleet, now: number) {
  const week = /^switch:week=.*:(\d+)$/.exec(id)
  if (week) return Number(week[1]) + hourMs < now
  if (fleet.state !== 'read') return false
  const on = fleet.hosts.find(({ host }) => id.startsWith(`switch:${host}:`))
  return !!on?.lanes?.every((lane) => stuckId(on, lane) !== id || lane.progress?.state === 'moved')
}

function after(kept: Kept, fleet: Fleet, now: number): Kept {
  const lanes = lanesAfter(kept, fleet, now)
  const known = kept.cards.filter(({ id }) => !isOver(id, fleet, now))
  const cards = known.map((card) => {
    const lane = lanes.find(({ id }) => id === card.id)
    if (!lane) return card
    const { at, cause } = lane
    const isKnown = card.causes.some((each) => each.cause === cause)
    return {
      ...card,
      causes: isKnown ? card.causes : [...card.causes, { cause, at }],
      left: card.left === cause ? cause : null,
    }
  })
  const added = lanes
    .filter(({ id }) => !known.some((card) => card.id === id))
    .map(({ at, cause, id }) => ({ id, causes: [{ cause, at }], left: null }))
  return { lanes, cards: [...cards, ...added] }
}

export function stuckLanes(harness: () => Harness) {
  const kept = async () =>
    plain(await harness().snapshot(StuckDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT))
  return {
    async list() {
      const { lanes, cards } = await kept()
      return lanes.filter(
        ({ cause, id }) => !cards.some((card) => card.id === id && card.left === cause),
      )
    },
    async leave({ id, cause }: Pick<StuckLane, 'id' | 'cause'>) {
      await harness().commit(async (tx) => {
        const doc = await tx.doc(StuckDoc, ROOT_CONVERSATION_ID)
        const card = doc.cards.find((each) => each.id === id)
        if (card && doc.lanes.some((lane) => lane.id === id && lane.cause === cause))
          card.left = cause
      }, BACKGROUND_CONTEXT)
    },
    async follow(fleet: Fleet) {
      const now = Date.now()
      const before = await kept()
      if (JSON.stringify(after(before, fleet, now)) === JSON.stringify(before)) return
      await harness().commit(async (tx) => {
        const doc = await tx.doc(StuckDoc, ROOT_CONVERSATION_ID)
        const { cards, lanes } = after(plain(doc), fleet, now)
        doc.lanes = lanes
        doc.cards = cards
      }, BACKGROUND_CONTEXT)
    },
  }
}
