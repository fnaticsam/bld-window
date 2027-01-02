import { formatAgo } from '../../lib/format.shared.ts'
import { plainWords } from '../../lib/question-words.shared.ts'
import type { Ask, AsksAction } from '../cockpit-inbox/refs.ts'
import type { Lane, Worker } from '../cockpit/refs.ts'
import type { LaneState } from '../cockpit/ui.solid.tsx'
import type { LandedAction, UsageAction } from '../cockpit-system/refs.ts'

export const notClosed = (lanes: readonly Lane[] = []) =>
  lanes.filter(({ state }) => state !== 'offline')

export type Branch = { worker: Worker; children: Branch[] }

export function workerTree(workers: readonly Worker[]): Branch[] {
  const ids = new Set(workers.map((worker) => worker.id))
  const children = Map.groupBy(workers, ({ parent }) =>
    parent !== null && ids.has(parent) ? parent : null,
  )
  const placed = new Set<string>()
  const branches = (of: readonly Worker[]): Branch[] =>
    of.flatMap((worker) => {
      if (placed.has(worker.id)) return []
      placed.add(worker.id)
      return [{ worker, children: branches(children.get(worker.id) ?? []) }]
    })
  return [...branches(children.get(null) ?? []), ...branches(workers)]
}

const someIn = (branch: Branch, is: (worker: Worker) => boolean): boolean =>
  is(branch.worker) || branch.children.some((child) => someIn(child, is))

export function splitEnded(branches: readonly Branch[]) {
  const isGoing = ({ state }: Worker) => state === 'working' || state === 'unknown'
  const going = branches.filter((branch) => someIn(branch, isGoing))
  const ended = branches.filter((branch) => !going.includes(branch))
  const failed = ended.filter((branch) =>
    someIn(branch, ({ state }) => state === 'failed' || state === 'lost'),
  ).length
  return { going, ended, failed }
}

export const holds = (branches: readonly Branch[], id: string | undefined) =>
  branches.some((branch) => someIn(branch, (worker) => worker.id === id))

export const isQuiet = (lane: Lane, state: LaneState) =>
  state === 'idle' || state === 'ended' || (state === 'last known' && lane.state === 'idle')

export const waitsForOwner = (state: LaneState, count: number) =>
  state === 'asks' || state === 'needs a reply' || count > 0

export const lastWaited = (lane: Lane, state: LaneState, hadAsked: boolean, read?: Asked) =>
  state !== 'ended' &&
  ((state === 'last known' && (hadAsked || lane.state === 'waiting')) ||
    [...(read?.unread.filter(({ detail }) => !detail) ?? []), ...(read?.hadAsked ?? [])].some(
      (of) => of.laneId === lane.id && of.place === lane.place,
    ))

export type Wait = { lead?: string; ask?: Ask; text?: string; at?: number }

type Asked = (typeof AsksAction)['result']
export function waitOf(lane: Lane, now: number, open: Ask[] = [], read?: Asked): Wait {
  if (lane.lead === 'gemini' && lane.state === 'waiting')
    return { lead: 'Answer the permission request in Gemini' }
  const isLate = (at = now) => now - at > MINUTE
  const isOld = !read || (read.freshness.state === 'stale' && isLate(read.freshness.at))
  const isIts = (of: Partial<Ask>) => of.laneId === lane.id && of.place === lane.place
  const missing = read?.unread.find(isIts)
  const its = open.filter(isIts)
  const isKept = ({ delivery, offSince, readAt }: Ask) =>
    delivery === 'terminal' && isLate(offSince ?? readAt)
  const asks = isOld || missing?.readAt ? [] : its.filter((ask) => !isKept(ask))
  const said = isOld ? undefined : read.said.find(isIts)
  const asksPermission = (some: Ask[]) => some.some(({ permission }) => permission)
  if (asksPermission(its) && !asksPermission(asks))
    return { lead: `Asks permission${asks.length ? ' and more' : ''}` }
  if (!asks.length)
    return said
      ? { lead: 'Needs a reply', text: plainWords(said.text), at: said.at }
      : { lead: 'Waiting for you' }
  const ask = asks.find(({ permission }) => permission) ?? asks[0]
  const count = asks.reduce((sum, { questions }) => sum + questions.length, 0)
  const isPartial = !!missing?.more || read?.freshness.state !== 'fresh' || !!read.checking
  const several = count > 1 && `${isPartial ? 'At least ' : ''}${count} questions`
  if (several && ask.permission) return { ask, at: ask.at, lead: 'Asks permission and more' }
  return { ask, at: ask.at, lead: several || (ask.permission ? 'Asks permission' : undefined) }
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export function stateText(
  { lastActivity, lead }: Pick<Lane, 'lastActivity'> & Partial<Pick<Lane, 'lead'>>,
  state: LaneState,
  now: number,
) {
  if (state === 'asks' && lead === 'gemini') return 'waiting for permission in Gemini'
  const quietFor = lastActivity === null ? 0 : now - lastActivity
  if (state !== 'idle' || quietFor < MINUTE) return state
  return `idle ${quietFor < DAY ? formatAgo(now - quietFor, now) : `${Math.floor(quietFor / DAY)}d`}`
}

export function grouped(
  lanes: readonly Lane[],
  stateOf: (lane: Lane) => LaneState,
  isNew: (lane: Lane) => boolean,
) {
  const quiet = lanes.filter((lane) => isQuiet(lane, stateOf(lane)) && !isNew(lane))
  const awake = lanes.filter((lane) => !quiet.includes(lane))
  const asks = awake.filter((lane) => stateOf(lane) === 'asks')
  const said = awake.filter((lane) => stateOf(lane) === 'needs a reply')
  const rest = awake.filter((lane) => !asks.includes(lane) && !said.includes(lane))
  const news = rest.filter(isNew)
  return {
    awake: [...asks, ...said, ...news, ...rest.filter((lane) => !news.includes(lane))],
    quiet,
  }
}

const listed = (worker: Worker) => worker.kind !== 'command'
const lost = (worker: Worker): Worker =>
  worker.state === 'working' ? { ...worker, state: 'unknown' } : worker
export const shownWorkers = (lane: Lane, isLost = false) =>
  lane.workers?.filter(listed).map((worker) => (isLost ? lost(worker) : worker)) ?? null
export const helpers = (workers: readonly Worker[]) =>
  workers.filter((worker) => worker.kind !== 'workflow').length

export function workingNow(
  lanes: readonly Lane[],
  stateOf: (lane: Lane) => LaneState,
  inFlight: number,
) {
  const known = lanes.filter((lane) => stateOf(lane) !== 'last known')
  const busy = known.filter((lane) => stateOf(lane) === 'working').length
  const workers = known.flatMap((lane) => running(shownWorkers(lane) ?? []))
  return {
    count: busy + inFlight + workers.reduce((sum, some) => sum + some, 0),
    isPartial: lanes.some(
      (lane) => lane.lead !== 'ultimate' && lane.state !== 'offline' && !lane.workersComplete,
    ),
  }
}

export type News = { title: string; word: 'Live' | 'Merged'; at: number; href: string }
type Landed = NonNullable<(typeof LandedAction)['result']>['landed']

const mostNews = 3

export function newsOf({ prs }: Pick<Lane, 'prs'>, landed: Landed): News[] {
  const news = (prs ?? [])
    .flatMap(({ repo, number }) => {
      const key = `${repo}/${number}`.toLowerCase()
      const found = Object.hasOwn(landed, key) ? landed[key] : undefined
      return found ? [{ ...found, href: `https://github.com/${repo}/pull/${number}` }] : []
    })
    .toSorted((a, b) => b.at - a.at)
  const lastLive = news.findIndex(({ live }) => live !== null)
  return news
    .filter((_, index) => index < mostNews || index === lastLive)
    .map(({ title, at, live, href }) => ({
      title,
      href,
      word: live === null ? 'Merged' : 'Live',
      at: live ?? at,
    }))
}

export const running = (workers: readonly Worker[]) =>
  helpers(workers.filter((worker) => worker.state === 'working'))

export const providerNames = { claude: 'Claude', codex: 'Codex' }

const memoryKept = 90
const diskKept = 5e9

export function limitsOf(
  { host, lead }: Pick<Lane, 'host' | 'lead'>,
  {
    providers,
    storage,
  }: Pick<NonNullable<(typeof UsageAction)['result']>, 'providers' | 'storage'>,
): string[] {
  const own = providers.find(({ provider }) => provider === lead)
  const machine = storage.find((item) => item.host === host)
  const usedUp = !!own?.accounts.length && own.accounts.every(({ left }) => left === 0)
  return [
    ...(usedUp ? [`${providerNames[own.provider]} has none of its week left on any account`] : []),
    ...(machine?.memory != null && machine.memory >= memoryKept
      ? [`${host} has ${Math.round(machine.memory)}% of its memory in use`]
      : []),
    ...(machine?.free != null && machine.free < diskKept
      ? [`${host} has ${(machine.free / 1e9).toFixed(1)} GB of disk left`]
      : []),
  ]
}
