import type { JsonValue } from '@earendil-works/chord/json'
import { inProcess } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import type { EventRecord } from '../../shared/events.ts'
import type { AutomationListItem } from '../automations/refs.ts'
import type { KeptWork } from '../conversations/types.ts'
import type { PauseState } from '../pause/refs.ts'
import type { LandedData } from '../workspaces/refs.ts'
import type { Todo } from './api.ts'
import { userTodos } from './board.ts'
import { cut, objectsOf } from './records.ts'
import type { Json } from './records.ts'
import type { Work } from './refs.ts'
import { askUltimate, follow } from './stream.ts'
import type { Following } from './stream.ts'
import { realPath } from './ultimate.ts'
import type { Missing, NameOf, UltimateLead } from './ultimate.ts'
import {
  aboutChat,
  chatName,
  landingsOf,
  lastLanding,
  lastMove,
  latestOf,
  readWork,
  runningIn,
  shownWork,
  timersOf,
} from './work.ts'
import type { About, Asked, ReadWork } from './work.ts'

const closeAfterMs = 30 * 60_000
const connectAgainAfterMs = 30_000
const longestWaitMs = 60_000
const steadyMs = 5 * 60_000
const slowlyMs = 30_000
const soonMs = 10_000
const landingsShown = 50
const mostBranches = 100
const longestTodo = 2000

type Place = {
  following?: Following
  pid?: number
  failures: number
  counted?: Following
  asked: Asked
  reads: Map<string, { key?: string; at: number; running?: true }>
  busy: Set<number>
  stops: number
  commit: number
  computed?: { revision: number; landings: Asked['landings']; read: ReadWork }
  last?: { json: string; at: number; work: Omit<Work, 'freshness'> }
  idle?: Cancel
}

export type BoardRead =
  | { state: 'reading' }
  | {
      state: 'read'
      messages: Json[]
      todos: Json[]
      nameOf: NameOf
      resting: number | null
      latestAt: number
    }

const unconfirmed: Missing = {
  state: 'unavailable',
  reason:
    'This Ultimate does not confirm which chat is its @ultimate. Open @ultimate there once, then try again.',
}

const reasonOf = (error: unknown) =>
  cut(error instanceof Error ? error.message : String(error), 300)

function itemsOf({ items = [] }: Json) {
  if (!Array.isArray(items))
    throw new Error('Its to-dos are in a shape the cockpit does not know. Update both.')
  return objectsOf(items)
}

const openTodos = (inbox: Json): Todo[] =>
  itemsOf(inbox).flatMap(({ id, kind = 'todo', text, owner, done }) =>
    kind === 'todo' &&
    done === undefined &&
    typeof id === 'number' &&
    typeof text === 'string' &&
    (owner === 'user' || owner === 'ultimate')
      ? [{ id, text: cut(text, longestTodo), owner }]
      : [],
  )

export function ultimateWorks(now: () => number = Date.now) {
  const places = new Map<string, Place>()

  const placeOf = ({ port, root }: UltimateLead) => {
    const key = `${port}:${root}`
    const known = places.get(key)
    if (known) return known
    const place: Place = {
      failures: 0,
      asked: {},
      reads: new Map(),
      busy: new Set(),
      stops: 0,
      commit: 0,
    }
    places.set(key, place)
    return place
  }

  function connect(place: Place, { port, root, pid }: UltimateLead) {
    place.idle?.()
    place.idle = deadline(
      closeAfterMs,
      () => {
        const { following } = place
        if (!following || following.ended() !== undefined) return
        place.following = undefined
        inProcess('the connection ends with this process', following.close())
      },
      { unref: true },
    )
    const { following } = place
    if (following && place.pid === pid && following.ended() === undefined) return following
    if (following) {
      inProcess('the connection ends with this process', following.close())
      if (place.counted !== following) {
        place.counted = following
        place.failures = following.lasted()! < steadyMs ? place.failures + 1 : 0
      }
      const wait = Math.min(connectAgainAfterMs * 2 ** (place.failures - 1), longestWaitMs)
      const restarted = place.pid !== pid
      if (!restarted && now() - following.endedAt()! < wait) return following
    }
    const next = follow(port, async (path) => (await realPath(path)) === root, now)
    Object.assign(place, {
      following: next,
      pid,
      asked: { landings: place.asked.landings },
      reads: new Map(),
      computed: undefined,
    } satisfies Partial<Place>)
    return next
  }

  function refresh(
    { place, following, port }: { place: Place; following: Following; port: number },
    [name, key, gapMs]: [keyof Asked, string, number],
    [ref, args]: [[string, string], JsonValue],
    got: (result: unknown) => Asked | Promise<Asked>,
    lost: Asked = {},
  ) {
    const known = place.reads.get(name)
    if (known?.running || known?.key === key || (known && now() - known.at < gapMs)) return
    const at = now()
    place.reads.set(name, { at, running: true })
    const settle = (change: Asked, done?: string) => {
      if (place.following !== following) return
      Object.assign(place.asked, change)
      place.reads.set(name, { at, key: done })
    }
    inProcess(
      'the next page to ask reads it again',
      askUltimate(port, ref, args, following.signal)
        .then((result) => got(result))
        .then(
          (change) => settle(change, key),
          (error: unknown) => {
            if (!following.signal.aborted)
              console.warn(`Cockpit: ${name} of port ${port} was not read:`, reasonOf(error))
            settle(lost)
          },
        ),
    )
  }

  function refreshAll(place: Place, following: Following, port: number, read: ReadWork) {
    const at = { place, following, port }
    const events = (following.held().events as { events?: EventRecord[] }).events ?? []
    const { index, flights, standing } = read
    const landed = Object.values(index.results).findLast(({ outcome }) => outcome === 'landed')
    const ids = flights.map(({ item }) => item.id)
    const busy = new Set<number>(ids.filter(read.busy))
    if ([...place.busy].some((id) => !busy.has(id))) place.stops++
    place.busy = busy
    place.commit =
      events.findLast(({ kind }) => kind === 'event.coding-tools.committed')?.id ?? place.commit
    const tick = Math.floor(now() / slowlyMs)

    refresh(
      at,
      ['landings', landed?.sha ?? '', soonMs],
      [['workspaces', 'landings'], { limit: landingsShown }],
      async (landings) => ({
        landings: landingsOf(
          landings as EventRecord<LandedData>[],
          await askUltimate(port, ['workspaces', 'github'], null, following.signal),
        ),
      }),
    )
    const ready = ids.filter((id) => index.items[id]?.state === 'ready').slice(0, mostBranches)
    if (ready.length)
      refresh(
        at,
        ['progress', JSON.stringify([ready, place.stops, place.commit, landed?.sha]), soonMs],
        [['workspaces', 'progress'], { ids: ready.toSorted((a, b) => a - b) }],
        (progress) => ({ progress: progress as KeptWork[] }),
        place.asked.progress ? {} : { progress: 'unknown' },
      )
    if (ids.length) {
      const everyone = flights.flatMap(({ item, below }) => [item, ...below])
      const moved = everyone.map((item) => `${item.id}:${read.busy(item.id)}:${latestOf(item)}`)
      const working = ids.some((id) => read.underway(id) !== undefined)
      refresh(
        at,
        ['activity', JSON.stringify([moved, working && tick]), slowlyMs],
        [
          ['conversations', 'activity'],
          { ids: everyone.map((item) => item.id).toSorted((a, b) => a - b) },
        ],
        (activity) => ({ activity: activity as Asked['activity'] }),
      )
    }
    refresh(
      at,
      ['timers', String(tick), slowlyMs],
      [['automations', 'list'], null],
      (items) => ({ timers: timersOf(items as AutomationListItem[], standing) }),
      { timers: null },
    )
    const { paused, since } = following.held().pause as unknown as PauseState
    if (paused && runningIn(following.held()).size)
      refresh(
        at,
        ['running', String(since), soonMs],
        [['pause', 'state'], null],
        (state) => {
          const { running } = state as PauseState
          if (!Array.isArray(running)) throw new Error('What still runs has an unknown shape.')
          return { running: { since, tasks: running } }
        },
        { running: { since, tasks: null } },
      )
  }

  function readOf(place: Place, following: Following) {
    const revision = following.revision()
    const { landings } = place.asked
    if (place.computed?.revision !== revision || place.computed.landings !== landings)
      place.computed = { revision, landings, read: readWork(following.held(), landings) }
    return place.computed.read
  }

  return {
    async work(lead: UltimateLead, seenAt = (_id: number) => 0): Promise<Work | Missing> {
      const place = placeOf(lead)
      const following = connect(place, lead)
      const stale = (reason: string, checking?: true): Work | Missing =>
        place.last
          ? {
              ...place.last.work,
              freshness: {
                state: 'stale',
                at: place.last.at,
                reason,
                ...(checking ? { checking } : {}),
              },
            }
          : { state: 'unavailable', reason }
      try {
        if (place.last && !following.isReady() && following.ended() === undefined)
          return stale('It is being read again.', true)
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return stale(ended)
        refreshAll(place, following, lead.port, readOf(place, following))
        const work = shownWork(following.held(), readOf(place, following), place.asked, seenAt)
        const json = JSON.stringify(work)
        if (place.last?.json !== json) place.last = { json, at: now(), work }
        return { ...place.last.work, freshness: { state: 'fresh', at: place.last.at } }
      } catch (error) {
        return stale(reasonOf(error))
      }
    },

    async main(lead: UltimateLead): Promise<
      | {
          state: 'same'
          busy: boolean
          running: boolean
          waits: boolean
          failedAt?: number
          nameOf: NameOf
        }
      | Missing
    > {
      const place = placeOf(lead)
      const following = connect(place, lead)
      try {
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return { state: 'unavailable', reason: ended }
        const read = readOf(place, following)
        return read.standing.ultimate === lead.conversation
          ? {
              state: 'same',
              busy: read.busy(lead.conversation),
              running: read.running(lead.conversation),
              waits: read.waits(lead.conversation),
              failedAt: read.failedAt(lead.conversation),
              nameOf: (id) => chatName(read, id),
            }
          : unconfirmed
      } catch (error) {
        return { state: 'unavailable', reason: reasonOf(error) }
      }
    },

    async board(lead: UltimateLead, wait = false): Promise<BoardRead | Missing> {
      const place = placeOf(lead)
      const following = connect(place, lead)
      if (!wait && !following.isReady() && following.ended() === undefined)
        return { state: 'reading' }
      try {
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return { state: 'unavailable', reason: ended }
        const read = readOf(place, following)
        const main = read.byId(lead.conversation)
        if (!main || read.standing.ultimate !== lead.conversation) return unconfirmed
        const { messages } = following.held().messages
        if (!Array.isArray(messages))
          throw new Error('Its questions are in a shape the cockpit does not know. Update both.')
        return {
          state: 'read',
          messages: objectsOf(messages),
          todos: userTodos(lead.conversation, itemsOf(following.held().inbox)),
          nameOf: (id) => chatName(read, id),
          resting: read.busy(lead.conversation) ? null : (latestOf(main) ?? 0),
          latestAt: read.latestAt,
        }
      } catch (error) {
        return { state: 'unavailable', reason: reasonOf(error) }
      }
    },

    async todos(lead: UltimateLead): Promise<{ state: 'known'; todos: Todo[] } | Missing> {
      const following = connect(placeOf(lead), lead)
      try {
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return { state: 'unavailable', reason: ended }
        return { state: 'known', todos: openTodos(following.held().inbox) }
      } catch (error) {
        return { state: 'unavailable', reason: reasonOf(error) }
      }
    },

    async about(lead: UltimateLead, id: number): Promise<About | 'gone' | Missing> {
      const place = placeOf(lead)
      const following = connect(place, lead)
      try {
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return { state: 'unavailable', reason: ended }
        return aboutChat(readOf(place, following), id) ?? 'gone'
      } catch (error) {
        return { state: 'unavailable', reason: reasonOf(error) }
      }
    },

    async moves(
      lead: UltimateLead,
      id: number,
    ): Promise<
      | { state: 'known'; last: string; copy?: string; landed?: string; signal: AbortSignal }
      | 'gone'
      | Missing
    > {
      const place = placeOf(lead)
      const following = connect(place, lead)
      try {
        await following.ready()
        const ended = following.ended()
        if (ended !== undefined) return { state: 'unavailable', reason: ended }
        const read = readOf(place, following)
        if (!read.byId(id)) return 'gone'
        const copy = read.index.items[id]
        return {
          state: 'known',
          last: lastMove(following.held(), read, id),
          ...(copy?.state === 'ready' ? { copy: copy.path } : {}),
          landed: lastLanding(read, id)?.sha,
          signal: following.signal,
        }
      } catch (error) {
        return { state: 'unavailable', reason: reasonOf(error) }
      }
    },

    async close() {
      const open = [...places.values()]
      places.clear()
      for (const place of open) place.idle?.()
      await Promise.all(open.map(async (place) => place.following?.close()))
    },
  }
}
export type UltimateWorks = ReturnType<typeof ultimateWorks>
