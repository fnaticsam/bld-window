import { createHash } from 'node:crypto'
import { overshadowed } from '../../lib/errors.shared.ts'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { plainWords, withoutStars, wordsOf } from '../../lib/question-words.shared.ts'
import type { CockpitService } from '../cockpit/api.ts'
import type { Freshness } from '../cockpit/refs.ts'
import type { CockpitInboxService } from '../cockpit-inbox/api.ts'
import type { CockpitLaneService } from '../cockpit-lane/api.ts'
import type { Asker, Waits } from './refs.ts'

type Ask = Awaited<ReturnType<CockpitInboxService['open']>>['list']['asks'][number]

const mayBeQuestion = (ask: Ask) => ask.laneId !== undefined && !!ask.permission?.mayBeQuestion
const keyOf = (ask: Ask) => (mayBeQuestion(ask) ? `lane:${ask.laneId}` : ask.qid)
const isApproval = (ask: Ask) => !!(ask.approval || ask.permission || ask.asksApproval)

function textOf(ask: Ask) {
  const [question] = ask.questions
  if (ask.approval || ask.permission) return question.question
  const { title } = wordsOf(ask, question)
  if (ask.asksApproval)
    return question.question
      .split('\n\n')
      .map((part) => (part === title && ask.app ? withoutStars(part) : part))
      .join('\n\n')
  if (!ask.mayApprove) return plainWords(title)
  return ask.app ? withoutStars(title) : title
}

export type Item = {
  key: string
  kind: Waits['kind']
  place: string | null
  at: number
  source: 'ledger' | 'lane' | 'unread' | 'main'
  isPending: boolean
  isUnreadable?: true
  isShort?: true
  isTodo?: true
  ranOut?: boolean
  onBoard?: string
  host?: string
  laneId?: string
  question?: string
  chat?: string
  card?: { question: string; at: number }
  session?: string
  move?: string
  isAccount?: true
}

export type Reading = {
  items: Item[]
  askers: Map<string, Asker>
  running: Record<string, string>
  isUnknown: (item: Item) => boolean
  isWhole: boolean
}

export type Message = {
  cockpit: 'waiting' | 'test'
  title: string
  count: number | null
  quiet: boolean
  path: string
}

export type Watch = {
  items: Item[]
  told: string[]
  toldMoves?: string[]
  toldChats?: string[]
  newSince: number | null
  isAdopting: boolean
  buzzedAt?: number
  todosSince?: number
  ranLast?: Record<string, string>
  isShown: boolean
  last: Message | null
  besidesMoves?: string
}

export const groupedForMs = 15_000
const adoptsForMs = 60_000
const openedTogetherMs = 10_000

export const emptyWatch = (): Watch => ({
  items: [],
  told: [],
  newSince: null,
  isAdopting: true,
  isShown: false,
  last: null,
})

const isGrouping = ({ buzzedAt }: Watch, now: number) =>
  buzzedAt !== undefined && now >= buzzedAt && now - buzzedAt < groupedForMs

export const isHeldNoLonger = (watch: Watch, now: number) =>
  !isGrouping(watch, now) && watch.items.some(({ key }) => !watch.told.includes(key))

const isFresh = (freshness: Freshness | undefined) => freshness?.state === 'fresh'
const mainKey = (place: string) => `main:${place}`

export async function readWaiting(
  cockpit: Pick<CockpitService, 'places' | 'lanes'>,
  inbox: Pick<CockpitInboxService, 'open'>,
  chats: Pick<CockpitLaneService, 'stopped'>,
  now: number,
): Promise<Reading> {
  const [{ list, ledger }, places] = await Promise.all([
    inbox.open(),
    cockpit.places().then((all) =>
      Promise.all(
        all.map(async ({ id }) => ({
          id,
          ...(await cockpit.lanes(id)),
          stopped: (await chats.stopped(id).catch(overshadowed)) ?? { state: 'unknown' as const },
        })),
      ),
    ),
  ])
  const hosts = new Map(places.flatMap((place) => place.hosts).map((at) => [at.host, at.freshness]))
  const lanes = new Map(places.flatMap((place) => place.lanes).map((lane) => [lane.id, lane]))
  const sessionOf = (laneId: string | undefined): Pick<Item, 'session'> => {
    const lane = lanes.get(laneId ?? '')
    return lane?.claudeSession && !lane.isSessionUnsure ? { session: lane.claudeSession } : {}
  }
  const inLedger = new Set(ledger.qids)
  const asks = list.asks.map((ask): Item => ({
    key: keyOf(ask),
    kind: isApproval(ask) && !mayBeQuestion(ask) ? 'approval' : 'answer',
    place: ask.place,
    at: ask.at,
    source: inLedger.has(ask.qid) ? 'ledger' : mayBeQuestion(ask) ? 'unread' : 'lane',
    isPending: ask.delivery === 'pending',
    host: ask.host,
    ...(ask.laneId && (!ask.move || ask.move.state === 'answer') ? { laneId: ask.laneId } : {}),
    question: ask.qid,
    ...(mayBeQuestion(ask) ? sessionOf(ask.laneId) : {}),
    ...(ask.chat ? { chat: ask.chat } : {}),
    ...(ask.move ? { move: `${ask.qid} ${ask.at}` } : {}),
    ...(ask.move?.weekEnds ? { isAccount: true as const } : {}),
    ...(ask.todo !== undefined ? { isTodo: true as const } : {}),
    ...(Object.hasOwn(ledger.onBoard, ask.qid) ? { onBoard: ledger.onBoard[ask.qid] } : {}),
    ...(ask.permission && ask.permission.refusedAt !== null ? { isShort: true as const } : {}),
  }))
  const known = new Set(asks.map(({ key }) => key))
  const unreadable = ledger.unreadable
    .filter((qid) => !known.has(qid))
    .map((qid): Item => ({
      key: qid,
      kind: 'answer',
      place: null,
      at: now,
      source: 'ledger',
      isPending: false,
      isUnreadable: true,
    }))
  const unread = list.unread.flatMap(({ place, laneId }): Item[] => {
    const lane = lanes.get(laneId)
    return lane?.state === 'waiting' && isFresh(hosts.get(lane.host))
      ? [
          {
            key: `lane:${laneId}`,
            kind: 'answer',
            place,
            at: now,
            source: 'unread',
            isPending: false,
            host: lane.host,
            laneId,
            ...sessionOf(laneId),
          },
        ]
      : []
  })
  const stopped = places.flatMap(({ id, stopped: found }): Item[] =>
    found.state === 'stopped' || found.state === 'ended'
      ? [
          {
            place: id,
            at: found.at,
            source: 'main',
            isPending: false,
            laneId: found.laneId,
            ...(found.state === 'ended'
              ? { key: `ended:${id}:${found.laneId}`, kind: 'ended' }
              : { key: mainKey(id), kind: 'error', ranOut: found.ranOut }),
          },
        ]
      : [],
  )
  const running = Object.fromEntries(
    places.flatMap(({ id, main }) => {
      const lane = main.state === 'set' ? lanes.get(main.lane) : undefined
      return lane && lane.state !== 'unknown' && isFresh(hosts.get(lane.host))
        ? [[id, lane.id]]
        : []
    }),
  )
  const ofLane = (id: string | undefined, name: string): Asker => {
    const lane = id === undefined ? undefined : lanes.get(id)
    return {
      name: lane ? shownLane({ lane: lane.name, label: lane.label }) : name,
      lead: lane?.lead ?? null,
      ...(id === undefined ? {} : { laneId: id }),
    }
  }
  const askers = new Map<string, Asker>([
    ...list.asks.map((ask): [string, Asker] => [
      keyOf(ask),
      {
        name: shownLane(ask),
        lead: ask.lead,
        ...(ask.laneId ? { laneId: ask.laneId } : {}),
        text: textOf(ask),
      },
    ]),
    ...unreadable.map(({ key }): [string, Asker] => [
      key,
      { ...ofLane(undefined, 'A lane'), text: 'Its question cannot be read here.' },
    ]),
    ...list.unread.map(({ laneId, reason }): [string, Asker] => [
      `lane:${laneId}`,
      { ...ofLane(laneId, 'A lane'), text: reason },
    ]),
    ...stopped.map(({ key, laneId }): [string, Asker] => [key, ofLane(laneId, 'The main lane')]),
  ])
  const leftOut = new Set(list.unread.flatMap(({ more = [] }) => more))
  const cannotRead = [
    ...list.unread.filter(({ more }) => !more).map(({ laneId }) => laneId),
    ...(list.stopped ?? []).map((place) => `ultimate:${place}`),
  ]
  const isHostUnknown = (host: string | undefined) => {
    const freshness = host === undefined ? undefined : hosts.get(host)
    return freshness ? !isFresh(freshness) : ![...hosts.values()].some(isFresh)
  }
  const hasRested = ({ source, question, laneId = '' }: Item) => {
    const lane = lanes.get(laneId)
    return (
      source === 'unread' &&
      !question &&
      !laneId.startsWith('ultimate:') &&
      !!lane &&
      lane.state !== 'waiting' &&
      lane.state !== 'unknown' &&
      isFresh(hosts.get(lane.host))
    )
  }
  return {
    items: [...asks, ...unreadable, ...unread, ...stopped],
    askers,
    running,
    isWhole: ledger.freshness.state !== 'unavailable' && !list.checking,
    isUnknown(item) {
      const { key, source, place, host, laneId } = item
      if (source === 'ledger') return !isFresh(ledger.freshness)
      if (source === 'main')
        return places.some(
          ({ id, main, stopped: found }) =>
            id === place && found.state === 'unknown' && 'lane' in main && main.lane === laneId,
        )
      if (hasRested(item)) return false
      if (list.checking || leftOut.has(key)) return true
      if (cannotRead.some((id) => laneId === id || laneId?.startsWith(`${id}:`))) return true
      return !laneId?.startsWith('ultimate:') && isHostUnknown(host)
    },
  }
}

const idOf = (key: string) => createHash('sha256').update(key).digest('base64url').slice(0, 16)

const newestFirst = (items: Item[]) =>
  items.filter(({ isPending }) => !isPending).toSorted((a, b) => b.at - a.at)

const asked = { answer: 'needs an answer', approval: 'needs an approval' }

function titleOf({ isAccount, kind, place, ranOut }: Item, titles: Map<string, string>) {
  if (isAccount) return 'A Claude account is nearly used up'
  const title = place === null ? undefined : titles.get(place)
  if (kind === 'ended') return `${title ?? 'A project'}’s main lane has ended`
  if (kind === 'error')
    return `${title ?? 'A project'} ${ranOut ? 'ran out of Claude' : 'stopped on an error'}`
  return `${title ?? 'A lane'} ${asked[kind]}`
}

export const waitsOf = (
  items: Item[],
  titles: Map<string, string>,
  askers: Map<string, Asker>,
): Waits[] =>
  newestFirst(items).map((item) => ({
    ...(askers.get(item.key) ?? { name: 'A lane', lead: null }),
    id: idOf(item.key),
    kind: item.kind,
    ...(item.ranOut ? { ranOut: true } : {}),
    project: titles.get(item.place ?? ''),
    place: item.place,
    ...(item.question ? { question: item.question } : {}),
    ...(item.source === 'main' ? { lane: item.laneId } : {}),
  }))

function messageOf(items: Item[], titles: Map<string, string>, quiet: boolean): Message {
  const waits = newestFirst(items)
  const count = waits.length
  const base = { cockpit: 'waiting' as const, count, quiet }
  if (!count) return { ...base, title: 'Nothing needs you', path: '/' }
  const [newest] = waits
  if (count === 1)
    return { ...base, title: titleOf(newest, titles), path: `/?waits=${idOf(newest.key)}` }
  const named = new Set(waits.flatMap(({ place }) => titles.get(place ?? '') ?? []))
  const all = `${count} things need you`
  return {
    ...base,
    title: named.size ? `${all}: ${[...named].join(', ')}` : all,
    path: '/?waits=all',
  }
}

const keysOf = (items: Item[]) =>
  items.flatMap(({ key, onBoard }) => (onBoard === undefined ? [key] : [key, onBoard]))

const mostMoves = 100
const mostChats = 100

function withMoves(told: string[] = [], items: Item[]) {
  const open = items.flatMap(({ move }) => move ?? [])
  const closed = told.filter((move) => !open.includes(move))
  const room = Math.max(mostMoves - open.length, 0)
  return [...closed.slice(Math.max(closed.length - room, 0)), ...open]
}

const withChats = ({ items, told, toldChats = [] }: Watch) => {
  const rang = items.flatMap(({ key, chat }) => (chat && told.includes(key) ? [chat] : []))
  return [...new Set([...toldChats, ...rang])].slice(-mostChats)
}

const cardOf = ({ question, at, card }: Item) => (question ? { question, at } : card)
const isOfAnotherSession = ({ session }: Item, { session: before }: Item) =>
  !!session && !!before && session !== before
const isSameLane = (a: Item, b: Item) => a.laneId !== undefined && a.laneId === b.laneId

export function follow(
  watch: Watch,
  { items: current, running, isUnknown, isWhole }: Omit<Reading, 'askers'>,
  titles: Map<string, string>,
  now: number,
  unheard: string[] = [],
): { watch: Watch; send: Message | null; fresh: string[] } {
  const read = current.filter(
    ({ kind, place, laneId }) => kind !== 'ended' || watch.ranLast?.[place!] === laneId,
  )
  const found = new Set(read.map(({ key }) => key))
  const kept = watch.items.filter((item) => !found.has(item.key) && isUnknown(item))
  const items = [
    ...kept,
    ...read
      .filter(
        (item) =>
          item.source !== 'unread' ||
          !kept.some((other) => other.source === 'lane' && isSameLane(item, other)),
      )
      .map((item) => {
        const before = watch.items.find(({ key }) => key === item.key)
        if (!before) return item
        if (item.isUnreadable) return before
        const isLine = item.source === 'unread' && !item.question
        if (isLine && isOfAnotherSession(item, before)) return item
        const session = item.session ?? before.session
        const same = { ...item, ...(session ? { session } : {}) }
        const card = isLine ? cardOf(before) : undefined
        return isLine || item.kind === 'ended'
          ? { ...same, at: before.at, ...(card ? { card } : {}) }
          : same
      }),
  ].filter(
    (item, _, all) =>
      item.source !== 'unread' ||
      !all.some(
        (other) =>
          other.source !== 'unread' &&
          other.question &&
          !(
            item.question &&
            (other.kind === 'approval' || (found.has(item.key) && found.has(other.key)))
          ) &&
          isSameLane(item, other),
      ),
  )
  const todosSince = watch.todosSince ?? now
  const toldChats = withChats(watch)
  const isAnother = ({ question, laneId, at }: Item) =>
    !!question &&
    watch.items.some((told) => {
      const card = cardOf(told)
      return told.key === `lane:${laneId}` && (card ? card.question !== question : !(at <= told.at))
    })
  const isOpenedBy = (card: { at: number }, at: number) =>
    at > 0 && at <= card.at && card.at - at < openedTogetherMs
  const hasReplaced = ({ kind, source, question, at }: Item) =>
    kind !== 'approval' &&
    source === 'lane' &&
    watch.items.some(
      (card) =>
        !!card.chat &&
        question?.startsWith(card.chat) &&
        isOpenedBy(card, at) &&
        !found.has(card.key) &&
        watch.told.includes(card.key),
    )
  const isSameCard = ({ question, source }: Item) =>
    source === 'unread' &&
    !!question &&
    watch.items.some((told) => told.question === question && watch.told.includes(told.key))
  const isBehind = ({ laneId, at, move }: Item) =>
    watch.told.includes(`lane:${laneId}`) &&
    watch.items.some((told) => {
      const card = cardOf(told)
      return (
        told.key === `lane:${laneId}` &&
        (card ? isOpenedBy(card, at) : !!move || (at > 0 && at - told.at < openedTogetherMs))
      )
    })
  const isNewSession = (item: Item) =>
    !item.question &&
    !toldChats.includes(`${item.host}:${item.session}:`) &&
    watch.items.some((told) => told.key === item.key && isOfAnotherSession(item, told))
  const isTold = (item: Item) =>
    hasReplaced(item) ||
    isSameCard(item) ||
    (item.isTodo && item.at < todosSince) ||
    (item.move
      ? watch.toldMoves?.includes(item.move)
      : keysOf([item]).some((key) => watch.told.includes(key)) &&
        !(item.source === 'unread' && (isAnother(item) || isNewSession(item)))) ||
    (item.source === 'lane' && item.kind !== 'approval' && isBehind(item))
  const besidesMoves = JSON.stringify(
    messageOf(
      items.filter((item) => !item.move),
      titles,
      true,
    ),
  )
  const next = { ...watch, items, todosSince, toldChats, ranLast: { ...watch.ranLast, ...running } }
  if (watch.isAdopting) {
    const since = Math.min(watch.newSince ?? now, now)
    const isAdopting = !isWhole && now - since < adoptsForMs
    return {
      watch: {
        ...next,
        told: keysOf(items),
        toldMoves: withMoves(watch.toldMoves, items),
        newSince: isAdopting ? since : null,
        isAdopting,
        isShown: newestFirst(items).length > 0,
        last: messageOf(items, titles, true),
      },
      send: null,
      fresh: [],
    }
  }
  const told = keysOf(items.filter((item) => item.isPending || isTold(item)))
  const fresh = items.map(({ key }) => key).filter((key) => !told.includes(key))
  const hasNew = fresh.length > 0
  const isShort = items.some((item) => item.isShort && fresh.includes(item.key))
  const isOwed = !watch.isShown && items.some(({ key, move }) => move && unheard.includes(key))
  if (hasNew && !isShort && !isOwed && isGrouping(watch, now))
    return { watch: { ...next, told }, send: null, fresh: [] }
  const message = messageOf(items, titles, !hasNew)
  const isSame =
    (watch.besidesMoves ?? besidesMoves) === besidesMoves &&
    watch.last?.title === message.title &&
    watch.last.path === message.path
  const isOnlyMoves = watch.isShown && message.count !== 0 && watch.besidesMoves === besidesMoves
  const send = hasNew || (watch.isShown && !isSame && !isOnlyMoves) ? message : null
  return {
    watch: {
      ...next,
      told: keysOf(items),
      toldMoves: withMoves(watch.toldMoves, items),
      newSince: null,
      isShown: send ? send.count !== 0 : watch.isShown || isOwed,
      last: send || isOwed || isOnlyMoves ? message : watch.last,
      besidesMoves,
    },
    send,
    fresh,
  }
}
